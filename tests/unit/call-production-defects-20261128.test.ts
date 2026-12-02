// 2026-11-28 排障单 §三 生产实录缺陷专项回归测试：
// 1) 无损 playback_report（1、2、4 已播，3 失败；非 50% 部分进度；无逐段明细的兼容夹具不自相矛盾）
// 2) 通话原声导入如实写 voice_transcripts.duration_ms（不再 NULL），多条语音时提示明确 audio_ref，
//    同通电话同窗后续轮不重复整段 LIVE_CALL_FACT，degraded_asr 如实标注
// 3) 主动开口 [SILENT] 真实安静收口（零气泡、零音频、正常 done）
// 4) SDK 空输出自动续答（两次 message_start/message_stop 无 PostToolBatch）：各归独立 provider_requests，
//    总 output_tokens 正确求和（2 + 91 = 93）、零 USAGE_INCONSISTENT；真冲突仍照常告警。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { openDatabase } from '../../apps/host/src/db/connection.ts';
import { migrate } from '../../apps/host/src/db/migrations.ts';
import { sha256Hex } from '../../apps/host/src/util/id.ts';
import { buildConfig } from '../../apps/host/src/config/schema.ts';
import { buildPaths } from '../../apps/host/src/config/paths.ts';
import { Logger } from '../../apps/host/src/observability/logging.ts';
import { EventService } from '../../apps/host/src/events/service.ts';
import { MessageService } from '../../apps/host/src/messages/service.ts';
import { IdentityService } from '../../apps/host/src/identity/service.ts';
import { CapabilityMatrix } from '../../apps/host/src/runtime/capabilities.ts';
import { ReasoningService } from '../../apps/host/src/reasoning/service.ts';
import { UsageCollector } from '../../apps/host/src/usage/collector.ts';
import { SystemAlertService } from '../../apps/host/src/observability/system-alerts.ts';
import { RoutingService } from '../../apps/host/src/routing/service.ts';
import { WindowManager } from '../../apps/host/src/windows/manager.ts';
import { TurnSupervisor } from '../../apps/host/src/runtime/supervisor.ts';
import { DeepSeekRunner } from '../../apps/host/src/runtime/runner-deepseek.ts';
import type { OrTransport } from '../../apps/host/src/runtime/runner-openrouter.ts';
import { RotationReviewService } from '../../apps/host/src/context/rotation-review.ts';
import { HoldCheckpointService } from '../../apps/host/src/memory/hold-checkpoint.ts';
import { WindowTrajectoryService } from '../../apps/host/src/runtime/window-trajectory.ts';
import { MediaService } from '../../apps/host/src/media/assets.ts';
import { playbackReportNote, CALL_SILENT_SENTINEL } from '../../apps/host/src/modules/voice/call-triggers.ts';
import { wavDurationMs } from '../../apps/host/src/server/routes/voice-stream.ts';
import { handleRequest } from '../../apps/host/src/server/http.ts';
import { ClaudeSdkRunner } from '../../apps/host/src/runtime/runner-claude-sdk.ts';
import { writeApprovedIdentity, readyRuntimePatch, tempRoot, assembleTestTools } from '../helpers.ts';

assert.equal(process.env.ESTOMAGO_TEST_MODE, '1');
const enc = new TextEncoder();
const sse = (obj: unknown): string => `data: ${JSON.stringify(obj)}\n\n`;
const DONE = 'data: [DONE]\n\n';
const frameStream = (body: string) => Readable.from(body.split('\n\n').filter((x) => x.length > 0).map((x) => enc.encode(`${x}\n\n`)));

function makeWav(durationMs: number, sampleRate = 16000): Uint8Array {
  const numSamples = Math.round((sampleRate * durationMs) / 1000);
  const dataSize = numSamples * 2;
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);
  const writeStr = (off: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byteRate
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);
  return new Uint8Array(buf);
}

class NdjsonRes extends Writable {
  status = 0;
  lines: string[] = [];
  private buf = '';
  _write(chunk: Buffer, _enc: string, cb: (e?: Error | null) => void): void {
    this.buf += chunk.toString('utf8');
    let i: number;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const l = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (l) this.lines.push(l);
    }
    cb();
  }
  writeHead(code: number): void { this.status = code; }
  flushTail(): void { const t = this.buf.trim(); this.buf = ''; if (t) this.lines.push(t); }
}

test('播放实况：无损逐段状态（1、2、4 已播，3 失败）、非 50% 进度、兼容夹具不自相矛盾', () => {
  // 1) 无损逐段事实：1 drained, 2 drained, 3 failed, 4 drained
  const lossless = playbackReportNote([
    {
      response_id: 'r-demo',
      segments_total: 4,
      segments_drained: 3,
      unplayed_from: 3,
      discarded: false,
      segments: [
        { sequence: 1, state: 'drained', played_samples: 24000, total_samples: 24000 },
        { sequence: 2, state: 'drained', played_samples: 24000, total_samples: 24000 },
        { sequence: 3, state: 'failed', played_samples: 0, total_samples: 24000 },
        { sequence: 4, state: 'drained', played_samples: 24000, total_samples: 24000 },
      ],
    },
  ]);
  assert.ok(lossless);
  assert.ok(lossless.includes('第 1、2、4 段已播完'), lossless);
  assert.ok(lossless.includes('第 3 段播放失败'), lossless);
  assert.ok(!lossless.includes('她听到第 3 段'), '禁止把完成数错写成序数');
  assert.ok(!lossless.includes('没听到的内容她并不知道'), '不推断本人注意力');

  // 2) 非 50% 部分进度（如 25%）不硬写“听到一半”
  const partial25 = playbackReportNote([
    {
      response_id: 'r-part',
      segments_total: 3,
      segments_drained: 1,
      partial: { sequence: 2, played_samples: 6000, total_samples: 24000 },
      unplayed_from: 3,
      discarded: false,
      segments: [
        { sequence: 1, state: 'drained', played_samples: 24000, total_samples: 24000 },
        { sequence: 2, state: 'partial', played_samples: 6000, total_samples: 24000 },
        { sequence: 3, state: 'unplayed', played_samples: 0, total_samples: 24000 },
      ],
    },
  ]);
  assert.ok(partial25);
  assert.ok(partial25.includes('约 25%'), partial25);
  assert.ok(!partial25.includes('一半'), partial25);

  // 3) 排障单最小兼容夹具（无 segments 字段）：不自相矛盾
  const legacyFixture = playbackReportNote([
    { response_id: 'r-demo', segments_total: 4, segments_drained: 3, unplayed_from: 3, discarded: false },
  ]);
  assert.ok(legacyFixture);
  assert.ok(legacyFixture.includes('已播完 3/4 段'), legacyFixture);
  assert.ok(!legacyFixture.includes('她听到第 3 段'), legacyFixture);
  assert.ok(!legacyFixture.includes('第 3 段起的 2 段没有听到'), legacyFixture);
});

test('通话原声 duration_ms 真实写入、多条语音明确 audio_ref、同通话规则不重复、degraded_asr 与 [SILENT] 生效', async () => {
  const root = tempRoot('call-prod-defects-');
  writeApprovedIdentity(root);
  const paths = buildPaths(root);
  const config = buildConfig({ ...readyRuntimePatch(), runtime: { ...readyRuntimePatch().runtime, provider: 'deepseek' }, deepseek: { model: 'deepseek-chat' } });
  const db = openDatabase(path.join(root, 'data'));
  migrate(db, sha256Hex);
  const events = new EventService(db);
  const messages = new MessageService(db);
  messages.ensureConversation('primary');
  const media = new MediaService(db, paths.mediaDir, config);
  const identity = new IdentityService(config, paths);
  const { tools } = assembleTestTools({ db, mariposa: null, reviews: new RotationReviewService(db), checkpoint: new HoldCheckpointService(db), messages });

  const prompts: string[] = [];
  let replyIndex = 0;
  const replies = ['收到第一句。', '收到第二句。', CALL_SILENT_SENTINEL];
  const transport: OrTransport = async (p) => {
    prompts.push(JSON.stringify(p.messages.at(-1)));
    const text = replies[replyIndex++] ?? '嗯。';
    return {
      status: 200,
      headers: new Map(),
      body: frameStream(
        sse({ id: `r_${replyIndex}`, choices: [{ delta: { content: text } }] }) +
        sse({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 4 } }) +
        DONE
      ),
    };
  };

  const supervisor = new TurnSupervisor({
    db, config, messages, events, identity, capabilities: new CapabilityMatrix(config),
    runnerSelection: { status: 'ok', runner: new DeepSeekRunner({ retryMax: 0 }, transport) },
    reasoning: new ReasoningService(db, events), usage: new UsageCollector(db),
    routing: new RoutingService(db, events, messages), windows: new WindowManager(db, identity, config),
    logger: new Logger(null), tools, reviews: new RotationReviewService(db),
    checkpoint: new HoldCheckpointService(db), trajectory: new WindowTrajectoryService(db),
    media, oidoHearing: true,
  });

  const wav1500 = makeWav(1500, 16000);
  assert.equal(wavDurationMs(wav1500), 1500);
  const fakeSiren = {
    fetchVoiceAssetAudio: async (id: string) => ({
      bytes: wav1500,
      mime: 'audio/wav',
      durationMs: id === 'va_1' ? 2340 : null, // va_1 走 header，va_2 验证 WAV 头兜底解析
    }),
  };

  const deps = {
    config, db, events, messages, supervisor, paths, media, sirenCall: fakeSiren,
    logger: new Logger(null), auth: { isAuthorized: () => false, verifyToken: () => false, originAllowed: () => true },
  } as never;

  const postStream = (body: unknown) => {
    const res = new NdjsonRes();
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
      headers: { 'content-type': 'application/x-ndjson', authorization: 'Bearer test-call-tok' },
      method: 'POST', url: '/v1/chat/stream',
    });
    void handleRequest(req as never, res as never, deps);
    return new Promise<Array<Record<string, unknown>>>((resolve) => {
      res.once('finish', () => { res.flushTail(); resolve(res.lines.map((l) => JSON.parse(l) as Record<string, unknown>)); });
    });
  };

  const oldTok = process.env.ESTOMAGO_VOICE_INGRESS_TOKEN;
  process.env.ESTOMAGO_VOICE_INGRESS_TOKEN = 'test-call-tok';
  try {
    // 第 1 轮：完整 LIVE_CALL_FACT + 真实 duration 2340ms + 唯一语音允许默认本条
    await postStream({
      conversation_id: 'primary', call_id: 'call-meta-1', turn_id: 't1', modality: 'voice_call',
      text: '第一句测试', audio_ref: 'siren:va_1',
    });
    // 第 2 轮：同通话第 2 轮不重复整段规则 + WAV 兜底 1500ms + degraded_asr 标注 + 多候选明确 audio_ref
    await postStream({
      conversation_id: 'primary', call_id: 'call-meta-1', turn_id: 't2', modality: 'voice_call',
      text: '第二句降级', audio_ref: 'siren:va_2', degraded_asr: true,
    });
    // 第 3 轮：主动发言机会返回 [SILENT] → 零 delta、零聊天助手消息、正常 done
    const beforeAssistantCount = (db.prepare("SELECT COUNT(*) n FROM messages WHERE speaker='assistant'").get() as { n: number }).n;
    const silentFrames = await postStream({
      conversation_id: 'primary', call_id: 'call-meta-1', turn_id: 't3-proactive', modality: 'voice_call', text: '',
      trigger: { kind: 'proactive_opportunity', event_id: 'ev1', opportunity_id: 'opp-silent-1' },
    });
    const afterAssistantCount = (db.prepare("SELECT COUNT(*) n FROM messages WHERE speaker='assistant'").get() as { n: number }).n;

    // 核验 DB duration_ms 均非 NULL
    const vts = db.prepare('SELECT duration_ms, derived_source FROM voice_transcripts ORDER BY created_at').all() as Array<{ duration_ms: number | null; derived_source: string }>;
    assert.deepEqual(vts.map((r) => r.duration_ms), [2340, 1500]);
    assert.deepEqual(vts.map((r) => r.derived_source), ['siren:call', 'siren:call:degraded']);

    // 核验提示内容（含 C07 精简）：第 1 轮完整规则（含一次 oido_analyze 说明）+ 2340ms；
    // 第 2 轮精简规则、不再重复原声/深听尾注、带 1500ms + 降级转写 + 中性未获完整终稿 + 明确 est:<asset_id> 引用
    assert.ok(prompts[0]!.includes('通话回复无需另外发送语音条'));
    assert.ok(prompts[0]!.includes('oido_analyze'));
    assert.ok(prompts[0]!.includes('2340ms'));
    assert.ok(!prompts[0]!.includes('须用 oido_analyze 查询'), 'C07：通话正常轮不应重复原声/深听尾注');
    assert.ok(!prompts[1]!.includes('接下来是她刚在这通电话里对你说的话'), '同通电话后续轮不应重复整段 LIVE_CALL_FACT');
    assert.ok(!prompts[1]!.includes('须用 oido_analyze 查询'), 'C07：同通电话后续轮不应重复原声/深听尾注');
    assert.ok(prompts[1]!.includes('1500ms'));
    assert.ok(prompts[1]!.includes('降级转写'));
    assert.ok(prompts[1]!.includes('未获完整终稿'), 'C07：未指明降级原因时应使用中性未获完整终稿，不臆测超时');
    assert.ok(!prompts[1]!.includes('等待终稿超时'), 'C07：未指明超时原因时不得臆测等待终稿超时');
    assert.ok(prompts[1]!.includes('|est:'), prompts[1]);
    assert.ok(!prompts[1]!.includes('不带编号即默认本条'), '多条语音时不得承诺不带编号即默认本条');

    // 核验 [SILENT] 真实安静收口
    assert.equal(silentFrames.at(-1)?.['type'], 'done');
    assert.equal(silentFrames.some((f) => f['type'] === 'delta'), false, '[SILENT] 不得下发语音 delta');
    assert.equal(afterAssistantCount, beforeAssistantCount, '[SILENT] 不得发布聊天助手气泡');
  } finally {
    if (oldTok === undefined) delete process.env.ESTOMAGO_VOICE_INGRESS_TOKEN; else process.env.ESTOMAGO_VOICE_INGRESS_TOKEN = oldTok;
    await supervisor.stopAll();
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('SDK 空输出自动续答（两次 message_start/message_stop 无 PostToolBatch）：各归独立 request_id、零 USAGE_INCONSISTENT、真冲突仍告警', async () => {
  const root = tempRoot('sdk-cont-usage-');
  writeApprovedIdentity(root);
  const paths = buildPaths(root);
  const config = buildConfig({
    ...readyRuntimePatch(),
    runtime: { ...readyRuntimePatch().runtime, provider: 'claude-agent-sdk', subscription_proxy_url: 'http://127.0.0.1:1082' },
  });
  const db = openDatabase(path.join(root, 'data'));
  migrate(db, sha256Hex);
  const events = new EventService(db);
  const alerts = new SystemAlertService(db, events);
  const usage = new UsageCollector(db, alerts);
  const messages = new MessageService(db);
  messages.ensureConversation('primary');
  const identity = new IdentityService(config, paths);
  const { tools } = assembleTestTools({ db, mariposa: null, reviews: new RotationReviewService(db), checkpoint: new HoldCheckpointService(db), messages });

  // 模拟真实生产 22:11:08 场景：同一 SDK 查询内先空输出（output=2, cache_create=232），
  // SDK 自动续答发出第二个 message_start（output=91, cache_create=260），两者 cache_read 均为 269654。
  const fakeQueryFactory: ConstructorParameters<typeof ClaudeSdkRunner>[0] = ((req: { prompt: string | AsyncIterable<unknown> }) => {
    const evs = [
      {
        type: 'stream_event', parent_tool_use_id: null,
        event: { type: 'message_start', message: { id: 'msg_empty_1', model: 'claude-sonnet-4-5', usage: { input_tokens: 1, cache_read_input_tokens: 269654, cache_creation_input_tokens: 232, output_tokens: 0 } } },
      },
      { type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 2 } } },
      { type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_stop' } },
      {
        type: 'stream_event', parent_tool_use_id: null,
        event: { type: 'message_start', message: { id: 'msg_cont_2', model: 'claude-sonnet-4-5', usage: { input_tokens: 1, cache_read_input_tokens: 269654, cache_creation_input_tokens: 260, output_tokens: 0 } } },
      },
      { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } },
      { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '续答内容' } } },
      { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_stop', index: 0 } },
      { type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 91 } } },
      { type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_stop' } },
      { type: 'assistant', uuid: 'u_cont_2', parent_tool_use_id: null, message: { id: 'msg_cont_2', content: [{ type: 'text', text: '续答内容' }] } },
      { type: 'result', subtype: 'success', is_error: false, session_id: 'sess_cont_1', usage: { input_tokens: 2, output_tokens: 93, cache_read_input_tokens: 539308, cache_creation_input_tokens: 492 } },
    ];
    async function* gen() {
      // 消费首帧用户 prompt，让 sdk-host-query 真正跑完 beforeModel()
      if (typeof req.prompt !== 'string') {
        const it = req.prompt[Symbol.asyncIterator]();
        await it.next();
      }
      for (const e of evs) yield e;
    }
    return Object.assign(gen(), {
      close: () => undefined,
      accountInfo: async () => ({ apiProvider: 'firstParty', subscriptionType: 'max', tokenSource: 'claude.ai' }),
      usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: async () => ({ subscription_type: 'max', rate_limits_available: true, rate_limits: { extra_usage: { is_enabled: false } } }),
      applyFlagSettings: async () => undefined,
    });
  }) as never;

  const supervisor = new TurnSupervisor({
    db, config, messages, events, identity, capabilities: new CapabilityMatrix(config),
    runnerSelection: { status: 'ok', runner: new ClaudeSdkRunner(fakeQueryFactory) },
    reasoning: new ReasoningService(db, events), usage, alerts,
    routing: new RoutingService(db, events, messages), windows: new WindowManager(db, identity, config),
    logger: new Logger(null), tools, reviews: new RotationReviewService(db),
    checkpoint: new HoldCheckpointService(db), trajectory: new WindowTrajectoryService(db),
  });

  try {
    const sub = messages.submitUserMessageWithTurn({ conversationId: 'primary', content: '测试自动续答用量归属', clientMessageId: 'sdk-cont-1' });
    supervisor.enqueue(sub.turnId);
    await supervisor.waitIdle();

    const prqs = db.prepare('SELECT id, generation_id, payload_format FROM provider_requests WHERE turn_id=? ORDER BY created_at, rowid').all(sub.turnId) as Array<{ id: string; generation_id: string; payload_format: string }>;
    const rse = db.prepare('SELECT * FROM runtime_stream_events WHERE turn_id=?').all(sub.turnId);
    assert.equal(prqs.length, 2, `自动续答必须归属独立 provider_requests 行; rse=${JSON.stringify(rse)}`);
    assert.deepEqual(prqs.map((r) => r.generation_id), ['msg_empty_1', 'msg_cont_2']);
    assert.notEqual(prqs[0]!.id, prqs[1]!.id);

    const obs = db.prepare("SELECT request_id, output_tokens, cache_creation_input_tokens FROM usage_observations WHERE turn_id=? AND scope='request' ORDER BY observed_at, rowid").all(sub.turnId) as Array<{ request_id: string; output_tokens: number; cache_creation_input_tokens: number }>;
    assert.equal(obs.length, 2);
    assert.deepEqual(obs.map((r) => r.output_tokens), [2, 91]);
    assert.deepEqual(obs.map((r) => r.cache_creation_input_tokens), [232, 260]);

    const summary = usage.summaryForTurn(sub.turnId);
    assert.equal(summary.totals.output_tokens, 93, '两次真实请求用量无漏算、无双计');
    const inconsistentAlerts = db.prepare("SELECT COUNT(*) n FROM system_alerts WHERE code='USAGE_INCONSISTENT'").get() as { n: number };
    assert.equal(inconsistentAlerts.n, 0, '合法自动续答不得误报 USAGE_INCONSISTENT');

    // 验证矛盾检测仍在：向同一 request_id 写入冲突 complete 值仍触发 USAGE_INCONSISTENT
    const attemptId = (db.prepare('SELECT id FROM attempts WHERE turn_id=?').get(sub.turnId) as { id: string }).id;
    usage.record({
      turnId: sub.turnId, attemptId, scope: 'request', requestId: prqs[0]!.id, model: 'claude-sonnet-4-5',
      source: 'sdk_stream', completeness: 'complete',
      usage: { input_tokens: 1, output_tokens: 999 },
    });
    const afterConflict = db.prepare("SELECT COUNT(*) n FROM system_alerts WHERE code='USAGE_INCONSISTENT'").get() as { n: number };
    assert.equal(afterConflict.n, 1, '同一 request_id 真正冲突时仍必须保留 USAGE_INCONSISTENT 告警');
  } finally {
    await supervisor.stopAll();
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// 第三轮联合复审（2026-11-29）定向反例回归（estómago 仓：C04/C05/C07/C11/C13/C14）。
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
import { handleRequest } from '../../apps/host/src/server/http.ts';
import { CallEnvironmentStore, parseEnvironmentObservation } from '../../apps/host/src/modules/voice/call-environment.ts';
import { endCallConfirmed } from '../../apps/host/src/modules/voice/call-service.ts';
import { projectRevisionBlocks } from '../../apps/host/src/media/model-input.ts';
import { OnsetDetector } from '../../apps/web/react/src/call-vad.ts';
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
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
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

function buildVoiceHostHarness(opts: {
  fetchVoiceAssetAudio: (id: string) => Promise<{ bytes: Uint8Array; mime: string; durationMs: number | null }>;
  onModelPrompt?: (userContent: string) => void;
}) {
  const root = tempRoot('r3-c04-c14-');
  writeApprovedIdentity(root);
  const paths = buildPaths(root);
  const config = buildConfig({
    ...readyRuntimePatch(),
    runtime: { ...readyRuntimePatch().runtime, provider: 'deepseek' },
    deepseek: { model: 'deepseek-chat' },
  });
  const db = openDatabase(path.join(root, 'data'));
  migrate(db, sha256Hex);
  const events = new EventService(db);
  const messages = new MessageService(db);
  messages.ensureConversation('primary');
  const media = new MediaService(db, paths.mediaDir, config);
  const identity = new IdentityService(config, paths);
  const { tools } = assembleTestTools({
    db, mariposa: null, reviews: new RotationReviewService(db),
    checkpoint: new HoldCheckpointService(db), messages,
  });

  let reqIdx = 0;
  const transport: OrTransport = async (p) => {
    reqIdx += 1;
    opts.onModelPrompt?.(JSON.stringify(p.messages.at(-1)));
    const sseBody =
      sse({ id: `ds-r3-${reqIdx}`, choices: [{ delta: { content: `收到第${reqIdx}句。` } }] }) +
      sse({ id: `ds-r3-${reqIdx}`, choices: [{ finish_reason: 'stop', delta: {} }], usage: { prompt_tokens: 20, completion_tokens: 5 } }) +
      DONE;
    return { status: 200, body: frameStream(sseBody), headers: new Map() };
  };
  const supervisor = new TurnSupervisor({
    db, config, messages, events, identity, capabilities: new CapabilityMatrix(config),
    runnerSelection: { status: 'ok', runner: new DeepSeekRunner({ retryMax: 0 }, transport) },
    reasoning: new ReasoningService(db, events), usage: new UsageCollector(db),
    routing: new RoutingService(db, events, messages), windows: new WindowManager(db, identity, config),
    logger: new Logger(null), tools, reviews: new RotationReviewService(db),
    checkpoint: new HoldCheckpointService(db), trajectory: new WindowTrajectoryService(db),
    alerts: new SystemAlertService(db), media, oidoHearing: true,
  });

  const deps = {
    config, db, events, messages, supervisor, paths, media,
    sirenCall: { fetchVoiceAssetAudio: opts.fetchVoiceAssetAudio },
    logger: new Logger(null),
    auth: { isAuthorized: () => false, verifyToken: () => false, originAllowed: () => true },
  } as never;

  const postStream = (body: unknown) => {
    const res = new NdjsonRes();
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
      headers: { 'content-type': 'application/x-ndjson', authorization: 'Bearer test-r3-tok' },
      method: 'POST', url: '/v1/chat/stream',
    });
    void handleRequest(req as never, res as never, deps);
    return new Promise<Array<Record<string, unknown>>>((resolve) => {
      res.once('finish', () => { res.flushTail(); resolve(res.lines.map((l) => JSON.parse(l) as Record<string, unknown>)); });
    });
  };

  return { root, db, supervisor, postStream };
}

test('C04：延迟 E 的 fetchVoiceAssetAudio(A) 时，B 并行取音但落库 sequence 与模型输入严格保持 A → B', async () => {
  const wav = makeWav(1000, 16000);
  const fetchStarted: string[] = [];
  const modelInputs: string[] = [];
  const h = buildVoiceHostHarness({
    fetchVoiceAssetAudio: async (id) => {
      fetchStarted.push(id);
      if (id === 'va_A') {
        await new Promise((r) => setTimeout(r, 250));
      }
      return { bytes: wav, mime: 'audio/wav', durationMs: 1000 };
    },
    onModelPrompt: (content) => modelInputs.push(content),
  });

  const oldTok = process.env.ESTOMAGO_VOICE_INGRESS_TOKEN;
  process.env.ESTOMAGO_VOICE_INGRESS_TOKEN = 'test-r3-tok';
  try {
    const pA = h.postStream({
      conversation_id: 'primary', call_id: 'call-c04', turn_id: 'turn-A', modality: 'voice_call',
      text: '第一句A', audio_ref: 'siren:va_A',
    });
    // 让 A 完成同步接纳并进入 fetchVoiceAssetAudio
    await new Promise((r) => setTimeout(r, 20));
    const pB = h.postStream({
      conversation_id: 'primary', call_id: 'call-c04', turn_id: 'turn-B', modality: 'voice_call',
      text: '第二句B', audio_ref: 'siren:va_B',
    });
    await Promise.all([pA, pB]);

    // 两路原声按 A、B 启动并行取回
    assert.deepEqual(fetchStarted, ['va_A', 'va_B']);
    // 数据库用户消息 sequence 严格为 A 先、B 后
    const userRows = h.db.prepare(
      `SELECT m.sequence, m.client_message_id, vt.derived_text
       FROM messages m
       LEFT JOIN message_attachments ma ON ma.message_id = m.id AND ma.revision = m.current_revision
       LEFT JOIN voice_transcripts vt ON vt.asset_id = ma.asset_id
       WHERE m.client_message_id LIKE 'voice:call-c04:%'
       ORDER BY m.sequence ASC`
    ).all() as Array<{ sequence: number; client_message_id: string; derived_text: string }>;
    assert.deepEqual(userRows.map((r) => r.derived_text), ['第一句A', '第二句B']);
    assert.ok(userRows[0]!.sequence < userRows[1]!.sequence);

    // 模型实际输入顺序严格为 A 先、B 后
    assert.equal(modelInputs.length, 2);
    assert.ok(modelInputs[0]!.includes('第一句A'), modelInputs[0]);
    assert.ok(modelInputs[1]!.includes('第二句B'), modelInputs[1]);
  } finally {
    if (oldTok === undefined) delete process.env.ESTOMAGO_VOICE_INGRESS_TOKEN; else process.env.ESTOMAGO_VOICE_INGRESS_TOKEN = oldTok;
    await h.supervisor.stopAll();
    h.db.close();
    fs.rmSync(h.root, { recursive: true, force: true });
  }
});

test('C07：通话降级原因按实情渲染（不臆测超时），正常通话轮不再重复原声/深听尾注', () => {
  const baseAtt = (derived_source: string) => [{
    asset_id: 'ast_1', presentation: 'voice', caption: null, derived_text: '测试一句', derived_source,
  }];
  const durs = new Map<string, number | null>([['ast_1', 1200]]);

  // 正常通话轮（compactCallVoice=true）：无重复原声/深听尾注
  const normal = projectRevisionBlocks('', baseAtt('siren:call'), {
    isCurrentInput: true, hearing: { available: true }, voiceDurations: durs, voiceRefUnique: true, compactCallVoice: true,
  });
  const normalText = normal.blocks.map((b) => (b.type === 'text' ? b.text : '')).join('\n');
  assert.ok(normalText.includes('1200ms'));
  assert.ok(!normalText.includes('须用 oido_analyze 查询'));

  // 断线降级：明确说明终稿前断开，不臆测超时
  const disc = projectRevisionBlocks('', baseAtt('siren:call:degraded:stream_closed_without_final'), {
    isCurrentInput: true, hearing: { available: true }, voiceDurations: durs, voiceRefUnique: false, compactCallVoice: true,
  });
  const discText = disc.blocks.map((b) => (b.type === 'text' ? b.text : '')).join('\n');
  assert.ok(discText.includes('终稿前断开'));
  assert.ok(!discText.includes('等待终稿超时'));
  assert.ok(discText.includes('est:ast_1'));

  // 未标明原因的降级：中性「未获完整终稿」，不臆测超时
  const generic = projectRevisionBlocks('', baseAtt('siren:call:degraded'), {
    isCurrentInput: true, hearing: { available: true }, voiceDurations: durs, voiceRefUnique: true, compactCallVoice: true,
  });
  const genericText = generic.blocks.map((b) => (b.type === 'text' ? b.text : '')).join('\n');
  assert.ok(genericText.includes('未获完整终稿'));
  assert.ok(!genericText.includes('等待终稿超时'));
});

test('C11（前端 VAD）：input_committed 晚到 350ms 时，期间已说完的 240ms 短句（3840 采样）保留真实起点用于立即接续', () => {
  const vad = new OnsetDetector({ confirmMs: 200, shortBurstMs: 80, unvoicedAfterMs: 300, threshold: 0.012 }, 16000);
  let pos = 0;
  // 第一句：300ms 有声 + 360ms 静音 → 产生 onset 与 unvoiced
  for (let i = 0; i < 15; i++) { vad.push(0.1, pos, 320); pos += 320; }
  let sawUnvoiced = false;
  for (let i = 0; i < 18; i++) {
    const evs = vad.push(0.001, pos, 320);
    if (evs.some((e) => e.type === 'unvoiced')) sawUnvoiced = true;
    pos += 320;
  }
  assert.equal(sawUnvoiced, true);

  // 回执尚未到达：240ms 短句（12 帧 = 3,840 采样）+ 80ms 静音（4 帧）
  const onset2 = pos;
  for (let i = 0; i < 12; i++) { vad.push(0.1, pos, 320); pos += 320; }
  for (let i = 0; i < 4; i++) { vad.push(0.001, pos, 320); pos += 320; }

  // 此时才收到前句 input_committed → consumeCommitCarryover 必须返回第二句真实起点
  const carryover = vad.consumeCommitCarryover(pos);
  assert.ok(carryover !== null);
  assert.equal(carryover.onsetPos, onset2);
  assert.equal(carryover.endedPos, null); // 仅静音 80ms，仍待后续静音凑齐 300ms
});

test('同一句停顿后续说已在服务端提交区间内，收到回执不会再抢占一个空回合', () => {
  const vad = new OnsetDetector({ confirmMs: 200, shortBurstMs: 80, unvoicedAfterMs: 300, threshold: 0.012 }, 16000);
  let pos = 0;
  for (const [frames, level] of [[18, 0.2], [25, 0], [12, 0.2], [160, 0]]) {
    for (let i = 0; i < frames; i++, pos += 320) vad.push(level, pos, 320);
  }
  assert.equal(vad.consumeCommitCarryover(pos, pos - 320), null);
});

test('C13（宿主投影）：窗口 B 沿用窗口 A 的短事件时，模型提示引用 A 的 analysis_id 并保留播放污染说明', () => {
  const store = new CallEnvironmentStore();
  const future = new Date(Date.now() + 60_000).toISOString();
  const obsB = parseEnvironmentObservation({
    observation_id: 'env_ana_B',
    analysis_id: 'ana_B',
    capture_id: 'cap1',
    version: 2,
    window: { from: new Date(Date.now() - 2000).toISOString(), to: new Date().toISOString() },
    events: [
      {
        class: 'door_knock',
        at: new Date(Date.now() - 3500).toISOString(),
        duration: 'short',
        uncertainty: 'low',
        analysis_id: 'ana_A',
        capture_id: 'cap1',
        possibly_contaminated: true,
        contamination_ratio: 0.75,
        expires_at: future,
      },
    ],
    coverage: { analyzed_s: 2, gaps: [] },
    possibly_contaminated: false,
    contamination_ratio: 0,
    expires_at: future,
  });
  assert.ok(obsB !== null);
  store.record('call-c13', obsB);
  const note = store.snapshotNote('call-c13');
  assert.ok(note !== null);
  assert.ok(note.includes('ana_A'), note);
  assert.ok(note.includes('可能受自身播放声音污染'), note);
});

test('C14：三通独立电话经 voice-stream 完成并走 endCallConfirmed 后，宿主首轮规则键全部回收归零', async () => {
  const wav = makeWav(500, 16000);
  const prompts: string[] = [];
  const h = buildVoiceHostHarness({
    fetchVoiceAssetAudio: async () => ({ bytes: wav, mime: 'audio/wav', durationMs: 500 }),
    onModelPrompt: (p) => prompts.push(p),
  });
  const ruleKeys = (h.supervisor as unknown as { callRuleDelivered: Set<string> }).callRuleDelivered;
  const oldTok = process.env.ESTOMAGO_VOICE_INGRESS_TOKEN;
  process.env.ESTOMAGO_VOICE_INGRESS_TOKEN = 'test-r3-tok';
  try {
    for (let i = 1; i <= 3; i++) {
      const cid = `call-c14-${i}`;
      await h.postStream({
        conversation_id: 'primary', call_id: cid, turn_id: `t-${i}-1`, modality: 'voice_call',
        text: `第${i}通第一句`, audio_ref: `siren:va_${i}_1`,
      });
      assert.equal(ruleKeys.size, 1, `第 ${i} 通进行中应持有 1 个规则键`);
      // 同通第二轮不重复完整规则
      await h.postStream({
        conversation_id: 'primary', call_id: cid, turn_id: `t-${i}-2`, modality: 'voice_call',
        text: `第${i}通第二句`, audio_ref: `siren:va_${i}_2`,
      });
      assert.equal(ruleKeys.size, 1);
      endCallConfirmed(h.db, cid);
      assert.equal(ruleKeys.size, 0, `第 ${i} 通结束后首轮规则键必须释放归零`);
    }
    // 核实每通首轮发完整规则、次轮用短标记
    assert.ok(prompts[0]!.includes('通话回复无需另外发送语音条'));
    assert.ok(!prompts[1]!.includes('通话回复无需另外发送语音条'));
    assert.ok(prompts[2]!.includes('通话回复无需另外发送语音条'));
    assert.ok(!prompts[3]!.includes('通话回复无需另外发送语音条'));
    assert.ok(prompts[4]!.includes('通话回复无需另外发送语音条'));
  } finally {
    if (oldTok === undefined) delete process.env.ESTOMAGO_VOICE_INGRESS_TOKEN; else process.env.ESTOMAGO_VOICE_INGRESS_TOKEN = oldTok;
    await h.supervisor.stopAll();
    h.db.close();
    fs.rmSync(h.root, { recursive: true, force: true });
  }
});

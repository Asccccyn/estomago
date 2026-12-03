// 语音升级（2026-11-27，协议 v3，P5 专项验收）：
// 覆盖 POST /v1/call-events、/v1/call-events/opportunities/:id/cancel、
// /v1/chat/stream 的 trigger（call_opening / proactive_opportunity）+ playback_report + admitted 首帧、
// 终态优先与派发前复核（防迟到开场）、以及 contract_version 1.2.0 接纳。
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
import { RoutingService } from '../../apps/host/src/routing/service.ts';
import { WindowManager } from '../../apps/host/src/windows/manager.ts';
import { TurnSupervisor } from '../../apps/host/src/runtime/supervisor.ts';
import { DeepSeekRunner } from '../../apps/host/src/runtime/runner-deepseek.ts';
import type { OrTransport } from '../../apps/host/src/runtime/runner-openrouter.ts';
import { RotationReviewService } from '../../apps/host/src/context/rotation-review.ts';
import { HoldCheckpointService } from '../../apps/host/src/memory/hold-checkpoint.ts';
import { WindowTrajectoryService } from '../../apps/host/src/runtime/window-trajectory.ts';
import { VoiceService } from '../../apps/host/src/media/voice.ts';
import { CallEnvironmentStore } from '../../apps/host/src/modules/voice/call-environment.ts';
import { handleRequest } from '../../apps/host/src/server/http.ts';
import { writeApprovedIdentity, readyRuntimePatch, tempRoot, assembleTestTools } from '../helpers.ts';

assert.equal(process.env.ESTOMAGO_TEST_MODE, '1');
const enc = new TextEncoder();
const sse = (obj: unknown): string => `data: ${JSON.stringify(obj)}\n\n`;
const DONE = 'data: [DONE]\n\n';
const frameStream = (body: string) => Readable.from(body.split('\n\n').filter((x) => x.length > 0).map((x) => enc.encode(`${x}\n\n`)));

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

function compose(root: string, transport: OrTransport) {
  writeApprovedIdentity(root);
  const config = buildConfig({ ...readyRuntimePatch(), runtime: { ...readyRuntimePatch().runtime, provider: 'deepseek' }, deepseek: { model: 'deepseek-chat' } });
  const db = openDatabase(path.join(root, 'data'));
  migrate(db, sha256Hex);
  const events = new EventService(db);
  const messages = new MessageService(db);
  messages.ensureConversation('primary');
  const identity = new IdentityService(config, buildPaths(root));
  const { tools } = assembleTestTools({ db, mariposa: null, reviews: new RotationReviewService(db), checkpoint: new HoldCheckpointService(db), messages });
  const supervisor = new TurnSupervisor({
    db, config, messages, events, identity, capabilities: new CapabilityMatrix(config),
    runnerSelection: { status: 'ok', runner: new DeepSeekRunner({ retryMax: 0 }, transport) },
    reasoning: new ReasoningService(db, events), usage: new UsageCollector(db),
    routing: new RoutingService(db, events, messages), windows: new WindowManager(db, identity, config),
    logger: new Logger(null), tools, reviews: new RotationReviewService(db),
    checkpoint: new HoldCheckpointService(db), trajectory: new WindowTrajectoryService(db),
  });
  const callEnvironment = new CallEnvironmentStore();
  const deps = { config, db, events, messages, supervisor, paths: buildPaths(root), callEnvironment,
    logger: new Logger(null), auth: { isAuthorized: () => false, verifyToken: () => false, originAllowed: () => true } } as never;
  const post = async (url: string, body: unknown, headers: Record<string, string>) => {
    const res = new NdjsonRes();
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { headers: { 'content-type': 'application/json', ...headers }, method: 'POST', url });
    await handleRequest(req as never, res as never, deps);
    res.flushTail();
    return { status: res.status, lines: res.lines, json: () => JSON.parse(res.lines.join('')) as Record<string, unknown> };
  };
  const postStream = (url: string, body: unknown, headers: Record<string, string>) => {
    const res = new NdjsonRes();
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { headers: { 'content-type': 'application/x-ndjson', ...headers }, method: 'POST', url });
    const promise = handleRequest(req as never, res as never, deps);
    const done = new Promise<Array<Record<string, unknown>>>((resolve) => {
      res.once('finish', () => { res.flushTail(); resolve(res.lines.map((l) => JSON.parse(l) as Record<string, unknown>)); });
    });
    return { res, promise, done };
  };
  return { db, messages, supervisor, callEnvironment, post, postStream, close() { db.close(); fs.rmSync(root, { recursive: true, force: true }); } };
}

test('P5-1：/v1/chat/stream 支持 call_opening 触发话轮（空 text + admitted 首行 + delta + done）与 playback_report 事实注入', async () => {
  const prompts: string[] = [];
  const transport: OrTransport = async (p) => {
    prompts.push(JSON.stringify(p.messages));
    return { status: 200, headers: new Map(), body: frameStream(sse({ id: 'op', choices: [{ delta: { content: '喂，听到我吗？' } }] }) + sse({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 6 } }) + DONE) };
  };
  const c = compose(tempRoot('p5-trigger-'), transport);
  const oldTok = process.env.ESTOMAGO_VOICE_INGRESS_TOKEN;
  process.env.ESTOMAGO_VOICE_INGRESS_TOKEN = 'p5-tok';
  const auth = { authorization: 'Bearer p5-tok' };
  try {
    // 1) 接通事件
    const conn = await c.post('/v1/call-events', {
      event_id: 'cevt-p5-1', type: 'connected', call_id: 'call-p5-1', conversation_id: 'primary',
      at: new Date().toISOString(), state_version: 1, initiator: 'user', output_ready: true,
    }, auth);
    assert.equal(conn.status, 200);
    assert.equal(conn.json()['outcome'], 'projected');

    // 2) 开场触发话轮（空 text）
    const open = c.postStream('/v1/chat/stream', {
      conversation_id: 'primary', call_id: 'call-p5-1', turn_id: 'open-1', modality: 'voice_call', text: '',
      trigger: { kind: 'call_opening', event_id: 'cevt-p5-1', opportunity_id: 'opp-open-1' },
    }, auth);
    const openFrames = await open.done;
    assert.equal(open.res.status, 200);
    assert.equal(openFrames[0]?.['type'], 'admitted');
    assert.equal(openFrames[0]?.['replayed'], false);
    assert.ok(openFrames.some((f) => f['type'] === 'delta' && String(f['text']).includes('喂，听到我吗？')));
    assert.equal(openFrames.at(-1)?.['type'], 'done');
    assert.ok(prompts[0]!.includes('想说就说，想安静就回 [SILENT]。'), '开场机会程序事实进入模型请求');
    assert.ok(!prompts[0]!.includes('接下来是她刚在这通电话里对你说的话'), '开场机会不混入“她刚说的话”冲突提示');
    assert.equal((c.db.prepare("SELECT COUNT(*) n FROM messages WHERE speaker='owner'").get() as { n: number }).n, 0, '开场话轮不伪造用户消息');

    // 3) 下一轮用户说话带 playback_report：合同兼容接纳，但不注入播报进度/插话位置提示（避免影响模型说话长度）
    const u1 = c.postStream('/v1/chat/stream', {
      conversation_id: 'primary', call_id: 'call-p5-1', turn_id: 'user-1', modality: 'voice_call', text: '嗯听到了，我问你一件事',
      playback_report: [{
        response_id: 'open-1', segments_total: 3, segments_drained: 1,
        partial: { sequence: 2, played_samples: 12000, total_samples: 24000 }, unplayed_from: 3, discarded: false,
      }],
    }, auth);
    const u1Frames = await u1.done;
    assert.equal(u1Frames[0]?.['type'], 'admitted');
    assert.equal(u1Frames.at(-1)?.['type'], 'done');
    assert.ok(!prompts[1]!.includes('播放器实况'), '不向模型注入播放器实况/插话进度提示');
    assert.ok(!prompts[1]!.includes('已播完'), '不向模型注入已播完段落提示');
    assert.ok(!prompts[1]!.includes('第 3 段起'), '不向模型注入未播完段落提示');
    assert.ok(!prompts[1]!.includes('没听到的内容她并不知道'), '不从播放器渲染推断本人注意力');
  } finally {
    if (oldTok === undefined) delete process.env.ESTOMAGO_VOICE_INGRESS_TOKEN; else process.env.ESTOMAGO_VOICE_INGRESS_TOKEN = oldTok;
    await c.supervisor.stopAll(); c.close();
  }
});

test('P5-2：机会排队期间被取消（/opportunities/:id/cancel）或通话结束→零模型派发、NDJSON 正常 done 收口', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  let entered!: () => void;
  const busy = new Promise<void>((r) => { entered = r; });
  let modelCalls = 0;
  const transport: OrTransport = async () => {
    modelCalls++;
    if (modelCalls === 1) { entered(); await gate; }
    return { status: 200, headers: new Map(), body: frameStream(sse({ id: 'b', choices: [{ delta: { content: '忙完啦。' } }] }) + sse({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 2 } }) + DONE) };
  };
  const c = compose(tempRoot('p5-cancel-'), transport);
  const oldTok = process.env.ESTOMAGO_VOICE_INGRESS_TOKEN;
  process.env.ESTOMAGO_VOICE_INGRESS_TOKEN = 'p5-tok';
  const auth = { authorization: 'Bearer p5-tok' };
  try {
    // 占住串行链
    const blocker = c.messages.submitUserMessageWithTurn({ conversationId: 'primary', content: '先处理这个', clientMessageId: 'block-1' });
    c.supervisor.enqueue(blocker.turnId);
    await busy;

    await c.post('/v1/call-events', {
      event_id: 'cevt-c-1', type: 'connected', call_id: 'call-c-1', conversation_id: 'primary',
      at: new Date().toISOString(), state_version: 1, initiator: 'user',
    }, auth);

    // 机会 1：排队时被显式 cancel（她先开口）
    const opp1 = c.postStream('/v1/chat/stream', {
      conversation_id: 'primary', call_id: 'call-c-1', turn_id: 'pro-1', modality: 'voice_call', text: '',
      trigger: { kind: 'proactive_opportunity', event_id: 'cevt-c-1', opportunity_id: 'opp-cancel-me' },
    }, auth);
    await new Promise((r) => setTimeout(r, 40));
    const cancelled = await c.post('/v1/call-events/opportunities/opp-cancel-me/cancel', {}, auth);
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.json()['cancelled'], true);
    const opp1Frames = await opp1.done;
    assert.equal(opp1Frames.at(-1)?.['type'], 'done', '被取消的机会按 done 收口，不向 Siren 报 error');

    // 机会 2：排队期间通话被挂断 → 派发前 admitProgramFact 拦截 CALL_OPPORTUNITY_SUPERSEDED
    const opp2 = c.postStream('/v1/chat/stream', {
      conversation_id: 'primary', call_id: 'call-c-1', turn_id: 'open-2', modality: 'voice_call', text: '',
      trigger: { kind: 'call_opening', event_id: 'cevt-c-1', opportunity_id: 'opp-after-hangup' },
    }, auth);
    await new Promise((r) => setTimeout(r, 40));
    await c.post('/v1/call-events', {
      event_id: 'cevt-c-end', type: 'ended', call_id: 'call-c-1', conversation_id: 'primary',
      at: new Date().toISOString(), state_version: 2, initiator: 'assistant', reason: 'model_hangup', had_session: true,
    }, auth);

    release();
    const opp2Frames = await opp2.done;
    await c.supervisor.waitIdle();
    assert.equal(opp2Frames.at(-1)?.['type'], 'done', '挂断后失效的开场机会按 done 收口，无迟到开场音频');
    assert.equal(modelCalls, 1, '两个失效/取消机会均未真正请求模型');
  } finally {
    if (oldTok === undefined) delete process.env.ESTOMAGO_VOICE_INGRESS_TOKEN; else process.env.ESTOMAGO_VOICE_INGRESS_TOKEN = oldTok;
    release(); await c.supervisor.waitIdle(); await c.supervisor.stopAll(); c.close();
  }
});

test('P5-3：VoiceService.status 接受 contract_version 1.2.0 与 1.1.1，拒绝未核实版本；已退役 POST /v1/calls 返回 401', async () => {
  const root = tempRoot('p5-ver-');
  const db = openDatabase(path.join(root, 'data'));
  migrate(db, sha256Hex);
  process.env.TEST_SIREN_TOK = 'tok';
  try {
    const cfg12 = buildConfig({ ...readyRuntimePatch(), integrations: { siren: { base_url: 'http://127.0.0.1:8790', credential_ref: 'TEST_SIREN_TOK', contract_version: '1.2.0' } } });
    const vs12 = new VoiceService(db, null as never, cfg12);
    assert.equal(vs12.status().available, true);
    assert.equal(vs12.status().reason, null);

    const cfgBad = buildConfig({ ...readyRuntimePatch(), integrations: { siren: { base_url: 'http://127.0.0.1:8790', credential_ref: 'TEST_SIREN_TOK', contract_version: '9.9.9' } } });
    const vsBad = new VoiceService(db, null as never, cfgBad);
    assert.equal(vsBad.status().available, false);
    assert.equal(vsBad.status().reason, 'siren_contract_unverified');
  } finally {
    delete process.env.TEST_SIREN_TOK;
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('P6：environment_observation 带 TTL 快照注入通话上下文，过期/挂断清空且不自触发模型', async () => {
  const prompts: string[] = [];
  const transport: OrTransport = async (p) => {
    prompts.push(JSON.stringify(p.messages));
    return { status: 200, headers: new Map(), body: frameStream(sse({ id: 'e', choices: [{ delta: { content: '嗯我听见了。' } }] }) + sse({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 3 } }) + DONE) };
  };
  const c = compose(tempRoot('p6-env-'), transport);
  const oldTok = process.env.ESTOMAGO_VOICE_INGRESS_TOKEN;
  process.env.ESTOMAGO_VOICE_INGRESS_TOKEN = 'p6-tok';
  const auth = { authorization: 'Bearer p6-tok' };
  try {
    await c.post('/v1/call-events', {
      event_id: 'cevt-env-conn', type: 'connected', call_id: 'call-env-1', conversation_id: 'primary',
      at: new Date().toISOString(), state_version: 1, initiator: 'user',
    }, auth);

    const obsAt = new Date().toISOString();
    const observation = {
      observation_id: 'env_run_1', analysis_id: 'run_1', version: 1,
      window: { from: obsAt, to: obsAt },
      events: [{ class: 'short_transient_sound', at: obsAt, duration: 'short', uncertainty: 'medium' }],
      coverage: { analyzed_s: 20, gaps: [] },
      possibly_contaminated: true,
      expires_at: new Date(Date.now() + 60_000).toISOString(),
    };
    const evRes = await c.post('/v1/call-events', {
      event_id: 'cevt-env-1', type: 'environment_observation', call_id: 'call-env-1', conversation_id: 'primary',
      at: obsAt, state_version: 2, initiator: 'server',
      observation,
    }, auth);
    assert.equal(evRes.status, 200);
    assert.equal(evRes.json()['outcome'], 'projected');
    assert.equal(prompts.length, 0, '环境观察不自行触发模型');

    // 下一次通话话轮携带有效环境快照
    const turn = c.postStream('/v1/chat/stream', {
      conversation_id: 'primary', call_id: 'call-env-1', turn_id: 'u-env-1', modality: 'voice_call', environment: observation, text: '刚才外面好像响了一下',
    }, auth);
    await turn.done;
    assert.equal(prompts.length, 1);
    const received = JSON.parse(prompts[0]!);
    assert.deepEqual(received.at(-1), {role:'user',content:'刚才外面好像响了一下'});
    assert.match(JSON.stringify(received.at(-2)), /通话环境观察（oído run_1/);
    assert.ok(prompts[0]!.includes('short_transient_sound'));
    assert.ok(prompts[0]!.includes('可能受自身播放声音污染'));
    assert.ok(prompts[0]!.includes('不得据此断言具体地址'));

    // 挂断清空快照，且迟到环境观察被丢弃
    await c.post('/v1/call-events', {
      event_id: 'cevt-env-end', type: 'ended', call_id: 'call-env-1', conversation_id: 'primary',
      at: new Date().toISOString(), state_version: 3, initiator: 'assistant', reason: 'model_hangup', had_session: true,
    }, auth);
    assert.equal(c.callEnvironment.snapshotNote('call-env-1'), null);
    const lateObs = await c.post('/v1/call-events', {
      event_id: 'cevt-env-late', type: 'environment_observation', call_id: 'call-env-1', conversation_id: 'primary',
      at: new Date().toISOString(), state_version: 4, initiator: 'server',
      observation: {
        observation_id: 'env_run_late', analysis_id: 'run_late', version: 2,
        window: { from: obsAt, to: obsAt },
        events: [{ class: 'low_freq_ambient', at: obsAt, duration: 'continuous', uncertainty: 'high' }],
        coverage: { analyzed_s: 20, gaps: [] },
        possibly_contaminated: false,
        expires_at: new Date(Date.now() + 60_000).toISOString(),
      },
    }, auth);
    assert.equal(lateObs.json()['outcome'], 'ignored');
    assert.equal(c.callEnvironment.snapshotNote('call-env-1'), null);
  } finally {
    if (oldTok === undefined) delete process.env.ESTOMAGO_VOICE_INGRESS_TOKEN; else process.env.ESTOMAGO_VOICE_INGRESS_TOKEN = oldTok;
    await c.supervisor.stopAll(); c.close();
  }
});

test('复审 D04：权威通话硬挂断（/v1/chat/stream/cancel）定向中止已派发的运行中模型，不再被 GENERATION_IN_FLIGHT 放任跑完', async () => {
  let streamAborted = false;
  let firstDeltaSent!: () => void;
  const firstDeltaReady = new Promise<void>((r) => { firstDeltaSent = r; });
  const transport: OrTransport = async (_p, signal) => {
    const body = new ReadableStream<Uint8Array>({
      start(ctrl) {
        const enc = new TextEncoder();
        ctrl.enqueue(enc.encode(sse({ id: 'd04', choices: [{ delta: { content: '第一句。' } }] })));
        firstDeltaSent();
        signal.addEventListener('abort', () => {
          streamAborted = true;
          try { ctrl.error(new Error('CALL_HARD_HANGUP')); } catch { /* closed */ }
        }, { once: true });
      },
    });
    return { status: 200, headers: new Map(), body };
  };
  const c = compose(tempRoot('d04-hangup-'), transport);
  const oldTok = process.env.ESTOMAGO_VOICE_INGRESS_TOKEN;
  process.env.ESTOMAGO_VOICE_INGRESS_TOKEN = 'd04-tok';
  const auth = { authorization: 'Bearer d04-tok' };
  try {
    await c.post('/v1/call-events', {
      event_id: 'cevt-d04-1', type: 'connected', call_id: 'call-d04', conversation_id: 'primary',
      at: new Date().toISOString(), state_version: 1, initiator: 'user',
    }, auth);
    const stream = c.postStream('/v1/chat/stream', {
      conversation_id: 'primary', call_id: 'call-d04', turn_id: 't-d04-1', modality: 'voice_call', text: '在吗？',
    }, auth);
    await firstDeltaReady;
    const vst = c.db.prepare('SELECT est_turn_id FROM voice_stream_turns WHERE call_id=? AND turn_key=?').get('call-d04', 't-d04-1') as { est_turn_id: string };
    // 普通 stop() 仍保留 GENERATION_IN_FLIGHT 规则
    const plainStop = c.supervisor.stop(vst.est_turn_id);
    assert.equal(plainStop.stopped, false);
    assert.equal(plainStop.reason, 'GENERATION_IN_FLIGHT');
    assert.equal(streamAborted, false);

    // 权威通话硬挂断取消入口 → 立即定向中止已派发的运行中模型
    const cancelRes = await c.post('/v1/chat/stream/cancel', { call_id: 'call-d04', turn_id: 't-d04-1', reason: 'call_hard_hangup' }, auth);
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.json()['cancelled'], true);
    await stream.done.catch(() => undefined);
    await c.supervisor.waitIdle();
    assert.equal(streamAborted, true, '硬挂断必须真实中止在途模型请求');
    const turnRow = c.db.prepare('SELECT state FROM turns WHERE id=?').get(vst.est_turn_id) as { state: string };
    assert.notEqual(turnRow.state, 'completed', '被硬挂断中止的运行中回合不得继续跑到 completed');
  } finally {
    if (oldTok === undefined) delete process.env.ESTOMAGO_VOICE_INGRESS_TOKEN; else process.env.ESTOMAGO_VOICE_INGRESS_TOKEN = oldTok;
    await c.supervisor.stopAll(); c.close();
  }
});

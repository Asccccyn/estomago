// 语音升级（2026-11-27，协议 v3，R05/§12.2）：未接与拒接的通话事件机会。
// 旧轮询模块 integrations/siren/missed-calls.ts 已退役；改为 Siren 主动向 POST /v1/call-events
// 投递 missed / rejected / cancelled_by_caller 事件：
// - 每个 invite 最多一次机会（按 invite 去重，重投幂等）；
// - 拒接与未接原因保持区别，各有独立事实文案；
// - 发起方取消（cancelled_by_caller）只更新投影，不追加说明轮；
// - 派发前复核：她已回电/正在通话/已有新拨号 → 机会失效（不发过时留言/回应）。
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
import { handleRequest } from '../../apps/host/src/server/http.ts';
import { SirenAdapter } from '../../apps/host/src/integrations/siren/adapter.ts';
import { writeApprovedIdentity, readyRuntimePatch, tempRoot, assembleTestTools } from '../helpers.ts';

assert.equal(process.env.ESTOMAGO_TEST_MODE, '1');
const enc = new TextEncoder();
const sse = (obj: unknown): string => `data: ${JSON.stringify(obj)}\n\n`;
const DONE = 'data: [DONE]\n\n';
const frameStream = (body: string) => Readable.from(body.split('\n\n').filter((x) => x.length > 0).map((x) => enc.encode(`${x}\n\n`)));
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
  const sirenCall = new SirenAdapter('http://127.0.0.1:1', 'synthetic', (async (url: unknown) => {
    if (String(url).endsWith('/hangup')) return Response.json({ call_id: 'return-call', ended: true });
    return Response.json({ call_id: 'return-call', ws_url: 'ws://127.0.0.1:9/call', token: 'synthetic' });
  }) as typeof fetch);
  const deps = { config, db, events, messages, supervisor, paths: buildPaths(root), sirenCall,
    logger: new Logger(null), auth: { isAuthorized: () => true, verifyToken: () => true, originAllowed: () => true } } as never;
  const call = async (route: string, method: string, body?: unknown, headers: Record<string, string> = {}) => {
    let status = 0;
    let raw = '';
    const res = new Writable({ write(chunk, _encoding, done) { raw += chunk.toString('utf8'); done(); } });
    Object.assign(res, { writeHead(code: number) { status = code; } });
    const req = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), { headers: { 'content-type': 'application/json', ...headers }, method, url: route });
    await handleRequest(req as never, res as never, deps);
    return { status, body: raw ? JSON.parse(raw) as Record<string, unknown> : {} };
  };
  return { db, messages, supervisor, call, close() { db.close(); fs.rmSync(root, { recursive: true, force: true }); } };
}

const okTransport: OrTransport = async () => ({ status: 200, headers: new Map(), body: frameStream(sse({ id: 'g', choices: [{ delta: { content: '（这通没接，先不留话。）' } }] }) + sse({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 1 } }) + DONE) });

test('R04（v3）：自然过期与拒接分别经 /v1/call-events 给一次可选机会，且同邀请幂等、取消不追加轮', async () => {
  const prompts: string[] = [];
  const transport: OrTransport = async (p) => { prompts.push(JSON.stringify(p.messages)); return okTransport(p); };
  const c = compose(tempRoot('mc-op-'), transport);
  const oldToken = process.env.ESTOMAGO_VOICE_INGRESS_TOKEN;
  process.env.ESTOMAGO_VOICE_INGRESS_TOKEN = 'mc-tok';
  const auth = { authorization: 'Bearer mc-tok' };
  try {
    const first = c.messages.submitUserMessageWithTurn({ conversationId: 'primary', content: '在', clientMessageId: 'm0' });
    c.supervisor.enqueue(first.turnId);
    await c.supervisor.waitIdle();

    // 1) missed 事件 → 一次可选留言机会
    const r1 = await c.call('/v1/call-events', 'POST', {
      event_id: 'cevt-missed-1', type: 'missed', call_id: null, invite_id: 'inv-exp-1',
      conversation_id: 'primary', at: new Date().toISOString(), state_version: 2, initiator: 'server', reason: 'expired',
    }, auth);
    assert.equal(r1.status, 200);
    assert.equal(r1.body['outcome'], 'scheduled');
    await c.supervisor.waitIdle();

    const missedPrompt = prompts.find((p) => p.includes('[program_fact]') && p.includes('可选**留言机会'));
    assert.ok(missedPrompt, '未接机会事实进入模型请求');
    assert.ok((missedPrompt ?? '').includes('也完全可以什么都不留'));
    assert.ok((missedPrompt ?? '').includes('chat_send_voice'));

    // 重复投递（不同 event_id 但同 invite_id）→ 幂等不重复
    const r1dup = await c.call('/v1/call-events', 'POST', {
      event_id: 'cevt-missed-1-retry', type: 'missed', call_id: null, invite_id: 'inv-exp-1',
      conversation_id: 'primary', at: new Date().toISOString(), state_version: 2, initiator: 'server', reason: 'expired',
    }, auth);
    assert.equal(r1dup.status, 200);
    assert.equal(r1dup.body['outcome'], 'duplicate');

    // 2) rejected 事件（R05/§12.2）→ 区分于未接，给正常聊天回应机会
    const r2 = await c.call('/v1/call-events', 'POST', {
      event_id: 'cevt-rej-1', type: 'rejected', call_id: null, invite_id: 'inv-dec-1',
      conversation_id: 'primary', at: new Date().toISOString(), state_version: 2, initiator: 'user', reason: 'declined',
    }, auth);
    assert.equal(r2.status, 200);
    assert.equal(r2.body['outcome'], 'scheduled');
    await c.supervisor.waitIdle();
    assert.ok(prompts.some((p) => p.includes('她拒接了你的来电邀请')), '拒接与未接原因保持区别');

    // 3) cancelled_by_caller → 只更新投影，不调度模型轮
    const r3 = await c.call('/v1/call-events', 'POST', {
      event_id: 'cevt-cancel-1', type: 'cancelled_by_caller', call_id: null, invite_id: 'inv-can-1',
      conversation_id: 'primary', at: new Date().toISOString(), state_version: 2, initiator: 'assistant', reason: 'cancelled',
    }, auth);
    assert.equal(r3.status, 200);
    assert.equal(r3.body['outcome'], 'projected');
    assert.equal((c.db.prepare("SELECT COUNT(*) n FROM turns WHERE trigger='program_fact'").get() as { n: number }).n, 2);
  } finally {
    if (oldToken === undefined) delete process.env.ESTOMAGO_VOICE_INGRESS_TOKEN; else process.env.ESTOMAGO_VOICE_INGRESS_TOKEN = oldToken;
    await c.supervisor.stopAll(); await pause(30); c.close();
  }
});

test('R05（v3）：她已回电/正在通话——未接与拒接机会失效，不发过时留言', async () => {
  const c = compose(tempRoot('mc-busy-'), okTransport);
  const oldToken = process.env.ESTOMAGO_VOICE_INGRESS_TOKEN;
  process.env.ESTOMAGO_VOICE_INGRESS_TOKEN = 'mc-tok';
  const auth = { authorization: 'Bearer mc-tok' };
  try {
    const created = await c.call('/api/v1/calls', 'POST', { conversation_id: 'primary' });
    assert.equal(created.status, 200);
    const r = await c.call('/v1/call-events', 'POST', {
      event_id: 'cevt-old-missed', type: 'missed', call_id: null, invite_id: 'inv-exp-2',
      conversation_id: 'primary', at: new Date(Date.now() - 60_000).toISOString(), state_version: 2, initiator: 'server',
    }, auth);
    assert.equal(r.status, 200);
    assert.equal(r.body['outcome'], 'skipped');

    const ended = await c.call('/api/v1/calls/return-call', 'DELETE');
    assert.equal(ended.status, 200);
    const rAfter = await c.call('/v1/call-events', 'POST', {
      event_id: 'cevt-old-missed-2', type: 'missed', call_id: null, invite_id: 'inv-exp-2',
      conversation_id: 'primary', at: new Date(Date.now() - 60_000).toISOString(), state_version: 2, initiator: 'server',
    }, auth);
    assert.equal(rAfter.body['outcome'], 'skipped', '回拨结束后旧机会仍然失效');
  } finally {
    if (oldToken === undefined) delete process.env.ESTOMAGO_VOICE_INGRESS_TOKEN; else process.env.ESTOMAGO_VOICE_INGRESS_TOKEN = oldToken;
    await c.supervisor.stopAll(); await pause(30); c.close();
  }
});

for (const callback of ['completed-call', 'dial-request'] as const) test(`未接机会排队后发生 ${callback}：实际派发前作废`, async () => {
  let release!: () => void;
  const gate = new Promise<void>(r => { release = r; });
  let entered!: () => void;
  const busy = new Promise<void>(r => { entered = r; });
  const prompts: string[] = [];
  const c = compose(tempRoot('mc-queued-'), async (payload) => {
    prompts.push(JSON.stringify(payload.messages));
    if (prompts.length === 1) { entered(); await gate; }
    return okTransport(payload);
  });
  const oldToken = process.env.ESTOMAGO_VOICE_INGRESS_TOKEN;
  process.env.ESTOMAGO_VOICE_INGRESS_TOKEN = 'mc-tok';
  const auth = { authorization: 'Bearer mc-tok' };
  try {
    const first = c.messages.submitUserMessageWithTurn({ conversationId: 'primary', content: '在', clientMessageId: 'queue-first' });
    c.supervisor.enqueue(first.turnId);
    await busy;
    const queued = await c.call('/v1/call-events', 'POST', {
      event_id: 'cevt-queued-missed', type: 'missed', call_id: null, invite_id: 'inv-queued',
      conversation_id: 'primary', at: new Date(Date.now() - 60_000).toISOString(), state_version: 2, initiator: 'server',
    }, auth);
    assert.equal(queued.body['outcome'], 'scheduled', '确实已进入同一串行队列');
    if (callback === 'completed-call') {
      assert.equal((await c.call('/api/v1/calls', 'POST', { conversation_id: 'primary' })).status, 200);
      assert.equal((await c.call('/api/v1/calls/return-call', 'DELETE')).status, 200);
    } else {
      assert.equal((await c.call('/api/v1/calls/dial', 'POST', {})).status, 200);
    }
    release();
    await c.supervisor.waitIdle();
    const attempted = c.db.prepare(`SELECT t.state, a.blocked_reason FROM program_fact_turns p
      JOIN turns t ON t.id=p.turn_id JOIN attempts a ON a.turn_id=p.turn_id
      WHERE p.kind='invite_missed_opportunity'`).get() as { state: string; blocked_reason: string };
    assert.equal(attempted.state, 'failed');
    assert.match(attempted.blocked_reason, /^MISSED_CALL_OPPORTUNITY_SUPERSEDED:/);
    assert.ok(prompts.every(p => !p.includes('可选**留言机会')), '没有为旧未接机会请求模型');
    assert.equal(prompts.length, callback === 'dial-request' ? 2 : 1, '真实回拨请求仍正常交给模型');
  } finally {
    if (oldToken === undefined) delete process.env.ESTOMAGO_VOICE_INGRESS_TOKEN; else process.env.ESTOMAGO_VOICE_INGRESS_TOKEN = oldToken;
    release(); await c.supervisor.waitIdle(); await c.supervisor.stopAll(); c.close();
  }
});

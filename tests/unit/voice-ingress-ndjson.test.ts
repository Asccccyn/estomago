// R4（2026-10-23）：voice ingress——Siren CoreBridge 同窗电话入口。
// 合同逐字段对齐 http-core-bridge.ts：POST /v1/chat/stream NDJSON 流（delta*/done|error）。
// 同窗=supervisor.enqueue 共用串行链/工具/轨迹；断开=stop 同管线；token 未配=503 fail-closed。
import { test } from 'node:test';
import { assembleTestTools, freezeLegacyToolWindow, LEGACY_CONVERSATIONREAD_SPEC, readyRuntimePatch, tempRoot, writeApprovedIdentity } from '../helpers.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { once } from 'node:events';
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
import { handleVoiceChatStream } from '../../apps/host/src/server/http.ts';
import { endCallConfirmed } from '../../apps/host/src/modules/voice/call-service.ts';

assert.equal(process.env.ESTOMAGO_TEST_MODE, '1');
const enc = new TextEncoder();
const sse = (obj: unknown): string => `data: ${JSON.stringify(obj)}\n\n`;
const DONE = 'data: [DONE]\n\n';
const frameStream = (body: string) => Readable.from(body.split('\n\n').filter((x) => x.length > 0).map((x) => enc.encode(`${x}\n\n`)));

class FakeRes extends Writable {
  status = 0;
  headers: Record<string, string> = {};
  lines: string[] = [];
  buffer = '';
  _write(chunk: Buffer, _enc: string, cb: (e?: Error | null) => void): void {
    this.buffer += chunk.toString('utf8');
    let idx: number;
    while ((idx = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, idx).trim();
      this.buffer = this.buffer.slice(idx + 1);
      if (line) this.lines.push(line);
    }
    cb();
  }
  writeHead(code: number, headers: Record<string, string>): void { this.status = code; this.headers = headers; }
  override write = ((chunk: unknown) => { this._write(Buffer.from(String(chunk)), 'utf8', () => {}); return true; }) as Writable['write'];
}

function compose(root: string, transport: OrTransport) {
  writeApprovedIdentity(root);
  const config = buildConfig({ ...readyRuntimePatch(), runtime: { ...readyRuntimePatch().runtime, provider: 'deepseek' }, deepseek: { model: 'deepseek-chat' } });
  const paths = buildPaths(root);
  const db = openDatabase(path.join(root, 'data'));
  migrate(db, sha256Hex);
  const events = new EventService(db);
  const messages = new MessageService(db);
  messages.ensureConversation('c1');
  const identity = new IdentityService(config, paths);
  const routing = new RoutingService(db, events, messages);
  const windows = new WindowManager(db, identity, config) // 合并对齐：handoffsDir 已随 handoff 退役移除（集成侧 2026-10-24 裁定）;
  const { tools: tools } = assembleTestTools({ db: db, mariposa: null, reviews: new RotationReviewService(db), checkpoint: new HoldCheckpointService(db) });
  const trajectory = new WindowTrajectoryService(db);
  const supervisor = new TurnSupervisor({ db, config, messages, events, identity, capabilities: new CapabilityMatrix(config), runnerSelection: { status: 'ok', runner: new DeepSeekRunner({ retryMax: 0 }, transport) }, reasoning: new ReasoningService(db, events), usage: new UsageCollector(db), routing, windows, logger: new Logger(path.join(root, 'logs')), tools, reviews: new RotationReviewService(db), checkpoint: new HoldCheckpointService(db), trajectory });
  return { db, config, messages, events, identity, windows, supervisor, deps: { config, db, events, messages, supervisor } as never, close() { db.close(); } };
}

const REQ = (obj: unknown, headers: Record<string, string> = {}): never => {
  const r = Readable.from([Buffer.from(JSON.stringify(obj), 'utf8')]) as Readable & { headers?: Record<string, string> };
  r.headers = headers;
  return r as never;
};
const withHeaders = (r: never, h: Record<string, string>): never => { ((r as unknown as { headers?: Record<string, string> }).headers) = h; return r; };

test('未配置 token=503 fail-closed；错 token=401；缺 conversation=422；未知会话=404', async () => {
  const root = tempRoot('r4-1-');
  const ctx = compose(root, async () => ({ status: 200, headers: new Map(), body: frameStream(sse({ id: 'g', choices: [{ delta: { content: '好' } }] }) + sse({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }) + DONE) }));
  try {
    const prev = process.env.ESTOMAGO_VOICE_INGRESS_TOKEN;
    delete process.env.ESTOMAGO_VOICE_INGRESS_TOKEN;
    let res = new FakeRes();
    await handleVoiceChatStream(withHeaders(REQ({ conversation_id: 'c1', text: 'hi' }), {}) as never, res as never, ctx.deps);
    assert.equal(res.status, 503);
    process.env.ESTOMAGO_VOICE_INGRESS_TOKEN = 'tok';
    res = new FakeRes();
    await handleVoiceChatStream(withHeaders(REQ({ conversation_id: 'c1', text: 'hi' }), { authorization: 'Bearer wrong' }) as never, res as never, ctx.deps);
    assert.equal(res.status, 401);
    res = new FakeRes();
    await handleVoiceChatStream(withHeaders(REQ({ text: 'hi' }), { authorization: 'Bearer tok' }) as never, res as never, ctx.deps);
    assert.equal(res.status, 422);
    // B2/RE-03（2026-10-24）：call_id/turn_id 必填（先完备性校验，后会话查找）；
    // 旧测试在缺 ID 时仍期待 404——被新合同替代
    res = new FakeRes();
    await handleVoiceChatStream(withHeaders(REQ({ conversation_id: 'nope', text: 'hi' }), { authorization: 'Bearer tok' }) as never, res as never, ctx.deps);
    assert.equal(res.status, 422);
    res = new FakeRes();
    await handleVoiceChatStream(withHeaders(REQ({ conversation_id: 'nope', call_id: 'c', turn_id: 't', text: 'hi' }), { authorization: 'Bearer tok' }) as never, res as never, ctx.deps);
    assert.equal(res.status, 404);
    if (prev === undefined) delete process.env.ESTOMAGO_VOICE_INGRESS_TOKEN; else process.env.ESTOMAGO_VOICE_INGRESS_TOKEN = prev;
  } finally { ctx.close(); }
});

test('同窗电话轮：NDJSON delta…done；正文进主聊天留存；同窗串行（文字轮在其后有序）', async () => {
  const root = tempRoot('r4-2-');
  process.env.ESTOMAGO_VOICE_INGRESS_TOKEN = 'tok';
  let n = 0;
  const dispatched: Array<Array<{ role: string; content: string }>> = [];
  const ctx = compose(root, async (payload) => {
    dispatched.push(payload.messages as Array<{ role: string; content: string }>);
    n += 1;
    return { status: 200, headers: new Map(), body: frameStream(
      sse({ id: `g${n}`, choices: [{ delta: { content: '[12' } }] }) +
      sse({ id: `g${n}`, choices: [{ delta: { content: '3] 电话回复正文。' } }] }) +
      sse({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } }) + DONE,
    ) };
  });
  try {
    const res = new FakeRes();
    const req = REQ({ conversation_id: 'c1', call_id: 'call-1', turn_id: 'st-1', modality: 'voice', text: '电话里说的话' }, { 'content-type': 'application/x-ndjson', authorization: 'Bearer tok' });
    const done = handleVoiceChatStream(req as never, res as never, ctx.deps);
    const lines = await new Promise<string[]>((resolve) => {
      const t = setInterval(() => {
        if (res.lines.some((l) => l.includes('"done"') || l.includes('"error"'))) { clearInterval(t); resolve([...res.lines]); }
      }, 25);
      setTimeout(() => { clearInterval(t); resolve([...res.lines]); }, 8000).unref();
    });
    await done.catch(() => {});
    assert.equal(res.status, 200, 'NDJSON 200');
    const firstFrame = JSON.parse(lines[0]!) as { type: string; est_turn_id?: string; replayed?: boolean };
    assert.equal(firstFrame.type, 'admitted', '首行返回 admitted 确认');
    assert.ok(typeof firstFrame.est_turn_id === 'string' && firstFrame.est_turn_id.length > 0);
    assert.equal(firstFrame.replayed, false);
    const deltas = lines.map(l => JSON.parse(l) as { type: string; text?: string }).filter(l => l.type === 'delta');
    assert.equal(deltas.map(l => l.text).join(''), '[123] 电话回复正文。', '新窗通话保留合法编号');
    assert.equal(assistantContent(ctx.db), '[123] 电话回复正文。', '新窗正式发布保留同一正文');
    assert.ok(lines.some((l) => l.includes('"type":"done"')), 'done 终态');
    // 主聊天留存：用户语音输入与助手正文都入 messages
    const msgs = ctx.db.prepare('SELECT speaker, kind FROM messages WHERE conversation_id=? ORDER BY sequence').all('c1') as Array<{ speaker: string; kind: string }>;
    assert.ok(msgs.some((m) => m.speaker === 'owner'), '用户输入入主聊天');
    assert.ok(msgs.some((m) => m.speaker === 'assistant'), '助手正文入主聊天（一份，不另造电话历史）');
    // 轨迹同窗：助手正文进入窗口轨迹（与文字轮同链产物）
    const trajRow = ctx.db.prepare('SELECT messages_json FROM window_trajectories ORDER BY updated_at DESC LIMIT 1').get() as { messages_json: string } | undefined;
    assert.ok(trajRow && trajRow.messages_json.includes('电话回复正文'), '助手正文入窗口轨迹（同窗，不另造历史）');

    const phoneFact = '这一轮是你和宿主用户在通电话。';
    const firstInput = dispatched[0]!.at(-1)!;
    assert.equal(firstInput.role, 'user');
    assert.match(firstInput.content, /\[program_fact\]\n这一轮是你和宿主用户在通电话。/);
    assert.match(firstInput.content, /她会在同一通电话里实时听到/);
    assert.match(firstInput.content, /通话回复无需另外发送语音条/);
    assert.ok(firstInput.content.endsWith('[user_input]\n电话里说的话'));

    const sendTyped = async (content: string, clientMessageId: string) => {
      const typed = ctx.messages.submitUserMessageWithTurn({ conversationId: 'c1', content, clientMessageId });
      ctx.supervisor.enqueue(typed.turnId);
      await ctx.supervisor.waitIdle();
      return dispatched.at(-1)!.at(-1)!.content;
    };
    const typedInCall = await sendTyped('电话期间键入的文字', 'voice:synthetic-typed-id');
    assert.ok(typedInCall.endsWith('[user_input]\n电话期间键入的文字'));
    assert.ok(!typedInCall.includes(phoneFact), '客户端消息 ID 无法把文字轮变成电话输出');

    const second = new FakeRes();
    const secondFinished = once(second, 'finish');
    await handleVoiceChatStream(REQ({ conversation_id: 'c1', call_id: 'call-1', turn_id: 'st-2', text: '电话里说的第二句' },
      { authorization: 'Bearer tok' }), second as never, ctx.deps);
    await secondFinished;
    assert.ok(dispatched.at(-1)!.at(-1)!.content.includes(phoneFact));
    assert.ok(second.lines.some((line) => JSON.parse(line).type === 'delta'));
    assert.ok(second.lines.some((line) => JSON.parse(line).type === 'done'));

    assert.equal(endCallConfirmed(ctx.db, 'call-1').ended, true);
    const typedAfterCall = await sendTyped('挂断后键入的文字', 'typed-after-call');
    assert.ok(!typedAfterCall.includes(phoneFact), '挂断后文字轮不再声明电话模式');
    assert.ok(!typedAfterCall.includes('语音通话已结束。本轮回到文字聊天。'), 'v3 结束事实由通话事件独立调度，不再借旧待消费事实塞入下一次文字轮');
    assert.deepEqual(dispatched.at(-1)![dispatched[0]!.length - 1], firstInput, '已派发的真实电话轮原样留在同窗历史');
  } finally {
    delete process.env.ESTOMAGO_VOICE_INGRESS_TOKEN;
    ctx.close();
  }
});


function assistantContent(db: ReturnType<typeof openDatabase>): string | undefined {
  const row = db.prepare(
    "SELECT r.content FROM messages m JOIN message_revisions r ON r.message_id = m.id AND r.revision = m.current_revision WHERE m.conversation_id = 'c1' AND m.speaker = 'assistant'",
  ).get() as { content: string } | undefined;
  return row?.content;
}

test('旧冻结窗：实际通话轮仍剥除旧编号标记', async () => {
  const root = tempRoot('r4-legacy-marker-');
  const previousToken = process.env.ESTOMAGO_VOICE_INGRESS_TOKEN;
  process.env.ESTOMAGO_VOICE_INGRESS_TOKEN = 'tok';
  const ctx = compose(root, async () => ({
    status: 200, headers: new Map(), body: frameStream(
      sse({ id: 'legacy', choices: [{ delta: { content: '[seq 123] 电话回复正文。' } }] }) +
      sse({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } }) + DONE,
    ),
  }));
  try {
    const gate = ctx.identity.evaluateGate(ctx.db, { driver: 'deepseek' });
    assert.equal(gate.state, 'READY');
    const { window } = ctx.windows.createWindow({ conversationId: 'c1', gate });
    freezeLegacyToolWindow(ctx.db, window.id, {
      conversation_read: LEGACY_CONVERSATIONREAD_SPEC as { function: { name: string; parameters: Record<string, unknown> } },
    });
    const res = new FakeRes();
    const finished = once(res, 'finish');
    const req = REQ({ conversation_id: 'c1', call_id: 'legacy-call', turn_id: 'legacy-turn', modality: 'voice', text: '合成输入' }, { authorization: 'Bearer tok' });
    await handleVoiceChatStream(req, res as never, ctx.deps);
    await finished;
    const frames = res.lines.map(l => JSON.parse(l) as { type: string; text?: string });
    assert.ok(frames.some(frame => frame.type === 'done'), '实际模型替身的通话已完成');
    assert.equal(frames.filter(frame => frame.type === 'delta').map(frame => frame.text).join(''), '电话回复正文。');
    assert.equal(assistantContent(ctx.db), '电话回复正文。');
  } finally {
    if (previousToken === undefined) delete process.env.ESTOMAGO_VOICE_INGRESS_TOKEN;
    else process.env.ESTOMAGO_VOICE_INGRESS_TOKEN = previousToken;
    ctx.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

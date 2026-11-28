// server/routes/call-events.ts（语音升级 2026-11-27，协议 v3）：Siren → 宿主的通话事件入口（专用 token 面）。
//
// 在 owner 通用认证之前分派：专用 Bearer 凭据只授权受控通话入口（与 /v1/chat/stream 同一凭据；
// Siren 不持有 owner 全权 token）。
//   POST /v1/call-events                            通话事件（Siren 至少一次投递；宿主按事件身份幂等）
//   POST /v1/call-events/opportunities/:id/cancel   她先开口时，Siren 请求取消尚未执行的开场 / 主动话轮
// 应答语义：2xx = 已受理（Siren 记为已送达）；4xx = 合同不符（Siren 不再重投）；5xx / 不可达 = 稍后重投。
// 只入队、不等模型：这里不在回调里等char开场——开场 / 主动话轮由 Siren 另行经 /v1/chat/stream 发起。
import type { IncomingMessage, ServerResponse } from 'node:http';
import { json, readJson } from '../http-leaf.ts';
import type { RequestDeps } from '../http.ts';
import { applyCallEvent, parseCallEvent } from '../../modules/voice/call-events.ts';

export async function handleCallEventRoutes(req: IncomingMessage, res: ServerResponse, d: RequestDeps, route: string): Promise<void> {
  const token = process.env.ESTOMAGO_VOICE_INGRESS_TOKEN;
  if (!token || !token.trim()) return json(res, 503, { error: { code: 'voice_ingress_not_configured', message: 'voice ingress not configured' } });
  if (String(req.headers.authorization ?? '') !== `Bearer ${token}`) return json(res, 401, { error: { code: 'unauthorized', message: 'unauthorized' } });

  const cancel = /^POST \/v1\/call-events\/opportunities\/([^/]+)\/cancel$/.exec(route);
  if (cancel) {
    const opportunityId = decodeURIComponent(cancel[1]!);
    const row = d.db.prepare('SELECT turn_id FROM voice_call_opportunities WHERE opportunity_id=?').get(opportunityId) as { turn_id: string } | undefined;
    // 没登记过 = 无从取消（已执行完的话轮不再是"尚未执行的机会"）
    if (!row) return json(res, 200, { cancelled: false });
    // 宿主按真实终态回答：还没派发给模型 → 现在取消；已经在生成 → 不打断
    const stopped = d.supervisor.stop(row.turn_id);
    d.logger?.info('call_opportunity_cancel', { stopped: stopped.stopped, ...(stopped.reason ? { reason: stopped.reason } : {}) });
    return json(res, 200, { cancelled: stopped.stopped });
  }

  let body: unknown;
  try {
    body = await readJson(req, d, 64 * 1024);
  } catch {
    return json(res, 400, { error: { code: 'invalid_body', message: 'invalid body' } });
  }
  const event = parseCallEvent(body);
  if (!event) return json(res, 422, { error: { code: 'invalid_call_event', message: 'call event does not match the contract' } });
  // 宿主按 conversation_id 立册：没有宿主会话上下文的通话如实拒绝（4xx：Siren 不再重投）
  if (!d.db.prepare('SELECT 1 FROM conversations WHERE id=?').get(event.conversation_id)) {
    return json(res, 404, { error: { code: 'conversation_not_found', message: 'conversation not found' } });
  }
  const outcome = applyCallEvent(
    {
      db: d.db,
      submitProgramFact: (conversationId, kind, factText, dedupeKey) =>
        d.supervisor ? d.supervisor.submitProgramFactTurn(conversationId, kind, factText, dedupeKey) : { deduplicated: true },
      onCallActive: (conversationId) => d.surfacing?.cancelForActiveCall?.(conversationId),
      callEnvironment: d.callEnvironment,
      logger: d.logger,
    },
    event,
  );
  // 复审 D04：权威 ended 事件同样立即定向终止本通电话在途/排队的模型工作
  if (event.type === 'ended' && event.call_id) {
    d.supervisor?.cancelCallTurns(event.call_id);
  }
  d.logger?.info('call_event_received', { event_type: event.type, outcome, call_id: event.call_id });
  return json(res, 200, { event_id: event.event_id, accepted: true, outcome });
}

// modules/voice/call-events.ts（语音升级 2026-11-27，协议 v3）：Siren → 宿主的通话事件。
//
// Siren 是通话真实状态的正本。这里做两件事：
// 1. 投影：把事件落到 est 的 voice_calls / voice_invites——只在非终态上生效，重复投递无副作用，
//    已结束的通话不会被晚到的 connected 复活（终态优先）；
// 2. 事实入队：需要char回应的事实（她拒接、未接、她挂断）走既有的程序事实轮——同一会话串行链、
//    同一上下文入口；event_id 是唯一消费标识，同一事件至多调度一次模型任务。
// 这里不做的事：不在回调里等模型开场（接通开场 / 通话内主动发言由 Siren 经 /v1/chat/stream 的
// trigger 发起，这里只投影接通）；模型自己结束的通话不再为"结束"另起一轮（避免自我回应循环）；
// 事件不是"她亲口说了这句话"，以程序事实形式进入上下文。
import type { Db } from '../../db/connection.ts';
import { callEventResponseIsCurrent, notifyCallEnded } from './call-service.ts';
import { parseEnvironmentObservation, type CallEnvironmentStore } from './call-environment.ts';

export type CallEventType =
  | 'connected'
  | 'rejected'
  | 'missed'
  | 'cancelled_by_caller'
  | 'dial_declined'
  | 'ended'
  | 'environment_observation';

export interface CallEventDto {
  event_id: string;
  type: CallEventType;
  /** 邀请终态与 dial_declined 没有媒体会话时为 null */
  call_id: string | null;
  invite_id: string | null;
  conversation_id: string;
  /** 事件实际发生时间（ISO 8601） */
  at: string;
  state_version: number;
  initiator: 'user' | 'assistant' | 'server';
  reason: string | null;
  /** ended：该 call 是否真实建立过媒体会话 */
  had_session: boolean | null;
  output_ready: boolean | null;
  /** environment_observation 专有；由环境观察映射单独解析（未接入前原样保留） */
  observation: unknown;
}

const EVENT_TYPES: ReadonlyArray<unknown> = ['connected', 'rejected', 'missed', 'cancelled_by_caller', 'dial_declined', 'ended', 'environment_observation'];
const INITIATORS: ReadonlyArray<unknown> = ['user', 'assistant', 'server'];
const idText = (value: unknown, max = 128): value is string => typeof value === 'string' && value.length > 0 && value.length <= max;

/** Siren 通话事件合同（权威在 Siren packages/contracts/src/call-events.ts）。不合法返回 null */
export function parseCallEvent(body: unknown): CallEventDto | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  if (!idText(b['event_id']) || !EVENT_TYPES.includes(b['type']) || !idText(b['conversation_id'])) return null;
  const type = b['type'] as CallEventType;
  const hasMedia = type === 'connected' || type === 'ended' || type === 'environment_observation';
  if (hasMedia ? !idText(b['call_id']) : !(b['call_id'] === null || idText(b['call_id']))) return null;
  if (typeof b['at'] !== 'string' || !Number.isFinite(Date.parse(b['at']))) return null;
  if (typeof b['state_version'] !== 'number' || !Number.isInteger(b['state_version']) || b['state_version'] < 0) return null;
  if (!INITIATORS.includes(b['initiator'])) return null;
  if (b['invite_id'] !== undefined && b['invite_id'] !== null && !idText(b['invite_id'])) return null;
  if (b['reason'] !== undefined && b['reason'] !== null && typeof b['reason'] !== 'string') return null;
  if (b['had_session'] !== undefined && b['had_session'] !== null && typeof b['had_session'] !== 'boolean') return null;
  if (b['output_ready'] !== undefined && b['output_ready'] !== null && typeof b['output_ready'] !== 'boolean') return null;
  return {
    event_id: b['event_id'],
    type,
    call_id: (b['call_id'] as string | null) ?? null,
    invite_id: (b['invite_id'] as string | null | undefined) ?? null,
    conversation_id: b['conversation_id'],
    at: b['at'],
    state_version: b['state_version'],
    initiator: b['initiator'] as CallEventDto['initiator'],
    reason: (b['reason'] as string | null | undefined) ?? null,
    had_session: (b['had_session'] as boolean | null | undefined) ?? null,
    output_ready: (b['output_ready'] as boolean | null | undefined) ?? null,
    observation: b['observation'] ?? null,
  };
}

/** 给模型的程序事实轮：与宿主其它程序事实同一入口（submitProgramFactTurn） */
export type SubmitProgramFact = (conversationId: string, kind: string, factText: string, dedupeKey: string) => { turnId: string } | { deduplicated: true };

export type CallEventDeps = {
  db: Db;
  submitProgramFact: SubmitProgramFact;
  /** 通话进入活动状态：中止该会话在途的浮现作业（与建呼处同一动作） */
  onCallActive?: (conversationId: string) => void;
  /** 活动通话的环境观察快照投影（挂断清空，过期作废） */
  callEnvironment?: CallEnvironmentStore;
  logger?: { warn(code: string, fields?: Record<string, unknown>): void; info(code: string, fields?: Record<string, unknown>): void };
};

export type CallEventOutcome =
  /** 只更新了投影（接通、发起方取消、没有会话的预留结束、模型自己结束） */
  | 'projected'
  /** 事实已入队（新调度了一次模型任务） */
  | 'scheduled'
  /** 同一事件已消费过（重复投递） */
  | 'duplicate'
  /** 事实不再成立（之后已有更新的通话），不入队 */
  | 'skipped'
  /** 没有可执行的本地动作（她拒绝他的拨号请求等） */
  | 'ignored';

const MISSED_CALL_FACT = '你的来电邀请她没有接听（已自然过期；未接不等于拒接）。这是你的一次**可选**留言机会：' +
  '你可以在本回复里直接说一段话，或调用 chat_send_voice 给她留一段语音；也完全可以什么都不留。' +
  '说不说、说什么由你决定；不留言就不需要任何说明。';

const REJECTED_CALL_FACT = '她拒接了你的来电邀请——通话没有开始，也不会自动回拨。' +
  '这是你的一次**可选**回应机会：想说什么直接写在本回复里（聊天里她能看到），也可以什么都不说。';

/** 她挂断 / 通话异常中断：正常聊天入口可以回应，已结束的电话不会再恢复 */
export function callEndedFact(reason: string | null, initiator: CallEventDto['initiator']): string {
  const byUser = initiator === 'user' || reason === 'user_hangup';
  const ending = byUser ? '是她挂断的' : '连接中断了';
  return `你和她刚才的语音通话已经结束（${ending}）。现在回到文字聊天。` +
    '这是你的一次**可选**回应机会：想说什么直接写在本回复里，不写也可以。这通电话已经结束，不要再按通话方式说话。';
}

export function applyCallEvent(deps: CallEventDeps, event: CallEventDto): CallEventOutcome {
  const { db } = deps;
  const now = new Date().toISOString();
  switch (event.type) {
    case 'connected': {
      // 终态优先：通话已结束就不改回活动，也不重新中止浮现作业；只保留"真实建立过会话"的事实
      const row = db.prepare("SELECT state FROM voice_calls WHERE call_id=?").get(event.call_id) as { state: string } | undefined;
      if (!row) {
        // 没有本地投影（极少数建呼登记丢失）：按事件补一行，状态以 Siren 为准（connected = 活动）
        db.prepare("INSERT OR IGNORE INTO voice_calls(call_id,conversation_id,state,started_at,connected_at) VALUES (?,?,'active',?,?)")
          .run(event.call_id, event.conversation_id, event.at, event.at);
        deps.onCallActive?.(event.conversation_id);
      } else if (row.state === 'active') {
        db.prepare('UPDATE voice_calls SET connected_at=COALESCE(connected_at, ?) WHERE call_id=?').run(event.at, event.call_id);
        deps.onCallActive?.(event.conversation_id);
      } else {
        db.prepare('UPDATE voice_calls SET connected_at=COALESCE(connected_at, ?) WHERE call_id=?').run(event.at, event.call_id);
      }
      return 'projected';
    }
    case 'ended': {
      if (event.call_id) {
        deps.callEnvironment?.clear(event.call_id);
        notifyCallEnded(db, event.call_id);
      }
      const row = db.prepare('SELECT state, connected_at FROM voice_calls WHERE call_id=?').get(event.call_id) as { state: string } | undefined;
      if (!row && event.had_session === false) return 'ignored'; // 从未连接的预留且本地没有投影：无事可做
      if (!row) {
        // 有真实会话但没有本地投影：补一行已结束的记录，不丢这通电话
        db.prepare("INSERT OR IGNORE INTO voice_calls(call_id,conversation_id,state,started_at,connected_at,ended_at) VALUES (?,?,'ended',?,?,?)")
          .run(event.call_id, event.conversation_id, event.at, event.had_session ? event.at : null, event.at);
      } else if (row.state === 'active') {
        db.prepare("UPDATE voice_calls SET state='ended', ended_at=? WHERE call_id=?").run(now, event.call_id);
      }
      // 模型自己请求结束：保留结束事实与记录，但不由自己的结束回执再触发一轮自我回应；
      // 从未建立会话的预留结束也不是"真实通话结束"
      if (event.initiator === 'assistant' || event.had_session === false) return 'projected';
      // 一通电话至多一次"通话结束"的回应，即使同一结束被重投
      return schedule(deps, event, 'call_ended', callEndedFact(event.reason, event.initiator), `call_ended:${event.call_id}`);
    }
    case 'rejected':
    case 'missed': {
      closeInvite(db, event, now);
      // 拒接与未接是不同事实，原因保持区别；之后若已有更新的通话/拨号，这条回应不再成立。
      // 按邀请去重：未接沿用旧轮询机制当时的键，切换前后同一邀请不会得到两次机会
      const missed = event.type === 'missed';
      const byInvite = event.invite_id ? `invite:${event.invite_id}:${missed ? 'missed-opportunity' : 'rejected'}` : null;
      return schedule(deps, event, missed ? 'invite_missed_opportunity' : 'call_rejected', missed ? MISSED_CALL_FACT : REJECTED_CALL_FACT, byInvite);
    }
    case 'cancelled_by_caller':
      closeInvite(db, event, now);
      // 发起方取消邀请：沿用既有策略，不追加说明轮（取消工具的回执就是事实）
      return 'projected';
    case 'environment_observation': {
      // 环境观察只服务当前活动通话，不触发模型轮、不冒充用户消息；已结束通话丢弃迟到观察
      if (!event.call_id || !deps.callEnvironment) return 'ignored';
      const active = db.prepare("SELECT 1 FROM voice_calls WHERE call_id=? AND state='active'").get(event.call_id);
      if (!active) return 'ignored';
      const obs = parseEnvironmentObservation(event.observation);
      if (!obs || Date.parse(obs.expires_at) <= Date.now()) return 'ignored';
      return deps.callEnvironment.record(event.call_id, obs) ? 'projected' : 'ignored';
    }
    default:
      // dial_declined（宿主自己的拨号请求被拒，本就经 dial_requests 处理）
      return 'ignored';
  }
}

function closeInvite(db: Db, event: CallEventDto, now: string): void {
  if (!event.invite_id) return;
  db.prepare("UPDATE voice_invites SET state='ended', ended_at=? WHERE invite_id=? AND state='pending'").run(now, event.invite_id);
}

function schedule(deps: CallEventDeps, event: CallEventDto, kind: string, factText: string, dedupeKey: string | null): CallEventOutcome {
  // 入队时先看事实是否仍成立；排队、重启恢复期间的复核在 supervisor 的派发前准入（同一判定）
  if (!callEventResponseIsCurrent(deps.db, event.conversation_id, event.at, event.call_id)) return 'skipped';
  const submitted = deps.submitProgramFact(event.conversation_id, kind, factText, dedupeKey ?? `call_event:${event.event_id}`);
  if ('deduplicated' in submitted) return 'duplicate';
  deps.logger?.info('call_event_scheduled', { event_type: event.type, kind, turn_id: submitted.turnId });
  return 'scheduled';
}

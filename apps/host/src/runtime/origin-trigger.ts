// runtime/origin-trigger.ts（2026-11-27 日历统一映射裁定 §11.2）：
// 唯一权威触发来源归一化入口——E 作为宿主活动上下文的权威发出方，
// 按真实 ToolExecContext.purpose 映射后经受信内部请求头传给 M / S。
// 注意：正常聊天中的主动抽卡 purpose 仍是 'chat'，不因 heartbeat_actions 表名被误排。
import type { ToolExecContext } from '../capabilities/contracts.ts';

export type OriginTrigger = 'chat' | 'direct' | 'heartbeat' | 'autonomous';

export const ORIGIN_TRIGGER_HEADER = 'x-estomago-origin-trigger';

export function originTriggerFromContext(
  ctx: Pick<ToolExecContext, 'purpose' | 'backgroundRunId'>,
): OriginTrigger {
  if (ctx.purpose === 'cache_keepalive') return 'heartbeat';
  if (ctx.purpose === 'proactive_turn') return 'autonomous';
  // chat 与 pre_rotate_review（聊天滚窗整理）沿用真实聊天归属；
  // 聊天抽卡同样属于 chat（heartbeat/service.ts 已按 isChatRound 区分 purpose）。
  return 'chat';
}

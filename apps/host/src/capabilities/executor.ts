// capabilities/executor.ts（P02.2）：通用执行外壳。
// 从既有 HostToolExecutor.execute/executeInner 的真实顺序提取，不重新发明错误语义：
// 取消检查 → 通话 memory_only 门（per-capability 元数据 + 宿主可信通话状态，D39）
// → 冻结 schema 校验 → 背景工具准入（照搬 admitBackgroundTool 时机与合同）
// → handler → 唯一模型投影（成功 toModel / 失败 modelFailure，各恰一次）。
// 事件（turn.tool start/result/error）仍由旧外层 execute() 以原身份发布——P02 不改变事件 payload。
// 绝不在新路径失败时回退旧 handler（D23/P02.6）。
import { callRestrictsTools } from '../modules/voice/call-service.ts';
import type { Db } from '../db/connection.ts';
import { ContractError } from '../runtime/or-contract.ts';
import { modelFailure } from '../runtime/model-results.ts';
import { checkTurnCompletion, TURN_COMPLETION_TOOL, type TurnCompletion } from '../runtime/turn-completion.ts';
import type { CapabilityOutcome, ToolExecContext, ToolExecResult } from './contracts.ts';
import type { CapabilityDescriptor } from './registry.ts';
import { startHeartbeatAction } from '../modules/heartbeat/actions.ts';
import { listPageInput, modelListPageDefinition, paginateModelList } from './model-list-page.ts';

export type CapabilityExecutorHost = {
  db: Db;
};

/** 执行一个已注册能力。调用方（HostToolExecutor.executeInner）已按现行路由把
 *  "名称属于已迁集合"的调用交给本函数，且不再进入旧业务分支。 */
export async function executeRegisteredCapability<I, O>(
  descriptor: CapabilityDescriptor<I, O>,
  rawArgs: Record<string, unknown>,
  ctx: ToolExecContext,
  frozenSpec: import('./contracts.ts').HostToolSpec | undefined,
  host: CapabilityExecutorHost,
): Promise<ToolExecResult> {
  const completion = descriptor.id === TURN_COMPLETION_TOOL;
  if (!completion && ctx.signal?.aborted) return { ok: false, output: { error_code: 'CANCELLED' } };
  // A04/D39：通话 memory_only 在正式执行前核验，已确认的完成回执重放不重新执行。
  const callBlocked = () => !descriptor.memoryOnlyAllowed && callRestrictsTools(host.db, ctx);
  const callDenied = { ok: false, output: { error_code: 'TOOL_UNAVAILABLE_IN_CALL', detail: '通话期间非记忆业务工具已关闭（memory_only）；挂断后恢复' } };
  if (!completion && callBlocked()) return callDenied;
  // 审计 A051：参数完整校验后才执行（§8.2）——schema 拒绝不产生副作用。
  // 正本=请求窗口冻结 spec；模型调用恒有窗（discovery 提供）。无窗的宿主内部直调
  // 沿旧行为等价回退=条目定义（与当前目录同一 JSON；validateToolArgs 旧回退同源）。
  const spec = modelListPageDefinition(frozenSpec ?? descriptor.definition());
  const checked = descriptor.parse(rawArgs, spec);
  if (!checked.ok) return { ok: false, output: { error_code: checked.code, error: checked.detail } };
  const pageInput=listPageInput(descriptor.id,checked.value as Record<string,unknown>,ctx);
  if(!pageInput)return {ok:false,output:{error_code:'MODEL_LIST_CURSOR_INVALID'}};
  // Pagination is a model projection concern. The underlying capability
  // receives its original business arguments, not the host's page cursor.
  const input=pageInput.args as I;
  if (completion) {
    const result = checkTurnCompletion(host.db, ctx, (input as { outcome: TurnCompletion }).outcome);
    if (result) return result;
    if (ctx.signal?.aborted) return { ok: false, output: { error_code: 'CANCELLED' } };
    if (callBlocked()) return callDenied;
  }
  // 背景工具准入记账（照搬 admitBackgroundTool：背景 run 缺准入=合同错误；非背景不查价——D40）
  if (ctx.backgroundRunId && !ctx.beforeBackgroundTool) throw new ContractError('BACKGROUND_TOOL_ADMISSION_MISSING');
  if (ctx.beforeBackgroundTool) ctx.beforeBackgroundTool(descriptor.quote(host.db, input));
  const action = typeof descriptor.heartbeatAction === 'function' ? descriptor.heartbeatAction(input) : descriptor.heartbeatAction;
  const recordHeartbeatAction = startHeartbeatAction(host.db, ctx, action, input);
  let outcome: CapabilityOutcome<O>;
  try {
    outcome = await descriptor.run(input, recordHeartbeatAction ? {
      ...ctx, recordHeartbeatReceipt: receipt => recordHeartbeatAction({ ok: true, value: {}, heartbeatReceipt: receipt }),
    } : ctx);
  } catch (err) {
    // handler 异常沿现行语义如实上抛（旧外层发 error 事件后 rethrow；不吞成结果）
    throw err;
  }
  recordHeartbeatAction?.(outcome);
  if (outcome.ok) {
    const projected=descriptor.toModel(outcome.value,input);
    const page=paginateModelList(descriptor.id,projected,pageInput,ctx.remainingResultBytes?.());
    if(!page.ok)return page;
    if(page.output!==projected&&(outcome.coverageProjection||outcome.coverageAdditions?.length||outcome.seenAdditions?.length||outcome.imageRefs?.length)) {
      // Owners that account actual source visibility must build their page
      // before those facts, never mark a withheld suffix as seen here.
      return {ok:false,output:{error_code:'MODEL_LIST_OWNER_PAGE_REQUIRED'}};
    }
    return {
      ok: true,
      output: page.output,
      ...(outcome.nextReplyInCall ? { nextReplyInCall: true } : {}),
      ...(outcome.seenAdditions !== undefined ? { seenAdditions: outcome.seenAdditions } : {}),
      ...(outcome.coverageAdditions ? { coverageAdditions: outcome.coverageAdditions } : {}),
      ...(outcome.coverageProjection ? { coverageProjection: pending => {
        const projected = outcome.coverageProjection!(pending);
        return { ...projected, output: descriptor.toModel(projected.output as O, input) };
      } } : {}),
      ...(outcome.imageRefs !== undefined ? { imageRefs: outcome.imageRefs } : {}),
    };
  }
  return { ok: false, output: modelFailure(outcome.error) };
}

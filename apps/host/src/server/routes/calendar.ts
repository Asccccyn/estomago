// server/routes/calendar.ts（2026-11-27 日历统一映射裁定升级）：
// 统一日历读聚合 + 原服务详情/动作薄代理 + 独立日记只读入口。
// 所有来源白名单与校验均从 calendar-routes.ts 的 DEFAULT_CALENDAR_REGISTRY 派生，
// 不再维护手工重复的来源数组。
import type { IncomingMessage, ServerResponse } from 'node:http';
import { json, readJson } from '../http-leaf.ts';
import { POLICY_CONSTANTS } from '../../config/policy-constants.ts';
import {
  buildCalendarMonth,
  buildCalendarDaySummary,
  buildCalendarDayItems,
  type CalendarDeps,
  type OriginGroup,
} from '../calendar-routes.ts';
import type { RequestDeps } from '../http.ts';

function calendarDeps(d: RequestDeps): CalendarDeps {
  return {
    config: d.config,
    mariposa: d.calendarMariposa ?? null,
    wishstar: d.calendarWishstar ?? null,
    sourceBinding: d.sourceBinding ?? null,
  };
}

/** 日历与日记薄路由组：/api/v1/calendar/* */
export async function handleCalendarRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  d: RequestDeps,
  route: string,
  url: URL,
): Promise<void> {
  // 1. DS 一键匹配（复用既有 SourceBindingService，§12）
  if (route === 'POST /api/v1/calendar/memory/recalculate') {
    const body = await readJson(req, d) as { memory_id?: unknown; revision?: unknown } | null;
    if (
      typeof body?.memory_id !== 'string' || !body.memory_id.trim() || body.memory_id.length > 200
      || !(body.revision === null || (typeof body.revision === 'number' && Number.isSafeInteger(body.revision) && body.revision >= 0))
    ) {
      return json(res, 400, { error: { code: 'bad_request', message: '需要桶号和页面上的任务版本。' } });
    }
    if (!d.sourceBinding) {
      return json(res, 503, { error: { code: 'unavailable', message: '来源判断服务不可用。' } });
    }
    const result = await d.sourceBinding.recalculate(body.memory_id, body.revision);
    return json(res, 200, result);
  }

  // 2. 月概要（所有注册来源并行聚合，单源降级不拖垮整月）
  if (route === 'GET /api/v1/calendar/month') {
    const month = url.searchParams.get('month') ?? '';
    if (!/^\d{4}-\d{2}$/.test(month)) {
      return json(res, 400, { error: { code: 'bad_month', message: 'month 必须是 YYYY-MM' } });
    }
    const result = await buildCalendarMonth(calendarDeps(d), month);
    if (!result) {
      return json(res, 400, { error: { code: 'bad_month', message: '月份非法' } });
    }
    return json(res, 200, result);
  }

  // 3. 日概要（从统一注册表派生各来源状态与入口）
  if (route === 'GET /api/v1/calendar/day') {
    const date = url.searchParams.get('date') ?? '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return json(res, 400, { error: { code: 'bad_date', message: 'date 必须是 YYYY-MM-DD' } });
    }
    const result = await buildCalendarDaySummary(calendarDeps(d), date);
    if (!result) {
      return json(res, 400, { error: { code: 'bad_date', message: '日期非法' } });
    }
    return json(res, 200, result);
  }

  // 4. 单源日列表分页（已退出来源明确返回 400 SOURCE_NOT_IN_CALENDAR）
  if (route === 'GET /api/v1/calendar/day/items') {
    const date = url.searchParams.get('date') ?? '';
    const source = url.searchParams.get('source') ?? '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return json(res, 400, { error: { code: 'bad_date', message: 'date 必须是 YYYY-MM-DD' } });
    }
    const rawLimit = url.searchParams.get('limit');
    const limit = rawLimit ? Number(rawLimit) : POLICY_CONSTANTS.pagination.default_limit;
    if (!Number.isInteger(limit) || limit < 1 || limit > POLICY_CONSTANTS.pagination.max_limit) {
      return json(res, 400, { error: { code: 'limit_invalid', message: `limit 必须在 1..${POLICY_CONSTANTS.pagination.max_limit}` } });
    }
    const rawGroup = url.searchParams.get('origin_group') ?? 'normal';
    if (rawGroup !== 'normal' && rawGroup !== 'unverified') {
      return json(res, 400, { error: { code: 'bad_origin_group', message: 'origin_group 必须是 normal 或 unverified' } });
    }
    const cursor = url.searchParams.get('cursor');
    const resLookup = await buildCalendarDayItems(calendarDeps(d), date, source, {
      cursor,
      limit,
      originGroup: rawGroup as OriginGroup,
    });
    if (!resLookup.ok) {
      return json(res, resLookup.httpStatus, { error: { code: resLookup.code, message: resLookup.message } });
    }
    if (resLookup.data.status === 'unavailable') {
      return json(res, 503, {
        error: {
          code: resLookup.data.error ?? 'SOURCE_UNAVAILABLE',
          message: `读取来源 ${source} 失败（${resLookup.data.error ?? 'unavailable'}）。`,
        },
      });
    }
    if (resLookup.data.status === 'not_configured') {
      return json(res, 503, {
        error: {
          code: resLookup.data.error ?? 'SOURCE_NOT_CONFIGURED',
          message: `来源 ${source} 尚未配置凭据或服务地址。`,
        },
      });
    }
    return json(res, 200, resLookup.data);
  }

  // 5. 完整记忆桶直读（复用 M memory.bucket.read，不跑 Sol/Jev/recall，§7.2-7.4）
  const memMatch = /^GET \/api\/v1\/calendar\/memory\/([^/]+)$/.exec(route);
  if (memMatch) {
    let memoryId: string;
    try { memoryId = decodeURIComponent(memMatch[1]!); }
    catch { return json(res, 400, { error: { code: 'bad_request', message: '无效记忆桶 ID' } }); }
    if (!d.calendarMariposa?.isConfigured()) {
      return json(res, 503, { error: { code: 'MARIPOSA_NOT_CONFIGURED', message: 'Mariposa 未配置' } });
    }
    const cursor = url.searchParams.get('cursor') ?? undefined;
    const rawSection = url.searchParams.get('section') ?? undefined;
    const section = rawSection === 'memory' || rawSection === 'relations' || rawSection === 'source' ? rawSection : undefined;
    if (rawSection && !section) {
      return json(res, 400, { error: { code: 'bad_section', message: 'section 必须是 memory/relations/source' } });
    }
    try {
      const r = await d.calendarMariposa
        .withSignal(AbortSignal.timeout(10_000))
        .memoryBucketRead({ memoryId, cursor, section });
      if (!r.ok) {
        return json(res, r.httpStatus >= 400 && r.httpStatus < 500 ? r.httpStatus : 503, {
          error: { code: r.code, message: `读取完整记忆桶失败（${r.code}）` },
        });
      }
      const job = d.sourceBinding?.job(memoryId);
      return json(res, 200, {
        ...r.result,
        source_binding_job: job
          ? { status: job.status, detail: job.detail, revision: job.revision }
          : { status: null, detail: null, revision: null },
      });
    } catch {
      return json(res, 503, { error: { code: 'MARIPOSA_UNREACHABLE', message: '无法连接 Mariposa' } });
    }
  }

  // 6. Plan 待补日期列表 & 待补关联桶列表（§5.9 / §7.1）
  if (route === 'GET /api/v1/calendar/plans/missing-due') {
    if (!d.calendarMariposa?.isConfigured()) {
      return json(res, 503, { error: { code: 'MARIPOSA_NOT_CONFIGURED', message: 'Mariposa 未配置' } });
    }
    try {
      const r = await d.calendarMariposa.withSignal(AbortSignal.timeout(10_000)).planList(undefined);
      if (!r.ok) return json(res, 503, { error: { code: r.code, message: `读取计划失败（${r.code}）` } });
      const all = Array.isArray(r.result.plans) ? r.result.plans as Array<Record<string, unknown>> : [];
      return json(res, 200, { plans: all.filter((p) => p.deadline_missing === true) });
    } catch {
      return json(res, 503, { error: { code: 'MARIPOSA_UNREACHABLE', message: '无法连接 Mariposa' } });
    }
  }
  if (route === 'GET /api/v1/calendar/plans/unlinked-buckets') {
    if (!d.calendarMariposa?.isConfigured()) {
      return json(res, 503, { error: { code: 'MARIPOSA_NOT_CONFIGURED', message: 'Mariposa 未配置' } });
    }
    const after = url.searchParams.get('after') || undefined;
    const rawLim = url.searchParams.get('limit');
    const lim = rawLim === null ? 50 : Number(rawLim);
    if (!Number.isInteger(lim) || lim < 1 || lim > 200) {
      return json(res, 400, { error: { code: 'bad_limit', message: 'limit 必须是 1..200 的整数' } });
    }
    try {
      const r = await d.calendarMariposa.withSignal(AbortSignal.timeout(10_000)).planUnlinkedBuckets(lim, after);
      if (!r.ok) return json(res, 503, { error: { code: r.code, message: `读取待补关联桶失败（${r.code}）` } });
      return json(res, 200, r.result);
    } catch {
      return json(res, 503, { error: { code: 'MARIPOSA_UNREACHABLE', message: '无法连接 Mariposa' } });
    }
  }

  // 7. Plan 详情与动作回原服务（§4 / §6 / §13.2）
  const planDetailMatch = /^GET \/api\/v1\/calendar\/plans\/([^/]+)$/.exec(route);
  if (planDetailMatch) {
    let planId: string;
    try { planId = decodeURIComponent(planDetailMatch[1]!); }
    catch { return json(res, 400, { error: { code: 'bad_request', message: '无效计划 ID' } }); }
    if (!d.calendarMariposa?.isConfigured()) {
      return json(res, 503, { error: { code: 'MARIPOSA_NOT_CONFIGURED', message: 'Mariposa 未配置' } });
    }
    try {
      const r = await d.calendarMariposa.withSignal(AbortSignal.timeout(10_000)).planGet(planId, true);
      if (!r.ok) {
        return json(res, r.httpStatus >= 400 && r.httpStatus < 500 ? r.httpStatus : 503, {
          error: { code: r.code, message: `读取计划失败（${r.code}）` },
        });
      }
      return json(res, 200, r.result);
    } catch {
      return json(res, 503, { error: { code: 'MARIPOSA_UNREACHABLE', message: '无法连接 Mariposa' } });
    }
  }

  const planActionMatch = /^POST \/api\/v1\/calendar\/plans\/([^/]+)\/(complete|cancel|update)$/.exec(route);
  if (planActionMatch) {
    let planId: string;
    try { planId = decodeURIComponent(planActionMatch[1]!); }
    catch { return json(res, 400, { error: { code: 'bad_request', message: '无效计划 ID' } }); }
    const action = planActionMatch[2] as 'complete' | 'cancel' | 'update';
    const body = await readJson(req, d) as Record<string, unknown> | null;
    const expectedVersion = body?.expected_version;
    if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion) || expectedVersion < 1) {
      return json(res, 400, { error: { code: 'bad_request', message: '必须提供当前 expected_version' } });
    }
    if (!d.calendarMariposa?.isConfigured()) {
      return json(res, 503, { error: { code: 'MARIPOSA_NOT_CONFIGURED', message: 'Mariposa 未配置' } });
    }
    try {
      const m = d.calendarMariposa.withSignal(AbortSignal.timeout(10_000));
      let r;
      if (action === 'complete' || action === 'cancel') {
        r = await m.planSetState(action === 'complete' ? 'plan.complete' : 'plan.cancel', planId, expectedVersion);
      } else {
        // P1-5：保留字段是否出现的语义——显式传 due_at: null / 空串 / 非字符串时明确拒绝，绝不静默丢弃并推版本号
        if (body && Object.prototype.hasOwnProperty.call(body, 'due_at')) {
          if (body.due_at === null || typeof body.due_at !== 'string' || !body.due_at.trim()) {
            return json(res, 400, { error: { code: 'DUE_AT_REQUIRED', message: '计划截止日期 due_at 不能为空，且不允许清空' } });
          }
        }
        if (body && Object.prototype.hasOwnProperty.call(body, 'date_end')) {
          if (body.date_end === null || typeof body.date_end !== 'string' || !body.date_end.trim()) {
            return json(res, 400, { error: { code: 'DUE_AT_REQUIRED', message: '计划截止日期 date_end 不能为空，且不允许清空' } });
          }
        }
        const opId = typeof body?.operation_id === 'string' && body.operation_id
          ? body.operation_id
          : `cal-plan-${planId}-v${expectedVersion}-${Date.now()}`;
        r = await m.planUpdate({
          planId,
          expectedVersion,
          operationId: opId,
          ...(typeof body?.title === 'string' ? { title: body.title } : {}),
          ...(typeof body?.content === 'string' ? { content: body.content } : {}),
          ...(typeof body?.state === 'string' ? { state: body.state } : {}),
          ...(typeof body?.starts_at === 'string' ? { startsAt: body.starts_at } : {}),
          ...(typeof body?.due_at === 'string' ? { dueAt: body.due_at } : {}),
          ...(typeof body?.date_end === 'string' ? { dateEnd: body.date_end } : {}),
        });
      }
      if (!r.ok) {
        return json(res, r.httpStatus >= 400 && r.httpStatus < 500 ? r.httpStatus : 503, {
          error: { code: r.code, message: `计划操作失败（${r.code}）`, ...(r.detail ? { detail: r.detail } : {}) },
        });
      }
      return json(res, 200, r.result);
    } catch {
      return json(res, 503, { error: { code: 'MARIPOSA_UNREACHABLE', message: '无法连接 Mariposa' } });
    }
  }

  // 8. 许愿星显式点击详情（唯一触发 view 的入口，§9.7）
  const starDetailMatch = /^GET \/api\/v1\/calendar\/stars\/(shared|mine)\/([^/]+)$/.exec(route);
  if (starDetailMatch) {
    const kind = starDetailMatch[1] as 'shared' | 'mine';
    let starId: string;
    try { starId = decodeURIComponent(starDetailMatch[2]!); }
    catch { return json(res, 400, { error: { code: 'bad_request', message: '无效星星 ID' } }); }
    if (!d.calendarWishstar || !d.calendarWishstar.hasOwnerToken()) {
      return json(res, 503, { error: { code: 'WISHSTAR_OWNER_TOKEN_NOT_CONFIGURED', message: '许愿星本人凭据未配置' } });
    }
    const r = await d.calendarWishstar.starDetail(kind, starId, AbortSignal.timeout(10_000));
    if (r.status < 200 || r.status >= 300) {
      return json(res, r.status >= 400 && r.status < 500 ? r.status : 503, {
        error: { code: String(r.body.error_code ?? `WISHSTAR_${r.status}`), message: String(r.body.detail ?? '读取星星详情失败') },
      });
    }
    return json(res, 200, r.body);
  }

  // 9. 独立日记最小可读入口（按作者筛选既有 diary 桶，§8.4-8.5 / §13.4）
  if (route === 'GET /api/v1/calendar/diary') {
    if (!d.calendarMariposa?.isConfigured()) {
      return json(res, 503, { error: { code: 'MARIPOSA_NOT_CONFIGURED', message: 'Mariposa 未配置' } });
    }
    const rawAuthor = url.searchParams.get('author') ?? undefined;
    if (rawAuthor && !['jiaming', 'qiaosheng', 'unknown'].includes(rawAuthor)) {
      return json(res, 400, { error: { code: 'bad_author', message: 'author 必须是 jiaming/qiaosheng/unknown' } });
    }
    const rawLimit = url.searchParams.get('limit');
    const limit = rawLimit ? Number(rawLimit) : 50;
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      return json(res, 400, { error: { code: 'limit_invalid', message: 'limit 必须在 1..200' } });
    }
    const cursorId = url.searchParams.get('cursor_id');
    const cursorDate = url.searchParams.get('cursor_date');
    try {
      const r = await d.calendarMariposa.withSignal(AbortSignal.timeout(10_000)).diaryList({
        author: rawAuthor as 'jiaming' | 'qiaosheng' | 'unknown' | undefined,
        limit,
        ...(cursorId ? { cursor: { memory_date: cursorDate || null, memory_id: cursorId } } : {}),
      });
      if (!r.ok) return json(res, 503, { error: { code: r.code, message: `读取日记列表失败（${r.code}）` } });
      return json(res, 200, r.result);
    } catch {
      return json(res, 503, { error: { code: 'MARIPOSA_UNREACHABLE', message: '无法连接 Mariposa' } });
    }
  }

  const diaryDetailMatch = /^GET \/api\/v1\/calendar\/diary\/([^/]+)$/.exec(route);
  if (diaryDetailMatch) {
    let memoryId: string;
    try { memoryId = decodeURIComponent(diaryDetailMatch[1]!); }
    catch { return json(res, 400, { error: { code: 'bad_request', message: '无效日记 ID' } }); }
    if (!d.calendarMariposa?.isConfigured()) {
      return json(res, 503, { error: { code: 'MARIPOSA_NOT_CONFIGURED', message: 'Mariposa 未配置' } });
    }
    try {
      const r = await d.calendarMariposa.withSignal(AbortSignal.timeout(10_000)).diaryGet(memoryId);
      if (!r.ok) {
        return json(res, r.httpStatus >= 400 && r.httpStatus < 500 ? r.httpStatus : 503, {
          error: { code: r.code, message: `读取日记详情失败（${r.code}）` },
        });
      }
      return json(res, 200, r.result);
    } catch {
      return json(res, 503, { error: { code: 'MARIPOSA_UNREACHABLE', message: '无法连接 Mariposa' } });
    }
  }

  return json(res, 404, { error: { code: 'not_found', message: '未找到日历接口' } });
}

// Owner-authenticated diary mapping. M owns authorship, dates, mood, read state, revisions, pin limits and symmetric deletion.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ClientBodyError, json, readJson } from '../http-leaf.ts';
import type { RequestDeps } from '../http.ts';
import type { DiaryWriteAction } from '../../integrations/mariposa/client.ts';

const writeActions: readonly string[] = ['create', 'update', 'pin', 'delete', 'delete.decide', 'delete.withdraw'];

export async function handleDiaryRoutes(req: IncomingMessage, res: ServerResponse, d: RequestDeps, route: string, url: URL): Promise<void> {
  const client = d.calendarMariposa;
  if (!client?.isConfigured()) return json(res, 503, { error: { code: 'MARIPOSA_NOT_CONFIGURED', message: 'Mariposa 未配置' } });
  const delReqActionMatch = /^POST \/api\/v1\/calendar\/diary\/delete-requests\/([^/]+)\/(decide|withdraw)$/.exec(route);
  const match = !delReqActionMatch && route !== 'GET /api/v1/calendar/diary/delete-requests'
    ? /^(GET|PATCH|POST|DELETE) \/api\/v1\/calendar\/diary\/([^/]+)(\/pin|\/delete)?$/.exec(route)
    : null;
  let memoryId = '';
  let requestId = '';
  if (delReqActionMatch) {
    try { requestId = decodeURIComponent(delReqActionMatch[1]!); }
    catch { return json(res, 400, { error: { code: 'bad_request', message: '无效删除申请 ID' } }); }
  } else if (match) {
    try { memoryId = decodeURIComponent(match[2]!); }
    catch { return json(res, 400, { error: { code: 'bad_request', message: '无效日记 ID' } }); }
  }
  try {
    const m = client.withSignal(AbortSignal.timeout(10_000)).withOriginTrigger('direct');
    let result;
    if (route === 'GET /api/v1/calendar/diary') {
      const author = url.searchParams.get('author') || undefined;
      if (author && !['jiaming', 'qiaosheng', 'unknown'].includes(author)) {
        return json(res, 400, { error: { code: 'bad_author', message: 'author 必须是 jiaming/qiaosheng/unknown' } });
      }
      const rawPinned = url.searchParams.get('pinned');
      if (rawPinned !== null && rawPinned !== 'true' && rawPinned !== 'false') {
        return json(res, 400, { error: { code: 'bad_pinned', message: 'pinned 必须是 true 或 false' } });
      }
      const rawUnread = url.searchParams.get('unread_only');
      if (rawUnread !== null && rawUnread !== 'true' && rawUnread !== 'false') {
        return json(res, 400, { error: { code: 'bad_unread', message: 'unread_only 必须是 true 或 false' } });
      }
      const rawLimit = url.searchParams.get('limit');
      const limit = rawLimit === null ? 50 : Number(rawLimit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
        return json(res, 400, { error: { code: 'limit_invalid', message: 'limit 必须在 1..200' } });
      }
      const cursorId = url.searchParams.get('cursor_id');
      const cursorCreated = url.searchParams.get('cursor_created_at');
      result = await m.diaryList({
        author: author as 'jiaming' | 'qiaosheng' | 'unknown' | undefined,
        limit,
        ...(rawPinned !== null ? { pinned: rawPinned === 'true' } : {}),
        ...(rawUnread !== null ? { unread_only: rawUnread === 'true' } : {}),
        ...(cursorId ? { cursor: { memory_date: url.searchParams.get('cursor_date') || null, memory_id: cursorId,
          ...(cursorCreated ? { created_at: cursorCreated } : {}) } } : {}),
      }, { owner: true });
    } else if (route === 'GET /api/v1/calendar/diary/delete-requests') {
      const status = url.searchParams.get('status') || undefined;
      const role = (url.searchParams.get('role') || 'all') as 'all' | 'approver' | 'requester';
      if (!['all', 'approver', 'requester'].includes(role)) {
        return json(res, 400, { error: { code: 'bad_request', message: 'role 必须是 all/approver/requester' } });
      }
      const mid = url.searchParams.get('memory_id') || undefined;
      const requestId = url.searchParams.get('request_id') || undefined;
      const afterId = url.searchParams.get('cursor_id'), afterTime = url.searchParams.get('cursor_created_at');
      if ((afterId === null) !== (afterTime === null)) return json(res,400,{error:{code:'invalid_cursor'}});
      result = await m.diaryDeleteList({ status, memory_id: mid, role, request_id: requestId,
        ...(afterId !== null && afterTime !== null ? {cursor:{created_at:afterTime,request_id:afterId}} : {}) }, true);
    } else if (route === 'POST /api/v1/calendar/diary/operation') {
      const key = req.headers['idempotency-key'];
      const body = await readJson(req, d, 1024) as { action?: unknown };
      if (typeof key !== 'string' || !key.trim() || key.length > 256
        || typeof body?.action !== 'string' || !writeActions.includes(body.action)) {
        return json(res, 400, { error: { code: 'bad_request', message: '请提供原操作的动作及 Idempotency-Key。' } });
      }
      result = await m.diaryOperationReceipt(body.action as DiaryWriteAction, key);
    } else if (match?.[1] === 'GET' && !match[3]) {
      const rawMark = url.searchParams.get('mark_read');
      result = await m.diaryGet(memoryId, { owner: true, markRead: rawMark !== 'false' });
    } else {
      const action: DiaryWriteAction | null =
        route === 'POST /api/v1/calendar/diary' ? 'create'
          : match?.[1] === 'PATCH' && !match[3] ? 'update'
            : match?.[1] === 'POST' && match[3] === '/pin' ? 'pin'
              : (match?.[1] === 'DELETE' && !match[3]) || (match?.[1] === 'POST' && match[3] === '/delete') ? 'delete'
                : delReqActionMatch?.[2] === 'decide' ? 'delete.decide'
                  : delReqActionMatch?.[2] === 'withdraw' ? 'delete.withdraw'
                    : null;
      if (!action) return json(res, 404, { error: { code: 'not_found', message: '未找到日记接口' } });
      const key = req.headers['idempotency-key'];
      if (typeof key !== 'string' || !key.trim() || key.length > 256) {
        return json(res, 400, { error: { code: 'IDEMPOTENCY_KEY_REQUIRED', message: '请提供此次操作的 Idempotency-Key，重试沿用原键。' } });
      }
      const allowEmptyBody = action === 'delete' || action === 'delete.withdraw';
      const rawBody = await readJson(req, d);
      const body = rawBody === null && allowEmptyBody ? {} : rawBody;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return json(res, 400, { error: { code: 'bad_request', message: '日记请求体必须是对象。' } });
      }
      const allowed = action === 'create' ? ['original_title', 'text', 'mood', 'our_words']
        : action === 'update' ? ['expected_version', 'original_title', 'text', 'mood', 'our_words', 'notify_again']
          : action === 'pin' ? ['pinned']
            : action === 'delete' ? ['reason']
              : action === 'delete.decide' ? ['decision', 'rejection_reason']
                : [];
      if (Object.keys(body).some(field => !allowed.includes(field))) {
        return json(res, 400, { error: { code: 'DIARY_FIELD_NOT_ALLOWED', message: '作者和写入日期由服务端记录，不允许传入未授权字段。' } });
      }
      const targetFields = action === 'create' ? {}
        : action === 'delete.decide' || action === 'delete.withdraw' ? { request_id: requestId }
          : { memory_id: memoryId };
      result = await m.diaryWrite(action, {
        ...body as Record<string, unknown>, ...targetFields,
      }, key, true);
    }
    if (!result.ok) {
      const unknown = req.method !== 'GET' && (result.httpStatus >= 500
        || result.httpStatus === 429 && !['RATE_LIMITED', 'QUOTA_EXCEEDED'].includes(result.code));
      return json(res, result.httpStatus >= 400 && result.httpStatus < 500 ? result.httpStatus : 503, {
        error: { code: unknown ? 'DIARY_OUTCOME_UNKNOWN' : result.code,
          message: unknown ? '日记操作结果暂时未知，请保留内容并沿用同一操作键重试。' : `日记操作失败（${result.code}）`,
          ...(result.detail ? { detail: result.detail } : {}) },
      });
    }
    return json(res, 200, result.result);
  } catch (error) {
    if (error instanceof ClientBodyError) throw error; // The HTTP boundary preserves local 400/413 errors.
    return json(res, 503, { error: { code: req.method === 'GET' ? 'MARIPOSA_UNREACHABLE' : 'DIARY_OUTCOME_UNKNOWN',
      message: req.method === 'GET' ? '无法连接 Mariposa' : '日记操作结果暂时未知，请保留内容并沿用同一操作键重试。' } });
  }
}

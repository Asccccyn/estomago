// Owner-authenticated diary mapping. M owns authorship, dates, revisions and pin limits.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ClientBodyError, json, readJson } from '../http-leaf.ts';
import type { RequestDeps } from '../http.ts';

export async function handleDiaryRoutes(req: IncomingMessage, res: ServerResponse, d: RequestDeps, route: string, url: URL): Promise<void> {
  const client = d.calendarMariposa;
  if (!client?.isConfigured()) return json(res, 503, { error: { code: 'MARIPOSA_NOT_CONFIGURED', message: 'Mariposa 未配置' } });
  const match = /^(GET|PATCH|POST) \/api\/v1\/calendar\/diary\/([^/]+)(\/pin)?$/.exec(route);
  let memoryId = '';
  if (match) {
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
      const rawLimit = url.searchParams.get('limit');
      const limit = rawLimit === null ? 50 : Number(rawLimit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
        return json(res, 400, { error: { code: 'limit_invalid', message: 'limit 必须在 1..200' } });
      }
      const cursorId = url.searchParams.get('cursor_id');
      result = await m.diaryList({
        author: author as 'jiaming' | 'qiaosheng' | 'unknown' | undefined,
        limit,
        ...(rawPinned !== null ? { pinned: rawPinned === 'true' } : {}),
        ...(cursorId ? { cursor: { memory_date: url.searchParams.get('cursor_date') || null, memory_id: cursorId } } : {}),
      });
    } else if (match?.[1] === 'GET' && !match[3]) {
      result = await m.diaryGet(memoryId);
    } else {
      const action = route === 'POST /api/v1/calendar/diary' ? 'create'
        : match?.[1] === 'PATCH' && !match[3] ? 'update'
          : match?.[1] === 'POST' && match[3] ? 'pin' : null;
      if (!action) return json(res, 404, { error: { code: 'not_found', message: '未找到日记接口' } });
      const key = req.headers['idempotency-key'];
      if (typeof key !== 'string' || !key.trim() || key.length > 256) {
        return json(res, 400, { error: { code: 'IDEMPOTENCY_KEY_REQUIRED', message: '请提供此次操作的 Idempotency-Key，重试沿用原键。' } });
      }
      const body = await readJson(req, d);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return json(res, 400, { error: { code: 'bad_request', message: '日记内容必须是对象。' } });
      }
      const allowed = action === 'create' ? ['original_title', 'text', 'our_words']
        : action === 'update' ? ['expected_version', 'original_title', 'text', 'our_words'] : ['pinned'];
      if (Object.keys(body).some(field => !allowed.includes(field))) {
        return json(res, 400, { error: { code: 'DIARY_FIELD_NOT_ALLOWED', message: '作者和写入日期由服务端记录，日记不能补档或删除。' } });
      }
      result = await m.diaryWrite(action, {
        ...body as Record<string, unknown>, ...(action !== 'create' ? { memory_id: memoryId } : {}),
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

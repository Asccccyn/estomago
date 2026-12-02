// 许愿星（superposition）HTTP 客户端——薄转发（她 2026-10-17 批准接入；2026-11-27 日历只读投影升级）。
// 三类凭据（都只经环境变量名引用，值不进日志/Git）：
//  - readonly：宿主开窗查临近纪念日 + 日历特殊日期月/日只读投影
//  - jiaming：char工具面身份（Bearer → 许愿星按 token 反推 actor=jiaming，他的操作归他名下）
//  - qiaosheng：宿主用户本人身份（仅日历星投影与显式点击详情，绝不用 jiaming 凭据代读宿主用户视图）
import type { Config } from '../../config/schema.ts';
import { ORIGIN_TRIGGER_HEADER, type OriginTrigger } from '../../runtime/origin-trigger.ts';

export type WishstarResult = { status: number; body: Record<string, unknown> };

export class WishstarClient {
  private baseUrl: string;
  private webUrl: string | null;
  private readonlyEnv: string;
  private jiamingEnv: string;
  private qiaoshengEnv: string;
  private deps: { fetch?: typeof fetch };
  private verifiedOwnerTokens = new Map<string, boolean>();

  constructor(config: Config['wishstar'], deps: { fetch?: typeof fetch } = {}) {
    this.baseUrl = config.base_url.replace(/\/$/, '');
    this.webUrl = config.web_url ? config.web_url.replace(/\/$/, '') : null;
    this.readonlyEnv = config.readonly_token_env;
    this.jiamingEnv = config.jiaming_token_env;
    this.qiaoshengEnv = config.qiaosheng_token_env ?? 'WISHSTAR_QIAOSHENG_TOKEN';
    this.deps = deps;
  }

  private token(env: string): string | null {
    const v = process.env[env];
    return typeof v === 'string' && v.length > 0 ? v : null;
  }

  /** D06/D07 硬边界：宿主用户本人凭据槽不得与 jiaming 凭据槽同名或同值。 */
  private ownerToken(): string | null {
    if (!this.qiaoshengEnv || this.qiaoshengEnv.trim() === this.jiamingEnv.trim()) return null;
    const owner = this.token(this.qiaoshengEnv);
    if (!owner) return null;
    const jiaming = this.token(this.jiamingEnv);
    if (jiaming && owner === jiaming) return null;
    return owner;
  }

  private async ensureOwnerIdentity(token: string, signal?: AbortSignal): Promise<WishstarResult | null> {
    const cached = this.verifiedOwnerTokens.get(token);
    if (cached === true) return null;
    if (cached === false) {
      return { status: 503, body: { error_code: 'WISHSTAR_OWNER_IDENTITY_MISMATCH', detail: '日历星凭据非宿主用户本人身份，已拒绝读取' } };
    }
    const me = await this.getJson('/api/auth/me', token, signal);
    if (me.status >= 200 && me.status < 300) {
      const ok = me.body.id === 'qiaosheng';
      this.verifiedOwnerTokens.set(token, ok);
      if (!ok) {
        return { status: 503, body: { error_code: 'WISHSTAR_OWNER_IDENTITY_MISMATCH', detail: `日历星凭据解析为 ${String(me.body.id ?? 'unknown')} 而非 qiaosheng，已拒绝` } };
      }
      return null;
    }
    if (me.status === 401 || me.status === 403) {
      return { status: 503, body: { error_code: 'WISHSTAR_OWNER_AUTH_FAILED', detail: '许愿星宿主用户本人凭据无效' } };
    }
    return me;
  }

  hasOwnerToken(): boolean {
    return this.ownerToken() !== null;
  }

  hasDateReaderToken(): boolean {
    const readonlyTok = this.readonlyEnv.trim() !== this.jiamingEnv.trim() ? this.token(this.readonlyEnv) : null;
    return readonlyTok !== null || this.ownerToken() !== null;
  }

  webBaseUrl(): string {
    return this.webUrl ?? this.baseUrl;
  }

  private async getJson(path: string, token: string, signal?: AbortSignal): Promise<WishstarResult> {
    try {
      const r = await (this.deps.fetch ?? globalThis.fetch.bind(globalThis))(
        `${this.baseUrl}${path}`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
          ...(signal ? { signal } : {}),
        },
      );
      const data = await r.json().catch(() => null) as Record<string, unknown> | null;
      if (data === null) return { status: 0, body: { error_code: 'WISHSTAR_BODY_UNREADABLE', detail: '响应体不可读' } };
      return { status: r.status, body: data };
    } catch {
      return { status: 0, body: { error_code: 'WISHSTAR_UNREACHABLE', detail: '许愿星服务不可达' } };
    }
  }

  /** 宿主面：临近纪念日（只读凭据；失败抛错由调用方降级） */
  async upcoming(days: number, signal?: AbortSignal): Promise<{ items: Array<{ name: string; date: string; days_until: number }> }> {
    const token = this.token(this.readonlyEnv);
    if (!token) throw new Error('WISHSTAR_READONLY_TOKEN 未配置');
    const r = await (this.deps.fetch ?? globalThis.fetch.bind(globalThis))(
      `${this.baseUrl}/api/special-dates/upcoming?days=${encodeURIComponent(days)}`,
      { headers: { Authorization: `Bearer ${token}` }, signal, cache: 'no-store' },
    );
    const body = await r.json().catch(() => ({})) as Record<string, unknown>;
    if (!r.ok) throw new Error(`WISHSTAR_${r.status}`);
    return body as { items: Array<{ name: string; date: string; days_until: number }> };
  }

  /** 日历只读投影：特殊日期按月（使用 readonly 凭据，退回经隔离校验的 qiaosheng；绝不用 jiaming）。 */
  async specialDatesMonth(month: string, signal?: AbortSignal): Promise<WishstarResult> {
    const readonlyTok = this.readonlyEnv.trim() !== this.jiamingEnv.trim() ? this.token(this.readonlyEnv) : null;
    const token = readonlyTok ?? this.ownerToken();
    if (!token) return { status: 503, body: { error_code: 'WISHSTAR_NOT_CONFIGURED', detail: '许愿星只读凭据未配置' } };
    return this.getJson(`/api/calendar/special-dates/month?month=${encodeURIComponent(month)}`, token, signal);
  }

  /** 日历只读投影：特殊日期按日（透传分页与 origin_group 至 S）。 */
  async specialDatesDay(
    date: string,
    optsOrSignal?: AbortSignal | { cursor?: string; limit?: number; originGroup?: 'normal' | 'unverified' },
    maybeSignal?: AbortSignal,
  ): Promise<WishstarResult> {
    const readonlyTok = this.readonlyEnv.trim() !== this.jiamingEnv.trim() ? this.token(this.readonlyEnv) : null;
    const token = readonlyTok ?? this.ownerToken();
    if (!token) return { status: 503, body: { error_code: 'WISHSTAR_NOT_CONFIGURED', detail: '许愿星只读凭据未配置' } };
    const isSignal = optsOrSignal && typeof (optsOrSignal as AbortSignal).aborted === 'boolean';
    const opts = isSignal ? {} : ((optsOrSignal as { cursor?: string; limit?: number; originGroup?: 'normal' | 'unverified' }) ?? {});
    const signal = isSignal ? (optsOrSignal as AbortSignal) : maybeSignal;
    const qs = new URLSearchParams({ date });
    if (opts.cursor) qs.set('cursor', opts.cursor);
    if (opts.limit) qs.set('limit', String(opts.limit));
    if (opts.originGroup) qs.set('origin_group', opts.originGroup);
    return this.getJson(`/api/calendar/special-dates/day?${qs.toString()}`, token, signal);
  }

  /** 日历只读投影：星月摘要（必须用经核验的宿主用户本人凭据，严禁用 jiaming 替代，零 view 副作用）。 */
  async starsCalendarMonth(month: string, signal?: AbortSignal): Promise<WishstarResult> {
    const token = this.ownerToken();
    if (!token) return { status: 503, body: { error_code: 'WISHSTAR_OWNER_TOKEN_NOT_CONFIGURED', detail: `${this.qiaoshengEnv} 未配置或与 jiaming 凭据冲突` } };
    const idErr = await this.ensureOwnerIdentity(token, signal);
    if (idErr) return idErr;
    return this.getJson(`/api/calendar/stars/month?month=${encodeURIComponent(month)}`, token, signal);
  }

  /** 日历只读投影：星单日分页与匿名隐藏占位（必须用经核验的宿主用户本人凭据，零 view 副作用）。 */
  async starsCalendarDay(
    date: string,
    opts: { cursor?: string; limit?: number; originGroup?: 'normal' | 'unverified' } = {},
    signal?: AbortSignal,
  ): Promise<WishstarResult> {
    const token = this.ownerToken();
    if (!token) return { status: 503, body: { error_code: 'WISHSTAR_OWNER_TOKEN_NOT_CONFIGURED', detail: `${this.qiaoshengEnv} 未配置或与 jiaming 凭据冲突` } };
    const idErr = await this.ensureOwnerIdentity(token, signal);
    if (idErr) return idErr;
    const qs = new URLSearchParams({ date });
    if (opts.cursor) qs.set('cursor', opts.cursor);
    if (opts.limit) qs.set('limit', String(opts.limit));
    if (opts.originGroup) qs.set('origin_group', opts.originGroup);
    return this.getJson(`/api/calendar/stars/day?${qs.toString()}`, token, signal);
  }

  /** 显式点击可读星详情（唯一触发 view/first_view 的入口；日历预加载/汇总不得调用）。 */
  async starDetail(kind: 'shared' | 'mine', starId: string, signal?: AbortSignal): Promise<WishstarResult> {
    const token = this.ownerToken();
    if (!token) return { status: 503, body: { error_code: 'WISHSTAR_OWNER_TOKEN_NOT_CONFIGURED', detail: `${this.qiaoshengEnv} 未配置或与 jiaming 凭据冲突` } };
    const idErr = await this.ensureOwnerIdentity(token, signal);
    if (idErr) return idErr;
    const path = kind === 'shared'
      ? `/api/stars/shared/${encodeURIComponent(starId)}`
      : `/api/stars/hidden/mine/${encodeURIComponent(starId)}`;
    return this.getJson(path, token, signal);
  }

  async partnerActivity(owner: boolean, before: number | null, signal: AbortSignal, noticeId?: string): Promise<WishstarResult> {
    const path = '/api/activity?limit=200' + (before === null ? '' : '&before=' + before)
      + (noticeId ? '&notice_id=' + encodeURIComponent(noticeId) : '');
    const token = owner ? this.ownerToken() : this.token(this.jiamingEnv);
    if (!token) return {status: 503, body: {error_code: 'WISHSTAR_ACTIVITY_NOT_CONFIGURED'}};
    if (owner) {
      const failure = await this.ensureOwnerIdentity(token, signal);
      if (failure) return failure;
    }
    const result = await this.getJson(path, token, signal);
    if (result.status === 200 && result.body.viewer !== (owner ? 'qiaosheng' : 'jiaming')) {
      return {status: 403, body: {error_code: 'WISHSTAR_ACTIVITY_IDENTITY_MISMATCH'}};
    }
    return result;
  }

  async starDispatch(action: 'acquire' | 'release', operationId: string, id: string, revision: string | undefined,
    signal: AbortSignal): Promise<WishstarResult> {
    const token = this.token(this.readonlyEnv);
    if (!token) return { status: 503, body: { error_code: 'WISHSTAR_NOT_CONFIGURED' } };
    const response = await (this.deps.fetch ?? globalThis.fetch.bind(globalThis))(
      this.baseUrl + '/api/internal/heartbeat/star-dispatch', {
        method: 'POST', redirect: 'error', signal,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, operation_id: operationId, star_id: id, revision }),
      });
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  }

  /** 模型面：以 jiaming 身份转发（幂等键由调用方派生；可携带受信触发来源头；错误原样上抛状态码）。
   *  P7（四仓审计 20261106）：signal 贯穿 fetch 与响应体读取——取消只停止本地等待
   *  与读取，不撤回已发出的写；已发出但响应未读完=结果未知，由调用方沿幂等键接管。 */
  async forward(
    method: 'GET' | 'POST',
    path: string,
    body?: Record<string, unknown>,
    idempotencyKey?: string,
    signal?: AbortSignal,
    originTrigger?: OriginTrigger,
  ): Promise<WishstarResult> {
    const token = this.token(this.jiamingEnv);
    if (!token) return { status: 503, body: { error_code: 'WISHSTAR_NOT_CONFIGURED', detail: 'WISHSTAR_JIAMING_TOKEN 未配置（能力缺口，如实拒绝）' } };
    if (signal?.aborted) return { status: 0, body: { error_code: 'WISHSTAR_CANCELLED', detail: '本地取消：请求未发出' } };
    try {
      const r = await (this.deps.fetch ?? globalThis.fetch.bind(globalThis))(
        `${this.baseUrl}${path}`,
        {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
            ...(originTrigger ? { [ORIGIN_TRIGGER_HEADER]: originTrigger } : {}),
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          cache: 'no-store',
          ...(signal ? { signal } : {}),
        },
      );
      let data: Record<string, unknown> | null;
      try {
        data = await r.json() as Record<string, unknown> | null;
      } catch {
        if (signal?.aborted || method === 'POST') {
          return { status: 0, body: { error_code: signal?.aborted ? 'WISHSTAR_CANCELLED_UNKNOWN' : 'WISHSTAR_BODY_UNREADABLE_UNKNOWN', detail: '响应体未读完：请求可能已发出、结果未知——同幂等键核对后再决定是否重试' } };
        }
        return { status: 0, body: { error_code: 'WISHSTAR_BODY_UNREADABLE', detail: '响应体不可读（读取中断/非 JSON）' } };
      }
      return { status: r.status, body: data ?? {} };
    } catch (err) {
      if (signal?.aborted) return { status: 0, body: { error_code: 'WISHSTAR_CANCELLED_UNKNOWN', detail: '本地取消：请求可能已发出，结果未知——同幂等键核对后再决定是否重试' } };
      void err;
      return { status: 0, body: { error_code: 'WISHSTAR_UNREACHABLE', detail: '许愿星服务不可达' } };
    }
  }
}

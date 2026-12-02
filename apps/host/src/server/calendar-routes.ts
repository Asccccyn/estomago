// server/calendar-routes.ts（2026-11-27 日历统一映射裁定升级）：
// 统一来源注册表 + 薄读聚合——不保存第二份正文、状态、作者或 DDL。
// 已明确退役的旧日历聚合分支（chat / reminders / future_notes / creations）已全部删除：
//   - 当天完整聊天留在聊天页日期查询；
//   - 通用提醒与未来留言调度继续由既有任务系统运行；
//   - 作品/相册/朋友圈/日记走各自专项入口。
// 业务时区固定 Asia/Shanghai，半开区间 [00:00, 次日 00:00)。
import type { Config } from '../config/schema.ts';
import type { MariposaClient } from '../integrations/mariposa/client.ts';
import type { WishstarClient } from '../integrations/wishstar/client.ts';
import type { SourceBindingService } from '../modules/sourcebinding/service.ts';

export type BuiltinCalendarSource = 'special_dates' | 'memory' | 'diary' | 'plans' | 'stars';
export type CalendarSource = BuiltinCalendarSource | (string & {});
export type SourceStatus = 'ready' | 'unavailable' | 'not_configured';
export type OriginGroup = 'normal' | 'unverified';
export type OccurrenceKind = 'special_date' | 'memory_event' | 'diary_written' | 'plan_due' | 'star_written' | 'star_opened' | (string & {});

/** 明确移出日历的来源：旧调用方请求时必须得到明确拒绝，绝不假装 ready 零条（§3.4）。 */
export const EXCLUDED_CALENDAR_SOURCES: Readonly<Record<string, string>> = Object.freeze({
  chat: '日历未收录该来源（chat）：当天完整聊天请使用聊天页的日期查询。',
  reminders: '日历未收录该来源（reminders）：通用提醒继续由调度器执行，不在日历铺开。',
  future_notes: '日历未收录该来源（future_notes）：未来留言继续按原投递调度执行，不在日历铺开。',
  creations: '日历未收录该来源（creations）：纪念作品归属各自专项入口，不在日历铺开。',
  moments: '日历未收录该来源（moments）：朋友圈归属专项入口，不在日历铺开。',
  albums: '日历未收录该来源（albums）：相册归属专项入口，不在日历铺开。',
});

export type CalendarDeps = {
  config: Config;
  mariposa?: MariposaClient | null;
  wishstar?: WishstarClient | null;
  sourceBinding?: SourceBindingService | null;
  timeoutMs?: number;
};

export type CalendarSourceMetadata = {
  source_key: string;
  display_name: string;
  authority: string;
  included: boolean;
  occurrence_kinds: readonly OccurrenceKind[];
  actions: readonly string[];
  refresh_policy: string;
};

export type MonthSourceDayPatch = {
  date: string;
  count: number;
  unverified?: number;
  unbound_memories?: number;
  hidden_written?: number;
};

export type CalendarEventDay = { date: string; confirmed: number; unverified: number };

export type CalendarEventSpan = {
  memory_id: string; anchor: string | null; start: string; end: string; origin_group: OriginGroup;
};

export type MonthSourceFetchResult = {
  jiaming_events?: CalendarEventDay[];
  jiaming_spans?: CalendarEventSpan[];
  status: SourceStatus;
  error?: string;
  days: MonthSourceDayPatch[];
  extra?: Record<string, unknown>;
};

export type DayItem = {
  source_ref: { service: string; kind: string; id: string } | null;
  title: string;
  detail: string | null;
  target: { kind: string; id: string; url?: string } | null;
  [extra: string]: unknown;
};

export type CalendarDaySourceResult = {
  date: string;
  source: string;
  origin_group: OriginGroup;
  status: SourceStatus;
  error?: string;
  items: DayItem[];
  next_cursor: string | null;
  has_more: boolean;
  unverified_count?: number;
  hidden_written?: { count: number; display_text: string };
  unverified_hidden_written?: { count: number; display_text: string };
  extra?: Record<string, unknown>;
};

export type CalendarSourceAdapter = CalendarSourceMetadata & {
  fetchMonth(deps: CalendarDeps, month: string): Promise<MonthSourceFetchResult>;
  fetchDay(
    deps: CalendarDeps,
    date: string,
    opts: { cursor: string | null; limit: number; originGroup: OriginGroup },
  ): Promise<CalendarDaySourceResult>;
};

export type MonthDaySummary = {
  date: string;
  counts: Record<string, number>;
  unverified: Record<string, number>;
  unbound_memories?: number;
  hidden_written_stars?: number;
};

export type CalendarMonthResult = {
  jiaming_events?: CalendarEventDay[];
  jiaming_spans?: CalendarEventSpan[];
  month: string;
  timezone: 'Asia/Shanghai';
  order: string[];
  sources: CalendarSourceMetadata[];
  days: MonthDaySummary[];
  source_status: Record<string, SourceStatus>;
  source_errors: Record<string, string>;
  memory_error?: string;
  plan_gaps?: { missing_due_count: number; unlinked_plan_buckets_count: number };
};

export type CalendarDaySummaryResult = {
  date: string;
  timezone: 'Asia/Shanghai';
  order: string[];
  sources: Record<string, {
    display_name: string;
    authority: string;
    status: SourceStatus;
    has_items: boolean;
    count?: number;
    unverified_count?: number;
    hidden_written_count?: number;
    error?: string;
  }>;
};

const SHANGHAI_OFFSET_MS = 8 * 3_600_000;
const DEFAULT_TIMEOUT_MS = 10_000;

/** 北京时间自然日半开区间 [00:00, 次日00:00) → UTC ISO 对。 */
export function shanghaiDayRange(dateStr: string): { startUtc: string; endUtc: string } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const y = Number(dateStr.slice(0, 4)), m = Number(dateStr.slice(5, 7)), d = Number(dateStr.slice(8, 10));
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const startMs = Date.UTC(y, m - 1, d) - SHANGHAI_OFFSET_MS;
  const check = new Date(startMs + SHANGHAI_OFFSET_MS);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  const endMs = startMs + 86_400_000;
  return { startUtc: new Date(startMs).toISOString(), endUtc: new Date(endMs).toISOString() };
}

/** 月内所有日期（YYYY-MM-DD 列表）。 */
export function monthDays(monthStr: string): string[] | null {
  if (!/^\d{4}-\d{2}$/.test(monthStr)) return null;
  const y = Number(monthStr.slice(0, 4)), m = Number(monthStr.slice(5, 7));
  if (m < 1 || m > 12) return null;
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const out: string[] = [];
  for (let d = 1; d <= daysInMonth; d++) out.push(`${monthStr}-${String(d).padStart(2, '0')}`);
  return out;
}

export class CalendarSourceRegistry {
  private readonly adapters = new Map<string, CalendarSourceAdapter>();

  register(adapter: CalendarSourceAdapter): this {
    if (!adapter.source_key || !/^[a-z0-9_]+$/.test(adapter.source_key)) {
      throw new Error(`Invalid calendar source_key: ${adapter.source_key}`);
    }
    this.adapters.set(adapter.source_key, adapter);
    return this;
  }

  get(sourceKey: string): CalendarSourceAdapter | undefined {
    return this.adapters.get(sourceKey);
  }

  keys(): string[] {
    return [...this.adapters.keys()];
  }

  list(): CalendarSourceAdapter[] {
    return [...this.adapters.values()];
  }

  metadata(): CalendarSourceMetadata[] {
    return this.list().map((a) => ({
      source_key: a.source_key,
      display_name: a.display_name,
      authority: a.authority,
      included: a.included,
      occurrence_kinds: a.occurrence_kinds,
      actions: a.actions,
      refresh_policy: a.refresh_policy,
    }));
  }
}

function timeoutSignal(deps: CalendarDeps): AbortSignal {
  return AbortSignal.timeout(deps.timeoutMs ?? DEFAULT_TIMEOUT_MS);
}

function mariposaStatusWhenMissing(deps: CalendarDeps): SourceStatus {
  return deps.config.integrations.mariposa.base_url ? 'unavailable' : 'not_configured';
}

function wishstarStatusWhenMissing(deps: CalendarDeps): SourceStatus {
  return deps.config.wishstar.enabled || deps.config.integrations.superposition.base_url
    ? 'unavailable'
    : 'not_configured';
}

const specialDatesAdapter: CalendarSourceAdapter = {
  source_key: 'special_dates',
  display_name: '纪念日与特殊日期',
  authority: 'superposition',
  included: true,
  occurrence_kinds: ['special_date'],
  actions: ['open_exchange'],
  refresh_policy: '修改特殊日期规则后刷新受影响月份',
  async fetchMonth(deps, month) {
    if (!deps.wishstar) return { status: wishstarStatusWhenMissing(deps), days: [] };
    if (!deps.wishstar.hasDateReaderToken()) return { status: 'not_configured', error: 'WISHSTAR_READONLY_TOKEN_MISSING', days: [] };
    const r = await deps.wishstar.specialDatesMonth(month, timeoutSignal(deps));
    if (r.status < 200 || r.status >= 300) {
      return { status: 'unavailable', error: String(r.body.error_code ?? `WISHSTAR_${r.status}`), days: [] };
    }
    const rawDays = Array.isArray(r.body.days) ? r.body.days as Array<{ date: string; total: number }> : [];
    return {
      status: 'ready',
      days: rawDays.map((row) => ({ date: row.date, count: Number(row.total ?? 0) })),
    };
  },
  async fetchDay(deps, date, opts) {
    const base: CalendarDaySourceResult = {
      date, source: 'special_dates', origin_group: opts.originGroup,
      status: 'ready', items: [], next_cursor: null, has_more: false,
    };
    // 特殊日期规则恒为已确认正常来源，unverified 分组严格返回空集（P1-7）
    if (opts.originGroup === 'unverified') return base;
    if (!deps.wishstar) { base.status = wishstarStatusWhenMissing(deps); return base; }
    if (!deps.wishstar.hasDateReaderToken()) { base.status = 'not_configured'; base.error = 'WISHSTAR_READONLY_TOKEN_MISSING'; return base; }
    const r = await deps.wishstar.specialDatesDay(
      date,
      { cursor: opts.cursor ?? undefined, limit: opts.limit, originGroup: opts.originGroup },
      timeoutSignal(deps),
    );
    if (r.status < 200 || r.status >= 300) {
      base.status = 'unavailable';
      base.error = String(r.body.error_code ?? `WISHSTAR_${r.status}`);
      return base;
    }
    const webBase = deps.wishstar.webBaseUrl();
    const rawItems = Array.isArray(r.body.items) ? r.body.items as Array<Record<string, unknown>> : [];
    const serverPaged = typeof r.body.has_more === 'boolean' && rawItems.length <= Math.max(1, Math.min(opts.limit || 50, 200));
    let page: Array<Record<string, unknown>>;
    let hasMore: boolean;
    let nextCursor: string | null;
    if (serverPaged) {
      page = rawItems;
      hasMore = Boolean(r.body.has_more);
      nextCursor = typeof r.body.next_cursor === 'string' ? r.body.next_cursor : null;
    } else {
      const sorted = [...rawItems].sort((a, b) => String(a.id ?? '').localeCompare(String(b.id ?? '')));
      const after = opts.cursor ?? null;
      const filtered = after ? sorted.filter((row) => String(row.id ?? '') > after) : sorted;
      const limit = Math.max(1, Math.min(opts.limit || 50, 200));
      page = filtered.slice(0, limit);
      hasMore = filtered.length > limit;
      nextCursor = hasMore && page.length > 0 ? String(page[page.length - 1]!.id ?? '') : null;
    }
    base.items = page.map((row) => {
      const id = String(row.id ?? '');
      return {
        source_ref: { service: 'superposition', kind: 'special_date', id },
        target: {
          kind: 'wishstar_exchange',
          id,
          url: `${webBase}/?view=flows&special_date_id=${encodeURIComponent(id)}`,
        },
        title: String(row.name ?? ''),
        detail: String(row.label ?? (row.type === 'anniversary' ? '纪念日' : '特殊日期')),
        date_type: row.type,
        label: row.label,
        recurring: Boolean(row.recurring),
        can_start_today: Boolean(row.can_start_today),
      };
    });
    base.has_more = hasMore;
    base.next_cursor = nextCursor;
    return base;
  },
};

const memoryAdapter: CalendarSourceAdapter = {
  source_key: 'memory',
  display_name: '记忆',
  authority: 'mariposa',
  included: true,
  occurrence_kinds: ['memory_event'],
  actions: ['open_detail', 'recalculate_source'],
  refresh_policy: '修订正文/补原文刷新原 memory_date；改 memory_date 刷新旧日与新日',
  async fetchMonth(deps, month) {
    if (!deps.mariposa?.isConfigured()) {
      return { status: mariposaStatusWhenMissing(deps), error: 'MARIPOSA_NOT_CONFIGURED', days: [] };
    }
    try {
      const r = await deps.mariposa.withSignal(timeoutSignal(deps)).memoryCalendar(month);
      if (!r.ok) return { status: 'unavailable', error: r.code, days: [] };
      const rawDays = Array.isArray(r.result.days)
        ? r.result.days as Array<{ date: string; total?: number; unbound?: number; unverified_total?: number }>
        : [];
      return {
        status: 'ready',
        ...(Array.isArray(r.result.jiaming_spans)
          ? { jiaming_spans: r.result.jiaming_spans as CalendarEventSpan[] } : {}),
        ...(Array.isArray(r.result.jiaming_events)
          ? { jiaming_events: r.result.jiaming_events as CalendarEventDay[] } : {}),
        days: rawDays.map((row) => ({
          date: row.date,
          count: Number(row.total ?? 0),
          unbound_memories: Number(row.unbound ?? 0),
          unverified: Number(row.unverified_total ?? 0),
        })),
      };
    } catch {
      return { status: 'unavailable', error: 'MARIPOSA_UNREACHABLE', days: [] };
    }
  },
  async fetchDay(deps, date, opts) {
    const base: CalendarDaySourceResult = {
      date, source: 'memory', origin_group: opts.originGroup,
      status: 'ready', items: [], next_cursor: null, has_more: false,
    };
    if (!deps.mariposa?.isConfigured()) {
      base.status = mariposaStatusWhenMissing(deps);
      base.error = 'MARIPOSA_NOT_CONFIGURED';
      return base;
    }
    try {
      const r = await deps.mariposa
        .withSignal(timeoutSignal(deps))
        .memoryCalendar(date, opts.cursor ?? undefined, opts.limit, opts.originGroup);
      if (!r.ok) {
        base.status = 'unavailable';
        base.error = r.code;
        return base;
      }
      const rows = Array.isArray(r.result.items)
        ? r.result.items as Array<{ memory_id: string; title: string | null; source_count: number; event_source_status?: string; origin_trigger?: string }>
        : [];
      base.items = rows.map((row) => {
        const job = deps.sourceBinding?.job(row.memory_id);
        const sourceCount = Number(row.source_count ?? 0);
        return {
          source_ref: { service: 'mariposa', kind: 'memory', id: row.memory_id },
          target: { kind: 'bucket_detail', id: row.memory_id },
          title: row.title || row.memory_id,
          detail: null,
          source_count: sourceCount,
          event_source_status: row.event_source_status ?? (sourceCount > 0 ? 'bound' : 'unbound'),
          origin_trigger: row.origin_trigger ?? 'unknown',
          status: job?.status ?? null,
          reason: job?.detail ?? null,
          revision: job?.revision ?? null,
        };
      });
      base.next_cursor = typeof r.result.next_cursor === 'string' ? r.result.next_cursor : null;
      base.has_more = Boolean(r.result.has_more ?? base.next_cursor);
      base.unverified_count = Number(r.result.unverified_count ?? 0);
      return base;
    } catch {
      base.status = 'unavailable';
      base.error = 'MARIPOSA_UNREACHABLE';
      return base;
    }
  },
};

const plansAdapter: CalendarSourceAdapter = {
  source_key: 'plans',
  display_name: '计划',
  authority: 'mariposa',
  included: true,
  occurrence_kinds: ['plan_due'],
  actions: ['open_detail', 'complete', 'cancel', 'update_due'],
  refresh_policy: '完成/取消刷新原 DDL 日；改 DDL 刷新旧 DDL 日与新 DDL 日',
  async fetchMonth(deps, month) {
    if (!deps.mariposa?.isConfigured()) {
      return { status: mariposaStatusWhenMissing(deps), error: 'MARIPOSA_NOT_CONFIGURED', days: [] };
    }
    try {
      const r = await deps.mariposa.withSignal(timeoutSignal(deps)).planCalendar(month);
      if (!r.ok) return { status: 'unavailable', error: r.code, days: [] };
      const rawDays = Array.isArray(r.result.days)
        ? r.result.days as Array<{ date: string; total?: number; unverified?: number }>
        : [];
      return {
        status: 'ready',
        days: rawDays.map((row) => ({
          date: row.date,
          count: Number(row.total ?? 0),
          unverified: Number(row.unverified ?? 0),
        })),
        extra: {
          missing_due_count: Number(r.result.missing_due_count ?? 0),
          unlinked_plan_buckets_count: Number(r.result.unlinked_plan_buckets_count ?? 0),
        },
      };
    } catch {
      return { status: 'unavailable', error: 'MARIPOSA_UNREACHABLE', days: [] };
    }
  },
  async fetchDay(deps, date, opts) {
    const base: CalendarDaySourceResult = {
      date, source: 'plans', origin_group: opts.originGroup,
      status: 'ready', items: [], next_cursor: null, has_more: false,
    };
    if (!deps.mariposa?.isConfigured()) {
      base.status = mariposaStatusWhenMissing(deps);
      base.error = 'MARIPOSA_NOT_CONFIGURED';
      return base;
    }
    try {
      const r = await deps.mariposa
        .withSignal(timeoutSignal(deps))
        .planCalendar(date, opts.cursor ?? undefined, opts.limit, opts.originGroup);
      if (!r.ok) {
        base.status = 'unavailable';
        base.error = r.code;
        return base;
      }
      const rows = Array.isArray(r.result.items) ? r.result.items as Array<Record<string, unknown>> : [];
      base.items = rows.map((p) => {
        const id = String(p.plan_id ?? '');
        return {
          source_ref: { service: 'mariposa', kind: 'plan', id },
          target: { kind: 'plan_detail', id },
          title: String(p.title ?? id),
          detail: typeof p.content === 'string' ? p.content : null,
          version: p.version,
          state: p.state,
          created_at: p.created_at ?? null,
          due_at: p.due_at ?? null,
          deadline_date: p.deadline_date ?? null,
          due_precision: p.due_precision ?? null,
          overdue: Boolean(p.overdue),
          completion_timing: p.completion_timing ?? null,
          completed_at: p.completed_at ?? null,
          abandoned_at: p.abandoned_at ?? null,
          origin_trigger: p.origin_trigger ?? 'unknown',
          links: Array.isArray(p.links) ? p.links : [],
        };
      });
      base.next_cursor = typeof r.result.next_cursor === 'string' ? r.result.next_cursor : null;
      base.has_more = Boolean(r.result.has_more ?? base.next_cursor);
      base.unverified_count = Number(r.result.unverified_count ?? 0);
      base.extra = {
        missing_due_count: Number(r.result.missing_due_count ?? 0),
        unlinked_plan_buckets_count: Number(r.result.unlinked_plan_buckets_count ?? 0),
      };
      return base;
    } catch {
      base.status = 'unavailable';
      base.error = 'MARIPOSA_UNREACHABLE';
      return base;
    }
  },
};

const starsAdapter: CalendarSourceAdapter = {
  source_key: 'stars',
  display_name: '许愿星',
  authority: 'superposition',
  included: true,
  occurrence_kinds: ['star_written', 'star_opened'],
  actions: ['open_detail'],
  refresh_policy: '拆星刷新原写入日与拆开日；回复只刷新当前原星详情',
  async fetchMonth(deps, month) {
    if (!deps.wishstar) return { status: wishstarStatusWhenMissing(deps), days: [] };
    if (!deps.wishstar.hasOwnerToken()) {
      return { status: 'not_configured', error: 'WISHSTAR_OWNER_TOKEN_NOT_CONFIGURED', days: [] };
    }
    const r = await deps.wishstar.starsCalendarMonth(month, timeoutSignal(deps));
    if (r.status < 200 || r.status >= 300) {
      return { status: 'unavailable', error: String(r.body.error_code ?? `WISHSTAR_${r.status}`), days: [] };
    }
    const rawDays = Array.isArray(r.body.days)
      ? r.body.days as Array<{ date: string; total?: number; hidden_written_count?: number; unverified_total?: number }>
      : [];
    return {
      status: 'ready',
      days: rawDays.map((row) => ({
        date: row.date,
        count: Number(row.total ?? 0),
        hidden_written: Number(row.hidden_written_count ?? 0),
        unverified: Number(row.unverified_total ?? 0),
      })),
    };
  },
  async fetchDay(deps, date, opts) {
    const base: CalendarDaySourceResult = {
      date, source: 'stars', origin_group: opts.originGroup,
      status: 'ready', items: [], next_cursor: null, has_more: false,
    };
    if (!deps.wishstar) { base.status = wishstarStatusWhenMissing(deps); return base; }
    if (!deps.wishstar.hasOwnerToken()) {
      base.status = 'not_configured';
      base.error = 'WISHSTAR_OWNER_TOKEN_NOT_CONFIGURED';
      return base;
    }
    const r = await deps.wishstar.starsCalendarDay(
      date,
      { cursor: opts.cursor ?? undefined, limit: opts.limit, originGroup: opts.originGroup },
      timeoutSignal(deps),
    );
    if (r.status < 200 || r.status >= 300) {
      base.status = 'unavailable';
      base.error = String(r.body.error_code ?? `WISHSTAR_${r.status}`);
      return base;
    }
    const rows = Array.isArray(r.body.items) ? r.body.items as Array<Record<string, unknown>> : [];
    base.items = rows.map((row) => {
      const id = String(row.star_id ?? '');
      const targetKind = String(row.target_kind ?? (row.visibility_kind === 'mine_private' ? 'star_mine' : 'star_shared'));
      return {
        source_ref: { service: 'superposition', kind: 'star', id },
        target: { kind: targetKind, id },
        title: String(row.preview || (row.visibility_kind === 'mine_private' ? '我的私人星' : '我们的星星')),
        detail: typeof row.note === 'string' ? row.note : null,
        visibility_kind: row.visibility_kind,
        author_id: row.author_id,
        author_name: row.author_name,
        opened_by: row.opened_by ?? null,
        opened_by_name: row.opened_by_name ?? null,
        written_date: row.written_date ?? null,
        opened_date: row.opened_date ?? null,
        matched_events: Array.isArray(row.matched_events) ? row.matched_events : [],
        event_origins: row.event_origins ?? {},
        occurrences: Array.isArray(row.occurrences) ? row.occurrences : [],
        source_label: row.source_label ?? null,
        mood_type: row.mood_type ?? null,
      };
    });
    base.next_cursor = typeof r.body.next_cursor === 'string' ? r.body.next_cursor : null;
    base.has_more = Boolean(r.body.has_more ?? base.next_cursor);
    if (r.body.hidden_written && typeof r.body.hidden_written === 'object') {
      const hw = r.body.hidden_written as { count?: unknown; display_text?: unknown };
      base.hidden_written = {
        count: Number(hw.count ?? 0),
        display_text: String(hw.display_text ?? '这颗星星当前不可见哦'),
      };
    }
    if (r.body.unverified_hidden_written && typeof r.body.unverified_hidden_written === 'object') {
      const uhw = r.body.unverified_hidden_written as { count?: unknown; display_text?: unknown };
      base.unverified_hidden_written = {
        count: Number(uhw.count ?? 0),
        display_text: String(uhw.display_text ?? '这颗星星当前不可见哦'),
      };
    }
    base.unverified_count = Number(r.body.unverified_count ?? 0);
    return base;
  },
};

const diaryAdapter: CalendarSourceAdapter = {
  source_key: 'diary',
  display_name: '日记',
  authority: 'mariposa',
  included: true,
  occurrence_kinds: ['diary_written'],
  actions: ['open_detail'],
  refresh_policy: '写/改/删日记后刷新对应上海写入日所在月份',
  async fetchMonth(deps, month) {
    if (!deps.mariposa?.isConfigured()) {
      return { status: mariposaStatusWhenMissing(deps), error: 'MARIPOSA_NOT_CONFIGURED', days: [] };
    }
    try {
      const r = await deps.mariposa.withSignal(timeoutSignal(deps)).diaryCalendar(month);
      if (!r.ok) return { status: 'unavailable', error: r.code, days: [] };
      const rawDays = Array.isArray(r.result.days)
        ? r.result.days as Array<{ date: string; total?: number }>
        : [];
      return {
        status: 'ready',
        days: rawDays.map((row) => ({ date: row.date, count: Number(row.total ?? 0) })),
      };
    } catch {
      return { status: 'unavailable', error: 'MARIPOSA_UNREACHABLE', days: [] };
    }
  },
  async fetchDay(deps, date, opts) {
    const base: CalendarDaySourceResult = {
      date, source: 'diary', origin_group: opts.originGroup,
      status: 'ready', items: [], next_cursor: null, has_more: false,
    };
    if (opts.originGroup === 'unverified') return base;
    if (!deps.mariposa?.isConfigured()) {
      base.status = mariposaStatusWhenMissing(deps);
      base.error = 'MARIPOSA_NOT_CONFIGURED';
      return base;
    }
    try {
      const r = await deps.mariposa
        .withSignal(timeoutSignal(deps))
        .diaryCalendar(date, opts.cursor ?? undefined, opts.limit);
      if (!r.ok) {
        base.status = 'unavailable';
        base.error = r.code;
        return base;
      }
      const rows = Array.isArray(r.result.items)
        ? r.result.items as Array<Record<string, unknown>>
        : [];
      base.items = rows.map((row) => {
        const id = String(row.memory_id ?? '');
        return {
          source_ref: { service: 'mariposa', kind: 'diary', id },
          target: { kind: 'diary_detail', id },
          memory_id: id,
          title: String(row.original_title ?? id),
          detail: typeof row.mood === 'string' && row.mood.trim() ? row.mood.trim() : null,
          author: String(row.author ?? 'unknown'),
          written_date: String(row.written_date ?? date),
          mood: typeof row.mood === 'string' ? row.mood : null,
          pinned: Boolean(row.pinned),
          unread: Boolean(row.unread),
          version: row.version,
        };
      });
      base.next_cursor = typeof r.result.next_cursor === 'string' ? r.result.next_cursor : null;
      base.has_more = Boolean(r.result.has_more ?? base.next_cursor);
      return base;
    } catch {
      base.status = 'unavailable';
      base.error = 'MARIPOSA_UNREACHABLE';
      return base;
    }
  },
};

export function createDefaultCalendarRegistry(): CalendarSourceRegistry {
  return new CalendarSourceRegistry()
    .register(specialDatesAdapter)
    .register(memoryAdapter)
    .register(diaryAdapter)
    .register(plansAdapter)
    .register(starsAdapter);
}

export const DEFAULT_CALENDAR_REGISTRY = createDefaultCalendarRegistry();

export async function buildCalendarMonth(
  deps: CalendarDeps,
  month: string,
  registry: CalendarSourceRegistry = DEFAULT_CALENDAR_REGISTRY,
): Promise<CalendarMonthResult | null> {
  const days = monthDays(month);
  if (!days) return null;

  const adapters = registry.list();
  const dayMap = new Map<string, MonthDaySummary>();
  const daySummaries: MonthDaySummary[] = [];
  for (const d of days) {
    const entry: MonthDaySummary = { date: d, counts: {}, unverified: {} };
    dayMap.set(d, entry);
    daySummaries.push(entry);
  }

  const sourceStatus: Record<string, SourceStatus> = {};
  const sourceErrors: Record<string, string> = {};
  let jiamingSpans: CalendarEventSpan[] | undefined;
  let jiamingEvents: CalendarEventDay[] | undefined;
  let planGaps: { missing_due_count: number; unlinked_plan_buckets_count: number } | undefined;

  const results = await Promise.all(
    adapters.map(async (adapter) => {
      try {
        return { adapter, res: await adapter.fetchMonth(deps, month) };
      } catch (err) {
        return {
          adapter,
          res: {
            status: 'unavailable' as SourceStatus,
            error: err instanceof Error ? err.message.slice(0, 120) : 'SOURCE_ERROR',
            days: [],
          },
        };
      }
    }),
  );

  for (const { adapter, res } of results) {
    sourceStatus[adapter.source_key] = res.status;
    if (res.error) sourceErrors[adapter.source_key] = res.error;
    if (res.status === 'ready') {
      for (const patch of res.days) {
        const slot = dayMap.get(patch.date);
        if (!slot) continue;
        if (patch.count > 0) slot.counts[adapter.source_key] = patch.count;
        if (patch.unverified && patch.unverified > 0) slot.unverified[adapter.source_key] = patch.unverified;
        if (adapter.source_key === 'memory' && patch.unbound_memories && patch.unbound_memories > 0) {
          slot.unbound_memories = patch.unbound_memories;
        }
        if (adapter.source_key === 'stars' && patch.hidden_written && patch.hidden_written > 0) {
          slot.hidden_written_stars = patch.hidden_written;
        }
      }
      if (adapter.source_key === 'memory') {
        jiamingEvents = res.jiaming_events;
        jiamingSpans = res.jiaming_spans;
      }
      if (adapter.source_key === 'plans' && res.extra) {
        planGaps = {
          missing_due_count: Number(res.extra.missing_due_count ?? 0),
          unlinked_plan_buckets_count: Number(res.extra.unlinked_plan_buckets_count ?? 0),
        };
      }
    }
  }

  return {
    month,
    timezone: 'Asia/Shanghai',
    order: registry.keys(),
    sources: registry.metadata(),
    days: daySummaries,
    ...(jiamingSpans ? { jiaming_spans: jiamingSpans } : {}),
    ...(jiamingEvents ? { jiaming_events: jiamingEvents } : {}),
    source_status: sourceStatus,
    source_errors: sourceErrors,
    ...(sourceErrors.memory ? { memory_error: sourceErrors.memory } : {}),
    ...(planGaps ? { plan_gaps: planGaps } : {}),
  };
}

export async function buildCalendarDaySummary(
  deps: CalendarDeps,
  date: string,
  registry: CalendarSourceRegistry = DEFAULT_CALENDAR_REGISTRY,
): Promise<CalendarDaySummaryResult | null> {
  if (!shanghaiDayRange(date)) return null;
  const adapters = registry.list();
  const sources: CalendarDaySummaryResult['sources'] = {};
  const results = await Promise.all(
    adapters.map(async (adapter) => {
      try {
        return {
          adapter,
          res: await adapter.fetchDay(deps, date, { cursor: null, limit: 1, originGroup: 'normal' }),
        };
      } catch {
        return {
          adapter,
          res: {
            date, source: adapter.source_key, origin_group: 'normal' as OriginGroup,
            status: 'unavailable' as SourceStatus, error: 'SOURCE_ERROR',
            items: [], next_cursor: null, has_more: false,
          },
        };
      }
    }),
  );
  for (const { adapter, res } of results) {
    const hiddenCount = res.hidden_written?.count ?? 0;
    const unverifiedCount = res.unverified_count ?? 0;
    sources[adapter.source_key] = {
      display_name: adapter.display_name,
      authority: adapter.authority,
      status: res.status,
      has_items: res.items.length > 0 || res.has_more || hiddenCount > 0 || unverifiedCount > 0,
      ...(hiddenCount > 0 ? { hidden_written_count: hiddenCount } : {}),
      ...(unverifiedCount > 0 ? { unverified_count: unverifiedCount } : {}),
      ...(res.error ? { error: res.error } : {}),
    };
  }
  return { date, timezone: 'Asia/Shanghai', order: registry.keys(), sources };
}

export type DayItemsLookupResult =
  | { ok: true; data: CalendarDaySourceResult }
  | { ok: false; httpStatus: number; code: string; message: string };

export async function buildCalendarDayItems(
  deps: CalendarDeps,
  date: string,
  source: string,
  opts: { cursor?: string | null; limit?: number; originGroup?: OriginGroup } = {},
  registry: CalendarSourceRegistry = DEFAULT_CALENDAR_REGISTRY,
): Promise<DayItemsLookupResult> {
  if (!shanghaiDayRange(date)) {
    return { ok: false, httpStatus: 400, code: 'bad_date', message: '日期非法' };
  }
  if (Object.prototype.hasOwnProperty.call(EXCLUDED_CALENDAR_SOURCES, source)) {
    return {
      ok: false,
      httpStatus: 400,
      code: 'SOURCE_NOT_IN_CALENDAR',
      message: EXCLUDED_CALENDAR_SOURCES[source]!,
    };
  }
  const adapter = registry.get(source);
  if (!adapter) {
    return {
      ok: false,
      httpStatus: 400,
      code: 'bad_source',
      message: `source 必须是 ${registry.keys().join('|')}`,
    };
  }
  const data = await adapter.fetchDay(deps, date, {
    cursor: opts.cursor ?? null,
    limit: opts.limit ?? 50,
    originGroup: opts.originGroup ?? 'normal',
  });
  return { ok: true, data };
}

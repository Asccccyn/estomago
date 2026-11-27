import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import { buildConfig } from '../../apps/host/src/config/schema.ts';
import { WishstarClient } from '../../apps/host/src/integrations/wishstar/client.ts';
import { auditAndBackfillOriginTriggers } from '../../scripts/backfill-origin-trigger.ts';

/** 极简 DOM 桩，用于直接运行仓内原始 apps/web/src/home/calendar.js 验证前端交互与合并逻辑。 */
class MiniElement {
  tagName: string;
  id = '';
  className = '';
  type = '';
  value = '';
  checked = false;
  hidden = false;
  disabled = false;
  open = false;
  href = '';
  target = '';
  rel = '';
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attrs: Record<string, string> = {};
  children: Array<MiniElement | { textContent: string }> = [];
  parent: MiniElement | null = null;
  listeners = new Map<string, Array<() => void>>();
  onclick: (() => unknown) | null = null;
  onchange: (() => unknown) | null = null;
  private _text = '';

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }
  get textContent(): string {
    if (this.children.length === 0) return this._text;
    return this.children.map((c) => c.textContent).join('');
  }
  set textContent(v: string) {
    this._text = String(v ?? '');
    this.children = [];
  }
  append(...nodes: Array<MiniElement | { textContent: string }>) {
    for (const n of nodes) {
      if (n instanceof MiniElement) n.parent = this;
      this.children.push(n);
    }
  }
  insertBefore(node: MiniElement, ref: MiniElement | null) {
    node.parent = this;
    const idx = ref ? this.children.indexOf(ref) : -1;
    if (idx >= 0) this.children.splice(idx, 0, node);
    else this.children.push(node);
  }
  replaceChildren(...nodes: Array<MiniElement | { textContent: string }>) {
    this._text = '';
    this.children = [];
    this.append(...nodes);
  }
  remove() {
    if (!this.parent) return;
    const idx = this.parent.children.indexOf(this);
    if (idx >= 0) this.parent.children.splice(idx, 1);
    this.parent = null;
  }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  getAttribute(k: string) { return this.attrs[k] ?? null; }
  addEventListener(ev: string, fn: () => void) {
    const arr = this.listeners.get(ev) ?? [];
    arr.push(fn);
    this.listeners.set(ev, arr);
  }
  dispatch(ev: string) {
    for (const fn of this.listeners.get(ev) ?? []) fn();
  }
  findAll(pred: (el: MiniElement) => boolean): MiniElement[] {
    const out: MiniElement[] = [];
    const walk = (node: MiniElement) => {
      if (pred(node)) out.push(node);
      for (const ch of node.children) {
        if (ch instanceof MiniElement) walk(ch);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel: string): MiniElement | null {
    if (sel.startsWith('button.')) {
      const cls = sel.slice('button.'.length);
      return this.findAll((el) => el.tagName === 'BUTTON' && el.className.split(/\s+/).includes(cls))[0] ?? null;
    }
    return null;
  }
}

function runCalendarJs(fetchImpl: (url: string, init?: RequestInit) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>) {
  const byId = new Map<string, MiniElement>();
  const ids = [
    'back', 'month', 'month-error', 'plan-gaps', 'grid', 'day', 'feedback', 'sections',
    'prev', 'next', 'refresh', 'tab-calendar', 'tab-diary', 'view-calendar', 'view-diary',
    'diary-feedback', 'diary-items',
  ];
  for (const id of ids) {
    const el = new MiniElement('div');
    el.id = id;
    byId.set(id, el);
  }
  const diaryAuthorBtns = ['', 'qiaosheng', 'jiaming'].map((a) => {
    const b = new MiniElement('button');
    b.dataset.diaryAuthor = a;
    return b;
  });

  const doc = {
    visibilityState: 'visible',
    getElementById: (id: string) => byId.get(id) ?? null,
    createElement: (tag: string) => new MiniElement(tag),
    createTextNode: (t: string) => ({ textContent: String(t) }),
    querySelectorAll: (sel: string) => (sel === '[data-diary-author]' ? diaryAuthorBtns : []),
    addEventListener: () => {},
  };

  const sandbox = {
    document: doc,
    window: { addEventListener: () => {} },
    location: { search: '', assign: () => {} },
    URLSearchParams,
    Intl,
    Date,
    Set,
    Map,
    Promise,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Error,
    encodeURIComponent,
    fetch: fetchImpl,
  };
  const src = fs.readFileSync(path.resolve(import.meta.dirname, '../../apps/web/src/home/calendar.js'), 'utf8');
  vm.runInNewContext(src, sandbox, { filename: 'calendar.js' });
  return { byId, diaryAuthorBtns };
}

const flush = () => new Promise((r) => setTimeout(r, 25));

test('P0-1/P1-3/P1-6/P1-7/P1-8：calendar.js 保留精确 DDL 时刻、完整桶不截断、动态第五源与分页、作者切换防串、混合来源星', async () => {
  const planUpdates: Array<Record<string, unknown>> = [];
  const requestedSources = new Set<string>();
  let unverifiedAttempts = 0;
  let resolveSlowQiaosheng!: (v: unknown) => void;
  const slowQiaosheng = new Promise((r) => { resolveSlowQiaosheng = r; });

  const { byId, diaryAuthorBtns } = runCalendarJs(async (rawUrl, init) => {
    const url = new URL(rawUrl, 'http://localhost');
    const p = url.pathname.replace(/^\/api\/v1\/calendar\//, '');
    if (p === 'month') {
      return {
        ok: true, status: 200,
        json: async () => ({
          month: '2026-11',
          sources: [
            { source_key: 'special_dates', display_name: '纪念日与特殊日期' },
            { source_key: 'memory', display_name: '记忆' },
            { source_key: 'plans', display_name: '计划' },
            { source_key: 'stars', display_name: '许愿星' },
            { source_key: 'reading_notes', display_name: '读书笔记' },
          ],
          days: [{ date: '2026-11-28', counts: { plans: 1, memory: 1, stars: 1, reading_notes: 1 }, unverified: {} }],
          source_status: { special_dates: 'ready', memory: 'ready', plans: 'ready', stars: 'ready', reading_notes: 'ready' },
          source_errors: {},
        }),
      };
    }
    if (p === 'day') {
      return {
        ok: true, status: 200,
        json: async () => ({
          date: '2026-11-28',
          order: ['special_dates', 'memory', 'plans', 'stars', 'reading_notes'],
          sources: {
            special_dates: { display_name: '纪念日与特殊日期', status: 'ready', has_items: false },
            memory: { display_name: '记忆', status: 'ready', has_items: true },
            plans: { display_name: '计划', status: 'ready', has_items: true },
            stars: { display_name: '许愿星', status: 'ready', has_items: true },
            reading_notes: { display_name: '读书笔记', status: 'ready', has_items: true },
          },
        }),
      };
    }
    if (p === 'day/items') {
      const src = url.searchParams.get('source')!;
      const grp = url.searchParams.get('origin_group') ?? 'normal';
      const cur = url.searchParams.get('cursor');
      requestedSources.add(`${src}:${grp}`);
      if (grp === 'unverified') {
        unverifiedAttempts += 1;
        if (unverifiedAttempts === 1 && src === 'memory') {
          return { ok: false, status: 503, json: async () => ({ error: { message: '临时不可用' } }) };
        }
        return {
          ok: true, status: 200,
          json: async () => ({
            items: src === 'memory'
              ? [{ source_ref: { id: 'm_unv_1' }, title: '待核实桶', source_count: 0, event_source_status: 'unbound' }]
              : [],
            has_more: false, next_cursor: null,
          }),
        };
      }
      if (src === 'plans') {
        return {
          ok: true, status: 200,
          json: async () => ({
            items: [{
              source_ref: { id: 'plan_exact' },
              title: '精确时刻计划',
              state: 'planned',
              version: 1,
              due_at: '2026-11-27T16:30:00Z',
              deadline_date: '2026-11-28',
              due_precision: 'datetime',
            }],
            has_more: false, next_cursor: null, unverified_count: 0,
          }),
        };
      }
      if (src === 'memory') {
        if (!cur) {
          return {
            ok: true, status: 200,
            json: async () => ({
              items: [{ source_ref: { id: 'm_full' }, title: '完整桶测试', source_count: 5, event_source_status: 'bound' }],
              has_more: true, next_cursor: 'm_full', unverified_count: 1,
            }),
          };
        }
        return {
          ok: true, status: 200,
          json: async () => ({
            items: [{ source_ref: { id: 'm_page2' }, title: '第二页记忆', source_count: 0, event_source_status: 'unbound' }],
            has_more: false, next_cursor: null, unverified_count: 1,
          }),
        };
      }
      if (src === 'stars') {
        return {
          ok: true, status: 200,
          json: async () => ({
            items: [{
              source_ref: { id: 'star_mix' },
              target: { kind: 'star_shared', id: 'star_mix' },
              title: '混合来源星',
              matched_events: ['star_opened'],
              occurrences: [
                { event: 'star_written', origin_trigger: 'unknown', origin_status: 'unverified' },
                { event: 'star_opened', origin_trigger: 'direct', origin_status: 'normal' },
              ],
            }],
            has_more: false, next_cursor: null, unverified_count: 0,
          }),
        };
      }
      if (src === 'reading_notes') {
        return {
          ok: true, status: 200,
          json: async () => ({
            items: [{ source_ref: { id: 'rn_1' }, title: '第五来源条目', detail: '动态注册' }],
            has_more: false, next_cursor: null,
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ items: [], has_more: false, next_cursor: null }) };
    }
    if (p === 'plans/plan_exact') {
      return {
        ok: true, status: 200,
        json: async () => ({
          plan_id: 'plan_exact',
          version: 1,
          title: '精确时刻计划',
          content: '00:30 截止',
          due_at: '2026-11-27T16:30:00Z',
          deadline_date: '2026-11-28',
          due_precision: 'datetime',
          links: [],
        }),
      };
    }
    if (p === 'plans/plan_exact/update') {
      planUpdates.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return { ok: true, status: 200, json: async () => ({ plan_id: 'plan_exact', version: 2 }) };
    }
    if (p === 'memory/m_full') {
      const cur = url.searchParams.get('cursor');
      if (!cur) {
        return {
          ok: true, status: 200,
          json: async () => ({
            memory_id: 'm_full',
            source_count: 5,
            event_source_status: 'bound',
            complete: false,
            next_cursor: 'p1',
            sections: {
              memory: { memory_date: '2026-11-28', text: '第一段正文。' },
              source: [
                { text: '第一条原文' + '甲'.repeat(70) + '尾部一号' },
                { text: '第二条原文' },
                { text: '第三条原文' },
                { text: '第四条原文' },
              ],
              relations: [
                { domain: 'plan_link', other: { plan_id: 'plan_exact', title: '精确时刻计划', state: 'planned' } },
              ],
            },
          }),
        };
      }
      return {
        ok: true, status: 200,
        json: async () => ({
          memory_id: 'm_full',
          source_count: 5,
          event_source_status: 'bound',
          complete: true,
          next_cursor: null,
          sections: {
            memory: { text: '第二段正文。' },
            categories: ['sweet'],
            mood: { tags: ['开心'], text: '后来页合并的心情' },
            keeps: [{ note: '永久留存标记' }],
            source: [{ text: '第五条原文完整可见尾部五号' }],
            relations: [
              { domain: 'memory_relation', relation_type: 'related_to', other: { memory_id: 'm_other', title: '普通记忆关系对象', date: '2026-11-01' } },
            ],
          },
        }),
      };
    }
    if (p === 'diary') {
      const a = url.searchParams.get('author') ?? '';
      if (a === 'qiaosheng') {
        const res = await slowQiaosheng;
        return { ok: true, status: 200, json: async () => res };
      }
      return {
        ok: true, status: 200,
        json: async () => ({
          items: [{ memory_id: 'd_jm', author: 'jiaming', original_title: 'char日记', memory_date: '2026-11-28', created_at: '2026-11-28T01:00:00Z', excerpt: '仅char' }],
          next_cursor: null,
        }),
      };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  });

  await flush();
  const sectionsEl = byId.get('sections')!;
  const allText = sectionsEl.textContent;

  // P1-7：动态请求并渲染了第五来源 reading_notes
  assert.ok(requestedSources.has('reading_notes:normal'), '页面必须动态请求注册表中的第五来源');
  assert.ok(allText.includes('第五来源条目'));

  // P1-8：混合来源星展示全部发生项标签
  assert.ok(allText.includes('写下（来源待核实）'), '混合来源星必须保留待核实写入标记');
  assert.ok(allText.includes('拆开'));

  // P1-6：日列表“加载更多”真实续取第二页
  const loadMoreBtn = sectionsEl.findAll((el) => el.tagName === 'BUTTON' && el.textContent === '加载更多')[0];
  assert.ok(loadMoreBtn, '存在续页按钮');
  await loadMoreBtn!.onclick!();
  await flush();
  assert.ok(sectionsEl.textContent.includes('第二页记忆'), '点击加载更多必须把第二页落屏');

  // P1-3：打开完整桶后合并多页分类/心情/留存/普通记忆关系/全部5条长原文（无60字和4条截断）
  const openBucketBtn = sectionsEl.findAll((el) => el.tagName === 'BUTTON' && el.textContent === '查看完整桶')[0]!;
  await openBucketBtn.onclick!();
  await flush();
  const bucketText = sectionsEl.textContent;
  assert.ok(bucketText.includes('sweet'), '合并后续页分类');
  assert.ok(bucketText.includes('后来页合并的心情'), '合并后续页心情');
  assert.ok(bucketText.includes('永久留存标记'), '展示留存标记');
  assert.ok(bucketText.includes('普通记忆关系对象'), '展示非 plan_link 普通记忆关系');
  assert.ok(bucketText.includes('尾部一号'), '长原文尾部不得被 60 字截断');
  assert.ok(bucketText.includes('第五条原文完整可见尾部五号'), '第五条原文不得被截断');

  // P0-1：打开精确时刻计划详情 → 原样保存零请求 → 仅改日期保留 00:30 时刻 → 勾选全天才转 YYYY-MM-DD
  const openPlanBtn = sectionsEl.findAll((el) => el.tagName === 'BUTTON' && el.textContent === '详情')[0]!;
  await openPlanBtn.onclick!();
  await flush();
  const dateInput = sectionsEl.findAll((el) => el.tagName === 'INPUT' && el.type === 'date')[0]!;
  const timeInput = sectionsEl.findAll((el) => el.tagName === 'INPUT' && el.type === 'time')[0]!;
  const allDayBox = sectionsEl.findAll((el) => el.tagName === 'INPUT' && el.type === 'checkbox')[0]!;
  const savePlanBtn = sectionsEl.findAll((el) => el.tagName === 'BUTTON' && el.textContent === '改计划日期')[0]!;
  assert.equal(dateInput.value, '2026-11-28');
  assert.equal(timeInput.value, '00:30');
  assert.equal(allDayBox.checked, false);

  // 原样点击保存：不得发 update 请求（绝不把 00:30 静默降成全天，也不推高版本）
  await savePlanBtn.onclick!();
  assert.equal(planUpdates.length, 0, '未改值点击保存不得写新版本');

  // 仅改日期到 2026-11-29：保留 00:30:00+08:00
  dateInput.value = '2026-11-29';
  await savePlanBtn.onclick!();
  await flush();
  assert.equal(planUpdates.length, 1);
  assert.equal(planUpdates[0]!.due_at, '2026-11-29T00:30:00+08:00');

  // 重新打开并显式勾选“全天”：才转为 YYYY-MM-DD
  const openPlanBtn2 = sectionsEl.findAll((el) => el.tagName === 'BUTTON' && el.textContent === '详情')[0]!;
  await openPlanBtn2.onclick!();
  await flush();
  const dateInput2 = sectionsEl.findAll((el) => el.tagName === 'INPUT' && el.type === 'date')[0]!;
  const allDayBox2 = sectionsEl.findAll((el) => el.tagName === 'INPUT' && el.type === 'checkbox')[0]!;
  const savePlanBtn2 = sectionsEl.findAll((el) => el.tagName === 'BUTTON' && el.textContent === '改计划日期')[0]!;
  allDayBox2.checked = true;
  allDayBox2.onchange!();
  dateInput2.value = '2026-11-29';
  await savePlanBtn2.onclick!();
  await flush();
  assert.equal(planUpdates.length, 2);
  assert.equal(planUpdates[1]!.due_at, '2026-11-29');

  // P1-6：待核实组展开失败时展示错误并可点重试恢复
  const unvDetails = sectionsEl.findAll((el) => el.tagName === 'DETAILS' && el.className === 'unverified')[0]!;
  unvDetails.open = true;
  unvDetails.dispatch('toggle');
  await flush();
  assert.ok(unvDetails.textContent.includes('临时不可用'));
  const retryBtn = unvDetails.findAll((el) => el.tagName === 'BUTTON' && el.textContent === '重试')[0]!;
  await retryBtn.onclick!();
  await flush();
  assert.ok(unvDetails.textContent.includes('待核实桶'));

  // P1-6：日记快速切换作者（qiaosheng 慢响应晚于 jiaming 返回）绝不串列表
  const qsBtn = diaryAuthorBtns[1]!;
  const jmBtn = diaryAuthorBtns[2]!;
  void qsBtn.onclick!();
  void jmBtn.onclick!();
  await flush();
  resolveSlowQiaosheng({
    items: [{ memory_id: 'd_qs', author: 'qiaosheng', original_title: '过期宿主用户日记', memory_date: '2026-11-28', created_at: '2026-11-28T01:00:00Z', excerpt: '不应落屏' }],
    next_cursor: null,
  });
  await flush();
  const diaryText = byId.get('diary-items')!.textContent;
  assert.ok(diaryText.includes('char日记'));
  assert.ok(!diaryText.includes('过期宿主用户日记'), '过期作者响应绝不得混入当前作者列表');
});

test('P1-11：Wishstar 配置拒绝角色环境变量碰撞，且客户端核验 /api/auth/me 阻止非宿主用户凭据读私人星', async () => {
  assert.throws(() => buildConfig({
    wishstar: {
      enabled: true,
      base_url: 'http://127.0.0.1:8321',
      web_url: null,
      readonly_token_env: 'WS_RO',
      jiaming_token_env: 'WS_SAME',
      qiaosheng_token_env: 'WS_SAME',
      upcoming_days: 3,
    },
  }), /qiaosheng_token_env/);

  const prevQs = process.env.TEST_WS_BAD_OWNER;
  const prevJm = process.env.TEST_WS_GOOD_JM;
  process.env.TEST_WS_BAD_OWNER = 'actually_jiaming_token_12345678901234567890';
  process.env.TEST_WS_GOOD_JM = 'different_jiaming_token_1234567890123456789';
  try {
    const cfg = buildConfig({
      wishstar: {
        enabled: true,
        base_url: 'http://127.0.0.1:8321',
        web_url: null,
        readonly_token_env: 'WS_RO_UNSET',
        jiaming_token_env: 'TEST_WS_GOOD_JM',
        qiaosheng_token_env: 'TEST_WS_BAD_OWNER',
        upcoming_days: 3,
      },
    });
    const called: string[] = [];
    const ws = new WishstarClient(cfg.wishstar, {
      fetch: (async (u: string) => {
        called.push(u);
        if (u.endsWith('/api/auth/me')) {
          return new Response(JSON.stringify({ id: 'jiaming', name: 'char' }), { status: 200 });
        }
        return new Response(JSON.stringify({ items: [{ star_id: 'SHOULD_NOT_REACH' }] }), { status: 200 });
      }) as unknown as typeof fetch,
    });
    const r = await ws.starsCalendarDay('2026-11-28');
    assert.equal(r.status, 503);
    assert.equal(r.body.error_code, 'WISHSTAR_OWNER_IDENTITY_MISMATCH');
    assert.ok(!called.some((u) => u.includes('/api/calendar/stars')), '身份非 qiaosheng 时绝不得请求星日历接口');
  } finally {
    if (prevQs === undefined) delete process.env.TEST_WS_BAD_OWNER; else process.env.TEST_WS_BAD_OWNER = prevQs;
    if (prevJm === undefined) delete process.env.TEST_WS_GOOD_JM; else process.env.TEST_WS_GOOD_JM = prevJm;
  }
});

test('P0-3：历史 origin_trigger 跨仓证据核对与精确回填（dry-run 报告 + 唯一回填 + 冲突/无证据保 unknown + 幂等）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'est-origin-bf-'));
  try {
    const ePath = path.join(dir, 'est.sqlite3');
    const mPath = path.join(dir, 'mariposa.sqlite3');
    const sPath = path.join(dir, 'superposition.sqlite3');

    const eDb = new DatabaseSync(ePath);
    eDb.exec(`
      CREATE TABLE background_runs(id TEXT PRIMARY KEY, kind TEXT NOT NULL);
      CREATE TABLE turns(id TEXT PRIMARY KEY, trigger TEXT NOT NULL);
      CREATE TABLE provider_requests(id TEXT PRIMARY KEY, turn_id TEXT, purpose TEXT, background_run_id TEXT);
      CREATE TABLE tool_side_effects(id TEXT PRIMARY KEY, turn_id TEXT, kind TEXT, state TEXT, verified INTEGER, memory_id TEXT, operation_id TEXT);
      CREATE TABLE heartbeat_actions(run_id TEXT, call_id TEXT, action_json TEXT);

      INSERT INTO background_runs VALUES ('run_hb_1', 'keepwarm');
      INSERT INTO background_runs VALUES ('run_auto_1', 'autonomous');
      INSERT INTO turns VALUES ('turn_chat_1', 'user');
      INSERT INTO turns VALUES ('turn_hb_1', 'keepwarm');
      INSERT INTO turns VALUES ('turn_auto_1', 'autonomous');
      INSERT INTO provider_requests VALUES ('pr1', 'turn_chat_1', 'chat', NULL);
      INSERT INTO provider_requests VALUES ('pr2', 'turn_hb_1', 'cache_keepalive', 'run_hb_1');
      INSERT INTO provider_requests VALUES ('pr3', 'turn_auto_1', 'proactive_turn', 'run_auto_1');

      -- 唯一 chat 证据（memory + 自动建 plan 经 operation_id 关联）
      INSERT INTO tool_side_effects VALUES ('e1', 'turn_chat_1', 'hold', 'committed', 1, 'mem_chat', 'op_chat_1');
      -- 唯一 heartbeat 证据
      INSERT INTO tool_side_effects VALUES ('e2', 'turn_hb_1', 'hold', 'committed', 1, 'mem_hb', 'op_hb_1');
      -- 冲突证据（chat + heartbeat 指向同一 mem_conflict）
      INSERT INTO tool_side_effects VALUES ('e3', 'turn_chat_1', 'hold', 'committed', 1, 'mem_conflict', 'op_cf_1');
      INSERT INTO tool_side_effects VALUES ('e4', 'turn_hb_1', 'hold', 'committed', 1, 'mem_conflict', 'op_cf_2');

      -- heartbeat_actions 证据：心跳写星 + 自主写星 + 聊天抽卡写星
      INSERT INTO heartbeat_actions VALUES ('run_hb_1', 'c1', '{"kind":"star_write","status":"committed","operationId":"op_star_hb","source":{"namespace":"superposition:star","id":"star_hb"}}');
      INSERT INTO heartbeat_actions VALUES ('run_auto_1', 'c2', '{"kind":"star_write","status":"committed","operationId":"op_star_auto","source":{"namespace":"superposition:star","id":"star_auto"}}');
      INSERT INTO heartbeat_actions VALUES ('turn_chat_1', 'c3', '{"kind":"star_open","status":"committed","operationId":"op_star_open","source":{"namespace":"superposition:star","id":"star_hb"}}');
    `);
    eDb.close();

    const mDb = new DatabaseSync(mPath);
    mDb.exec(`
      CREATE TABLE memories(memory_id TEXT PRIMARY KEY, current_version_no INTEGER, origin_trigger TEXT);
      CREATE TABLE memory_versions(memory_id TEXT, version_no INTEGER, authored_by TEXT);
      CREATE TABLE plans(id TEXT PRIMARY KEY, current_version_no INTEGER, origin_trigger TEXT);
      CREATE TABLE plan_versions(plan_id TEXT, version_no INTEGER, created_by TEXT);
      CREATE TABLE idempotency_records(capability TEXT, idempotency_key TEXT, status TEXT, result_ref TEXT);

      INSERT INTO memories VALUES ('mem_chat', 1, 'unknown'), ('mem_hb', 1, 'unknown'), ('mem_direct', 1, 'unknown'), ('mem_conflict', 1, 'unknown'), ('mem_no_ev', 1, 'unknown');
      INSERT INTO memory_versions VALUES ('mem_chat', 1, 'jiaming'), ('mem_hb', 1, 'jiaming'), ('mem_direct', 1, 'qiaosheng'), ('mem_conflict', 1, 'jiaming'), ('mem_no_ev', 1, 'jiaming');
      INSERT INTO plans VALUES ('plan_chat', 1, 'unknown'), ('plan_direct', 1, 'unknown'), ('plan_no_ev', 1, 'unknown');
      INSERT INTO plan_versions VALUES ('plan_chat', 1, 'jiaming'), ('plan_direct', 1, 'qiaosheng'), ('plan_no_ev', 1, 'jiaming');
      INSERT INTO idempotency_records VALUES ('memory.hold', 'op:op_chat_1', 'completed', '{"memory_id":"mem_chat","plan_ids":["plan_chat"]}');
    `);
    mDb.close();

    const sDb = new DatabaseSync(sPath);
    sDb.exec(`
      CREATE TABLE stars(id TEXT PRIMARY KEY, author_id TEXT, opened_at TEXT, opened_by TEXT, written_origin_trigger TEXT, opened_origin_trigger TEXT);
      INSERT INTO stars VALUES
        ('star_hb', 'jiaming', '2026-11-20T10:00:00', 'jiaming', 'unknown', NULL),
        ('star_auto', 'jiaming', NULL, NULL, 'unknown', NULL),
        ('star_qs', 'qiaosheng', '2026-11-21T10:00:00', 'qiaosheng', 'unknown', NULL),
        ('star_no_ev', 'jiaming', NULL, NULL, 'unknown', NULL);
    `);
    sDb.close();

    // 1. Dry-run 只读盘点：零写入
    const dry = auditAndBackfillOriginTriggers({ estomagoDb: ePath, mariposaDb: mPath, superpositionDb: sPath, apply: false });
    assert.equal(dry.mode, 'dry_run');
    assert.equal(dry.mariposa_memories!.uniquely_provable, 3);
    assert.deepEqual(dry.mariposa_memories!.provable_by_trigger, { chat: 1, direct: 1, heartbeat: 1, autonomous: 0 });
    assert.equal(dry.mariposa_memories!.conflicting, 1);
    assert.deepEqual(dry.mariposa_memories!.conflict_ids, ['mem_conflict']);
    assert.equal(dry.mariposa_memories!.no_evidence, 1);
    assert.equal(dry.mariposa_memories!.applied, 0);
    assert.equal(dry.mariposa_plans!.uniquely_provable, 2);
    assert.equal(dry.superposition_stars_written!.uniquely_provable, 3);
    assert.equal(dry.superposition_stars_opened!.uniquely_provable, 2);

    // 2. --apply 精确回填
    const applied = auditAndBackfillOriginTriggers({ estomagoDb: ePath, mariposaDb: mPath, superpositionDb: sPath, apply: true });
    assert.equal(applied.mariposa_memories!.applied, 3);
    assert.equal(applied.mariposa_plans!.applied, 2);
    assert.equal(applied.superposition_stars_written!.applied, 3);
    assert.equal(applied.superposition_stars_opened!.applied, 2);

    // 核验实际落库结果：冲突与无证据项保持 unknown
    const mCheck = new DatabaseSync(mPath, { readOnly: true });
    const memMap = Object.fromEntries(
      (mCheck.prepare('SELECT memory_id, origin_trigger FROM memories').all() as Array<{ memory_id: string; origin_trigger: string }>)
        .map((r) => [r.memory_id, r.origin_trigger]),
    );
    mCheck.close();
    assert.deepEqual(memMap, {
      mem_chat: 'chat',
      mem_hb: 'heartbeat',
      mem_direct: 'direct',
      mem_conflict: 'unknown',
      mem_no_ev: 'unknown',
    });

    // 3. 再次 --apply 幂等（0 行更新）
    const again = auditAndBackfillOriginTriggers({ estomagoDb: ePath, mariposaDb: mPath, superpositionDb: sPath, apply: true });
    assert.equal(again.mariposa_memories!.applied, 0);
    assert.equal(again.mariposa_plans!.applied, 0);
    assert.equal(again.superposition_stars_written!.applied, 0);
    assert.equal(again.superposition_stars_opened!.applied, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

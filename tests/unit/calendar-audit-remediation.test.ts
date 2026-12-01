import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { buildConfig } from '../../apps/host/src/config/schema.ts';
import { WishstarClient } from '../../apps/host/src/integrations/wishstar/client.ts';
import { auditAndBackfillOriginTriggers } from '../../scripts/backfill-origin-trigger.ts';
import { createCalendarDiaryOperations } from '../../apps/web/src/home/diary-operation.js';
import { diaryWordsPatch, diaryWriteRejected, storedDiaryWords } from '../../packages/contracts/src/diary-operations.mjs';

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
  readOnly = false;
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
  get isConnected() { return this.parent !== null; }
  get firstElementChild() { return this.children.find(child => child instanceof MiniElement); }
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
    for (const child of this.children) if (child instanceof MiniElement) child.parent = null;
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
    'back', 'record-date', 'month-error', 'plan-gaps', 'day', 'feedback', 'span-records', 'sections',
    'prev', 'next', 'refresh', 'tab-calendar', 'tab-diary', 'view-calendar', 'view-diary',
    'diary-feedback', 'diary-items', 'diary-create', 'diary-editor', 'diary-pending', 'diary-pinned', 'diary-unread', 'diary-delete-requests', 'diary-refresh', 'diary-pin-summary',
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
    window: { addEventListener: () => {}, confirm: () => true },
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
    crypto: webcrypto,
    createCalendarDiaryOperations,
    diaryWordsPatch,
    diaryWriteRejected,
    storedDiaryWords,
    fetch: fetchImpl,
  };
  const diarySrc = fs.readFileSync(path.resolve(import.meta.dirname, '../../apps/web/src/home/diary-notebook.js'), 'utf8')
    .replace(/^import .+from "(?:\.\/diary-operation\.js|[.\/]+packages\/contracts\/src\/diary-operations\.mjs)"\n/gm, '')
    .replace('export function createDiaryNotebook', 'function createDiaryNotebook');
  vm.runInNewContext(diarySrc, sandbox, { filename: 'diary-notebook.js' });
  const src = fs.readFileSync(path.resolve(import.meta.dirname, '../../apps/web/src/home/calendar.js'), 'utf8')
    .replace(/^import \{ createDiaryNotebook \} from '.\/diary-notebook.js'\n/m, '');
  vm.runInNewContext(src, sandbox, { filename: 'calendar.js' });
  return { byId, diaryAuthorBtns };
}

const flush = () => new Promise((r) => setTimeout(r, 25));

test('P0-1/P1-3/P1-6/P1-7/P1-8：calendar.js 保留精确 DDL 时刻、完整桶不截断、动态第五源与分页、作者切换防串、混合来源星', async () => {
  const planUpdates: Array<Record<string, unknown>> = [];
  const requestedSources = new Set<string>();
  let unverifiedAttempts = 0;
  let diaryPage2Attempts = 0;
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
              due_at: '2026-11-27T16:30:45.123456Z',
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
          due_at: '2026-11-27T16:30:45.123456Z',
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
              mood: [{ tags: ['开心'], text: '长心情前段', partial_item: true, item_index: null, text_range: [0, 5] }],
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
            mood: [{ tags: ['开心'], text: '后来页合并的心情尾部', partial_item: true, item_index: null, text_range: [5, 15] }],
            keeps: { marks: [{ mark_id: 'kp_act', memory_id: 'm_full', owner: 'qiaosheng', created_at: '2026-11-28T01:00:00Z', revoked_at: null }], active_keepers: ['qiaosheng'] },
            source: [{ text: '第五条原文完整可见尾部五号' }],
            relations: [
              { domain: 'memory_relation', relation_type: 'related_to', other: { memory_id: 'm_other', title: '普通记忆关系对象', date: '2026-11-01' } },
            ],
          },
        }),
      };
    }
    if (p === 'memory/m_page2') {
      // 二轮复审 P1-2：M 无事件原文时返回 EVENT_SOURCE_UNBOUND 哨兵对象，前端不得显示为“已绑定原文（0 条可读，1 条暂不可读）”
      return {
        ok: true, status: 200,
        json: async () => ({
          memory_id: 'm_page2',
          source_count: 0,
          event_source_status: 'unbound',
          complete: true,
          next_cursor: null,
          sections: {
            memory: { memory_date: '2026-11-28', text: '无原文的桶' },
            categories: ['daily'],
            keeps: {
              marks: [{ mark_id: 'kp_rev', memory_id: 'm_page2', owner: 'qiaosheng', created_at: '2026-11-27T01:00:00Z', revoked_at: '2026-11-28T02:00:00Z' }],
              active_keepers: [],
            },
            source: [{ unavailable: true, reason: 'EVENT_SOURCE_UNBOUND' }],
          },
        }),
      };
    }
    if (p === 'diary') {
      const a = url.searchParams.get('author') ?? '';
      const cid = url.searchParams.get('cursor_id');
      if (a === 'qiaosheng') {
        const res = await slowQiaosheng;
        return { ok: true, status: 200, json: async () => res };
      }
      if (cid) {
        diaryPage2Attempts += 1;
        if (diaryPage2Attempts === 1) {
          return { ok: false, status: 503, json: async () => ({ error: { message: '日记续页 503' } }) };
        }
        return {
          ok: true, status: 200,
          json: async () => ({
            items: [{ memory_id: 'd_jm_2', author: 'jiaming', original_title: 'char日记第二页', memory_date: '2026-11-27', created_at: '2026-11-27T01:00:00Z', excerpt: '重试成功' }],
            next_cursor: null,
          }),
        };
      }
      return {
        ok: true, status: 200,
        json: async () => ({
          items: [{ memory_id: 'd_jm', author: 'jiaming', original_title: 'char日记', memory_date: '2026-11-28', created_at: '2026-11-28T01:00:00Z', excerpt: '仅char' }],
          next_cursor: { memory_date: '2026-11-28', memory_id: 'd_jm' },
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

  // P1-3 & 二轮 P1-2：打开完整桶后合并多页分类/分片长心情/真实 keeps 对象/普通记忆关系/全部5条长原文
  const openBucketBtns = sectionsEl.findAll((el) => el.tagName === 'BUTTON' && el.textContent === '查看完整桶');
  await openBucketBtns[0]!.onclick!();
  await flush();
  const bucketText = sectionsEl.textContent;
  assert.ok(bucketText.includes('sweet'), '合并后续页分类');
  assert.ok(bucketText.includes('长心情前段后来页合并的心情尾部'), '合并数组分片长心情全段');
  assert.ok(bucketText.includes('留存标记：') && bucketText.includes('留存人：我'), '按 M 真实 keeps 对象渲染留存人及留存标记');
  assert.ok(bucketText.includes('普通记忆关系对象'), '展示非 plan_link 普通记忆关系');
  assert.ok(bucketText.includes('尾部一号'), '长原文尾部不得被 60 字截断');
  assert.ok(bucketText.includes('第五条原文完整可见尾部五号'), '第五条原文不得被截断');

  // 二轮 P1-2 & 三轮 P1-1：无事件原文显示“缺少原文”+“DS 一键匹配”；已撤销留存标记按 M owner/revoked_at 显示“我：已撤销（2026-11-28）”且不得误显“留存人”或“我：留存”
  await openBucketBtns[1]!.onclick!();
  await flush();
  const page2Detail = openBucketBtns[1]!.parent!.parent!.findAll((el) => el.className === 'detail-box')[0]!;
  assert.ok(page2Detail.textContent.includes('缺少原文'));
  assert.ok(!page2Detail.textContent.includes('已绑定原文'));
  assert.ok(page2Detail.textContent.includes('我：已撤销（2026-11-28）'), '已撤销留存必须显示作者与撤销状态');
  assert.ok(!page2Detail.textContent.includes('留存人：'), 'active_keepers 为空时不得显示留存人');
  assert.ok(!page2Detail.textContent.includes('我：留存'), '已撤销标记不得再显示为留存');
  assert.ok(page2Detail.findAll((el) => el.tagName === 'BUTTON' && el.textContent === 'DS 一键匹配').length === 1);

  // P0-1 & 二轮 P1-5：打开精确时刻（含小数秒 .123456）计划详情 → 原样保存零请求 → 仅改日期保留 00:30:45.123456+08:00 → 勾选全天才转 YYYY-MM-DD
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

  // 仅改日期到 2026-11-29：保留 00:30:45.123456+08:00
  dateInput.value = '2026-11-29';
  await savePlanBtn.onclick!();
  await flush();
  assert.equal(planUpdates.length, 1);
  assert.equal(planUpdates[0]!.due_at, '2026-11-29T00:30:45.123456+08:00');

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

  // 二轮复审残项：日记第二页 503 失败后按钮恢复可点并可重试成功
  const diaryMoreBtn = byId.get('diary-items')!.querySelector('button.diary-load-more')!;
  assert.ok(diaryMoreBtn);
  await diaryMoreBtn.onclick!();
  await flush();
  assert.equal(diaryMoreBtn.disabled, false, '日记续页失败后不得持续禁用');
  assert.ok(diaryMoreBtn.textContent.includes('重试'));
  await diaryMoreBtn.onclick!();
  await flush();
  assert.ok(byId.get('diary-items')!.textContent.includes('char日记第二页'));
});

test('日记真实前端：今日写入、话语、幂等重试、作者编辑冲突保草稿和 pin 不伪成功', async () => {
  const entries = [{
    memory_id: 'diary_char', author: 'jiaming', original_title: 'char的日记',
    written_date: '2026-11-30', memory_date: '2026-11-30', created_at: '2026-11-30T00:00:00Z', updated_at: '2026-11-30T00:00:00Z',
    text: '日记正文', excerpt: '日记正文', version: 1, pinned: false,
    our_words: [{ word_id: 'word_1', speaker: 'jiaming', text: '记得这句话' }],
  }];
  const writes: Array<{ path: string; method: string; args: Record<string, unknown>; key: string }> = [];
  let creates = 0, edits = 0, pins = 0;
  const summary = () => ({ total: entries.filter(e => e.pinned).length, qiaosheng: entries.filter(e => e.pinned && e.author === 'qiaosheng').length, limit: 10, qiaosheng_limit: 5 });
  const response = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => JSON.parse(JSON.stringify(data)) });
  const { byId } = runCalendarJs(async (raw, init) => {
    const url = new URL(raw, 'http://localhost');
    const route = url.pathname.replace(/^\/api\/v1\/calendar\//, '');
    if (init?.method && init.method !== 'GET') {
      const args = JSON.parse(String(init.body));
      const key = (init.headers as Record<string, string>)['Idempotency-Key'];
      writes.push({ path: route, method: init.method, args, key });
      if (route === 'diary/operation') return response({diary_operation_status:'unknown'});
      if (route === 'diary' && init.method === 'POST') {
        if (++creates === 1) return response({ error: { code: 'TEMPORARY', message: '暂时未能保存' } }, 503);
        const saved = { ...entries[0]!, memory_id: 'diary_owner', author: 'qiaosheng', ...args,
          our_words: (args.our_words ?? []).map((word: {speaker:string;text:string}, i: number) => ({...word,word_id:'saved_'+i})) };
        entries.push(saved);
        return response({ ...saved, pin_summary: summary() });
      }
      if (route === 'diary/diary_owner' && init.method === 'PATCH') {
        const owner = entries.find(entry => entry.memory_id === 'diary_owner')!;
        if (++edits === 1) {
          owner.version = 2; owner.text = '另一端的新版本';
          owner.our_words.push({ word_id:'other_session', speaker:'jiaming', text:'另一端新增的话' });
          return response({ error: { code: 'VERSION_CONFLICT', message: '日记已被修改' } }, 409);
        }
        Object.assign(owner, args, { version: 3 });
        return response({ ...owner, pin_summary: summary() });
      }
      if (route === 'diary/diary_char/pin') {
        if (++pins === 1) return response({ error: { code: 'DIARY_PIN_LIMIT', message: '名额已满' } }, 409);
        entries[0]!.pinned = args.pinned;
        return response({ memory_id: 'diary_char', pinned: args.pinned, pin_summary: summary() });
      }
      throw new Error('意外写入路径 ' + route);
    }
    if (route === 'diary') return response({ items: entries.filter(e => url.searchParams.get('pinned') !== 'true' || e.pinned), next_cursor: null, pin_summary: summary() });
    if (route.startsWith('diary/')) return response({ ...entries.find(e => e.memory_id === route.slice(6)), pin_summary: summary() });
    return response({});
  });
  await byId.get('tab-diary')!.onclick!(); await flush();
  await byId.get('diary-create')!.onclick!();
  const composer = byId.get('diary-editor')!;
  const input = (box: MiniElement, name: string) => box.findAll(el => el.getAttribute('aria-label') === name)[0]!;
  const button = (box: MiniElement, text: string) => box.findAll(el => el.tagName === 'BUTTON' && el.textContent === text)[0]!;
  input(composer, '日记标题').value = '今天回忆昨天';
  input(composer, '日记正文').value = '我的日记草稿';
  await button(composer, '添加一句话').onclick!();
  input(composer, '这句话的说话人').value = 'jiaming';
  input(composer, '我们的话').value = '一句没有绑定原文的话';
  await button(composer, '保存日记').onclick!();
  assert.equal(input(composer, '日记正文').value, '我的日记草稿');
  assert.ok(composer.textContent.includes('保存结果待确认'));
  assert.equal(input(composer, '日记正文').readOnly, true);
  await button(composer, '重试确认').onclick!(); await flush();
  assert.equal(writes[0]!.key, writes[1]!.key, '相同草稿重试使用相同幂等键');
  assert.equal(writes[0]!.key, writes[2]!.key);
  assert.deepEqual(writes[2]!.args, { original_title: '今天回忆昨天', text: '我的日记草稿', our_words: [{ speaker: 'jiaming', text: '一句没有绑定原文的话' }] });
  assert.equal(composer.children.length, 0, '保存成功后关闭创作表单');

  const list = byId.get('diary-items')!;
  await button(list, '编辑日记').onclick!();
  input(list, '日记正文').value = '保留我的修改草稿';
  await button(list, '保存日记').onclick!();
  assert.equal(input(list, '日记正文').value, '保留我的修改草稿');
  assert.equal(button(list, '保存日记').disabled, true);
  await button(list, '读取新版本，保留草稿').onclick!();
  assert.ok(list.textContent.includes('另一端的新版本'));
  assert.equal(input(list, '日记正文').value, '保留我的修改草稿');
  await button(list, '保存日记').onclick!(); await flush();
  const editWrites = writes.filter(w => w.method === 'PATCH');
  assert.equal(editWrites[0]!.args.expected_version, 1);
  assert.equal(editWrites[1]!.args.expected_version, 2);
  assert.equal(editWrites[1]!.args.text, '保留我的修改草稿');
  assert.ok(editWrites.every(w => !('our_words' in w.args)));
  assert.deepEqual(entries.find(row => row.memory_id === 'diary_owner')!.our_words.map(word => word.word_id), ['saved_0','other_session']);
  assert.equal(entries[0]!.author, 'jiaming', '编辑请求不改变原作者');
  assert.ok(editWrites.every(w => !('author' in w.args) && !('memory_date' in w.args) && !('written_date' in w.args)));

  const pin = button(list, 'pin 到开窗包');
  await pin.onclick!();
  assert.equal(pin.textContent, 'pin 到开窗包');
  assert.equal(pin.disabled, false);
  assert.ok(list.textContent.includes('名额已满'));
  await pin.onclick!();
  assert.equal(pin.textContent, '取消 pin');
  assert.equal(byId.get('diary-pin-summary')!.textContent, '开窗日记 1/10 条，其中我的日记 0/5 条。');
  const pinWrites = writes.filter(w => w.path.endsWith('/pin'));
  assert.notEqual(pinWrites[0]!.key, pinWrites[1]!.key);
  await byId.get('diary-pinned')!.onclick!(); await flush();
  assert.equal(list.findAll(el => el.tagName === 'ARTICLE').length, 1);
  await button(list, '取消 pin').onclick!(); await flush();
  assert.equal(list.findAll(el => el.tagName === 'ARTICLE').length, 0);
  assert.equal(entries.length, 2, '取消 pin 不删除日记');
});

test('日记保存生命周期：413 可缩短草稿，丢响应后限流保留原键，STALE 读取同篇再编辑', async () => {
  const writes: Array<{ path: string; method: string; args: Record<string, unknown>; key: string }> = [];
  const summary = { total: 0, qiaosheng: 0, limit: 10, qiaosheng_limit: 5 };
  let saved: Record<string, unknown> | null = null;
  const response = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => JSON.parse(JSON.stringify(data)) });
  const { byId } = runCalendarJs(async (raw, init) => {
    const route = new URL(raw, 'http://localhost').pathname.replace(/^\/api\/v1\/calendar\//, '');
    if (init?.method && init.method !== 'GET') {
      const args = JSON.parse(String(init.body));
      const key = (init.headers as Record<string, string>)['Idempotency-Key'];
      writes.push({ path: route, method: init.method, args, key });
      if (writes.length === 1) return response({ error: { code: 'BODY_TOO_LARGE', message: '内容超过上限' } }, 413);
      if (!saved) {
        saved = { ...args, memory_id: 'already_saved', author: 'qiaosheng', version: 1, pinned: false, written_date: '2026-11-30', created_at: '2026-11-30T00:00:00Z' };
        // The first POST committed; its HTTP response was lost, then another
        // legitimate editor advanced the same diary before this user retries.
        saved.version = 2; saved.text = '另一端已更新的正文';
        throw new TypeError('network response lost');
      }
      if (writes.length === 3) return response({ error: { code: 'RATE_LIMITED', message: '确认请求限流' } }, 429);
      if (init.method === 'POST') return response({ error: { code: 'OPERATION_REPLAY_STALE', message: '原操作已完成', detail: { memory_id: 'already_saved' } } }, 409);
      assert.equal(route, 'diary/already_saved');
      assert.equal(args.expected_version, 2);
      saved = { ...saved, ...args, version: 3 };
      return response({ ...saved, pin_summary: summary });
    }
    if (route === 'diary/already_saved') return response({ ...saved, pin_summary: summary });
    if (route === 'diary') return response({ items: saved ? [saved] : [], next_cursor: null, pin_summary: summary });
    return response({});
  });
  await byId.get('tab-diary')!.onclick!(); await flush();
  await byId.get('diary-create')!.onclick!();
  const composer = byId.get('diary-editor')!;
  const input = (name: string) => composer.findAll(el => el.getAttribute('aria-label') === name)[0]!;
  const button = (text: string) => composer.findAll(el => el.tagName === 'BUTTON' && el.textContent === text)[0]!;
  input('日记标题').value = '最初草稿标题'; input('日记正文').value = '需要保留的草稿';
  await button('保存日记').onclick!();
  assert.equal(input('日记正文').readOnly, false, '首次保存的 413 允许缩短草稿');
  assert.ok(composer.textContent.includes('缩短'));
  input('日记标题').value = '修正后的标题';
  await button('保存日记').onclick!();
  assert.equal(input('日记正文').readOnly, true);
  assert.equal(button('暂时退出').disabled, false);
  await button('重试确认').onclick!();
  assert.equal(writes[1]!.key, writes[2]!.key);
  assert.deepEqual(writes[2]!.args, {action:'create'});
  assert.equal(input('日记正文').readOnly, true, '重试被限流不能解除首笔未知保存');
  assert.equal(button('暂时退出').disabled, false);
  await button('重试确认').onclick!();
  assert.equal(writes[3]!.key, writes[1]!.key);
  assert.deepEqual(writes[3]!.args, {action:'create'});
  assert.equal(input('日记正文').readOnly, true, 'STALE先核对已保存的篇，不能重新创建');
  await button('读取已保存日记，保留草稿').onclick!();
  assert.equal(input('日记正文').value, '需要保留的草稿');
  assert.equal(input('日记正文').readOnly, false);
  assert.ok(composer.textContent.includes('另一端已更新的正文'));
  input('日记正文').value = '对照后修订同一篇';
  await button('保存日记').onclick!(); await flush();
  assert.deepEqual(writes.map(w => w.method), ['POST', 'POST', 'POST', 'POST', 'PATCH']);
  assert.equal(writes[4]!.path, 'diary/already_saved');
  assert.equal(composer.children.length, 0);
  assert.equal(byId.get('diary-items')!.findAll(el => el.tagName === 'ARTICLE').length, 1);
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

test('P0-3：历史 origin_trigger 跨仓证据核对与精确回填（含二轮四项反例：v2 编辑者、关联已有 plan_ids、memory_update、star_accept 与 stars.respond）', () => {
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
      CREATE TABLE tool_side_effects(id TEXT PRIMARY KEY, turn_id TEXT, kind TEXT, state TEXT, verified INTEGER, memory_id TEXT, operation_id TEXT, args_json TEXT);
      CREATE TABLE heartbeat_actions(run_id TEXT, call_id TEXT, action_json TEXT);

      INSERT INTO background_runs VALUES ('run_hb_1', 'keepwarm');
      INSERT INTO background_runs VALUES ('run_auto_1', 'autonomous');
      INSERT INTO turns VALUES ('turn_chat_1', 'user');
      INSERT INTO turns VALUES ('turn_hb_1', 'keepwarm');
      INSERT INTO turns VALUES ('turn_auto_1', 'autonomous');
      INSERT INTO provider_requests VALUES ('pr1', 'turn_chat_1', 'chat', NULL);
      INSERT INTO provider_requests VALUES ('pr2', 'turn_hb_1', 'cache_keepalive', 'run_hb_1');
      INSERT INTO provider_requests VALUES ('pr3', 'turn_auto_1', 'proactive_turn', 'run_auto_1');

      -- 1) 唯一 chat 自动新建计划证据（args_json 含 plan 分类且无 plan_ids + created_at 同事务一致）
      INSERT INTO tool_side_effects VALUES ('e1', 'turn_chat_1', 'hold', 'committed', 1, 'mem_chat', 'op_chat_1', '{"text":"合成正文","categories":["plan"],"original_title":"新计划","creation_mode":"retrospective"}');
      -- 2) 反例2：chat hold 仅关联已有 plan_existing（args_json 传了 plan_ids），绝不能把 plan_existing 归为 chat
      INSERT INTO tool_side_effects VALUES ('e1b', 'turn_chat_1', 'hold', 'committed', 1, 'mem_link_old_plan', 'op_chat_link', '{"text":"合成正文","categories":["plan"],"original_title":"关联计划","creation_mode":"retrospective","plan_ids":["plan_existing"]}');
      -- 唯一 heartbeat 证据
      INSERT INTO tool_side_effects VALUES ('e2', 'turn_hb_1', 'hold', 'committed', 1, 'mem_hb', 'op_hb_1', '{"categories":["daily"]}');
      -- 冲突证据（chat + heartbeat 指向同一 mem_conflict）
      INSERT INTO tool_side_effects VALUES ('e3', 'turn_chat_1', 'hold', 'committed', 1, 'mem_conflict', 'op_cf_1', '{"categories":["daily"]}');
      INSERT INTO tool_side_effects VALUES ('e4', 'turn_hb_1', 'hold', 'committed', 1, 'mem_conflict', 'op_cf_2', '{"categories":["daily"]}');

      -- 反例3：heartbeat_actions 里只有 memory_update 编辑回执，绝不能当成 mem_edited_only 的创建证据
      INSERT INTO heartbeat_actions VALUES ('turn_chat_1', 'c_upd', '{"kind":"memory_update","status":"committed","operationId":"op_upd_1","source":{"namespace":"mariposa:memory","id":"mem_edited_only","revision":2}}');
      -- heartbeat_actions 证据：心跳写星 + 自主写星 + 反例4：真实生产者 star_accept 拆星 + star_reply（非写入）
      INSERT INTO heartbeat_actions VALUES ('run_hb_1', 'c1', '{"kind":"star_write","status":"committed","operationId":"op_star_hb","source":{"namespace":"superposition:star","id":"star_hb"}}');
      INSERT INTO heartbeat_actions VALUES ('run_auto_1', 'c2', '{"kind":"star_write","status":"committed","operationId":"op_star_auto","source":{"namespace":"superposition:star","id":"star_auto"}}');
      INSERT INTO heartbeat_actions VALUES ('turn_chat_1', 'c3', '{"kind":"star_accept","status":"committed","operationId":"superposition:offer:off_1","source":{"namespace":"superposition:star","id":"star_hb"}}');
      INSERT INTO heartbeat_actions VALUES ('turn_chat_1', 'c4', '{"kind":"star_reply","status":"committed","operationId":"op_star_reply","source":{"namespace":"superposition:response","id":"resp_1","parentId":"star_no_ev"}}');
    `);
    eDb.close();

    const mDb = new DatabaseSync(mPath);
    mDb.exec(`
      CREATE TABLE memories(memory_id TEXT PRIMARY KEY, current_version_no INTEGER, created_at TEXT, origin_trigger TEXT);
      CREATE TABLE memory_versions(memory_id TEXT, version_no INTEGER, authored_by TEXT);
      CREATE TABLE plans(id TEXT PRIMARY KEY, current_version_no INTEGER, created_at TEXT, origin_trigger TEXT);
      CREATE TABLE plan_versions(plan_id TEXT, version_no INTEGER, created_by TEXT);
      CREATE TABLE idempotency_records(principal_id TEXT, capability TEXT, idempotency_key TEXT, payload_hash TEXT, status TEXT, result_ref TEXT);
      CREATE TABLE plan_memory_links(memory_id TEXT, plan_id TEXT);
      CREATE TABLE relation_corrections(domain TEXT, endpoint_a TEXT, endpoint_b TEXT);
      INSERT INTO plan_memory_links VALUES ('mem_chat','plan_chat_auto'), ('mem_link_old_plan','plan_existing');

      INSERT INTO memories VALUES
        ('mem_chat', 1, '2026-11-20T10:00:00Z', 'unknown'),
        ('mem_link_old_plan', 1, '2026-11-20T12:00:00Z', 'unknown'),
        ('mem_hb', 1, '2026-11-20T11:00:00Z', 'unknown'),
        ('mem_direct', 1, '2026-11-20T09:00:00Z', 'unknown'),
        ('mem_conflict', 1, '2026-11-20T08:00:00Z', 'unknown'),
        ('mem_edited_only', 2, '2026-11-19T08:00:00Z', 'unknown'),
        ('mem_no_ev', 1, '2026-11-18T08:00:00Z', 'unknown');
      INSERT INTO memory_versions VALUES
        ('mem_chat', 1, 'jiaming'),
        ('mem_link_old_plan', 1, 'jiaming'),
        ('mem_hb', 1, 'jiaming'),
        ('mem_direct', 1, 'qiaosheng'),
        ('mem_conflict', 1, 'jiaming'),
        ('mem_edited_only', 2, 'jiaming'),
        ('mem_no_ev', 1, 'jiaming');
      INSERT INTO plans VALUES
        ('plan_chat_auto', 1, '2026-11-20T10:00:00Z', 'unknown'),
        ('plan_existing', 1, '2026-11-10T10:00:00Z', 'unknown'),
        ('plan_edited_by_qs', 2, '2026-11-12T10:00:00Z', 'unknown'),
        ('plan_direct', 1, '2026-11-15T10:00:00Z', 'unknown'),
        ('plan_no_ev', 1, '2026-11-16T10:00:00Z', 'unknown');
      -- 反例1：plan_edited_by_qs v1 由 jiaming 创建，v2 才由 qiaosheng 改标题 → 绝不能判 direct
      INSERT INTO plan_versions VALUES
        ('plan_chat_auto', 1, 'jiaming'),
        ('plan_existing', 1, 'jiaming'),
        ('plan_edited_by_qs', 1, 'jiaming'),
        ('plan_edited_by_qs', 2, 'qiaosheng'),
        ('plan_direct', 1, 'qiaosheng'),
        ('plan_no_ev', 1, 'jiaming');
      -- Stored hashes computed with M's Python hold_domain_payload and atomic_write serialization.
      INSERT INTO idempotency_records VALUES
        ('jiaming', 'memory.hold', 'op:op_chat_1', 'bd04e50ad763fb81d59ae882912f155a7880b40bf30345089d000660bd50fbb3', 'completed', '{"memory_id":"mem_chat","plan_ids":["plan_chat_auto"]}'),
        ('jiaming', 'memory.hold', 'op:op_chat_link', 'c0e1a1a707bafd694569201911b1b560f915e20643e924b292afcd3bd480e031', 'completed', '{"memory_id":"mem_link_old_plan","plan_ids":["plan_existing"]}');
    `);
    mDb.close();

    const sDb = new DatabaseSync(sPath);
    sDb.exec(`
      CREATE TABLE stars(id TEXT PRIMARY KEY, author_id TEXT, opened_at TEXT, opened_by TEXT, written_origin_trigger TEXT, opened_origin_trigger TEXT);
      CREATE TABLE idempotency_keys(actor_id TEXT, operation_id TEXT, endpoint TEXT, result_json TEXT, created_at TEXT);
      INSERT INTO stars VALUES
        ('star_hb', 'jiaming', '2026-11-20T10:00:00', 'jiaming', 'unknown', NULL),
        ('star_auto', 'jiaming', NULL, NULL, 'unknown', NULL),
        ('star_qs', 'qiaosheng', '2026-11-21T10:00:00', 'qiaosheng', 'unknown', NULL),
        ('star_no_ev', 'jiaming', NULL, NULL, 'unknown', NULL);
      -- stars.respond 绝不能被误判成 star_no_ev 的写入来源
      INSERT INTO stars VALUES
        ('session_ok','qiaosheng','now','jiaming','direct',NULL),
        ('session_other_turn','qiaosheng','now','jiaming','direct',NULL);
      INSERT INTO idempotency_keys VALUES
        ('jiaming','ws:turn_chat_1:pr1:ro','sessions.take_next','{"id":"session_ok"}','now'),
        ('jiaming','ws:turn_auto_1:pr1:ro','sessions.take_next','{"id":"session_other_turn"}','now'),
        ('jiaming', 'op_star_reply', 'stars.respond', '{"id":"star_no_ev"}', '2026-11-20T12:00:00');
    `);
    sDb.close();

    // 1. Dry-run 只读盘点：零写入
    const dry = auditAndBackfillOriginTriggers({ estomagoDb: ePath, mariposaDb: mPath, superpositionDb: sPath, apply: false });
    assert.equal(dry.mode, 'dry_run');
    assert.equal(dry.mariposa_memories!.uniquely_provable, 4); // mem_chat, mem_link_old_plan, mem_hb, mem_direct
    assert.equal(dry.mariposa_memories!.conflicting, 1);       // mem_conflict
    assert.equal(dry.mariposa_memories!.no_evidence, 2);       // mem_edited_only, mem_no_ev
    assert.equal(dry.mariposa_plans!.uniquely_provable, 2);    // plan_chat_auto, plan_direct ONLY
    assert.equal(dry.mariposa_plans!.no_evidence, 3);          // plan_existing, plan_edited_by_qs, plan_no_ev
    assert.equal(dry.superposition_stars_written!.uniquely_provable, 3); // star_hb, star_auto, star_qs (NOT star_no_ev!)
    assert.equal(dry.superposition_stars_written!.no_evidence, 1);
    assert.equal(dry.superposition_stars_opened!.uniquely_provable, 3);  // star_accept, session take, qiaosheng direct

    // 2. --apply 精确回填
    const applied = auditAndBackfillOriginTriggers({ estomagoDb: ePath, mariposaDb: mPath, superpositionDb: sPath, apply: true });
    assert.equal(applied.mariposa_memories!.applied, 4);
    assert.equal(applied.mariposa_plans!.applied, 2);
    assert.equal(applied.superposition_stars_written!.applied, 3);
    assert.equal(applied.superposition_stars_opened!.applied, 3);

    const mCheck = new DatabaseSync(mPath, { readOnly: true });
    const memMap = Object.fromEntries(
      (mCheck.prepare('SELECT memory_id, origin_trigger FROM memories').all() as Array<{ memory_id: string; origin_trigger: string }>)
        .map((r) => [r.memory_id, r.origin_trigger]),
    );
    const planMap = Object.fromEntries(
      (mCheck.prepare('SELECT id, origin_trigger FROM plans').all() as Array<{ id: string; origin_trigger: string }>)
        .map((r) => [r.id, r.origin_trigger]),
    );
    mCheck.close();
    assert.deepEqual(memMap, {
      mem_chat: 'chat',
      mem_link_old_plan: 'chat',
      mem_hb: 'heartbeat',
      mem_direct: 'direct',
      mem_conflict: 'unknown',
      mem_edited_only: 'unknown',
      mem_no_ev: 'unknown',
    });
    assert.deepEqual(planMap, {
      plan_chat_auto: 'chat',
      plan_existing: 'unknown',
      plan_edited_by_qs: 'unknown',
      plan_direct: 'direct',
      plan_no_ev: 'unknown',
    });

    const sCheck = new DatabaseSync(sPath, { readOnly: true });
    const sMap = Object.fromEntries(
      (sCheck.prepare('SELECT id, written_origin_trigger, opened_origin_trigger FROM stars').all() as Array<{
        id: string; written_origin_trigger: string; opened_origin_trigger: string | null;
      }>).map((r) => [r.id, { written: r.written_origin_trigger, opened: r.opened_origin_trigger }]),
    );
    sCheck.close();
    assert.deepEqual(sMap, {
      session_ok: { written: 'direct', opened: 'chat' },
      session_other_turn: { written: 'direct', opened: null },
      star_hb: { written: 'heartbeat', opened: 'chat' },
      star_auto: { written: 'autonomous', opened: null },
      star_qs: { written: 'direct', opened: 'direct' },
      star_no_ev: { written: 'unknown', opened: null },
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

test('网页在正本已删时释放编辑器，审批丢响应后以原决定和理由重试', async () => {
  const item = { memory_id: 'edit-target', author: 'qiaosheng', original_title: '目标',
    text: '原稿', version: 1, written_date: '2026-11-30', pinned: false, unread: false };
  const req = { request_id: 'pending-review', author: 'qiaosheng', approver_principal: 'qiaosheng', requester_principal: 'jiaming',
    memory_id: 'other', original_title: '另一本', reason: '测试' };
  const calls: Array<{ key: string; payload: string; route: string }> = [];
  const response = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => data });
  let deleted = false, settled = false;
  const { byId } = runCalendarJs(async (raw, init) => {
    const route = new URL(raw, 'http://localhost').pathname.split('/calendar/').pop()!;
    if (init?.method === 'PATCH' || init?.method === 'POST') {
      calls.push({ route, key: (init.headers as Record<string, string>)['Idempotency-Key'], payload: String(init.body) });
      if (route === 'diary/operation') {
        if (JSON.parse(String(init.body)).action !== 'update') return response({diary_operation_status:'unknown'});
        deleted = true;
        return response({ error: { code: 'OPERATION_REPLAY_STALE', detail: { memory_id: item.memory_id, deleted: true } } }, 409);
      }
      if (calls.filter(x => x.route === route).length === 1) throw new TypeError('response lost');
      settled = true;
      return response({ status: 'rejected', deleted: false, request_id:req.request_id, memory_id:req.memory_id,
        request:{...req,status:'rejected'} });
    }
    if (route === 'diary/delete-requests') return response({ items: settled ? [] : [req] });
    if (route === 'diary') return response({ items: deleted ? [] : [item] });
    if (route === 'diary/edit-target') return response(item);
    return response({});
  });
  const button = (el: MiniElement, title: string) => el.findAll(n => n.tagName === 'BUTTON' && n.textContent === title)[0]!;
  await byId.get('tab-diary')!.onclick!(); await flush();
  const list = byId.get('diary-items')!;
  await button(list, '编辑日记').onclick!();
  const draft = list.findAll(el => el.getAttribute('aria-label') === '日记正文')[0]!;
  draft.value = '可以复制的草稿';
  await button(list, '保存日记').onclick!();
  await button(list, '重试确认').onclick!();
  assert.equal(draft.readOnly, true);
  assert.equal(draft.disabled, false);
  assert.equal(draft.value, '可以复制的草稿');
  assert.equal(button(list, '保存日记').disabled, true);
  assert.equal(calls[0]!.key,calls[1]!.key);
  assert.equal(calls[1]!.route,'diary/operation');
  await button(list, '关闭草稿').onclick!(); await flush();
  assert.equal(list.findAll(n => n.tagName === 'ARTICLE').length, 0);
  const panel = byId.get('diary-delete-requests')!;
  const reason = panel.findAll(el => el.getAttribute('aria-label') === '拒绝删除理由')[0]!;
  reason.value = '这篇我想留着';
  await button(panel, '拒绝删除').onclick!();
  assert.equal(button(panel, '同意删除'),undefined);
  assert.equal(button(panel, '拒绝删除'),undefined);
  await button(panel, '重试确认').onclick!(); await flush();
  assert.deepEqual(calls[2], calls[4]);
  assert.ok(calls[2]!.key);
  assert.deepEqual(JSON.parse(calls[2]!.payload), { decision: 'reject', rejection_reason: '这篇我想留着' });
  assert.equal(panel.textContent, '');
});

test('删除申请与审批的确定性 4xx 拒绝不误锁重试，网络中断锁定理由并复用原键', async () => {
  const peer = { memory_id: 'jm-diary', author: 'jiaming', original_title: '对方日记',
    text: '正文', version: 1, written_date: '2026-11-30', pinned: false, unread: false };
  const req = { request_id: 'req-unknown-author', author: 'qiaosheng', approver_principal: 'qiaosheng',
    memory_id: 'legacy-unknown', original_title: '旧日记', reason: '测试' };
  const calls: Array<{ key: string; payload: string; route: string }> = [];
  const response = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => data });
  let deleteCalls = 0;
  let pendingRequests = [req];
  const { byId } = runCalendarJs(async (raw, init) => {
    const route = new URL(raw, 'http://localhost').pathname.split('/calendar/').pop()!;
    if (init?.method === 'POST') {
      calls.push({ route, key: (init.headers as Record<string, string>)['Idempotency-Key'], payload: String(init.body) });
      if (route === 'diary/delete-requests/req-unknown-author/decide') {
        return response({ error: { code: 'DIARY_AUTHOR_UNKNOWN', message: '作者待核实' } }, 409);
      }
      if (route === 'diary/operation') return response({diary_operation_status:'unknown'});
      if (route === 'diary/jm-diary/delete') {
        deleteCalls += 1;
        if (deleteCalls === 1) throw new TypeError('network lost');
        return response({ status:'pending_approval',deleted:false,request_id:'req-new',memory_id:peer.memory_id,
          request:{request_id:'req-new',memory_id:peer.memory_id,status:'pending',requester_principal:'qiaosheng',
            approver_principal:'jiaming',reason:JSON.parse(String(init.body)).reason} });
      }
    }
    if (route === 'diary/delete-requests') return response({ items: pendingRequests });
    if (route === 'diary') return response({ items: [peer] });
    return response({});
  });
  const button = (el: MiniElement, title: string) => el.findAll(n => n.tagName === 'BUTTON' && n.textContent === title)[0]!;
  await byId.get('tab-diary')!.onclick!(); await flush();
  // 1) DIARY_AUTHOR_UNKNOWN 属于首次明确拒绝，不得锁死审批区
  const panel = byId.get('diary-delete-requests')!;
  await button(panel, '同意删除').onclick!(); await flush();
  const rejectReason = panel.findAll(el => el.getAttribute('aria-label') === '拒绝删除理由')[0]!;
  assert.equal(rejectReason.readOnly, false);
  assert.equal(button(panel, '拒绝删除').disabled, false);

  // 2) 卡片级删除对方日记：丢响应后锁定理由并切换「重试确认」，重试复用同一 Idempotency-Key 与理由
  const list = byId.get('diary-items')!;
  await button(list, '申请删除').onclick!();
  const reqInput = list.findAll(el => el.getAttribute('aria-label') === '删除申请理由')[0]!;
  reqInput.value = '内容重复';
  await button(list, '提交删除申请').onclick!();
  assert.equal(reqInput.readOnly, true);
  assert.equal(button(list, '关闭').disabled, false);
  assert.ok(button(list, '重试确认'));
  await button(list, '重试确认').onclick!(); await flush();
  const delCalls = calls.filter(c => c.route === 'diary/jm-diary/delete');
  assert.equal(delCalls.length, 2);
  assert.deepEqual(delCalls[0], delCalls[1]);
});

// 2026-11-27 日历统一映射裁定 · E 侧统一注册、来源退役、来源转发与扩展性测试（T10(E) / T12）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  shanghaiDayRange,
  monthDays,
  buildCalendarMonth,
  buildCalendarDaySummary,
  buildCalendarDayItems,
  createDefaultCalendarRegistry,
  EXCLUDED_CALENDAR_SOURCES,
} from '../../apps/host/src/server/calendar-routes.ts';
import { buildConfig } from '../../apps/host/src/config/schema.ts';
import { MariposaClient, type MariposaTransport } from '../../apps/host/src/integrations/mariposa/client.ts';
import { WishstarClient } from '../../apps/host/src/integrations/wishstar/client.ts';
import { originTriggerFromContext } from '../../apps/host/src/runtime/origin-trigger.ts';

test('CALENDAR-03：上海日半开区间精确（UTC 16:00 界）；月天数正确', () => {
  const r = shanghaiDayRange('2026-10-11')!;
  assert.equal(r.startUtc, '2026-10-10T16:00:00.000Z');
  assert.equal(r.endUtc, '2026-10-11T16:00:00.000Z');
  assert.ok(!r.endUtc.includes('23:59'));
  assert.equal(monthDays('2026-10')!.length, 31);
  assert.equal(monthDays('2026-02')!.length, 28);
  assert.equal(monthDays('2024-02')!.length, 29);
  assert.equal(shanghaiDayRange('bad'), null);
  assert.equal(monthDays('bad'), null);
});

test('T12-1：统一注册表顺序固定、退出来源明确返回 SOURCE_NOT_IN_CALENDAR（绝不假装 ready 零条）', async () => {
  const config = buildConfig({});
  const reg = createDefaultCalendarRegistry();
  assert.deepEqual(reg.keys(), ['special_dates', 'memory', 'diary', 'plans', 'stars']);

  for (const retired of ['chat', 'reminders', 'future_notes', 'creations', 'moments', 'albums']) {
    assert.ok(EXCLUDED_CALENDAR_SOURCES[retired], `${retired} 必须在明确排除表中`);
    const res = await buildCalendarDayItems({ config }, '2026-11-27', retired);
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.httpStatus, 400);
      assert.equal(res.code, 'SOURCE_NOT_IN_CALENDAR');
    }
  }

  const bad = await buildCalendarDayItems({ config }, '2026-11-27', 'never_existed');
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.equal(bad.code, 'bad_source');
});

test('T12-2：单源故障如实降级且不影响其他来源；不伪造空日', async () => {
  const config = buildConfig({
    integrations: { mariposa: { base_url: 'http://127.0.0.1:9999' }, superposition: { base_url: null }, siren: {}, zashidele: {} },
  });
  const transport: MariposaTransport = async (cap) => {
    if (cap === 'memory.calendar') {
      return {
        ok: true,
        result: {
          jiaming_events: [{ date: '2026-11-20', confirmed: 2, unverified: 1 }],
          days: [{ date: '2026-11-20', total: 2, unbound: 1, unverified_total: 1, unverified_unbound: 0 }],
        },
      };
    }
    if (cap === 'plan.calendar') {
      return { ok: false, code: 'HTTP_503', httpStatus: 503 };
    }
    return { ok: false, code: 'UNEXPECTED', httpStatus: 500 };
  };
  const mariposa = new MariposaClient({ transport });

  const month = await buildCalendarMonth({ config, mariposa, wishstar: null }, '2026-11');
  assert.ok(month);
  assert.equal(month.source_status.memory, 'ready');
  assert.equal(month.source_status.plans, 'unavailable');
  assert.equal(month.source_errors.plans, 'HTTP_503');
  assert.equal(month.source_status.stars, 'not_configured');
  assert.equal(month.source_status.special_dates, 'not_configured');

  const d20 = month.days.find((d) => d.date === '2026-11-20')!;
  assert.equal(d20.counts.memory, 2);
  assert.deepEqual(month.jiaming_events, [{ date: '2026-11-20', confirmed: 2, unverified: 1 }]);
  assert.equal(d20.unbound_memories, 1);
  assert.equal(d20.unverified.memory, 1);
  assert.equal(d20.counts.plans, undefined);
});

test('T12-3：新来源只需注册适配器即可进入月摘要、日概要与日分页（D12 扩展性）', async () => {
  const config = buildConfig({});
  const reg = createDefaultCalendarRegistry().register({
    source_key: 'reading_notes',
    display_name: '共读笔记',
    authority: 'reading',
    included: true,
    occurrence_kinds: ['reading_event'],
    actions: ['open_detail'],
    refresh_policy: '刷新阅读日',
    async fetchMonth() {
      return { status: 'ready', days: [{ date: '2026-11-27', count: 3 }] };
    },
    async fetchDay(_deps, date, opts) {
      return {
        date,
        source: 'reading_notes',
        origin_group: opts.originGroup,
        status: 'ready',
        items: [{
          source_ref: { service: 'reading', kind: 'note', id: 'rn_1' },
          target: { kind: 'reading_note', id: 'rn_1' },
          title: '读完第一章',
          detail: null,
        }],
        next_cursor: null,
        has_more: false,
      };
    },
  });

  const m = await buildCalendarMonth({ config }, '2026-11', reg);
  assert.ok(m);
  assert.ok(m.order.includes('reading_notes'));
  assert.equal(m.source_status.reading_notes, 'ready');
  assert.equal(m.days.find((d) => d.date === '2026-11-27')!.counts.reading_notes, 3);

  const summary = await buildCalendarDaySummary({ config }, '2026-11-27', reg);
  assert.ok(summary);
  assert.equal(summary.sources.reading_notes?.has_items, true);

  const items = await buildCalendarDayItems({ config }, '2026-11-27', 'reading_notes', {}, reg);
  assert.equal(items.ok, true);
  if (items.ok) {
    assert.equal(items.data.items.length, 1);
    assert.equal(items.data.items[0]!.source_ref?.id, 'rn_1');
  }
});

test('T10(E)：originTriggerFromContext 区分普通聊天/聊天抽卡、心跳、自主唤醒；Wishstar 日历绝不用 jiaming 凭据', async () => {
  assert.equal(originTriggerFromContext({ purpose: 'chat', backgroundRunId: null }), 'chat');
  assert.equal(originTriggerFromContext({ purpose: 'pre_rotate_review', backgroundRunId: null }), 'chat');
  assert.equal(originTriggerFromContext({ purpose: 'cache_keepalive', backgroundRunId: 'run_1' }), 'heartbeat');
  assert.equal(originTriggerFromContext({ purpose: 'proactive_turn', backgroundRunId: 'run_2' }), 'autonomous');

  // 即使配置了 jiaming token，没有 qiaosheng token 时，stars 日历必须报 not_configured（绝不拿 jiaming 替代）
  const prevJm = process.env.TEST_WS_JM_ONLY;
  const prevQs = process.env.TEST_WS_QS_MISSING;
  process.env.TEST_WS_JM_ONLY = 'jiaming_token_only_123456789012345678901234';
  delete process.env.TEST_WS_QS_MISSING;
  try {
    let fetchCalled = false;
    const cfg = buildConfig({
      wishstar: {
        enabled: true,
        base_url: 'http://127.0.0.1:8321',
        web_url: null,
        readonly_token_env: 'TEST_WS_RO_MISSING',
        jiaming_token_env: 'TEST_WS_JM_ONLY',
        qiaosheng_token_env: 'TEST_WS_QS_MISSING',
        upcoming_days: 3,
      },
    });
    const ws = new WishstarClient(cfg.wishstar, {
      fetch: (async () => { fetchCalled = true; throw new Error('should not call'); }) as unknown as typeof fetch,
    });
    const res = await buildCalendarDayItems({ config: cfg, wishstar: ws }, '2026-11-27', 'stars');
    assert.equal(res.ok, true);
    if (res.ok) assert.equal(res.data.status, 'not_configured');
    assert.equal(fetchCalled, false, '缺 qiaosheng 凭据时不得拿 jiaming 凭据发请求');
  } finally {
    if (prevJm === undefined) delete process.env.TEST_WS_JM_ONLY; else process.env.TEST_WS_JM_ONLY = prevJm;
    if (prevQs === undefined) delete process.env.TEST_WS_QS_MISSING; else process.env.TEST_WS_QS_MISSING = prevQs;
  }
});

test('四季界面：主素材合并同一事件日已确认和待核实的数量；日记、匿名写星和确认写星点亮配饰，单纯拆星不点亮', async () => {
  const { readEstomagoMonth } = await import(new URL('../../apps/web/src/home/grove/calendar-entries.js', import.meta.url).href);
  const month = '2026-11', date = (n: number) => month+'-'+String(n).padStart(2,'0');
  const summary = { month, source_status: {memory:'ready',diary:'ready',stars:'ready'},
    jiaming_events: [{date:date(1),confirmed:2,unverified:3}], days: [
      {date:date(1),counts:{stars:1}}, {date:date(2),counts:{diary:1}},
      {date:date(3),counts:{stars:1},hidden_written_stars:1}, {date:date(4),counts:{stars:2}},
      {date:date(5),counts:{memory:20}},
    ] };
  const reads: string[] = [];
  const read = async (path: string) => {
    const url = new URL(path,'https://fixture.invalid');
    if(url.pathname.endsWith('/month')) return summary;
    const day = url.searchParams.get('date')!;
    reads.push(day);
    const next = day===date(4) && !url.searchParams.has('cursor');
    return {date:day,source:'stars',status:'ready',has_more:next,next_cursor:next?'next':null,
      items:[{matched_events:[day===date(4)&&!next?'star_written':'star_opened']}]};
  };
  const scene = await readEstomagoMonth(month,read);
  assert.deepEqual([...scene.counts],[[date(1),5]]);
  assert.equal(scene.unverifiedCounts.get(date(1)),3);
  assert.deepEqual([...scene.writtenDays].sort(),[date(2),date(3),date(4)]);
  assert.deepEqual(reads.sort(),[date(1),date(4),date(4)]);
  const oldSource = await readEstomagoMonth(month, async (path: string) =>
    path.includes('/month?') ? {...summary,jiaming_events:undefined} : read(path));
  assert.equal(oldSource.eventsReady,false);
  assert.deepEqual([...oldSource.counts],[]);
});

test('各季主素材按普通记忆分档，正好三段中景，第四段起大景', async () => {
  const { tier } = await import(new URL('../../apps/web/src/home/grove/calendar.js', import.meta.url).href);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 12].map(tier),
    ['', 'flowers', 'flowers', 'wood', 'trees', 'trees', 'trees']);
});

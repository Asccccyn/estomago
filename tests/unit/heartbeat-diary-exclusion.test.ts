import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HeartbeatSources } from '../../apps/host/src/modules/heartbeat/sources.ts';
import type { HeartbeatSource } from '../../packages/contracts/src/heartbeat.ts';

test('old diary choices cannot enter heartbeat memory cards; explicit delivered history stays readable', async () => {
  const businessDate = '2026-11-30', signal = new AbortController().signal;
  const ref: HeartbeatSource = { kind: 'memory', namespace: 'mariposa', id: 'old-diary', revision: 1,
    identity: 'mariposa:memory:old-diary', permissionScope: 'primary' };
  for (const pinned of [false, true]) {
    const sources = new HeartbeatSources(null, {} as never, {} as never, {} as never, {
      memory: { memoryGet: async () => ({ ok: true, result: { memory_id: ref.id, version: 1,
        visibility: 'active', categories: ['diary'], pinned, text: '合成旧日记正文' } }) },
      dailyMemorySelection: async () => ({ businessDate, frozenAt: businessDate + 'T00:00:00+08:00',
        memoryId: ref.id, revision: ref.revision as number }),
    });
    assert.deepEqual(await sources.choose('primary', () => true, signal, [], businessDate), []);
    assert.deepEqual(await sources.resolve(ref, 'primary', signal), { status: 'unavailable' });
    const history = await sources.resolve(ref, 'primary', signal, 'qiaosheng', 'history');
    assert.equal(history.status === 'available' && history.text, '合成旧日记正文');
  }
});

test('isolated diary heartbeat source draws all diaries with 64KB cap and preserves unread on bind', async () => {
  const signal = new AbortController().signal;
  let longText = '长日记内容'.repeat(2000); // ~30 KB > 16 KB ordinary limit, < 64 KB diary limit
  const markReadCalls: boolean[] = [];
  const sources = new HeartbeatSources(null, {} as never, {} as never, {} as never, {
    memory: {
      memoryGet: async () => ({ ok: false, code: 'NOT_FOUND', httpStatus: 404 }),
      diaryList: async () => ({ ok: true, result: {
        items: [{ memory_id: 'd-hb-1', version: 2 }], next_cursor: null,
      } }),
      diaryGet: async (id, opts) => {
        markReadCalls.push(Boolean(opts?.markRead));
        return { ok: true, result: {
          memory_id: id, version: 2, visibility: 'active',
          original_title: '长日记心跳测试', author: 'qiaosheng', written_date: '2026-11-30',
          mood: '安静开心', text: longText,
          our_words: [{ speaker: 'qiaosheng', text: '今天风很轻' }],
        } };
      },
    },
  });
  const chosen = await sources.choose('primary', () => true, signal, [], '2026-11-30');
  assert.equal(chosen.length, 1);
  assert.equal(chosen[0]!.kind, 'diary');
  assert.equal(chosen[0]!.identity, 'mariposa:diary:d-hb-1');
  assert.deepEqual(markReadCalls, [false], 'bind phase must not mark diary as read');

  const resolved = await sources.resolve(chosen[0]!, 'primary', signal, 'jiaming', 'resolve');
  assert.equal(resolved.status, 'available');
  if (resolved.status === 'available') {
    assert.ok(resolved.text.includes('长日记心跳测试'));
    assert.ok(resolved.text.includes('心情：安静开心'));
    assert.ok(resolved.text.includes('今天风很轻'));
  }
  assert.deepEqual(markReadCalls, [false, false], 'resolving a card supplies content before the provider has confirmed delivery');
  if (resolved.status !== 'available') assert.fail();
  const overhead = Buffer.byteLength(resolved.text) - Buffer.byteLength(longText);
  longText = '字' + 'x'.repeat(65_536 - overhead - 3);
  assert.equal((await sources.choose('primary', () => true, signal, [], '2026-11-30')).length, 1);
  longText += 'x';
  assert.equal((await sources.choose('primary', () => true, signal, [], '2026-11-30')).length, 0);
});

test('diary sampling visits the final page and refuses a partially traversed pool', async () => {
  let offset = 0, repeat = false;
  const eligible = new Set<string>();
  const sources = new HeartbeatSources(null, {} as never, {} as never, {} as never, {
    memory: {
      memoryGet: async () => ({ ok: false, code: 'NOT_FOUND', httpStatus: 404 }),
      diaryList: async ({ limit = 100 } = {}) => {
        const end = Math.min(offset + limit, 2001);
        const items = Array.from({ length: end - offset }, (_, i) => ({ memory_id: String(offset + i + 1), version: 1 }));
        offset = end;
        return { ok: true, result: { items, has_more: end < 2001,
          next_cursor: end < 2001 ? { memory_id: repeat ? 'fixed' : String(end), created_at: '2026-11-30T00:00:00Z' } : null } };
      },
      diaryGet: async id => ({ ok: true, result: { memory_id: id, version: 1, visibility: 'active', text: '样本' } }),
    },
  });
  const signal = new AbortController().signal;
  await sources.choose('primary', source => { eligible.add(source.id); return true; }, signal);
  assert.equal(eligible.size, 2001);
  offset = 0; repeat = true;
  const unavailable: HeartbeatSource['kind'][] = [];
  assert.deepEqual(await sources.choose('primary', () => true, signal, unavailable), []);
  assert.ok(unavailable.includes('diary'));
});

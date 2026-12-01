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
  const longText = '长日记内容'.repeat(2000); // ~30 KB > 16 KB ordinary limit, < 64 KB diary limit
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
  assert.deepEqual(markReadCalls, [false, true], 'resolve phase for jiaming marks diary read');
});

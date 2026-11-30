import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HeartbeatSources } from '../../apps/host/src/modules/heartbeat/sources.ts';
import type { HeartbeatSource } from '../../packages/contracts/src/heartbeat.ts';

test('old diary choices cannot enter heartbeat cards; explicit delivered history stays readable', async () => {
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

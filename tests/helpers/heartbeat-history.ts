import assert from 'node:assert/strict';
import type { Db } from '../../apps/host/src/db/connection.ts';
import type { HeartbeatCards, HeartbeatSource } from '../../apps/host/src/modules/heartbeat/service.ts';

export const CARDS = Array.from({ length: 10 }, (_, index): HeartbeatSource => ({
  kind: 'moments', namespace: 'content', id: `fixture-${index + 1}`, revision: 2,
  identity: `content:moments:fixture-${index + 1}`, permissionScope: 'primary',
}));

// Seed earlier deliveries through the normal card lifecycle in an isolated fixture.
export function seedDeliveredCards(db: Db, cards: HeartbeatCards, date: string, windowId: string, firstCard: number): void {
  const at = new Date(Date.now() - 3_100_000).toISOString();
  for (let number = firstCard; number <= 10; number++) {
    const runId = `history-heartbeat-${number}`;
    const operationId = `history-card-${number}`;
    const providerRequestId = `history-request-${number}`;
    db.prepare(`
      INSERT INTO background_runs(id,task_id,conversation_id,actor_id,kind,task_revision,occurrence_key,state,created_at,updated_at)
      VALUES(?,'fixture-history','primary','jiaming','keepwarm',1,?,'running',?,?)
    `).run(runId, runId, at, at);
    const op = { runId, operationId };
    assert.equal(cards.begin({ runId, businessDate: date, candidates: CARDS })?.mode, 'draw');
    assert.equal(cards.claim({ ...op, cardNumber: number }).status, 'claimed');
    assert.equal(cards.recordSource({ ...op, result: 'ready' }).status, 'prepared');
    const payload = JSON.stringify({ messages: [{ role: 'tool', tool_call_id: operationId,
      content: JSON.stringify({ heartbeat_card: { operation_id: operationId } }) }] });
    db.prepare(`
      INSERT INTO provider_requests(id,window_id,purpose,seen_manifest_json,payload_json,background_run_id,dispatch_started_at,created_at)
      VALUES(?,?,'cache_keepalive','[]',?,?,?,?)
    `).run(providerRequestId, windowId, payload, runId, at, at);
    assert.equal(cards.startDispatch({ ...op, providerRequestId }), true);
    db.prepare('UPDATE provider_requests SET sent_at=? WHERE id=?').run(at, providerRequestId);
    assert.equal(cards.recordDelivery({ ...op, outcome: 'delivered', providerRequestId }), true);
    db.prepare("UPDATE background_runs SET state='completed' WHERE id=?").run(runId);
  }
}

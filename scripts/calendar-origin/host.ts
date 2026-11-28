import type { DatabaseSync } from 'node:sqlite';
import type { OriginTrigger } from '../../apps/host/src/runtime/origin-trigger.ts';
import { HoldTraces, json, object, rememberArgs, type CommittedHold } from './hold.ts';

export type { OriginTrigger };
type Origins = Set<OriginTrigger>;
export type Evidence = Map<string, Origins>;
type Event = 'memory' | 'plan' | 'written' | 'opened';

export function observe(index: Evidence, key: unknown, origins: Iterable<OriginTrigger> | undefined): void {
  if (typeof key !== 'string' || !key || !origins) return;
  let values = index.get(key);
  for (const origin of origins) {
    if (!values) {
      values = new Set();
      index.set(key, values);
    }
    values.add(origin);
  }
}

export function columns(db: DatabaseSync, table: string): Set<string> {
  return new Set(db.prepare('PRAGMA table_info(' + table + ')').all().map(row => String(row.name)));
}

function optional(fields: Set<string>, name: string): string {
  return fields.has(name) ? name : 'NULL AS ' + name;
}

function trigger(value: unknown): OriginTrigger | undefined {
  switch (value) {
    case 'chat': case 'user_message': case 'user_input': case 'pre_rotate_review':
    case 'manual': case 'user': case 'continuation': case 'program_fact': return 'chat';
    case 'keepwarm': case 'heartbeat': case 'cache_keepalive': return 'heartbeat';
    case 'autonomous': case 'scheduled': case 'reminder': case 'background':
    case 'proactive': case 'proactive_turn': case 'heartbeat_memory': return 'autonomous';
  }
}

function eventIndexes(): Record<Event, Evidence> {
  return { memory: new Map(), plan: new Map(), written: new Map(), opened: new Map() };
}

/** The event kind scopes both the object ID and the operation ID. A reply/edit cannot prove creation. */
export class HostEvidence {
  readonly objects = eventIndexes();
  readonly operations = eventIndexes();
  readonly holds = new Map<string, CommittedHold>();
  readonly counts = { estomago_hold_effects: 0, estomago_heartbeat_actions: 0, estomago_operation_links: 0 };
  private turns: Evidence = new Map();
  private runs: Evidence = new Map();
  private requests = new Map<string, { turnId: string | null; origins: Origins }>();

  private record(event: Event, id: unknown, op: unknown, origins: Origins): void {
    observe(this.objects[event], id, origins);
    if (typeof op === 'string' && op) {
      observe(this.operations[event], op, origins);
      this.counts.estomago_operation_links++;
    }
  }

  private readContexts(db: DatabaseSync): void {
    if (columns(db, 'background_runs').size) {
      for (const row of db.prepare('SELECT id,kind FROM background_runs').iterate()) {
        const origin = trigger(row.kind);
        if (origin) observe(this.runs, row.id, [origin]);
      }
    }
    if (columns(db, 'turns').size) {
      for (const row of db.prepare('SELECT id,trigger FROM turns').iterate()) {
        const origin = trigger(row.trigger);
        if (origin) observe(this.turns, row.id, [origin]);
      }
    }
    const fields = columns(db, 'provider_requests');
    if (!fields.has('turn_id')) return;
    const projection = ['id', 'turn_id', 'purpose', 'background_run_id'].map(k => optional(fields, k));
    for (const row of db.prepare('SELECT ' + projection.join(',') + ' FROM provider_requests').iterate()) {
      const origins = new Set(this.runs.get(String(row.background_run_id)));
      const purpose = trigger(row.purpose);
      if (purpose) origins.add(purpose);
      // Aggregate conflicting observations rather than choosing the last SQLite row.
      observe(this.turns, row.turn_id, origins);
      if (typeof row.id === 'string') this.requests.set(row.id, { turnId: row.turn_id as string | null, origins });
    }
  }

  private readHolds(db: DatabaseSync): void {
    const fields = columns(db, 'tool_side_effects');
    if (!fields.size) return;
    const projection = ['turn_id', 'window_id', 'tool_call_id', 'operation_id', 'memory_id', 'args_json'].map(k => optional(fields, k));
    const traces = new HoldTraces();
    const effects = db.prepare('SELECT ' + projection.join(',') +
      " FROM tool_side_effects WHERE kind='hold' AND state='committed' AND verified=1");
    for (const row of effects.iterate()) {
      if (typeof row.turn_id !== 'string') continue;
      const origins = this.turns.get(row.turn_id);
      if (!origins?.size) continue;
      this.counts.estomago_hold_effects++;
      this.record('memory', row.memory_id, row.operation_id, origins);
      if (typeof row.operation_id !== 'string' || typeof row.memory_id !== 'string') continue;
      let hold = this.holds.get(row.operation_id);
      if (!hold) {
        hold = { memoryIds: new Set(), autoPlanHashes: new Set() };
        this.holds.set(row.operation_id, hold);
      }
      hold.memoryIds.add(row.memory_id);
      rememberArgs(hold, object(json(row.args_json)));
      if (typeof row.tool_call_id === 'string') traces.watch(hold, row.tool_call_id, row.window_id as string | null, row.turn_id);
    }
    if (!this.holds.size) return;
    if (columns(db, 'window_trajectories').has('messages_json')) {
      for (const row of db.prepare('SELECT window_id,messages_json FROM window_trajectories').iterate()) {
        traces.read(row.messages_json, row.window_id as string, null);
      }
    }
    const requests = columns(db, 'provider_requests');
    const payloads = ['payload_json', 'payload_wire_json'].filter(k => requests.has(k));
    if (!payloads.length) return;
    const names = [optional(requests, 'turn_id'), optional(requests, 'window_id'), ...payloads];
    // Stream historical requests: each payload may contain an entire conversation.
    for (const row of db.prepare('SELECT ' + names.join(',') + ' FROM provider_requests').iterate()) {
      for (const name of payloads) traces.read(row[name], row.window_id as string | null, row.turn_id as string | null);
    }
  }

  read(db: DatabaseSync): void {
    this.readContexts(db);
    this.readHolds(db);
    if (!columns(db, 'heartbeat_actions').size) return;
    for (const row of db.prepare('SELECT run_id,action_json FROM heartbeat_actions').iterate()) {
      const action = object(json(row.action_json));
      if (action?.status !== 'committed' && action?.status !== 'partial') continue;
      const run = String(row.run_id);
      // drawRoundId stores foreground draws under their turn ID, and keepwarm draws under their run ID.
      const origins = this.runs.get(run) ?? this.turns.get(run) ?? (run.startsWith('turn_') ? new Set<OriginTrigger>(['chat']) : undefined);
      if (!origins?.size) continue;
      this.counts.estomago_heartbeat_actions++;
      const source = object(action.source);
      const id = source?.id;
      switch (action.kind) {
        case 'memory_hold':
          this.record('memory', source?.namespace === 'mariposa:memory' ? id : null, action.operationId, origins);
          break;
        case 'plan_write': case 'plan_create':
          // A generic plan write can be joined to a plan.create receipt. Its bare ref is only a create at v1.
          this.record('plan', source?.namespace === 'mariposa:plan' && (action.kind === 'plan_create' || Number(source.revision) === 1) ? id : null, action.operationId, origins);
          break;
        case 'star_write':
          this.record('written', source?.namespace === 'superposition:star' ? id : null, action.operationId, origins);
          break;
        case 'star_accept': case 'star_open': case 'star_request_open': case 'star_offer_accept': case 'star_session_take':
          this.record('opened', source?.namespace === 'superposition:star' ? id : null, action.operationId, origins);
          break;
      }
    }
  }

  starOrigins(event: 'written' | 'opened', operation: string): Origins | undefined {
    if (event === 'written') return this.operations.written.get(operation);
    const key = /^ws:([^:]+):([^:]+):ro$/.exec(operation);
    if (!key) return this.operations[event].get(operation);
    const request = this.requests.get(key[2]!);
    const turn = key[1] === 'noturn' ? null : key[1]!;
    if (!request || request.turnId !== turn) return undefined;
    return request.origins.size ? request.origins : this.turns.get(turn ?? '');
  }
}

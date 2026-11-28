#!/usr/bin/env node
/** 日历历史来源盘点与回填 (§11.6–11.8)。输入库路径必须显式给出，默认只读。 */
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { HostEvidence, observe, type Evidence, type OriginTrigger } from './calendar-origin/host.ts';
import { json, object } from './calendar-origin/hold.ts';

export type { OriginTrigger };
export { serverCanonicalJson as pythonCanonicalJson } from '../apps/host/src/integrations/mariposa/client.ts';
export { holdPayloadFromToolArgs, computeHoldDomainPayloadHash } from './calendar-origin/hold.ts';

export interface BucketCoverage {
  total: number;
  already_classified: number;
  pending_unknown: number;
  uniquely_provable: number;
  provable_by_trigger: Record<OriginTrigger, number>;
  conflicting: number;
  conflict_ids: string[];
  no_evidence: number;
  applied: number;
}

export interface BackfillReport {
  mode: 'dry_run' | 'apply';
  generated_at: string;
  inputs: { estomago_db: string | null; mariposa_db: string | null; superposition_db: string | null };
  evidence_index: HostEvidence['counts'];
  mariposa_memories: BucketCoverage | null;
  mariposa_plans: BucketCoverage | null;
  superposition_stars_written: BucketCoverage | null;
  superposition_stars_opened: BucketCoverage | null;
}

interface Options {
  estomagoDb?: string | null;
  mariposaDb?: string | null;
  superpositionDb?: string | null;
  apply?: boolean;
}

// One snapshot per owner. Apply locks before reading receipts and deciding what to write.
// Only unknown rows are updated, so an interrupted multi-DB run can be retried.
function inDatabase<T>(file: string, apply: boolean, work: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(fs.realpathSync(file), { readOnly: !apply });
  try {
    db.exec(apply ? 'BEGIN IMMEDIATE' : 'BEGIN');
    const result = work(db);
    db.exec('COMMIT');
    return result;
  } finally {
    db.close(); // SQLite rolls back an uncommitted transaction.
  }
}

function collectPlanCreations(db: DatabaseSync, host: HostEvidence): void {
  if (!host.operations.memory.size && !host.operations.plan.size) return;
  // M's correction ledger preserves the exact original endpoints when a link is removed/replaced.
  // These are two lifecycle states of the same relationship.
  const createdTogether = db.prepare(`
    SELECT 1 FROM memories m JOIN plans p ON p.created_at=m.created_at
    WHERE m.memory_id=? AND p.id=? AND m.created_at <> ''
      AND (EXISTS (SELECT 1 FROM plan_memory_links WHERE memory_id=m.memory_id AND plan_id=p.id)
        OR EXISTS (SELECT 1 FROM relation_corrections
                   WHERE domain='plan_link' AND endpoint_a=p.id AND endpoint_b=m.memory_id))`);
  const receipts = db.prepare(`SELECT capability, idempotency_key, payload_hash, result_ref
    FROM idempotency_records WHERE principal_id='jiaming' AND status='completed'
    AND capability IN ('memory.hold','plan.create')`);
  for (const row of receipts.iterate()) {
    const key = String(row.idempotency_key);
    const result = object(json(row.result_ref));
    if (!result) continue;
    if (row.capability === 'plan.create') {
      const op = key.replace(/^(?:op:|t:)/, '');
      observe(host.objects.plan, result.plan_id, host.operations.plan.get(op));
      continue;
    }

    // Only M's domain receipt attests to a hold transaction; the transport hash covers a different envelope.
    if (!key.startsWith('op:') || typeof result.memory_id !== 'string') continue;
    const op = key.slice(3);
    if (result.operation_id !== undefined && result.operation_id !== op) continue;
    const origins = host.operations.memory.get(op);
    if (!origins?.size) continue;
    const hold = host.holds.get(op);
    if (hold && (hold.memoryIds.size !== 1 || !hold.memoryIds.has(result.memory_id))) continue;
    observe(host.objects.memory, result.memory_id, origins);
    if (!hold || !hold.autoPlanHashes.has(String(row.payload_hash))) continue;
    if (!Array.isArray(result.plan_ids) || result.plan_ids.length !== 1) continue;
    const [planId] = result.plan_ids;
    if (typeof planId === 'string' && createdTogether.get(result.memory_id, planId)) {
      observe(host.objects.plan, planId, origins);
    }
  }
}

function collectStarReceipts(db: DatabaseSync, host: HostEvidence): void {
  const receipts = db.prepare(`SELECT operation_id, endpoint, result_json FROM idempotency_keys
    WHERE actor_id='jiaming' AND endpoint IN ('stars.create','sessions.take_next')`);
  for (const row of receipts.iterate()) {
    const event = row.endpoint === 'stars.create' ? 'written' : 'opened';
    const origins = host.starOrigins(event, String(row.operation_id));
    if (!origins?.size) continue;
    const result = object(json(row.result_json));
    if (!result) continue;
    const id = event === 'opened' ? object(result.star)?.id ?? result.star_id ?? result.id : result.id;
    observe(host.objects[event], id, origins);
  }
}

interface Projection {
  rows: string; table: string; key: string; column: string;
}
const memory: Projection = {
  rows: `SELECT m.memory_id AS id, m.origin_trigger AS origin, v.authored_by AS actor
         FROM memories m LEFT JOIN memory_versions v ON v.memory_id=m.memory_id AND v.version_no=m.current_version_no`,
  table: 'memories', key: 'memory_id', column: 'origin_trigger',
};
const plans: Projection = {
  rows: `SELECT p.id, p.origin_trigger AS origin, v.created_by AS actor
         FROM plans p LEFT JOIN plan_versions v ON v.plan_id=p.id AND v.version_no=1`,
  table: 'plans', key: 'id', column: 'origin_trigger',
};
const written: Projection = {
  rows: 'SELECT id,written_origin_trigger AS origin,author_id AS actor FROM stars',
  table: 'stars', key: 'id', column: 'written_origin_trigger',
};
const opened: Projection = {
  rows: 'SELECT id,opened_origin_trigger AS origin,opened_by AS actor FROM stars WHERE opened_at IS NOT NULL',
  table: 'stars', key: 'id', column: 'opened_origin_trigger',
};

function classify(db: DatabaseSync, source: Projection, evidence: Evidence, apply: boolean): BucketCoverage {
  const coverage: BucketCoverage = {
    total: 0, already_classified: 0, pending_unknown: 0, uniquely_provable: 0,
    provable_by_trigger: { chat: 0, direct: 0, heartbeat: 0, autonomous: 0 },
    conflicting: 0, conflict_ids: [], no_evidence: 0, applied: 0,
  };
  const pending = new Map<string, OriginTrigger>();
  for (const row of db.prepare(source.rows).iterate()) {
    coverage.total++;
    if (row.origin !== null && row.origin !== 'unknown') {
      coverage.already_classified++;
      continue;
    }
    coverage.pending_unknown++;
    const id = String(row.id);
    const origins = new Set(evidence.get(id));
    if (row.actor === 'qiaosheng') origins.add('direct');
    if (origins.size === 0) {
      coverage.no_evidence++;
    } else if (origins.size > 1) {
      coverage.conflicting++;
      coverage.conflict_ids.push(id);
    } else {
      const [origin] = origins;
      coverage.uniquely_provable++;
      coverage.provable_by_trigger[origin!]++;
      if (apply) pending.set(id, origin!);
    }
  }
  if (pending.size) {
    const { table, key, column } = source;
    const update = db.prepare(`UPDATE ${table} SET ${column}=? WHERE ${key}=? AND COALESCE(${column},'unknown')='unknown'`);
    for (const [id, origin] of pending) coverage.applied += Number(update.run(origin, id).changes);
  }
  return coverage;
}

export function auditAndBackfillOriginTriggers(opts: Options): BackfillReport {
  const apply = opts.apply === true;
  const host = new HostEvidence();
  if (opts.estomagoDb) inDatabase(opts.estomagoDb, false, db => host.read(db));
  const report: BackfillReport = {
    mode: apply ? 'apply' : 'dry_run', generated_at: new Date().toISOString(),
    inputs: { estomago_db: opts.estomagoDb ?? null, mariposa_db: opts.mariposaDb ?? null, superposition_db: opts.superpositionDb ?? null },
    evidence_index: host.counts,
    mariposa_memories: null, mariposa_plans: null, superposition_stars_written: null, superposition_stars_opened: null,
  };
  if (opts.mariposaDb) inDatabase(opts.mariposaDb, apply, db => {
    collectPlanCreations(db, host);
    report.mariposa_memories = classify(db, memory, host.objects.memory, apply);
    report.mariposa_plans = classify(db, plans, host.objects.plan, apply);
  });
  if (opts.superpositionDb) inDatabase(opts.superpositionDb, apply, db => {
    collectStarReceipts(db, host);
    report.superposition_stars_written = classify(db, written, host.objects.written, apply);
    report.superposition_stars_opened = classify(db, opened, host.objects.opened, apply);
  });
  return report;
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    'estomago-db': { type: 'string' }, 'mariposa-db': { type: 'string' }, 'superposition-db': { type: 'string' },
    'dry-run': { type: 'boolean' }, apply: { type: 'boolean' }, 'json-out': { type: 'string' },
  } });
  if ((!values['mariposa-db'] && !values['superposition-db']) || (values.apply && values['dry-run'])) {
    console.error('Usage: node scripts/backfill-origin-trigger.ts --estomago-db <file> [--mariposa-db <file>] [--superposition-db <file>] [--dry-run | --apply] [--json-out <file>]');
    process.exit(2);
  }
  // An existing report may be overwritten; none of the three input databases may be its destination.
  const reportPath = values['json-out'];
  if (reportPath && fs.existsSync(reportPath)) {
    const target = fs.statSync(reportPath);
    for (const source of [values['estomago-db'], values['mariposa-db'], values['superposition-db']]) {
      if (!source) continue;
      const input = fs.statSync(source);
      if (input.dev === target.dev && input.ino === target.ino) throw new Error('--json-out points to an input database');
    }
  }
  const report = auditAndBackfillOriginTriggers({
    estomagoDb: values['estomago-db'], mariposaDb: values['mariposa-db'],
    superpositionDb: values['superposition-db'], apply: values.apply,
  });
  const text = JSON.stringify(report, null, 2);
  if (reportPath) fs.writeFileSync(reportPath, text + '\n');
  console.log(text);
}

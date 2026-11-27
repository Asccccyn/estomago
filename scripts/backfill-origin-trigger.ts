#!/usr/bin/env node
/**
 * 历史对象 origin_trigger 跨仓证据核对与精确回填工具（2026-11-27 裁定 §11.6-11.8）。
 *
 * 默认只读 --dry-run，绝不触碰任何默认生产路径；必须显式传入 DB 路径。
 * 证据规则（保守原则）：
 * - 仅采信可验证的已提交回执、对象 ID、operation_id 与真实 turn/run/purpose；
 * - 唯一可证明（证据集合恰好 1 种来源）→ 可回填（仅更新当前为 unknown / NULL 的行）；
 * - 存在多种冲突来源证据 → 记入 conflicts 并保持 unknown，绝不覆盖；
 * - 无证据 → 记入 no_evidence 并保持 unknown，绝不按时间猜测。
 *
 * 用法示例：
 *   node scripts/backfill-origin-trigger.ts \
 *     --estomago-db /path/to/estomago.sqlite3 \
 *     --mariposa-db /path/to/mariposa.sqlite3 \
 *     --superposition-db /path/to/superposition.sqlite3 \
 *     [--apply] [--json-out /tmp/origin-coverage-report.json]
 */
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export type OriginTrigger = 'chat' | 'direct' | 'heartbeat' | 'autonomous';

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
  inputs: {
    estomago_db: string | null;
    mariposa_db: string | null;
    superposition_db: string | null;
  };
  evidence_index: {
    estomago_hold_effects: number;
    estomago_heartbeat_actions: number;
    estomago_operation_links: number;
  };
  mariposa_memories: BucketCoverage | null;
  mariposa_plans: BucketCoverage | null;
  superposition_stars_written: BucketCoverage | null;
  superposition_stars_opened: BucketCoverage | null;
}

function emptyCoverage(): BucketCoverage {
  return {
    total: 0,
    already_classified: 0,
    pending_unknown: 0,
    uniquely_provable: 0,
    provable_by_trigger: { chat: 0, direct: 0, heartbeat: 0, autonomous: 0 },
    conflicting: 0,
    conflict_ids: [],
    no_evidence: 0,
    applied: 0,
  };
}

function addEvidence(map: Map<string, Set<OriginTrigger>>, id: string | null | undefined, trigger: OriginTrigger | null): void {
  if (!id || !trigger) return;
  let set = map.get(id);
  if (!set) {
    set = new Set<OriginTrigger>();
    map.set(id, set);
  }
  set.add(trigger);
}

function tableExists(db: DatabaseSync, name: string): boolean {
  const row = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
  return Boolean(row);
}

function columnExists(db: DatabaseSync, table: string, col: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return rows.some((r) => r.name === col);
}

function classifyBackgroundKind(kind: string | null | undefined): OriginTrigger | null {
  if (!kind) return null;
  if (kind === 'keepwarm') return 'heartbeat';
  if (kind === 'autonomous' || kind === 'reminder' || kind === 'heartbeat_memory' || kind === 'scheduled') {
    return 'autonomous';
  }
  return null;
}

function classifyPurpose(purpose: string | null | undefined): OriginTrigger | null {
  if (!purpose) return null;
  if (purpose === 'cache_keepalive') return 'heartbeat';
  if (purpose === 'proactive_turn') return 'autonomous';
  if (purpose === 'chat' || purpose === 'pre_rotate_review') return 'chat';
  return null;
}

function classifyTurnTrigger(trigger: string | null | undefined): OriginTrigger | null {
  if (!trigger) return null;
  if (trigger === 'keepwarm' || trigger === 'heartbeat') return 'heartbeat';
  if (trigger === 'autonomous' || trigger === 'background' || trigger === 'reminder' || trigger === 'scheduled' || trigger === 'proactive') {
    return 'autonomous';
  }
  if (trigger === 'user' || trigger === 'user_message' || trigger === 'chat' || trigger === 'manual' || trigger === 'program_fact' || trigger === 'continuation') {
    return 'chat';
  }
  return null;
}

interface ExtractedEvidence {
  memory: Map<string, Set<OriginTrigger>>;
  plan: Map<string, Set<OriginTrigger>>;
  starWritten: Map<string, Set<OriginTrigger>>;
  starOpened: Map<string, Set<OriginTrigger>>;
  operationId: Map<string, Set<OriginTrigger>>;
  counts: {
    estomago_hold_effects: number;
    estomago_heartbeat_actions: number;
    estomago_operation_links: number;
  };
}

function extractEstomagoEvidence(dbPath: string): ExtractedEvidence {
  const ev: ExtractedEvidence = {
    memory: new Map(),
    plan: new Map(),
    starWritten: new Map(),
    starOpened: new Map(),
    operationId: new Map(),
    counts: { estomago_hold_effects: 0, estomago_heartbeat_actions: 0, estomago_operation_links: 0 },
  };
  const db = new DatabaseSync(dbPath, { open: true, readOnly: true });
  try {
    const runKindById = new Map<string, OriginTrigger>();
    if (tableExists(db, 'background_runs')) {
      const rows = db.prepare('SELECT id, kind FROM background_runs').all() as Array<{ id: string; kind: string }>;
      for (const r of rows) {
        const t = classifyBackgroundKind(r.kind);
        if (t) runKindById.set(r.id, t);
      }
    }

    const turnTriggerById = new Map<string, Set<OriginTrigger>>();
    if (tableExists(db, 'turns')) {
      const rows = db.prepare('SELECT id, trigger FROM turns').all() as Array<{ id: string; trigger: string }>;
      for (const r of rows) {
        const t = classifyTurnTrigger(r.trigger);
        if (t) addEvidence(turnTriggerById, r.id, t);
      }
    }
    if (tableExists(db, 'provider_requests') && columnExists(db, 'provider_requests', 'turn_id')) {
      const hasRunCol = columnExists(db, 'provider_requests', 'background_run_id');
      const hasPurpose = columnExists(db, 'provider_requests', 'purpose');
      const sql = `SELECT turn_id${hasPurpose ? ', purpose' : ''}${hasRunCol ? ', background_run_id' : ''} FROM provider_requests WHERE turn_id IS NOT NULL`;
      const rows = db.prepare(sql).all() as Array<{ turn_id: string; purpose?: string | null; background_run_id?: string | null }>;
      for (const r of rows) {
        const fromRun = r.background_run_id ? runKindById.get(r.background_run_id) ?? null : null;
        const fromPurpose = classifyPurpose(r.purpose);
        const resolved = fromRun ?? fromPurpose;
        if (resolved) {
          // provider_requests purpose/background_run_id is more specific than generic turn trigger
          const set = turnTriggerById.get(r.turn_id);
          if (fromRun || fromPurpose === 'heartbeat' || fromPurpose === 'autonomous') {
            turnTriggerById.set(r.turn_id, new Set([resolved]));
          } else if (!set) {
            turnTriggerById.set(r.turn_id, new Set([resolved]));
          }
        }
      }
    }

    // 1. tool_side_effects（已核实 committed 的 hold 回执）
    if (tableExists(db, 'tool_side_effects')) {
      const rows = db.prepare(
        "SELECT turn_id, memory_id, operation_id FROM tool_side_effects WHERE kind='hold' AND state='committed' AND verified=1",
      ).all() as Array<{ turn_id: string | null; memory_id: string | null; operation_id: string | null }>;
      for (const r of rows) {
        const triggers = r.turn_id ? turnTriggerById.get(r.turn_id) : undefined;
        if (!triggers || triggers.size === 0) continue;
        ev.counts.estomago_hold_effects += 1;
        for (const t of triggers) {
          addEvidence(ev.memory, r.memory_id, t);
          if (r.operation_id) {
            addEvidence(ev.operationId, r.operation_id, t);
            ev.counts.estomago_operation_links += 1;
          }
        }
      }
    }

    // 2. heartbeat_actions（已提交对象引用：覆盖心跳保温、自主运行、以及聊天主动抽卡）
    if (tableExists(db, 'heartbeat_actions')) {
      const rows = db.prepare('SELECT run_id, action_json FROM heartbeat_actions').all() as Array<{ run_id: string; action_json: string }>;
      for (const r of rows) {
        let fact: Record<string, unknown>;
        try {
          fact = JSON.parse(r.action_json) as Record<string, unknown>;
        } catch {
          continue;
        }
        const status = String(fact.status ?? '');
        if (status !== 'committed' && status !== 'partial') continue;

        let trigger: OriginTrigger | null = runKindById.get(r.run_id) ?? null;
        if (!trigger) {
          const fromTurn = turnTriggerById.get(r.run_id);
          if (fromTurn && fromTurn.size === 1) {
            trigger = [...fromTurn][0]!;
          } else if (r.run_id.startsWith('turn_')) {
            trigger = 'chat';
          }
        }
        if (!trigger) continue;
        ev.counts.estomago_heartbeat_actions += 1;

        const opId = typeof fact.operationId === 'string' && fact.operationId ? fact.operationId : null;
        if (opId) {
          addEvidence(ev.operationId, opId, trigger);
          ev.counts.estomago_operation_links += 1;
        }

        const kind = String(fact.kind ?? '');
        const src = fact.source && typeof fact.source === 'object' ? fact.source as Record<string, unknown> : null;
        const ns = src && typeof src.namespace === 'string' ? src.namespace : '';
        const sid = src && typeof src.id === 'string' ? src.id : null;
        if (ns === 'mariposa:memory' && sid) addEvidence(ev.memory, sid, trigger);
        if (ns === 'mariposa:plan' && sid) addEvidence(ev.plan, sid, trigger);
        if (ns === 'superposition:star' && sid) {
          if (kind === 'star_write') addEvidence(ev.starWritten, sid, trigger);
          else if (['star_open', 'star_request_open', 'star_offer_accept', 'star_session_take'].includes(kind)) {
            addEvidence(ev.starOpened, sid, trigger);
          }
        }
      }
    }
  } finally {
    db.close();
  }
  return ev;
}

function resolveUnique(triggers: Set<OriginTrigger> | undefined): { kind: 'unique'; value: OriginTrigger } | { kind: 'conflict' } | { kind: 'none' } {
  if (!triggers || triggers.size === 0) return { kind: 'none' };
  if (triggers.size === 1) return { kind: 'unique', value: [...triggers][0]! };
  return { kind: 'conflict' };
}

export function auditAndBackfillOriginTriggers(opts: {
  estomagoDb?: string | null;
  mariposaDb?: string | null;
  superpositionDb?: string | null;
  apply?: boolean;
}): BackfillReport {
  const apply = Boolean(opts.apply);
  const ev: ExtractedEvidence = opts.estomagoDb
    ? extractEstomagoEvidence(opts.estomagoDb)
    : {
        memory: new Map(),
        plan: new Map(),
        starWritten: new Map(),
        starOpened: new Map(),
        operationId: new Map(),
        counts: { estomago_hold_effects: 0, estomago_heartbeat_actions: 0, estomago_operation_links: 0 },
      };

  let mariposaMemories: BucketCoverage | null = null;
  let mariposaPlans: BucketCoverage | null = null;
  if (opts.mariposaDb) {
    const db = new DatabaseSync(opts.mariposaDb, { open: true, readOnly: !apply });
    try {
      // Cross-link M idempotency_records with E operation_ids
      if (tableExists(db, 'idempotency_records') && ev.operationId.size > 0) {
        const idRows = db.prepare(
          "SELECT capability, idempotency_key, result_ref FROM idempotency_records WHERE status='completed' AND capability IN ('memory.hold', 'plan.create')",
        ).all() as Array<{ capability: string; idempotency_key: string; result_ref: string | null }>;
        for (const row of idRows) {
          const rawOp = row.idempotency_key.startsWith('op:') ? row.idempotency_key.slice(3) : row.idempotency_key;
          const triggers = ev.operationId.get(rawOp);
          if (!triggers || !row.result_ref) continue;
          let parsed: Record<string, unknown>;
          try { parsed = JSON.parse(row.result_ref) as Record<string, unknown>; } catch { continue; }
          for (const t of triggers) {
            if (typeof parsed.memory_id === 'string') addEvidence(ev.memory, parsed.memory_id, t);
            if (typeof parsed.plan_id === 'string') addEvidence(ev.plan, parsed.plan_id, t);
            if (Array.isArray(parsed.plan_ids)) {
              for (const pid of parsed.plan_ids) {
                if (typeof pid === 'string') addEvidence(ev.plan, pid, t);
              }
            }
          }
        }
      }

      // Audit memories
      mariposaMemories = emptyCoverage();
      const memRows = db.prepare(
        'SELECT m.memory_id, m.origin_trigger, v.authored_by FROM memories m'
        + ' LEFT JOIN memory_versions v ON v.memory_id=m.memory_id AND v.version_no=m.current_version_no',
      ).all() as Array<{ memory_id: string; origin_trigger: string | null; authored_by: string | null }>;
      const memUpdates: Array<[OriginTrigger, string]> = [];
      for (const r of memRows) {
        mariposaMemories.total += 1;
        const cur = r.origin_trigger || 'unknown';
        if (cur !== 'unknown') {
          mariposaMemories.already_classified += 1;
          continue;
        }
        mariposaMemories.pending_unknown += 1;
        const set = new Set<OriginTrigger>(ev.memory.get(r.memory_id) ?? []);
        if (r.authored_by === 'qiaosheng') set.add('direct');
        const res = resolveUnique(set);
        if (res.kind === 'unique') {
          mariposaMemories.uniquely_provable += 1;
          mariposaMemories.provable_by_trigger[res.value] += 1;
          memUpdates.push([res.value, r.memory_id]);
        } else if (res.kind === 'conflict') {
          mariposaMemories.conflicting += 1;
          mariposaMemories.conflict_ids.push(r.memory_id);
        } else {
          mariposaMemories.no_evidence += 1;
        }
      }

      // Audit plans
      mariposaPlans = emptyCoverage();
      const planRows = db.prepare(
        'SELECT p.id, p.origin_trigger, v.created_by FROM plans p'
        + ' LEFT JOIN plan_versions v ON v.plan_id=p.id AND v.version_no=p.current_version_no',
      ).all() as Array<{ id: string; origin_trigger: string | null; created_by: string | null }>;
      const planUpdates: Array<[OriginTrigger, string]> = [];
      for (const r of planRows) {
        mariposaPlans.total += 1;
        const cur = r.origin_trigger || 'unknown';
        if (cur !== 'unknown') {
          mariposaPlans.already_classified += 1;
          continue;
        }
        mariposaPlans.pending_unknown += 1;
        const set = new Set<OriginTrigger>(ev.plan.get(r.id) ?? []);
        if (r.created_by === 'qiaosheng') set.add('direct');
        const res = resolveUnique(set);
        if (res.kind === 'unique') {
          mariposaPlans.uniquely_provable += 1;
          mariposaPlans.provable_by_trigger[res.value] += 1;
          planUpdates.push([res.value, r.id]);
        } else if (res.kind === 'conflict') {
          mariposaPlans.conflicting += 1;
          mariposaPlans.conflict_ids.push(r.id);
        } else {
          mariposaPlans.no_evidence += 1;
        }
      }

      if (apply && (memUpdates.length > 0 || planUpdates.length > 0)) {
        db.exec('BEGIN IMMEDIATE');
        try {
          const updMem = db.prepare("UPDATE memories SET origin_trigger=? WHERE memory_id=? AND COALESCE(origin_trigger,'unknown')='unknown'");
          for (const [trig, id] of memUpdates) {
            const info = updMem.run(trig, id);
            if (info.changes) mariposaMemories.applied += 1;
          }
          const updPlan = db.prepare("UPDATE plans SET origin_trigger=? WHERE id=? AND COALESCE(origin_trigger,'unknown')='unknown'");
          for (const [trig, id] of planUpdates) {
            const info = updPlan.run(trig, id);
            if (info.changes) mariposaPlans.applied += 1;
          }
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
      }
    } finally {
      db.close();
    }
  }

  let starWritten: BucketCoverage | null = null;
  let starOpened: BucketCoverage | null = null;
  if (opts.superpositionDb) {
    const db = new DatabaseSync(opts.superpositionDb, { open: true, readOnly: !apply });
    try {
      // Cross-link S idempotency_keys with E operation_ids
      if (tableExists(db, 'idempotency_keys') && ev.operationId.size > 0) {
        const keyRows = db.prepare('SELECT operation_id, endpoint, result_json FROM idempotency_keys').all() as Array<{
          operation_id: string; endpoint: string; result_json: string | null;
        }>;
        for (const row of keyRows) {
          const triggers = ev.operationId.get(row.operation_id);
          if (!triggers || !row.result_json) continue;
          let parsed: Record<string, unknown>;
          try { parsed = JSON.parse(row.result_json) as Record<string, unknown>; } catch { continue; }
          const sid = typeof parsed.id === 'string' ? parsed.id : (typeof parsed.star_id === 'string' ? parsed.star_id : null);
          if (!sid) continue;
          for (const t of triggers) {
            if (row.endpoint.includes('create_star') || row.endpoint.includes('stars')) {
              addEvidence(ev.starWritten, sid, t);
            } else if (row.endpoint.includes('open') || row.endpoint.includes('accept') || row.endpoint.includes('take')) {
              addEvidence(ev.starOpened, sid, t);
            }
          }
        }
      }

      starWritten = emptyCoverage();
      starOpened = emptyCoverage();
      const rows = db.prepare(
        'SELECT id, author_id, opened_at, opened_by, written_origin_trigger, opened_origin_trigger FROM stars',
      ).all() as Array<{
        id: string;
        author_id: string;
        opened_at: string | null;
        opened_by: string | null;
        written_origin_trigger: string | null;
        opened_origin_trigger: string | null;
      }>;
      const writeUpdates: Array<[OriginTrigger, string]> = [];
      const openUpdates: Array<[OriginTrigger, string]> = [];

      for (const r of rows) {
        // Written occurrence
        starWritten.total += 1;
        const curW = r.written_origin_trigger || 'unknown';
        if (curW !== 'unknown') {
          starWritten.already_classified += 1;
        } else {
          starWritten.pending_unknown += 1;
          const set = new Set<OriginTrigger>(ev.starWritten.get(r.id) ?? []);
          if (r.author_id === 'qiaosheng') set.add('direct');
          const res = resolveUnique(set);
          if (res.kind === 'unique') {
            starWritten.uniquely_provable += 1;
            starWritten.provable_by_trigger[res.value] += 1;
            writeUpdates.push([res.value, r.id]);
          } else if (res.kind === 'conflict') {
            starWritten.conflicting += 1;
            starWritten.conflict_ids.push(r.id);
          } else {
            starWritten.no_evidence += 1;
          }
        }

        // Opened occurrence (only when star actually has opened_at)
        if (r.opened_at) {
          starOpened.total += 1;
          const curO = r.opened_origin_trigger || 'unknown';
          if (curO !== 'unknown') {
            starOpened.already_classified += 1;
          } else {
            starOpened.pending_unknown += 1;
            const set = new Set<OriginTrigger>(ev.starOpened.get(r.id) ?? []);
            if (r.opened_by === 'qiaosheng') set.add('direct');
            const res = resolveUnique(set);
            if (res.kind === 'unique') {
              starOpened.uniquely_provable += 1;
              starOpened.provable_by_trigger[res.value] += 1;
              openUpdates.push([res.value, r.id]);
            } else if (res.kind === 'conflict') {
              starOpened.conflicting += 1;
              starOpened.conflict_ids.push(r.id);
            } else {
              starOpened.no_evidence += 1;
            }
          }
        }
      }

      if (apply && (writeUpdates.length > 0 || openUpdates.length > 0)) {
        db.exec('BEGIN IMMEDIATE');
        try {
          const updW = db.prepare("UPDATE stars SET written_origin_trigger=? WHERE id=? AND COALESCE(written_origin_trigger,'unknown')='unknown'");
          for (const [trig, id] of writeUpdates) {
            const info = updW.run(trig, id);
            if (info.changes) starWritten.applied += 1;
          }
          const updO = db.prepare("UPDATE stars SET opened_origin_trigger=? WHERE id=? AND opened_at IS NOT NULL AND COALESCE(opened_origin_trigger,'unknown')='unknown'");
          for (const [trig, id] of openUpdates) {
            const info = updO.run(trig, id);
            if (info.changes) starOpened.applied += 1;
          }
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
      }
    } finally {
      db.close();
    }
  }

  return {
    mode: apply ? 'apply' : 'dry_run',
    generated_at: new Date().toISOString(),
    inputs: {
      estomago_db: opts.estomagoDb ?? null,
      mariposa_db: opts.mariposaDb ?? null,
      superposition_db: opts.superpositionDb ?? null,
    },
    evidence_index: ev.counts,
    mariposa_memories: mariposaMemories,
    mariposa_plans: mariposaPlans,
    superposition_stars_written: starWritten,
    superposition_stars_opened: starOpened,
  };
}

function parseCli(argv: string[]) {
  const out: { estomagoDb?: string; mariposaDb?: string; superpositionDb?: string; apply: boolean; jsonOut?: string } = { apply: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--apply') out.apply = true;
    else if (a === '--dry-run') out.apply = false;
    else if (a === '--estomago-db' && argv[i + 1]) out.estomagoDb = argv[++i]!;
    else if (a === '--mariposa-db' && argv[i + 1]) out.mariposaDb = argv[++i]!;
    else if (a === '--superposition-db' && argv[i + 1]) out.superpositionDb = argv[++i]!;
    else if (a === '--json-out' && argv[i + 1]) out.jsonOut = argv[++i]!;
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cli = parseCli(process.argv.slice(2));
  if (!cli.estomagoDb && !cli.mariposaDb && !cli.superpositionDb) {
    console.error('用法：node scripts/backfill-origin-trigger.ts --estomago-db <path> --mariposa-db <path> --superposition-db <path> [--apply] [--json-out <path>]');
    process.exit(2);
  }
  const report = auditAndBackfillOriginTriggers(cli);
  const text = JSON.stringify(report, null, 2);
  if (cli.jsonOut) fs.writeFileSync(cli.jsonOut, text + '\n', 'utf8');
  console.log(text);
}

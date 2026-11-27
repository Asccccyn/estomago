#!/usr/bin/env node
/**
 * 历史对象 origin_trigger 跨仓证据核对与精确回填工具（2026-11-27 裁定 §11.6-11.8）。
 *
 * 默认只读 --dry-run，绝不触碰任何默认生产路径；必须显式传入 DB 路径。
 * 严格取证规则（保守原则，只采信“创建/实际拆开”发生项本身的可验证证据）：
 * - Plan 创建人读 plan_versions(version_no=1).created_by，绝不用 current_version_no 的修订者冒充创建者；
 * - memory.hold 回执沿 tool_side_effects.args_json 或真实轨迹（window_trajectories / provider_requests 的
 *   window_id + tool_call_id）取原始工具调用参数，按 M 领域指纹（hold_domain_payload + canonical sha256）
 *   交叉核对 idempotency_records(op:<operation_id>)，并核实同事务 plans.created_at === memories.created_at
 *   （及 plan_memory_links），仅在证明 categories 含 plan 且未传非空 plan_ids 时才向新建 Plan 传递来源；
 *   关联已有 plan_ids 或指纹不匹配/材料缺失时绝不回填该 Plan；
 * - heartbeat_actions 严格按发生项动作类型采信：
 *   * mariposa:memory 仅接受 kind === 'memory_hold'（绝不接受 memory_update 等编辑回执）；
 *   * mariposa:plan 仅接受 kind === 'plan_write' 且 revision === 1（或 kind === 'plan_create'）；
 *   * superposition:star 写入仅接受 kind === 'star_write'；
 *   * superposition:star 拆开接受 E 真实拆开/接星动作（star_accept / star_open / star_request_open / star_offer_accept / star_session_take）；
 * - Superposition idempotency_keys 严格按真实 endpoint 精确匹配（stars.create → 写入，sessions.take_next → 拆开，
 *   绝不采信 stars.respond），并支持将 E 发出的 ws:<turn_id>:<request_id>:ro 与 turns / provider_requests 唯一交叉核对；
 * - 唯一可证明（证据集合恰好 1 种来源）→ 可回填（仅更新当前为 unknown / NULL 的行）；
 * - 冲突证据（>1 种来源）或无证据（0 种来源）→ 严格保留 unknown，绝不猜测。
 *
 * 用法示例：
 *   node scripts/backfill-origin-trigger.ts \
 *     --estomago-db /path/to/estomago.sqlite3 \
 *     --mariposa-db /path/to/mariposa.sqlite3 \
 *     --superposition-db /path/to/superposition.sqlite3 \
 *     [--apply] [--json-out /tmp/origin-coverage-report.json]
 */
import crypto from 'node:crypto';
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
  if (trigger === 'keepwarm' || trigger === 'heartbeat' || trigger === 'cache_keepalive') return 'heartbeat';
  if (trigger === 'autonomous' || trigger === 'background' || trigger === 'reminder' || trigger === 'scheduled' || trigger === 'proactive' || trigger === 'proactive_turn') {
    return 'autonomous';
  }
  if (trigger === 'user' || trigger === 'user_message' || trigger === 'user_input' || trigger === 'chat' || trigger === 'manual' || trigger === 'program_fact' || trigger === 'continuation') {
    return 'chat';
  }
  return null;
}

const STAR_OPEN_ACTION_KINDS = new Set([
  'star_accept',
  'star_open',
  'star_request_open',
  'star_offer_accept',
  'star_session_take',
]);

const HOLD_TOOL_NAMES = new Set(['memory_hold', 'mariposa_memory_hold']);

/** 与 Python json.dumps(payload, ensure_ascii=False, sort_keys=True, default=str) 逐字节一致。 */
export function pythonCanonicalJson(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(pythonCanonicalJson).join(', ') + ']';
  if (typeof v === 'object') {
    const rec = v as Record<string, unknown>;
    const keys = Object.keys(rec).sort();
    return '{' + keys.map((k) => JSON.stringify(k) + ': ' + pythonCanonicalJson(rec[k])).join(', ') + '}';
  }
  return JSON.stringify(String(v));
}

/** 复现 E MemoryToolsService.memoryHold 构造的 holdPayload。 */
export function holdPayloadFromToolArgs(args: Record<string, unknown>): Record<string, unknown> {
  const holdPayload: Record<string, unknown> = {
    original_title: args.original_title,
    categories: args.categories,
    text: args.text,
  };
  for (const k of ['plan_ids', 'plan_due_at', 'creation_mode', 'memory_date', 'date_confidence', 'occurred_start', 'occurred_end', 'our_words', 'raw_pending', 'source_selections', 'event_source_ranges']) {
    if (args[k] !== undefined) holdPayload[k] = args[k];
  }
  if (args.mood !== undefined) {
    holdPayload.mood = args.mood;
  } else if (args.mood_tags !== undefined || args.mood_note !== undefined) {
    holdPayload.mood = {
      tags: Array.isArray(args.mood_tags) ? args.mood_tags : [],
      ...(typeof args.mood_note === 'string' ? { text: args.mood_note } : {}),
    };
  }
  return holdPayload;
}

/** 复现 M transport.hold_domain_payload(a) + corrections.atomic_write 的领域指纹算法。 */
export function computeHoldDomainPayloadHash(holdPayload: Record<string, unknown>): string {
  const has = (k: string) => Object.prototype.hasOwnProperty.call(holdPayload, k) && holdPayload[k] !== undefined;
  const domain: Record<string, unknown> = {
    text: has('text') ? holdPayload.text : null,
    memory_date: has('memory_date') ? holdPayload.memory_date : null,
    date_confidence: has('date_confidence') ? holdPayload.date_confidence : 'unknown',
    raw_pending: has('raw_pending') ? Boolean(holdPayload.raw_pending) : true,
    original_title: has('original_title') ? holdPayload.original_title : null,
    categories: has('categories') ? holdPayload.categories : null,
    plan_ids: has('plan_ids') ? holdPayload.plan_ids : null,
    mood: has('mood') ? holdPayload.mood : null,
    our_words: has('our_words') ? holdPayload.our_words : null,
    creation_mode: has('creation_mode') ? holdPayload.creation_mode : null,
    occurred_start: has('occurred_start') ? holdPayload.occurred_start : null,
    occurred_end: has('occurred_end') ? holdPayload.occurred_end : null,
    source_selections: has('source_selections') ? holdPayload.source_selections : null,
  };
  if (has('plan_due_at')) domain.plan_due_at = holdPayload.plan_due_at;
  if (has('event_source_ranges')) domain.event_source_ranges = holdPayload.event_source_ranges;
  return crypto.createHash('sha256').update(pythonCanonicalJson(domain), 'utf8').digest('hex');
}

function isAutoCreatePlanArgs(args: Record<string, unknown>): boolean {
  const cats = Array.isArray(args.categories) ? args.categories : [];
  const passedPlanIds = Array.isArray(args.plan_ids) && args.plan_ids.length > 0;
  return cats.includes('plan') && !passedPlanIds;
}

function parseJsonObject(raw: unknown): Record<string, unknown> | null {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function normalizeToolName(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/^mcp__est__/, '') : '';
}

function extractHoldArgsFromMessageList(messages: unknown, outByCallId: Map<string, Record<string, unknown>[]>): void {
  if (!Array.isArray(messages)) return;
  const push = (callId: string, argsObj: Record<string, unknown>) => {
    let list = outByCallId.get(callId);
    if (!list) {
      list = [];
      outByCallId.set(callId, list);
    }
    const serialized = pythonCanonicalJson(argsObj);
    if (!list.some((existing) => pythonCanonicalJson(existing) === serialized)) {
      list.push(argsObj);
    }
  };
  for (const item of messages) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const msg = rec.message && typeof rec.message === 'object' ? rec.message as Record<string, unknown> : rec;
    // OpenAI / Estomago trajectory format: { role: 'assistant', tool_calls: [{ id, function: { name, arguments } }] }
    if (Array.isArray(msg.tool_calls)) {
      for (const tc of msg.tool_calls) {
        if (!tc || typeof tc !== 'object') continue;
        const call = tc as Record<string, unknown>;
        const callId = typeof call.id === 'string' ? call.id : null;
        if (!callId) continue;
        const fn = call.function && typeof call.function === 'object' ? call.function as Record<string, unknown> : null;
        const name = normalizeToolName(fn?.name ?? call.name);
        if (!HOLD_TOOL_NAMES.has(name)) continue;
        const parsed = parseJsonObject(fn?.arguments ?? call.arguments);
        if (parsed) push(callId, parsed);
      }
    }
    // Anthropic / SDK content blocks: { content: [{ type: 'tool_use', id, name, input }] }
    if (Array.isArray(msg.content)) {
      for (const blk of msg.content) {
        if (!blk || typeof blk !== 'object') continue;
        const b = blk as Record<string, unknown>;
        if (b.type !== 'tool_use' || typeof b.id !== 'string') continue;
        const name = normalizeToolName(b.name);
        if (!HOLD_TOOL_NAMES.has(name)) continue;
        const parsed = parseJsonObject(b.input);
        if (parsed) push(b.id, parsed);
      }
    }
  }
}

interface RequestTriggerInfo {
  turnId: string | null;
  trigger: OriginTrigger | null;
}

interface ExtractedEvidence {
  memory: Map<string, Set<OriginTrigger>>;
  plan: Map<string, Set<OriginTrigger>>;
  starWritten: Map<string, Set<OriginTrigger>>;
  starOpened: Map<string, Set<OriginTrigger>>;
  operationId: Map<string, Set<OriginTrigger>>;
  turnTriggerById: Map<string, Set<OriginTrigger>>;
  requestInfoById: Map<string, RequestTriggerInfo>;
  /** 每个已核实 hold operation_id 对应的原始工具参数候选（来自 args_json / window_trajectories / provider_requests）。 */
  holdArgsCandidates: Map<string, Record<string, unknown>[]>;
  /** 每个已核实 hold operation_id 在 E tool_side_effects 记录的 memory_id。 */
  holdMemoryByOp: Map<string, string>;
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
    turnTriggerById: new Map(),
    requestInfoById: new Map(),
    holdArgsCandidates: new Map(),
    holdMemoryByOp: new Map(),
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

    if (tableExists(db, 'turns')) {
      const rows = db.prepare('SELECT id, trigger FROM turns').all() as Array<{ id: string; trigger: string }>;
      for (const r of rows) {
        const t = classifyTurnTrigger(r.trigger);
        if (t) addEvidence(ev.turnTriggerById, r.id, t);
      }
    }

    const prqHoldArgsByWindow = new Map<string, Map<string, Record<string, unknown>[]>>();
    const prqHoldArgsByTurn = new Map<string, Map<string, Record<string, unknown>[]>>();
    if (tableExists(db, 'provider_requests') && columnExists(db, 'provider_requests', 'turn_id')) {
      const hasId = columnExists(db, 'provider_requests', 'id');
      const hasWin = columnExists(db, 'provider_requests', 'window_id');
      const hasRunCol = columnExists(db, 'provider_requests', 'background_run_id');
      const hasPurpose = columnExists(db, 'provider_requests', 'purpose');
      const hasPayload = columnExists(db, 'provider_requests', 'payload_json');
      const hasWire = columnExists(db, 'provider_requests', 'payload_wire_json');
      const cols = [
        hasId ? 'id' : 'NULL AS id',
        hasWin ? 'window_id' : 'NULL AS window_id',
        'turn_id',
        hasPurpose ? 'purpose' : 'NULL AS purpose',
        hasRunCol ? 'background_run_id' : 'NULL AS background_run_id',
        hasPayload ? 'payload_json' : 'NULL AS payload_json',
        hasWire ? 'payload_wire_json' : 'NULL AS payload_wire_json',
      ];
      const rows = db.prepare(`SELECT ${cols.join(', ')} FROM provider_requests`).all() as Array<{
        id: string | null;
        window_id: string | null;
        turn_id: string | null;
        purpose: string | null;
        background_run_id: string | null;
        payload_json: string | null;
        payload_wire_json: string | null;
      }>;
      for (const r of rows) {
        const fromRun = r.background_run_id ? runKindById.get(r.background_run_id) ?? null : null;
        const fromPurpose = classifyPurpose(r.purpose);
        const resolved = fromRun ?? fromPurpose;
        if (r.id) {
          ev.requestInfoById.set(r.id, { turnId: r.turn_id, trigger: resolved });
        }
        if (r.turn_id && resolved) {
          const set = ev.turnTriggerById.get(r.turn_id);
          if (fromRun || fromPurpose === 'heartbeat' || fromPurpose === 'autonomous') {
            ev.turnTriggerById.set(r.turn_id, new Set([resolved]));
          } else if (!set) {
            ev.turnTriggerById.set(r.turn_id, new Set([resolved]));
          }
        }
        for (const rawJson of [r.payload_json, r.payload_wire_json]) {
          if (!rawJson) continue;
          let parsed: unknown;
          try { parsed = JSON.parse(rawJson); } catch { continue; }
          const msgs = Array.isArray(parsed)
            ? parsed
            : (parsed && typeof parsed === 'object' ? (parsed as { messages?: unknown }).messages : null);
          if (!Array.isArray(msgs)) continue;
          if (r.window_id) {
            let m = prqHoldArgsByWindow.get(r.window_id);
            if (!m) { m = new Map(); prqHoldArgsByWindow.set(r.window_id, m); }
            extractHoldArgsFromMessageList(msgs, m);
          }
          if (r.turn_id) {
            let m = prqHoldArgsByTurn.get(r.turn_id);
            if (!m) { m = new Map(); prqHoldArgsByTurn.set(r.turn_id, m); }
            extractHoldArgsFromMessageList(msgs, m);
          }
        }
      }
    }

    // 读取 window_trajectories 中持久化的真实工具调用参数（按 window_id -> tool_call_id 索引）
    const trajHoldArgsByWindow = new Map<string, Map<string, Record<string, unknown>[]>>();
    if (tableExists(db, 'window_trajectories') && columnExists(db, 'window_trajectories', 'messages_json')) {
      const rows = db.prepare('SELECT window_id, messages_json FROM window_trajectories').all() as Array<{
        window_id: string; messages_json: string | null;
      }>;
      for (const r of rows) {
        if (!r.window_id || !r.messages_json) continue;
        let msgs: unknown;
        try { msgs = JSON.parse(r.messages_json); } catch { continue; }
        const byCall = new Map<string, Record<string, unknown>[]>();
        extractHoldArgsFromMessageList(msgs, byCall);
        if (byCall.size > 0) trajHoldArgsByWindow.set(r.window_id, byCall);
      }
    }

    // 1. tool_side_effects（仅已核实 committed 的 hold 创建回执）
    if (tableExists(db, 'tool_side_effects')) {
      const hasWindowId = columnExists(db, 'tool_side_effects', 'window_id');
      const hasToolCallId = columnExists(db, 'tool_side_effects', 'tool_call_id');
      const hasArgsJson = columnExists(db, 'tool_side_effects', 'args_json');
      const cols = [
        'turn_id',
        hasWindowId ? 'window_id' : 'NULL AS window_id',
        hasToolCallId ? 'tool_call_id' : 'NULL AS tool_call_id',
        'memory_id',
        'operation_id',
        hasArgsJson ? 'args_json' : 'NULL AS args_json',
      ];
      const rows = db.prepare(
        `SELECT ${cols.join(', ')} FROM tool_side_effects WHERE kind='hold' AND state='committed' AND verified=1`,
      ).all() as Array<{
        turn_id: string | null;
        window_id: string | null;
        tool_call_id: string | null;
        memory_id: string | null;
        operation_id: string | null;
        args_json: string | null;
      }>;
      for (const r of rows) {
        const triggers = r.turn_id ? ev.turnTriggerById.get(r.turn_id) : undefined;
        if (!triggers || triggers.size === 0) continue;
        ev.counts.estomago_hold_effects += 1;
        for (const t of triggers) {
          addEvidence(ev.memory, r.memory_id, t);
          if (r.operation_id) {
            addEvidence(ev.operationId, r.operation_id, t);
            ev.counts.estomago_operation_links += 1;
          }
        }
        if (r.operation_id) {
          if (r.memory_id) ev.holdMemoryByOp.set(r.operation_id, r.memory_id);
          const candidates: Record<string, unknown>[] = [];
          const seen = new Set<string>();
          const pushCand = (obj: Record<string, unknown> | null) => {
            if (!obj) return;
            const key = pythonCanonicalJson(obj);
            if (!seen.has(key)) {
              seen.add(key);
              candidates.push(obj);
            }
          };
          // 证据源 A：tool_side_effects.args_json（如有）
          pushCand(parseJsonObject(r.args_json));
          // 证据源 B：window_trajectories 按 (window_id, tool_call_id) 找真实工具调用
          if (r.window_id && r.tool_call_id) {
            const fromTraj = trajHoldArgsByWindow.get(r.window_id)?.get(r.tool_call_id) ?? [];
            for (const c of fromTraj) pushCand(c);
          }
          // 证据源 C：provider_requests.payload_json / payload_wire_json 按 (window_id/turn_id, tool_call_id) 找真实工具调用
          if (r.tool_call_id) {
            if (r.window_id) {
              for (const c of prqHoldArgsByWindow.get(r.window_id)?.get(r.tool_call_id) ?? []) pushCand(c);
            }
            if (r.turn_id) {
              for (const c of prqHoldArgsByTurn.get(r.turn_id)?.get(r.tool_call_id) ?? []) pushCand(c);
            }
          }
          if (candidates.length > 0) {
            const existing = ev.holdArgsCandidates.get(r.operation_id) ?? [];
            for (const c of candidates) {
              const key = pythonCanonicalJson(c);
              if (!existing.some((x) => pythonCanonicalJson(x) === key)) existing.push(c);
            }
            ev.holdArgsCandidates.set(r.operation_id, existing);
          }
        }
      }
    }

    // 2. heartbeat_actions（严格按动作类型与发生项匹配，绝不把编辑/关联当作创建）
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
          const fromTurn = ev.turnTriggerById.get(r.run_id);
          if (fromTurn && fromTurn.size === 1) {
            trigger = [...fromTurn][0]!;
          } else if (r.run_id.startsWith('turn_')) {
            trigger = 'chat';
          }
        }
        if (!trigger) continue;
        ev.counts.estomago_heartbeat_actions += 1;

        const kind = String(fact.kind ?? '');
        const opId = typeof fact.operationId === 'string' && fact.operationId ? fact.operationId : null;
        // 仅对创建/拆开类操作登记 operationId 映射，避免把编辑/回应的 operationId 误作创建证据
        if (opId && (kind === 'memory_hold' || kind === 'plan_create' || kind === 'plan_write' || kind === 'star_write' || STAR_OPEN_ACTION_KINDS.has(kind))) {
          addEvidence(ev.operationId, opId, trigger);
          ev.counts.estomago_operation_links += 1;
        }

        const src = fact.source && typeof fact.source === 'object' ? fact.source as Record<string, unknown> : null;
        const ns = src && typeof src.namespace === 'string' ? src.namespace : '';
        const sid = src && typeof src.id === 'string' ? src.id : null;
        const rev = src?.revision;

        if (ns === 'mariposa:memory' && sid) {
          // 严格只认 memory_hold 创建；绝不把 memory_update 编辑回执当成创建来源
          if (kind === 'memory_hold') addEvidence(ev.memory, sid, trigger);
        } else if (ns === 'mariposa:plan' && sid) {
          // 严格只认 plan 创建（plan_create 或 plan_write 且 revision === 1）
          if (kind === 'plan_create' || (kind === 'plan_write' && Number(rev) === 1)) {
            addEvidence(ev.plan, sid, trigger);
          }
        } else if (ns === 'superposition:star' && sid) {
          if (kind === 'star_write') {
            addEvidence(ev.starWritten, sid, trigger);
          } else if (STAR_OPEN_ACTION_KINDS.has(kind)) {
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

/** 从 Superposition idempotency_keys.operation_id（如 E 发出的 ws:<turn_id>:<request_id>:ro）解析唯一可验证来源。 */
function resolveWishstarOperationTriggers(opId: string, ev: ExtractedEvidence): Set<OriginTrigger> | null {
  const direct = ev.operationId.get(opId);
  if (direct && direct.size > 0) return direct;
  const m = /^ws:([^:]+):([^:]+):ro$/.exec(opId);
  if (!m) return null;
  const turnId = m[1]!;
  const requestId = m[2]!;
  const reqInfo = ev.requestInfoById.get(requestId);
  const turnTriggers = turnId !== 'noturn' ? ev.turnTriggerById.get(turnId) : undefined;
  if (reqInfo) {
    // 若 E 库同时存在 request 与 turn_id，两者必须指向同一 turn（不一致拒绝猜测）
    if (turnId !== 'noturn' && reqInfo.turnId && reqInfo.turnId !== turnId) return null;
    if (reqInfo.trigger) return new Set([reqInfo.trigger]);
    if (reqInfo.turnId) {
      const fromReqTurn = ev.turnTriggerById.get(reqInfo.turnId);
      if (fromReqTurn && fromReqTurn.size > 0) return fromReqTurn;
    }
    return turnTriggers && turnTriggers.size > 0 ? turnTriggers : null;
  }
  // provider_requests 中未找到该 requestId 时，仅在 turnId 真实存在且唯一时采用（不靠伪造前缀猜来源）
  if (turnTriggers && turnTriggers.size > 0) return turnTriggers;
  return null;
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
        turnTriggerById: new Map(),
        requestInfoById: new Map(),
        holdArgsCandidates: new Map(),
        holdMemoryByOp: new Map(),
        counts: { estomago_hold_effects: 0, estomago_heartbeat_actions: 0, estomago_operation_links: 0 },
      };

  let mariposaMemories: BucketCoverage | null = null;
  let mariposaPlans: BucketCoverage | null = null;
  if (opts.mariposaDb) {
    const db = new DatabaseSync(opts.mariposaDb, { open: true, readOnly: !apply });
    try {
      const memCreatedAt = new Map<string, string>();
      const planCreatedAt = new Map<string, string>();
      const planMemoryLinks = new Set<string>();
      const hasPlanMemoryLinks = tableExists(db, 'plan_memory_links');
      if (columnExists(db, 'memories', 'created_at')) {
        for (const r of db.prepare('SELECT memory_id, created_at FROM memories').all() as Array<{ memory_id: string; created_at: string | null }>) {
          if (r.created_at) memCreatedAt.set(r.memory_id, r.created_at);
        }
      }
      if (columnExists(db, 'plans', 'created_at')) {
        for (const r of db.prepare('SELECT id, created_at FROM plans').all() as Array<{ id: string; created_at: string | null }>) {
          if (r.created_at) planCreatedAt.set(r.id, r.created_at);
        }
      }
      if (hasPlanMemoryLinks) {
        for (const r of db.prepare('SELECT plan_id, memory_id FROM plan_memory_links').all() as Array<{ plan_id: string; memory_id: string }>) {
          planMemoryLinks.add(`${r.plan_id}::${r.memory_id}`);
        }
      }

      // Cross-link M idempotency_records with E operation_ids
      if (tableExists(db, 'idempotency_records') && ev.operationId.size > 0) {
        const hasPayloadHash = columnExists(db, 'idempotency_records', 'payload_hash');
        const idRows = db.prepare(
          `SELECT capability, idempotency_key, ${hasPayloadHash ? 'payload_hash' : 'NULL AS payload_hash'}, result_ref`
          + " FROM idempotency_records WHERE status='completed' AND capability IN ('memory.hold', 'plan.create')",
        ).all() as Array<{ capability: string; idempotency_key: string; payload_hash: string | null; result_ref: string | null }>;
        for (const row of idRows) {
          const isTransportKey = row.idempotency_key.startsWith('t:');
          const rawOp = row.idempotency_key.startsWith('op:')
            ? row.idempotency_key.slice(3)
            : isTransportKey
              ? row.idempotency_key.slice(2)
              : row.idempotency_key;
          const triggers = ev.operationId.get(rawOp);
          if (!triggers || !row.result_ref) continue;
          let parsed: Record<string, unknown>;
          try { parsed = JSON.parse(row.result_ref) as Record<string, unknown>; } catch { continue; }
          if (row.capability === 'plan.create') {
            if (typeof parsed.plan_id === 'string') {
              for (const t of triggers) addEvidence(ev.plan, parsed.plan_id, t);
            }
          } else if (row.capability === 'memory.hold') {
            // memory.hold 领域幂等记录键固定为 op:<operation_id>；跳过 t: 外层传输行避免与领域 payload_hash 口径混淆
            if (isTransportKey) continue;
            const mid = typeof parsed.memory_id === 'string' ? parsed.memory_id : null;
            const expectedMid = ev.holdMemoryByOp.get(rawOp);
            if (expectedMid && mid && mid !== expectedMid) continue;
            if (mid) {
              for (const t of triggers) addEvidence(ev.memory, mid, t);
            }
            // 同事务自动建 Plan 严格交叉取证：
            // ① 从 E args_json / window_trajectories / provider_requests 找到原始工具调用参数；
            // ② 若 M 存有领域 payload_hash，按 M hold_domain_payload 算法复算指纹并要求精确命中；
            // ③ 命中的原始参数必须明确含 categories=['plan'] 且不含非空 plan_ids；
            // ④ M 中 plan.created_at === memory.created_at（且若存在 plan_memory_links 须有对应关联行）。
            const candidates = ev.holdArgsCandidates.get(rawOp) ?? [];
            if (mid && candidates.length > 0 && Array.isArray(parsed.plan_ids) && parsed.plan_ids.length > 0) {
              const verifiedCandidates = row.payload_hash
                ? candidates.filter((c) => computeHoldDomainPayloadHash(holdPayloadFromToolArgs(c)) === row.payload_hash)
                : candidates;
              const autoCreateProven = verifiedCandidates.length > 0 && verifiedCandidates.every(isAutoCreatePlanArgs);
              if (autoCreateProven) {
                const mTs = memCreatedAt.get(mid);
                for (const pid of parsed.plan_ids) {
                  if (typeof pid !== 'string') continue;
                  const pTs = planCreatedAt.get(pid);
                  const linkOk = !hasPlanMemoryLinks || planMemoryLinks.has(`${pid}::${mid}`);
                  if (mTs && pTs && mTs === pTs && linkOk) {
                    for (const t of triggers) addEvidence(ev.plan, pid, t);
                  }
                }
              }
            }
          }
        }
      }

      // Audit memories（当前版本 authored_by 在原地修订中保持不变，历史迁移非双人值不归 direct）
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

      // Audit plans（严格读 version_no=1 的 created_by 作为初始创建者，绝不把后来修订者当创建者）
      mariposaPlans = emptyCoverage();
      const planRows = db.prepare(
        'SELECT p.id, p.origin_trigger, v1.created_by AS initial_created_by FROM plans p'
        + ' LEFT JOIN plan_versions v1 ON v1.plan_id=p.id AND v1.version_no=1',
      ).all() as Array<{ id: string; origin_trigger: string | null; initial_created_by: string | null }>;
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
        if (r.initial_created_by === 'qiaosheng') set.add('direct');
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
      // Cross-link S idempotency_keys（严格精确匹配真实 endpoint：stars.create → 写入，sessions.take_next → 拆开；绝不采信 stars.respond）
      if (tableExists(db, 'idempotency_keys')) {
        const keyRows = db.prepare('SELECT operation_id, endpoint, result_json FROM idempotency_keys').all() as Array<{
          operation_id: string; endpoint: string; result_json: string | null;
        }>;
        for (const row of keyRows) {
          if (!row.result_json) continue;
          const triggers = resolveWishstarOperationTriggers(row.operation_id, ev);
          if (!triggers || triggers.size === 0) continue;
          let parsed: Record<string, unknown>;
          try { parsed = JSON.parse(row.result_json) as Record<string, unknown>; } catch { continue; }
          if (row.endpoint === 'stars.create') {
            const sid = typeof parsed.id === 'string' ? parsed.id : null;
            if (sid) for (const t of triggers) addEvidence(ev.starWritten, sid, t);
          } else if (row.endpoint === 'sessions.take_next') {
            const starObj = parsed.star && typeof parsed.star === 'object' ? parsed.star as Record<string, unknown> : null;
            const sid = (starObj && typeof starObj.id === 'string' ? starObj.id : null)
              ?? (typeof parsed.star_id === 'string' ? parsed.star_id : null)
              ?? (typeof parsed.id === 'string' ? parsed.id : null);
            if (sid) for (const t of triggers) addEvidence(ev.starOpened, sid, t);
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

function parseCliArgs(argv: string[]): {
  estomagoDb: string | null;
  mariposaDb: string | null;
  superpositionDb: string | null;
  apply: boolean;
  jsonOut: string | null;
} {
  let estomagoDb: string | null = null;
  let mariposaDb: string | null = null;
  let superpositionDb: string | null = null;
  let apply = false;
  let jsonOut: string | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]!;
    if (a === '--estomago-db') estomagoDb = argv[++i] ?? null;
    else if (a === '--mariposa-db') mariposaDb = argv[++i] ?? null;
    else if (a === '--superposition-db') superpositionDb = argv[++i] ?? null;
    else if (a === '--apply') apply = true;
    else if (a === '--dry-run') apply = false;
    else if (a === '--json-out') jsonOut = argv[++i] ?? null;
  }
  return { estomagoDb, mariposaDb, superpositionDb, apply, jsonOut };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cli = parseCliArgs(process.argv.slice(2));
  if (!cli.mariposaDb && !cli.superpositionDb) {
    console.error('Usage: node scripts/backfill-origin-trigger.ts --estomago-db <path> --mariposa-db <path> --superposition-db <path> [--apply] [--json-out <file>]');
    process.exit(2);
  }
  const report = auditAndBackfillOriginTriggers(cli);
  const out = JSON.stringify(report, null, 2);
  if (cli.jsonOut) {
    fs.writeFileSync(cli.jsonOut, out + '\n', 'utf8');
  }
  console.log(out);
}

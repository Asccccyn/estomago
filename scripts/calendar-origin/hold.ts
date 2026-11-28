import { sha256Hex } from '../../apps/host/src/util/id.ts';
import { serverCanonicalJson } from '../../apps/host/src/integrations/mariposa/client.ts';
import { decodeModelArguments, unwrapToolInvocation } from '../../apps/host/src/capabilities/model-arguments.ts';
import { buildMemoryHoldPayload } from '../../apps/host/src/modules/memory/hold-contract.ts';

type Args = Record<string, unknown>;

export function object(value: unknown): Args | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Args : undefined;
}

export function json(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return undefined; }
}

const historicalFields = ['mood', 'our_words', 'raw_pending', 'occurred_start', 'occurred_end', 'source_selections', 'event_source_ranges'];

/** Historical envelopes could carry canonical mood and source fields directly. */
export function holdPayloadFromToolArgs(args: Args): Args {
  const payload = buildMemoryHoldPayload(args);
  for (const key of historicalFields) {
    if (args[key] !== undefined) payload[key] = args[key];
  }
  return payload;
}

/** Offline verification of M's hold_domain_payload. Omitted optional fields must stay omitted. */
export function computeHoldDomainPayloadHash(payload: Args): string {
  const domain: Args = {
    date_confidence: payload.date_confidence === undefined ? 'unknown' : payload.date_confidence,
    raw_pending: payload.raw_pending === undefined || Boolean(payload.raw_pending),
  };
  for (const key of ['text', 'memory_date', 'original_title', 'categories', 'plan_ids', 'mood',
    'our_words', 'creation_mode', 'occurred_start', 'occurred_end', 'source_selections']) {
    domain[key] = payload[key] ?? null;
  }
  for (const key of ['plan_due_at', 'event_source_ranges']) {
    if (payload[key] !== undefined) domain[key] = payload[key];
  }
  return sha256Hex(serverCanonicalJson(domain));
}

export interface CommittedHold {
  memoryIds: Set<string>;
  autoPlanHashes: Set<string>;
}

export function rememberArgs(hold: CommittedHold, args: Args | undefined): void {
  if (!args || !Array.isArray(args.categories) || !args.categories.includes('plan')) return;
  if (args.plan_ids !== undefined && !(Array.isArray(args.plan_ids) && args.plan_ids.length === 0)) return;
  // Only hashes survive the scan. M decides which, if any, corresponds to the committed operation.
  hold.autoPlanHashes.add(computeHoldDomainPayloadHash(buildMemoryHoldPayload(args)));
  if (historicalFields.some(key => args[key] !== undefined)) {
    hold.autoPlanHashes.add(computeHoldDomainPayloadHash(holdPayloadFromToolArgs(args)));
  }
}

type Calls = Map<string, Set<CommittedHold>>;

/** Retain only calls referenced by committed hold effects, scoped to their window or turn. */
export class HoldTraces {
  private windows = new Map<string, Calls>();
  private turns = new Map<string, Calls>();

  watch(hold: CommittedHold, callId: string, windowId: string | null, turnId: string): void {
    const register = (index: Map<string, Calls>, scope: string) => {
      const calls = index.get(scope) ?? new Map<string, Set<CommittedHold>>();
      const holds = calls.get(callId) ?? new Set<CommittedHold>();
      holds.add(hold);
      calls.set(callId, holds);
      index.set(scope, calls);
    };
    if (windowId) register(this.windows, windowId);
    register(this.turns, turnId);
  }

  read(raw: unknown, windowId: string | null, turnId: string | null): void {
    const windowCalls = windowId ? this.windows.get(windowId) : undefined;
    const turnCalls = turnId ? this.turns.get(turnId) : undefined;
    if (!raw || (!windowCalls && !turnCalls)) return;
    const envelope = json(raw);
    const messages = Array.isArray(envelope) ? envelope : object(envelope)?.messages;
    if (!Array.isArray(messages)) return;

    const visit = (id: unknown, rawName: unknown, input: unknown) => {
      if (typeof id !== 'string' || typeof rawName !== 'string') return;
      const byWindow = windowCalls?.get(id), byTurn = turnCalls?.get(id);
      if (!byWindow && !byTurn) return;
      const outer = rawName.replace(/^mcp__est__/, '');
      const call = unwrapToolInvocation(outer, json(input));
      if (call.name !== 'memory_hold' && call.name !== 'mariposa_memory_hold') return;
      const business = object(decodeModelArguments('memory_hold', call.arguments));
      for (const hold of new Set([...(byWindow ?? []), ...(byTurn ?? [])])) rememberArgs(hold, business);
    };
    for (const entry of messages) {
      const message = object(entry?.message) ?? entry;
      if (message?.role !== 'assistant') continue;
      if (Array.isArray(message.tool_calls)) {
        for (const call of message.tool_calls) {
          const fn = call?.function ?? call;
          visit(call?.id, fn?.name, fn?.arguments);
        }
      }
      if (Array.isArray(message.content)) {
        for (const block of message.content) {
          if (block?.type === 'tool_use') visit(block.id, block.name, block.input);
        }
      }
    }
  }
}

import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

export type OpenRouterPrompt = {
  id: string; purpose: string; model: string; turn_id: string | null; requested_at: string; reply_to: string | null;
};
type Scope = {
  active: boolean;
  grants: Map<AbortSignal, Set<string>>;
  cancel: Set<() => void>;
};

// Consent belongs to the live execution that asked for it. Continuing the same
// tool loop is allowed; new replies, retries and recovered processes start empty.
export class OpenRouterConsent {
  private closed = false;
  private execution = new AsyncLocalStorage<Scope>();
  private pending = new Map<string, { prompt: OpenRouterPrompt; decide: (allow: boolean) => boolean }>();
  private listeners = new Set<() => void>();

  async atReply<T>(work: () => Promise<T>): Promise<T> {
    const scope: Scope = { active: true, grants: new Map(), cancel: new Set() };
    try { return await this.execution.run(scope, work); }
    finally {
      scope.active = false;
      for (const cancel of scope.cancel) cancel();
      scope.grants.clear();
    }
  }

  get current(): OpenRouterPrompt | null {
    return this.pending.values().next().value?.prompt ?? null;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  decide(id: string, allow: boolean): boolean {
    return this.pending.get(id)?.decide(allow) ?? false;
  }

  close(): void {
    this.closed = true;
    for (const ticket of this.pending.values()) ticket.decide(false);
  }

  request(signal: AbortSignal, purpose: string, model: string, expires: number | null,
    now: () => number, turnId?: string | null, replyTo?: string): Promise<boolean> {
    const scope = this.execution.getStore();
    if (this.closed || !scope?.active || signal.aborted) return Promise.resolve(false);
    const key = JSON.stringify([purpose, model]);
    if (scope.grants.get(signal)?.has(key)) return Promise.resolve(true);
    if (expires !== null && expires <= now()) return Promise.resolve(false);
    const prompt: OpenRouterPrompt = { id: randomUUID(), purpose, model, turn_id: turnId ?? null,
      requested_at: new Date(now()).toISOString(), reply_to: replyTo?.slice(0, 80) || null };
    return new Promise(resolve => {
      let timer: NodeJS.Timeout | undefined;
      const decide = (allow: boolean) => {
        if (!this.pending.delete(prompt.id)) return false;
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        scope.cancel.delete(cancel);
        const valid = scope.active && !signal.aborted && (expires === null || now() < expires);
        if (allow && valid) {
          const grants = scope.grants.get(signal) ?? new Set<string>();
          grants.add(key);
          scope.grants.set(signal, grants);
        }
        resolve(allow && valid);
        for (const listener of this.listeners) listener();
        return valid;
      };
      const cancel = () => { decide(false); };
      this.pending.set(prompt.id, { prompt, decide });
      scope.cancel.add(cancel);
      signal.addEventListener('abort', cancel, { once: true });
      if (expires !== null) timer = setTimeout(cancel, Math.max(0, expires - now())).unref();
      for (const listener of this.listeners) listener();
    });
  }
}

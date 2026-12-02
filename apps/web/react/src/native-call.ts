import { CallClient, type CallClientEvents, type CallClientOptions, type CallClientState } from './call-client.ts';

import type { InputState } from './call-protocol.ts';

type Snapshot = {
  id: string; state: CallClientState; muted: boolean; handoffDegraded: boolean; outputBlocked: boolean;
  inputState: InputState | null; preparing: boolean; draft: string; notice: string; rms: number; error: string | null;
  events: Array<{ n: number; kind: 'final' | 'reply'; text: string }>;
};
type Handler = { postMessage(command: Record<string, unknown>): Promise<Snapshot | null> };
type Controls = Pick<CallClient, 'connect' | 'setMuted' | 'resumeOutput' | 'hangup'>;

function phone(): Handler | undefined {
  return (window as Window & { webkit?: { messageHandlers?: { estPhone?: Handler } } }).webkit?.messageHandlers?.estPhone;
}

export function hasNativePhone(): boolean { return !!phone(); }

export async function ongoingNativeCall(): Promise<string | null> {
  const state = await phone()?.postMessage({ action: 'snapshot' });
  return state && state.state !== 'ended' && state.state !== 'error' ? state.id : null;
}

export function createPhoneClient(id: string, url: string, token: string, events: CallClientEvents, options: CallClientOptions): Controls {
  const bridge = phone();
  if (!bridge) return new CallClient(url, token, events, options);
  let closed = false, cursor = 0, draft = '', notice = '';
  let muted = options.initialMuted ?? false;
  let registered = false;
  function detach(): void {
    window.removeEventListener('est-phone', handle);
    document.removeEventListener('visibilitychange', refresh);
  }
  function render(s: Snapshot | null): void {
    if (closed || !s || s.id !== id) return;
    events.onState(s.state);
    events.onView?.({ muted: s.muted, handoffDegraded: s.handoffDegraded, outputBlocked: s.outputBlocked,
      outputStalled: false, inputState: s.inputState, preparing: s.preparing });
    if (draft !== s.draft) { draft = s.draft; events.onDraft?.(draft); }
    if (notice !== s.notice) { notice = s.notice; if (notice) events.onNotice(notice); }
    for (const entry of s.events) if (entry.n > cursor) {
      cursor = entry.n;
      if (entry.kind === 'final') events.onFinal(entry.text); else events.onReply(entry.text);
    }
    events.onMicLevel(s.rms);
    if (s.error) events.onError(s.error);
    if (s.state === 'ended' || s.state === 'error') { closed = true; detach(); }
  }
  function handle(event: Event): void { render((event as CustomEvent<Snapshot>).detail); }
  function refresh(): void { if (!document.hidden) void bridge!.postMessage({ action: 'snapshot' }).then(render).catch(() => {}); }
  const command = (action: string, extra = {}) => bridge.postMessage({ action, id, ...extra });
  return {
    async connect() {
      window.addEventListener('est-phone', handle);
      document.addEventListener('visibilitychange', refresh);
      registered = true;
      try { render(await command(url ? 'connect' : 'attach', { url, token, muted })); }
      catch (error) { detach(); if (!closed) events.onError(String(error)); throw error; }
    },
    setMuted(value: boolean) { muted = value; if (registered && !closed) void command('mute', { muted }).then(render).catch(() => {}); },
    async resumeOutput() { if (!closed) render(await command('resume')); },
    async hangup() { closed = true; detach(); if (registered) await command('hangup').catch(() => null); },
  };
}

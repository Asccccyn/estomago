// 通话会话（主面板与小气泡共用）：拨号 / 接听 → CallClient → 界面状态，以及唯一的挂断动作。
// 连接清理、服务端确认、错误展示、退出计时和幂等只在这里实现一次；
// 小气泡只是同一会话的另一种展示，不另建 CallClient / call_id / 麦克风 / 播放器。
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPhoneClient, hasNativePhone } from './native-call.ts';
import type { CallClientState, CallView } from './call-client.ts';
import { microphoneEnvironmentIssue } from '../../src/microphone-access.js';

export type CallPhase = 'idle' | 'connecting' | 'active' | 'ended' | 'error';

const NO_VIEW: CallView = { muted: false, handoffDegraded: false, outputBlocked: false, outputStalled: false, inputState: null, preparing: false };

export interface CallSessionOptions {
  conversationId: string;
  /** 接听来电的直连信息（宿主在邀请 accept 时已建通话并交付连接） */
  incoming?: { ws_url: string; token: string; call_id: string };
  mode?: 'ordinary' | 'deep_listen';
  onExit: () => void;
}

export interface CallSession {
  phase: CallPhase;
  error: string | null;
  callState: CallClientState;
  view: CallView;
  transcript: string[];
  /** 当前回合草稿，或最近一条提示 */
  subtitle: string;
  micLevel: number;
  muted: boolean;
  /** 用户挂断：主面板与气泡共用的唯一动作 */
  hangup: () => void;
  toggleMute: () => void;
  /** 浏览器没放开声音输出时，在用户手势内调用 */
  resumeOutput: () => void;
}

type DialCreated = {
  request_id?: string;
  state?: string;
  ws_url?: string;
  token?: string;
  call_id?: string;
  error?: { message?: string } | null;
};

export function useCallSession(options: CallSessionOptions): CallSession {
  const { conversationId, incoming, onExit } = options;
  const mode = options.mode ?? 'ordinary';
  const [phase, setPhase] = useState<CallPhase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [callState, setCallState] = useState<CallClientState>('connecting');
  const [view, setView] = useState<CallView>(NO_VIEW);
  const [transcript, setTranscript] = useState<string[]>([]);
  const [subtitle, setSubtitle] = useState('');
  const [micLevel, setMicLevel] = useState(0);
  const [muted, setMutedState] = useState(false);
  const mutedRef = useRef(false);
  const clientRef = useRef<ReturnType<typeof createPhoneClient> | null>(null);
  const callIdRef = useRef<string | null>(null);
  const hangupDone = useRef(false);
  const releasedRef = useRef(false);
  const cancelledRef = useRef(false);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;

  /** 取消还在等他接听的拨号请求；若对端已刚刚接听出 call_id，则同步硬挂断避免孤儿通话 */
  const cancelPendingDial = useCallback((): void => {
    void fetch('/api/v1/calls/dial/current', { cache: 'no-store' })
      .then((response) => response.json())
      .then((current: { request_id?: string; state?: string; call_id?: string } | null) => {
        if (current?.state === 'accepted' && current.call_id) {
          void fetch(`/api/v1/calls/${encodeURIComponent(current.call_id)}`, { method: 'DELETE' });
          return;
        }
        if (current?.request_id) void fetch(`/api/v1/calls/dial/${encodeURIComponent(current.request_id)}`, { method: 'DELETE' });
      })
      .catch(() => undefined);
  }, []);

  /** 本地立即停、再让宿主确认收口。只做清理，不动界面状态（D15：显式挂断与卸载共用一次性幂等释放） */
  const releaseCall = useCallback((note?: (text: string) => void): void => {
    if (releasedRef.current) return;
    releasedRef.current = true;
    void clientRef.current?.hangup();
    const callId = callIdRef.current;
    if (!callId) {
      cancelPendingDial();
      return;
    }
    void fetch(`/api/v1/calls/${encodeURIComponent(callId)}`, { method: 'DELETE' })
      .then((response) => response.json().catch(() => null))
      .then((body: { media_close?: string } | null) => {
        // est 已收口 ≠ 远端已确认：远端不可达时真实停止由 Siren 的生命周期与对账收口
        if (body?.media_close === 'siren_unavailable') note?.('已挂断；他的服务暂时不可达——结束会在恢复后自动确认');
      })
      .catch(() => undefined);
  }, [cancelPendingDial]);

  const hangup = useCallback((): void => {
    if (hangupDone.current) return;
    hangupDone.current = true;
    cancelledRef.current = true;
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    releaseCall(setError);
    setPhase('ended');
    setTimeout(() => onExitRef.current(), 900);
  }, [releaseCall]);

  useEffect(() => {
    cancelledRef.current = false;
    let dialId: string | null = null;
    const isCancelled = (): boolean => cancelledRef.current;
    const connectCall = (wsUrl: string, token: string, callId: string): void => {
      if (isCancelled()) return;
      callIdRef.current = callId;
      const client = createPhoneClient(callId, wsUrl, token, {
        onState: (state) => {
          setCallState(state);
          if (state === 'ended') setPhase((current) => (current === 'error' ? current : 'ended'));
          else if (state !== 'connecting' && state !== 'error') setPhase('active');
        },
        onView: (next) => {
          mutedRef.current = next.muted;
          setMutedState(next.muted);
          setView(next);
        },
        onDraft: (text) => setSubtitle(text),
        onFinal: (text) => {
          setTranscript((prev) => [...prev.slice(-8), `她：${text}`]);
        },
        onReply: (text) => {
          setTranscript((prev) => [...prev.slice(-8), `他：${text}`]);
        },
        onNotice: (text) => setSubtitle(text),
        onError: (message) => {
          setError(message);
          setPhase('error');
        },
        onMicLevel: (rms) => setMicLevel(Math.min(1, rms * 12))
      }, { initialMuted: mutedRef.current });
      clientRef.current = client;
      // WS 连接失败必须收口——connect 的 rejection 无人处理会让面板永远停在 connecting
      client.connect().catch(() => {
        if (isCancelled()) return;
        setError((current) => current ?? '通话连接失败（服务不可达或已过期）');
        setPhase('error');
      });
    };
    const endWaiting = (message: string): void => {
      setPhase('ended');
      setError(message);
      setTimeout(() => onExitRef.current(), 1600);
    };
    const poll = async (): Promise<void> => {
      if (isCancelled()) return;
      try {
        const res = await fetch('/api/v1/calls/dial/current', { cache: 'no-store' });
        const cur = (await res.json()) as { state?: string; ws_url?: string; token?: string; call_id?: string; request_id?: string };
        if (isCancelled()) {
          if (cur.state === 'accepted' && cur.call_id) {
            void fetch(`/api/v1/calls/${encodeURIComponent(cur.call_id)}`, { method: 'DELETE' });
          }
          return;
        }
        if (cur.request_id) dialId = cur.request_id;
        if (cur.state === 'accepted' && cur.ws_url && cur.token && cur.call_id) {
          dialId = null;
          connectCall(cur.ws_url, cur.token, cur.call_id);
          return;
        }
        if (cur.state === 'declined') {
          endWaiting('他没有接——他想说的在聊天里');
          return;
        }
        if (cur.state === 'expired') {
          endWaiting('他没有应答');
          return;
        }
        pollTimerRef.current = setTimeout(() => void poll(), 1500);
      } catch {
        if (!isCancelled()) pollTimerRef.current = setTimeout(() => void poll(), 2000);
      }
    };
    void (async () => {
      const unavailable = hasNativePhone() ? null : microphoneEnvironmentIssue();
      if (unavailable) {
        setError(unavailable);
        setPhase('error');
        return;
      }
      setPhase('connecting');
      // 接听来电的直连模式——宿主已建通话，直接连接（不反向拨号）
      if (incoming) {
        connectCall(incoming.ws_url, incoming.token, incoming.call_id);
        return;
      }
      try {
        const res = await fetch('/api/v1/calls/dial', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(mode === 'deep_listen' ? { analysis_mode: 'deep_listen' } : {})
        });
        const created = (await res.json().catch(() => null)) as DialCreated | null;
        if (isCancelled()) {
          if (created?.state === 'accepted' && created.call_id) {
            void fetch(`/api/v1/calls/${encodeURIComponent(created.call_id)}`, { method: 'DELETE' });
          } else if (created?.request_id) {
            void fetch(`/api/v1/calls/dial/${encodeURIComponent(created.request_id)}`, { method: 'DELETE' });
          }
          return;
        }
        // 拨号被拒（503/502 等错误 body）= 等待结束，不把错误 body 当成功轮询下去
        if (!res.ok || !created || typeof created.state !== 'string') {
          setError(`拨号失败：${created?.error?.message ?? res.status}`);
          setPhase('error');
          if (created?.request_id) void fetch(`/api/v1/calls/dial/${encodeURIComponent(created.request_id)}`, { method: 'DELETE' });
          return;
        }
        if (created.state === 'accepted' && created.ws_url) {
          connectCall(created.ws_url, created.token!, created.call_id!);
          return;
        }
        if (created.request_id) dialId = created.request_id;
        void poll(); // 等他接 / 拒
      } catch (err) {
        if (!isCancelled()) {
          setError(String((err as Error).message ?? err));
          setPhase('error');
        }
      }
    })();
    return () => {
      cancelledRef.current = true;
      if (pollTimerRef.current) {
        clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      // 卸载后不再走"用户挂断"的界面流程（退出计时、切页面）
      hangupDone.current = true;
      // 等待中关闭面板 = 取消请求（他 accept 时会得到 DIAL_SUPERSEDED）
      if (dialId) void fetch(`/api/v1/calls/dial/${encodeURIComponent(dialId)}`, { method: 'DELETE' });
      // 已建呼：同一套清理（本地立即停 + 宿主确认收口）；未建呼：取消还在等待的拨号
      releaseCall();
    };
  }, [conversationId, incoming, mode, releaseCall]);

  const toggleMute = useCallback((): void => {
    const next = !mutedRef.current;
    mutedRef.current = next;
    setMutedState(next);
    setView((prev) => ({ ...prev, muted: next }));
    clientRef.current?.setMuted(next);
  }, []);
  const resumeOutput = useCallback((): void => clientRef.current?.resumeOutput(), []);

  return { phase, error, callState, view, transcript, subtitle, micLevel, muted, hangup, toggleMute, resumeOutput };
}

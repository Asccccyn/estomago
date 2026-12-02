// Siren 实时通话 WS 协议 v3 在浏览器侧的合同镜像（权威在 Siren 的 packages/contracts/src/websocket.ts）。
// 这里只放前端实际收发的帧，以及把 unknown 收窄成合法帧的运行时判断——
// JSON.parse 成功不等于合法帧，字段缺失/类型不对的帧不能进入业务逻辑。
// 旧 v2 的 start/end/abort/interrupt 上行帧与 input_started/partial/asr/pcm_end/interrupted 下行帧已删除：
// 交棒由服务端的同一控制器判定，前端不再按静音计时发送。

export const CALL_PROTOCOL_VERSION = 3;

export type CallLifecycle = 'idle' | 'active' | 'ending' | 'ended' | 'error';

/** 用户回合状态（服务端判定）；speech/thinking_wait/explicit_wait/finalizing=回合未收口 */
export type InputState =
  | 'idle'
  | 'speech'
  | 'thinking_wait'
  | 'explicit_wait'
  | 'finalizing'
  | 'committed'
  | 'cancelled'
  | 'failed';

/** 服务端下发的起声参数：全部是声学判定参数，不是发送定时器 */
export interface VadParams {
  /** 连续有声多少毫秒确认起声 */
  confirmMs: number;
  /** 不足 confirmMs 但已持续不少于此的短促有声也起声（"嗯/好/对"交给 ASR 判断） */
  shortBurstMs: number;
  /** 无声持续多少毫秒上报无声 */
  unvoicedAfterMs: number;
}

export type PlaybackReason = 'user_speaking' | 'user_paused' | 'buffer_underrun' | 'output_blocked' | 'waiting_for_segments' | 'muted';

export interface PcmHeader {
  responseId: string;
  segmentId: string;
  sequence: number;
  attemptId: string;
  rate: number;
  bytes: number;
}

export interface SegmentRef {
  responseId: string;
  segmentId: string;
  attemptId: string;
}

/** 服务端 → 前端（已收窄） */
export type ServerFrame =
  | { t: 'ready'; protocol: number; vad: VadParams; handoffDegraded: boolean; playbackNoProgressMs: number; serverFloorControl: boolean; floorMode?: 'pause' | 'duck' }
  | { t: 'state'; state: CallLifecycle }
  | { t: 'input_opened'; inputId: string }
  | { t: 'floor'; action: 'pause' | 'resume' | 'duck' | 'unduck'; inputId: string; reason?: string; gain?: number }
  | { t: 'input_state'; inputId: string; state: InputState; reason?: string }
  /** 当前草稿快照（替换语义）：revision 单调递增，旧 revision 一律丢弃 */
  | { t: 'draft'; inputId: string; revision: number; text: string }
  | { t: 'handoff_status'; degraded: boolean }
  | { t: 'input_committed'; inputId: string; turnId: string; text: string; action: 'resume' | 'discard'; endPos?: number }
  | { t: 'model_state'; state: string; responseId?: string }
  | { t: 'reply'; responseId: string; text: string }
  | ({ t: 'pcm' } & PcmHeader)
  /** 片段不再产生新字节；不等于播完 */
  | { t: 'segment_end'; responseId: string; segmentId: string; attemptId: string; totalSamples: number; completeness?: 'complete' | 'truncated' | 'unconfirmed' }
  | {
      t: 'segment_failed';
      responseId: string;
      segmentId: string;
      attemptId: string | null;
      code: string;
      playedPrefixValid: boolean;
      retryAttemptId?: string;
    }
  | { t: 'output_discarded'; responseId: string; reason: string }
  | { t: 'output_end'; responseId: string; state: 'completed' | 'partial_failed' | 'discarded' | 'cancelled'; unplayedSegments?: number }
  | { t: 'notice'; message: string }
  | { t: 'error'; code: string; message: string; inputId?: string }
  | { t: 'pong' };

export type ClientFrame =
  | { t: 'ready'; protocol: typeof CALL_PROTOCOL_VERSION; capabilities: { continuous_capture: true; playback_cursor: true } }
  | { t: 'capture'; event: 'started' | 'ended' | 'lost' | 'gap'; capture_id: string; pos?: number; from_pos?: number; to_pos?: number; detail?: string }
  | { t: 'media_ready'; capture_id: string; output: 'ready' | 'blocked'; detail?: string }
  | { t: 'input_start'; input_id: string; onset_pos: number }
  | { t: 'voice'; input_id: string; voiced: boolean; pos: number }
  | { t: 'mute'; muted: boolean; pos: number }
  | { t: 'playback'; state: 'playing' | 'paused' | 'idle'; reason?: PlaybackReason; ducked?: boolean; pos: number }
  | { t: 'playback_progress'; response_id: string; segment_id: string; attempt_id: string; played_samples: number; unplayed_ms: number }
  | { t: 'playback_drained'; response_id: string; segment_id: string; attempt_id: string; played_samples: number }
  | { t: 'playback_failed'; response_id: string; segment_id: string; attempt_id: string | null; played_samples: number; code: string }
  | { t: 'hangup' }
  | { t: 'ping' };

type Raw = Record<string, unknown>;

const str = (value: unknown): value is string => typeof value === 'string';
const num = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const nonneg = (value: unknown): value is number => num(value) && value >= 0;
const id = (value: unknown): value is string => str(value) && value.length > 0;

function vad(value: unknown): VadParams | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Raw;
  if (!nonneg(v['confirm_ms']) || !nonneg(v['short_burst_ms']) || !nonneg(v['unvoiced_after_ms'])) return null;
  return { confirmMs: v['confirm_ms'], shortBurstMs: v['short_burst_ms'], unvoicedAfterMs: v['unvoiced_after_ms'] };
}

function ref(m: Raw): SegmentRef | null {
  if (!id(m['response_id']) || !id(m['segment_id']) || !id(m['attempt_id'])) return null;
  return { responseId: m['response_id'], segmentId: m['segment_id'], attemptId: m['attempt_id'] };
}

/** 不合法返回 null（调用方忽略该帧）；字段合法但语义未知（如未来的状态值）原样保留为字符串 */
export function parseServerFrame(value: unknown): ServerFrame | null {
  if (!value || typeof value !== 'object') return null;
  const m = value as Raw;
  const t = m['t'];
  if (t === 'ready') {
    const parsedVad = vad(m['vad']);
    if (!parsedVad || !num(m['protocol']) || typeof m['handoff_degraded'] !== 'boolean' || !nonneg(m['playback_no_progress_ms'])) return null;
    const caps = m['capabilities'] && typeof m['capabilities'] === 'object' ? (m['capabilities'] as Raw) : null;
    const serverFloorControl = caps?.['server_floor_control'] === true;
    const floorMode = m['floor_mode'] === 'duck' ? 'duck' : m['floor_mode'] === 'pause' ? 'pause' : undefined;
    return { t, protocol: m['protocol'], vad: parsedVad, handoffDegraded: m['handoff_degraded'], playbackNoProgressMs: m['playback_no_progress_ms'], serverFloorControl, ...(floorMode ? { floorMode } : {}) };
  }
  if (t === 'state') return str(m['state']) ? { t, state: m['state'] as CallLifecycle } : null;
  if (t === 'input_opened') return id(m['input_id']) ? { t, inputId: m['input_id'] } : null;
  if (t === 'floor') {
    const action = m['action'];
    const gain = num(m['gain']) ? m['gain'] : undefined;
    return id(m['input_id']) && (action === 'pause' || action === 'resume' || action === 'duck' || action === 'unduck')
      ? { t, action, inputId: m['input_id'], ...(str(m['reason']) ? { reason: m['reason'] } : {}), ...(gain !== undefined ? { gain } : {}) }
      : null;
  }
  if (t === 'input_state') return id(m['input_id']) && str(m['state']) ? { t, inputId: m['input_id'], state: m['state'] as InputState, ...(str(m['reason']) ? { reason: m['reason'] } : {}) } : null;
  if (t === 'draft') return id(m['input_id']) && num(m['revision']) && str(m['text']) ? { t, inputId: m['input_id'], revision: m['revision'], text: m['text'] } : null;
  if (t === 'handoff_status') return typeof m['degraded'] === 'boolean' ? { t, degraded: m['degraded'] } : null;
  if (t === 'input_committed') {
    const action = m['action'];
    return id(m['input_id']) && id(m['turn_id']) && str(m['text']) && (action === 'resume' || action === 'discard')
      ? { t, inputId: m['input_id'], turnId: m['turn_id'], text: m['text'], action,
        ...(typeof m['end_pos'] === 'number' && Number.isSafeInteger(m['end_pos']) && m['end_pos'] >= 0 ? { endPos: m['end_pos'] } : {}) }
      : null;
  }
  if (t === 'model_state') return str(m['state']) ? { t, state: m['state'], ...(id(m['response_id']) ? { responseId: m['response_id'] } : {}) } : null;
  if (t === 'reply') return id(m['response_id']) && str(m['text']) ? { t, responseId: m['response_id'], text: m['text'] } : null;
  if (t === 'pcm') {
    const base = ref(m);
    const sequence = m['sequence'];
    const rate = m['rate'];
    const bytes = m['bytes'];
    if (!base || !nonneg(sequence) || !nonneg(rate) || rate <= 0 || !nonneg(bytes)) return null;
    return { t, ...base, sequence, rate, bytes };
  }
  if (t === 'segment_end') {
    const base = ref(m);
    const totalSamples = m['total_samples'];
    const comp = m['completeness'];
    const completeness = comp === 'complete' || comp === 'truncated' || comp === 'unconfirmed' ? comp : undefined;
    return base && nonneg(totalSamples) ? { t, ...base, totalSamples, ...(completeness ? { completeness } : {}) } : null;
  }
  if (t === 'segment_failed') {
    const attempt = m['attempt_id'];
    if (!id(m['response_id']) || !id(m['segment_id']) || !(attempt === null || id(attempt)) || !str(m['code']) || typeof m['played_prefix_valid'] !== 'boolean') return null;
    return {
      t,
      responseId: m['response_id'],
      segmentId: m['segment_id'],
      attemptId: attempt,
      code: m['code'],
      playedPrefixValid: m['played_prefix_valid'],
      ...(id(m['retry_attempt_id']) ? { retryAttemptId: m['retry_attempt_id'] } : {})
    };
  }
  if (t === 'output_discarded') return id(m['response_id']) ? { t, responseId: m['response_id'], reason: str(m['reason']) ? m['reason'] : '' } : null;
  if (t === 'output_end') {
    const state = m['state'];
    if (!id(m['response_id']) || (state !== 'completed' && state !== 'partial_failed' && state !== 'discarded' && state !== 'cancelled')) return null;
    return {
      t,
      responseId: m['response_id'],
      state,
      ...(nonneg(m['unplayed_segments']) ? { unplayedSegments: m['unplayed_segments'] } : {})
    };
  }
  if (t === 'notice') return str(m['message']) ? { t, message: m['message'] } : null;
  if (t === 'error') return str(m['code']) && str(m['message']) ? { t, code: m['code'], message: m['message'], ...(id(m['input_id']) ? { inputId: m['input_id'] } : {}) } : null;
  if (t === 'pong') return { t };
  return null;
}

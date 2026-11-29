// 正式通话面板使用 Siren WS 协议 v3。浏览器一侧只负责它真正知道的设备事实：
// 采集到的音频、起声提示、本地立即暂停、实际播放游标与回执。
//
// - 何时把她的话发给模型由服务端的同一交棒控制器判定——这里不做静音计时发送；
// - 通话期间持续收音（char播放时也采）：先上传、再做起声检测，音头不会在确认窗里丢掉；
// - 她起声只暂停播放（冻结消费游标、保留缓冲），不取消任何东西；她的回合收口后才续播；
// - 接通事实在麦克风与输出端真正可用之后才告知服务端（不是"点击接听"的意图）；
// - 用户挂断是硬终结：本地立即停采集与播放，再通知服务端。
import { microphoneEnvironmentIssue, microphoneErrorMessage } from '../../src/microphone-access.js';
import { CallCapture, requestMicrophone, stopTracks, UPLINK_RATE } from './call-capture.ts';
import { CallPlayer } from './call-player.ts';
import {
  CALL_PROTOCOL_VERSION,
  parseServerFrame,
  type CallLifecycle,
  type ClientFrame,
  type InputState,
  type PcmHeader,
  type PlaybackReason,
  type ServerFrame,
  type VadParams
} from './call-protocol.ts';
import { OnsetDetector } from './call-vad.ts';

export type CallClientState = 'connecting' | 'listening' | 'speaking' | 'ending' | 'ended' | 'error';

/** 面板需要的展示事实（实现细节如 input_id、队列水位不进这里） */
export interface CallView {
  muted: boolean;
  /** 服务端没有接入语义判定组件：交棒按耐心退化规则工作（界面如实显示） */
  handoffDegraded: boolean;
  /** 浏览器没有放开声音输出（自动播放限制等）：需要一次点击才能出声 */
  outputBlocked: boolean;
  /** 输出在播却没有推进（设备/浏览器挂起了渲染） */
  outputStalled: boolean;
  /** 她的回合：本地起声后为 speech，之后以服务端判定为准；null=没有未收口的回合 */
  inputState: InputState | null;
  /** char在准备回应（模型在执行或文字在合成） */
  preparing: boolean;
}

export interface CallClientEvents {
  onState: (state: CallClientState) => void;
  /** 展示事实变化（回合状态、是否在准备回应、输出是否受阻…）；每次状态刷新都会带上最新快照 */
  onView?: (view: CallView) => void;
  /** 她的回合状态变化；null=回合已收口 */
  onInputState?: (state: InputState | null, reason?: string) => void;
  /** 当前回合草稿（替换语义）；空串=没有草稿 */
  onDraft?: (text: string) => void;
  /** 一次最终交棒的用户原话 */
  onFinal: (text: string) => void;
  onReply: (text: string) => void;
  onNotice: (text: string) => void;
  onError: (message: string) => void;
  onMicLevel: (rms: number) => void;
  /** 媒体真正就绪并已告知服务端 */
  onConnected?: (info: { handoffDegraded: boolean; outputBlocked: boolean }) => void;
}

export interface CallClientOptions {
  /** AudioWorklet 源码（缺省从构建期内联的模块取；测试注入） */
  worklets?: { uplink: string; playback: string };
  /** 有声判定的 RMS 阈值 */
  speechRms?: number;
  /** R01：拨号等待接通期间已开启的静音意图，建 client / 握手 / 采集安装 / 首帧前全程继承 */
  initialMuted?: boolean;
}

type TerminateReason = 'local_hangup' | 'remote_close' | 'local_error';

const DEFAULT_SPEECH_RMS = 0.012;
/** 播放中至少多久向服务端同步一次未播水位（服务端据此决定是否继续启动合成） */
const OUTPUT_TICK_MS = 400;

export class CallClient {
  private readonly url: string;
  private readonly token: string;
  private readonly events: CallClientEvents;
  private readonly options: CallClientOptions;
  private ws: WebSocket | null = null;
  private ctx: AudioContext | null = null;
  private capture: CallCapture | null = null;
  /** D19：getUserMedia 授权成功后立即登记流归属，确保 addWorkletModule 期间挂断也能即时 stopTracks */
  private pendingStream: MediaStream | null = null;
  private player: CallPlayer | null = null;
  private vad: OnsetDetector | null = null;
  private pendingPcm: PcmHeader | null = null;
  private serverState: CallLifecycle = 'idle';
  private viewState: CallClientState = 'connecting';
  /** 本地已开（或服务端已确认）的用户回合 */
  private inputId: string | null = null;
  private inputState: InputState | null = null;
  private lastDraftRevision = -1;
  private modelBusy = false;
  private mediaRequested = false;
  private handoffDegraded = false;
  /** D02：服务端声明 server_floor_control 时，pause 模式等服务端授予 floor:pause；duck 模式支持低延迟可逆近端声学降音（C05） */
  private serverFloorControl = false;
  private floorMode: 'pause' | 'duck' = 'pause';
  private outputBlocked = false;
  private outputStalled = false;
  private pausedForUser = false;
  private duckedForUser = false;
  private starved = false;
  /** D10：记录已向服务端上报的播放状态，保证正常播放开始/结束真实上报 playing / idle */
  private reportedPlaybackState: 'playing' | 'paused' | 'idle' = 'idle';
  private playbackNoProgressMs = 15000;
  /** 只在出声期间运行：定期向服务端同步未播水位，并检查输出有没有推进 */
  private outputTimer: ReturnType<typeof setInterval> | null = null;
  /** 最近一次播放游标推进的时刻与位置（无进展看门狗的基线；暂停期间冻结） */
  private lastAdvanceAt = 0;
  private lastCursor = '';
  private muted = false;
  private ended = false;
  private failed = false;
  private connectSettle: { resolve(): void; reject(err: Error): void } | null = null;

  constructor(url: string, token: string, events: CallClientEvents, options: CallClientOptions = {}) {
    this.url = url;
    this.token = token;
    this.events = events;
    this.options = options;
    this.muted = options.initialMuted === true;
  }

  async connect(): Promise<void> {
    this.events.onState('connecting');
    const wsUrl = new URL(this.url);
    wsUrl.searchParams.set('token', this.token);
    const ws = new WebSocket(wsUrl);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onmessage = (event) => this.onMessage(event.data);
    ws.onclose = (event) => {
      if (this.ended) return;
      this.terminate('remote_close');
      const message = closeMessage(event.code);
      if (message) this.events.onError(message);
    };
    ws.onerror = () => {
      if (this.ended) return;
      this.failCall('通话连接失败');
    };
    await new Promise<void>((resolve, reject) => {
      this.connectSettle = { resolve, reject };
      ws.onopen = () => {
        this.connectSettle = null;
        resolve();
      };
    });
    if (this.ended) return;
    this.send({ t: 'ready', protocol: CALL_PROTOCOL_VERSION, capabilities: { continuous_capture: true, playback_cursor: true } });
  }

  /** 面板的展示事实 */
  get view(): CallView {
    return {
      muted: this.muted,
      handoffDegraded: this.handoffDegraded,
      outputBlocked: this.outputBlocked,
      outputStalled: this.outputStalled,
      inputState: this.inputState,
      preparing: this.modelBusy
    };
  }

  /** 媒体已就绪并告知服务端 */
  get connected(): boolean {
    return this.capture !== null && !this.ended;
  }

  setMuted(muted: boolean): void {
    if (this.muted === muted || this.ended) return;
    this.muted = muted;
    this.capture?.setMuted(muted);
    // R01：WS 已连但采集节点仍在安装窗口内时，同步约束在途麦克风轨道
    if (this.pendingStream) {
      for (const track of this.pendingStream.getAudioTracks()) track.enabled = !muted;
    }
    if (muted) this.vad?.clearPending();
    // 静音同时停止上传；采样位置照常前进，服务端按位置记缺口、不补发静音期间的音频
    this.send({ t: 'mute', muted, pos: this.capture?.position ?? 0 });
    if (muted) this.events.onMicLevel(0);
    this.refreshState();
  }

  /** 在用户手势内调用：浏览器若没放开声音输出，试着恢复音频上下文 */
  resumeOutput(): void {
    const ctx = this.ctx;
    if (!ctx || this.ended || ctx.state === 'running') return;
    void ctx.resume().then(() => this.onContextState(), () => undefined);
  }

  /** 用户挂断：硬终结，幂等 */
  async hangup(): Promise<void> {
    this.terminate('local_hangup');
  }

  // -------------------------------------------------------------------------
  // 下行
  // -------------------------------------------------------------------------

  private onMessage(data: unknown): void {
    if (this.ended) return;
    if (typeof data !== 'string') {
      this.onBinary(data);
      return;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(data);
    } catch {
      return;
    }
    const frame = parseServerFrame(raw);
    if (frame) this.handle(frame);
  }

  private handle(frame: ServerFrame): void {
    switch (frame.t) {
      case 'ready':
        if (this.mediaRequested) return;
        this.mediaRequested = true;
        this.handoffDegraded = frame.handoffDegraded;
        this.serverFloorControl = frame.serverFloorControl;
        this.floorMode = frame.floorMode ?? 'pause';
        this.playbackNoProgressMs = frame.playbackNoProgressMs > 0 ? frame.playbackNoProgressMs : 15000;
        void this.openMedia(frame.vad);
        break;
      case 'state':
        this.serverState = frame.state;
        if (frame.state === 'ended') {
          this.terminate('remote_close');
          return;
        }
        this.refreshState();
        break;
      case 'input_opened':
        // 以服务端的回合标识为准（正常情况下与自己发的一致）
        if (this.inputId !== frame.inputId) {
          this.inputId = frame.inputId;
          this.lastDraftRevision = -1;
        }
        this.refreshState();
        break;
      case 'floor':
        // 复审 D02 + §五：服务端统一授予/释放发言权，前端按指令执行暂停/恢复或平滑降音/恢复音量
        if (frame.action === 'pause' && frame.inputId === this.inputId) {
          this.pausePlaybackForUser();
        } else if (frame.action === 'resume' && frame.inputId === this.inputId) {
          this.resumePlaybackAfterUser();
        } else if (frame.action === 'duck' && frame.inputId === this.inputId) {
          this.duckPlaybackForUser(frame.gain);
        } else if (frame.action === 'unduck' && frame.inputId === this.inputId) {
          this.unduckPlaybackAfterUser();
        }
        break;
      case 'input_state':
        this.onInputState(frame.inputId, frame.state, frame.reason);
        break;
      case 'draft':
        if (frame.inputId === this.inputId && frame.revision > this.lastDraftRevision) {
          this.lastDraftRevision = frame.revision;
          this.events.onDraft?.(frame.text);
        }
        break;
      case 'handoff_status':
        this.handoffDegraded = frame.degraded;
        this.refreshState();
        break;
      case 'input_committed':
        if (frame.inputId !== this.inputId) return;
        if (frame.text) this.events.onFinal(frame.text);
        this.closeTurn(true, frame.endPos);
        break;
      case 'model_state':
        this.modelBusy = frame.state !== 'idle';
        this.refreshState();
        break;
      case 'reply':
        if (frame.text) this.events.onReply(frame.text);
        break;
      case 'pcm': {
        // 每个 pcm 头之后紧跟一个二进制帧；序号不连续的片段由播放器如实报失败
        const accepted = this.player?.beginFrame(frame) === true;
        this.pendingPcm = accepted ? frame : null;
        if (accepted) this.afterPlaybackChange();
        break;
      }
      case 'segment_end':
        this.player?.endSegment({
          responseId: frame.responseId,
          segmentId: frame.segmentId,
          attemptId: frame.attemptId,
          totalSamples: frame.totalSamples,
          completeness: frame.completeness
        });
        break;
      case 'segment_failed':
        this.player?.failSegment(
          { responseId: frame.responseId, segmentId: frame.segmentId, attemptId: frame.attemptId },
          frame.code,
          frame.playedPrefixValid,
          frame.retryAttemptId
        );
        this.afterPlaybackChange();
        break;
      case 'output_discarded':
        // 明确舍弃：这条回复的剩余待播内容立即出队；服务端已把它们记为 cancelled
        this.player?.discardResponse(frame.responseId);
        this.afterPlaybackChange();
        break;
      case 'output_end':
        if (frame.state === 'partial_failed') {
          this.events.onNotice('刚才这段回复有一部分没能播出来');
        }
        break;
      case 'notice':
        this.events.onNotice(frame.message);
        break;
      case 'error':
        this.onServerError(frame.code, frame.message, frame.inputId);
        break;
      case 'pong':
        break;
    }
  }

  private onBinary(data: unknown): void {
    const header = this.pendingPcm;
    this.pendingPcm = null;
    if (!header || !this.player) return;
    if (!(data instanceof ArrayBuffer)) return;
    const bytes = new Uint8Array(data);
    if (bytes.length !== header.bytes || bytes.length % 2 !== 0) {
      this.player.failFrame(header, 'frame_size_mismatch');
      return;
    }
    this.player.pushAudio(header.segmentId, bytes);
  }

  private onInputState(inputId: string, state: InputState, reason?: string): void {
    if (inputId !== this.inputId) return;
    this.inputState = state;
    this.events.onInputState?.(state, reason);
    // committed 等 input_committed（带最终原话与播放动作）一起收口；cancelled / failed 在这里收口
    if (state === 'cancelled' || state === 'failed') this.closeTurn();
    this.refreshState();
  }

  private onServerError(code: string, message: string, inputId?: string): void {
    if (code === 'unsupported_protocol') {
      this.failCall('通话组件与服务端版本不匹配，请刷新页面后重试');
      return;
    }
    if (inputId) this.events.onNotice(message);
    else if (code === 'core_failed' || code === 'core_timeout') this.events.onNotice('这一轮回复没有生成出来，请再说一次');
    else this.events.onNotice(message);
  }

  // -------------------------------------------------------------------------
  // 媒体
  // -------------------------------------------------------------------------

  private async openMedia(vad: VadParams): Promise<void> {
    try {
      const unavailable = microphoneEnvironmentIssue();
      if (unavailable) {
        this.failCall(unavailable);
        return;
      }
      const worklets = this.options.worklets ?? (await import('./call-worklet-sources.ts')).workletSources;
      if (this.ended) return;
      // 设备原生采样率：24k 的回复音频不被降采样；采集在 worklet 里统一降到 16k
      const ctx = new AudioContext();
      this.ctx = ctx;
      // 非手势上下文里 ctx.resume() 可能挂起或被拒（iOS Safari / 移动 Chrome）：
      // 有界尝试恢复，不因此卡死建连与 media_ready(output:'blocked') 的真实上报（§12.2）
      if (ctx.state !== 'running') {
        await Promise.race([
          ctx.resume().catch(() => undefined),
          new Promise<void>((resolve) => { setTimeout(resolve, 250); })
        ]);
      }
      if (this.ended) return;
      this.vad = new OnsetDetector({ ...vad, threshold: this.options.speechRms ?? DEFAULT_SPEECH_RMS }, UPLINK_RATE);
      this.player = await CallPlayer.attach(ctx, worklets.playback, {
        onProgress: (segment, playedSamples, unplayedMs) => this.onProgress(`${segment.segmentId}:${playedSamples}`, playedSamples, unplayedMs, segment),
        onDrained: (segment, playedSamples) => {
          this.send({ t: 'playback_drained', response_id: segment.responseId, segment_id: segment.segmentId, attempt_id: segment.attemptId, played_samples: playedSamples });
          this.afterPlaybackChange();
        },
        onFailed: (segment, playedSamples, code) => {
          this.send({ t: 'playback_failed', response_id: segment.responseId, segment_id: segment.segmentId, attempt_id: segment.attemptId, played_samples: playedSamples, code });
          this.afterPlaybackChange();
        },
        onStarved: () => {
          this.starved = true;
          this.sendPlayback('paused', 'buffer_underrun');
        }
      });
      if (this.ended) return;
      const stream = await requestMicrophone();
      // D19：授权返回瞬间立刻归属本会话，哪怕在 CallCapture.attach 的 await 期间挂断也能立即 stopTracks
      if (this.ended) {
        stopTracks(stream);
        return;
      }
      this.pendingStream = stream;
      // R01：拿流瞬间先按当前静音意图禁音轨，避免 addWorkletModule 期间漏出任何已启用轨道样本
      if (this.muted) {
        for (const track of stream.getAudioTracks()) track.enabled = false;
      }
      const attached = await CallCapture.attach(
        ctx,
        stream,
        worklets.uplink,
        (frame) => this.onCaptureFrame(frame),
        (detail) => this.onCaptureLost(detail),
        () => this.ended,
        () => this.muted
      );
      this.pendingStream = null;
      if (this.ended) {
        attached.stop();
        return;
      }
      this.capture = attached;
      // 再次同步期间可能变化的静音状态
      attached.setMuted(this.muted);
      ctx.onstatechange = () => this.onContextState();
      const captureId = this.capture.captureId;
      this.send({ t: 'capture', event: 'started', capture_id: captureId });
      // R01：若拨号期或媒体安装期间已静音，在首帧与 media_ready 前先告知服务端 mute=true
      if (this.muted) {
        this.send({ t: 'mute', muted: true, pos: attached.position });
        this.events.onMicLevel(0);
      }
      // 接通事实：麦克风与输出端真正可用之后才确认
      this.outputBlocked = ctx.state !== 'running';
      this.send({ t: 'media_ready', capture_id: captureId, output: this.outputBlocked ? 'blocked' : 'ready', ...(this.outputBlocked ? { detail: `audio_context_${ctx.state}` } : {}) });
      this.events.onConnected?.({ handoffDegraded: this.handoffDegraded, outputBlocked: this.outputBlocked });
      this.refreshState();
    } catch (error) {
      if (this.ended) return;
      this.failCall(microphoneErrorMessage(error));
    }
  }

  /** 上行帧：先上传（音头不丢），再做起声检测；静音状态下零帧上传（R01） */
  private onCaptureFrame(frame: { pcm: Int16Array; pos: number; rms: number }): void {
    if (this.muted || this.ended) return;
    this.events.onMicLevel(frame.rms);
    const ws = this.ws;
    if (ws?.readyState === WebSocket.OPEN) ws.send(frame.pcm.buffer);
    if (!this.vad) return;
    for (const event of this.vad.push(frame.rms, frame.pos, frame.pcm.length)) {
      if (event.type === 'onset') {
        this.openInput(event.pos);
      } else if (this.inputId) {
        this.send({ t: 'voice', input_id: this.inputId, voiced: event.type === 'voiced', pos: event.pos });
      }
    }
  }

  private onCaptureLost(detail: string): void {
    if (this.ended) return;
    const captureId = this.capture?.captureId;
    if (captureId) this.send({ t: 'capture', event: 'lost', capture_id: captureId, detail });
    this.failCall('麦克风已断开，通话结束');
  }

  private onContextState(): void {
    const ctx = this.ctx;
    if (!ctx || this.ended) return;
    const running = ctx.state === 'running';
    const wasBlocked = this.outputBlocked;
    this.outputBlocked = !running; // 浏览器挂起了渲染（后台、中断、自动播放限制）：需要一次点击才能恢复
    // 输出从受阻恢复就绪：补发 media_ready(output:'ready')，让服务端解锁主动发言门禁
    if (wasBlocked && running && this.capture) {
      this.send({ t: 'media_ready', capture_id: this.capture.captureId, output: 'ready' });
    }
    if (!running && this.player && !this.player.isEmpty) this.sendPlayback('paused', 'output_blocked');
    else if (running && this.player && !this.player.isEmpty) this.sendPlayback(this.player.isPaused ? 'paused' : 'playing');
    this.refreshState();
  }

  // -------------------------------------------------------------------------
  // 用户回合
  // -------------------------------------------------------------------------

  private openInput(onsetPos: number): void {
    const inputId = `in_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    this.inputId = inputId;
    this.inputState = 'speech';
    this.lastDraftRevision = -1;
    this.send({ t: 'input_start', input_id: inputId, onset_pos: onsetPos });
    // C05：duck 模式下起声即做低延迟、可逆的近端声学降音（不暂停播放游标、不报 paused），
    // 不必等待 ASR 出字；真正停播（pause）与正式交棒仍以服务端指令为唯一正本。
    // pause 模式在 serverFloorControl=true 时仍等待服务端授予 floor:pause，避免噪声/旁人误停播。
    if (this.floorMode === 'duck') {
      this.duckPlaybackForUser(0.22);
    } else if (!this.serverFloorControl) {
      this.pausePlaybackForUser();
    }
    this.events.onInputState?.('speech');
    this.afterPlaybackChange();
  }

  private pausePlaybackForUser(): void {
    if (!this.player || this.pausedForUser) return;
    if (this.duckedForUser) {
      this.duckedForUser = false;
      this.player.unduck(0);
    }
    const hadAudio = !this.player.isEmpty;
    this.pausedForUser = true;
    this.player.pause();
    if (hadAudio) this.player.reportNow();
    this.sendPlayback('paused', 'user_speaking');
    this.afterPlaybackChange();
  }

  private resumePlaybackAfterUser(): void {
    if (!this.pausedForUser) return;
    this.pausedForUser = false;
    this.player?.resume();
    this.player?.reportNow();
    this.sendPlayback(this.player && !this.player.isEmpty ? 'playing' : 'idle');
    this.afterPlaybackChange();
  }

  /** §五前台降音：保持播放器 playing 与游标前进，绝不以 paused 表示低音量 */
  private duckPlaybackForUser(gain?: number): void {
    if (!this.player || this.pausedForUser) return;
    this.duckedForUser = true;
    this.player.duck(gain);
    if (!this.player.isEmpty) {
      this.sendPlayback('playing', undefined, true);
    }
    this.afterPlaybackChange();
  }

  private unduckPlaybackAfterUser(): void {
    if (!this.duckedForUser) return;
    this.duckedForUser = false;
    this.player?.unduck();
    if (this.player && !this.player.isEmpty && !this.pausedForUser) {
      this.sendPlayback('playing', undefined, false);
    }
    this.afterPlaybackChange();
  }

  /** 她的回合已收口（提交 / 作废 / 失败）：释放因她起声而暂停或降音的旧播放；C11 保留提交回执交叉窗内的新短句 */
  private closeTurn(fromCommit = false, committedEndPos?: number): void {
    this.inputId = null;
    this.inputState = null;
    this.lastDraftRevision = -1;
    this.events.onDraft?.('');
    this.events.onInputState?.(null);
    const carryover = fromCommit ? this.vad?.consumeCommitCarryover(this.capture?.position ?? 0, committedEndPos) ?? null : null;
    if (!carryover) {
      this.vad?.reset(this.capture?.position ?? 0);
    }
    if (this.duckedForUser) {
      this.unduckPlaybackAfterUser();
    }
    if (this.pausedForUser) {
      this.resumePlaybackAfterUser();
    } else {
      this.afterPlaybackChange();
    }
    if (carryover && !this.muted && !this.ended) {
      this.openInput(carryover.onsetPos);
      if (carryover.endedPos !== null && this.inputId) {
        this.send({ t: 'voice', input_id: this.inputId, voiced: false, pos: carryover.endedPos });
      }
    }
  }

  // -------------------------------------------------------------------------
  // 播放回执
  // -------------------------------------------------------------------------

  private onProgress(cursor: string, playedSamples: number, unplayedMs: number, segment: { responseId: string; segmentId: string; attemptId: string }): void {
    if (cursor !== this.lastCursor) {
      this.lastCursor = cursor;
      this.lastAdvanceAt = Date.now();
      if (this.outputStalled || this.starved) {
        // 输出恢复推进：重置看门狗基线，并如实告诉服务端
        this.outputStalled = false;
        this.starved = false;
        this.sendPlayback('playing');
      }
    }
    this.send({ t: 'playback_progress', response_id: segment.responseId, segment_id: segment.segmentId, attempt_id: segment.attemptId, played_samples: playedSamples, unplayed_ms: Math.round(unplayedMs) });
  }

  private sendPlayback(state: 'playing' | 'paused' | 'idle', reason?: PlaybackReason, ducked?: boolean): void {
    this.reportedPlaybackState = state;
    this.send({
      t: 'playback',
      state,
      ...(reason ? { reason } : {}),
      ...(ducked !== undefined ? { ducked } : {}),
      pos: this.capture?.position ?? 0
    });
  }

  /** 播放状态变化后：刷新界面状态；水位同步与无进展看门狗只在真正出声时运行；D10 上报真实 playing/idle 转换 */
  private afterPlaybackChange(): void {
    const audible = this.player?.isAudible === true;
    if (audible && this.reportedPlaybackState !== 'playing') {
      this.sendPlayback('playing');
    } else if (!audible && !this.pausedForUser && !this.starved && !this.outputBlocked && this.player?.isEmpty && this.reportedPlaybackState === 'playing') {
      this.sendPlayback('idle');
    }
    if (audible && this.outputTimer === null) {
      this.lastAdvanceAt = Date.now();
      this.outputTimer = setInterval(() => {
        this.player?.reportNow();
        this.watchProgress();
      }, OUTPUT_TICK_MS);
    } else if (!audible && this.outputTimer !== null) {
      clearInterval(this.outputTimer);
      this.outputTimer = null;
    }
    this.refreshState();
  }

  /** 播放无进展看门狗：只在出声且未断粮时计时；暂停或等服务端 TTS 期间不误判为输出卡死 */
  private watchProgress(): void {
    if (this.ended || this.outputStalled || this.starved) return;
    if (!this.player?.isAudible || this.player.isEmpty) return;
    if (Date.now() - this.lastAdvanceAt > this.playbackNoProgressMs) {
      this.outputStalled = true;
      this.sendPlayback('paused', 'output_blocked');
      this.refreshState();
    }
  }

  // -------------------------------------------------------------------------
  // 状态与生命周期
  // -------------------------------------------------------------------------

  private refreshState(): void {
    const state: CallClientState = this.ended
      ? this.failed ? 'error' : 'ended'
      : !this.capture ? 'connecting'
      : this.serverState === 'ending' ? 'ending'
      : this.player?.isAudible ? 'speaking'
      : 'listening';
    if (state !== this.viewState) {
      this.viewState = state;
      this.events.onState(state);
    }
    this.events.onView?.(this.view);
  }

  private send(frame: ClientFrame): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(frame));
  }

  private failCall(message: string): void {
    if (this.ended) return;
    this.failed = true;
    this.terminate('local_error');
    this.events.onError(message);
  }

  private terminate(reason: TerminateReason): void {
    if (this.ended) return;
    this.ended = true;
    // 本地立即停采集与播放
    if (this.outputTimer !== null) clearInterval(this.outputTimer);
    this.outputTimer = null;
    if (this.pendingStream) {
      stopTracks(this.pendingStream);
      this.pendingStream = null;
    }
    this.capture?.stop();
    this.player?.stop();
    const ctx = this.ctx;
    this.ctx = null;
    if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => undefined);
    this.connectSettle?.reject(new Error(`call_terminated:${reason}`));
    this.connectSettle = null;
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onmessage = null;
      ws.onclose = null;
      ws.onerror = null;
      ws.onopen = null;
      // 用户挂断：本地已停，再通知服务端硬终结，然后正常关闭
      if (reason === 'local_hangup' && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ t: 'hangup' }));
        } catch {
          // 已断：服务端按连接关闭收口
        }
      }
      try {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close(1000, reason);
      } catch {
        // 已断
      }
    }
    this.refreshState();
  }
}

function closeMessage(code: number): string | null {
  if (code === 4008) return '通话组件与服务端版本不匹配，请刷新页面后重试';
  if (code === 4007) return '麦克风设备已断开，通话结束';
  if (code >= 4001 && code <= 4006) return `通话被服务端关闭（${code}）`;
  if (code !== 1000) return `通话连接中断（${code}）`;
  return null;
}

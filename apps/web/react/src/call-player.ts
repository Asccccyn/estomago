// 单播放器（主线程一侧）：所有回复的 PCM 按到达顺序进入同一条队列，由 AudioWorklet 里唯一的
// 输出消费者逐段渲染。这里负责队列登记、序号连续性核对、片段归属与回执；
// 真实的消费游标（播到哪里、何时真正播完）以处理器回报为准。
//
// - 她起声时暂停：只冻结消费游标，不丢缓冲，恢复时从同一位置继续；
// - 缺包：序号不连续的片段以"已收到的有效前缀"收口并如实报 playback_failed，不补静音；
// - 回执单位：采样帧（该片段采样率下），与 Siren 的播放游标一致；
// - "流结束"从不在这里产生播放完成：只有处理器回报最后一个采样已渲染才算。
// 页面上没有第二个播放路径（不再使用 AudioBufferSourceNode）。

import type { PcmHeader, SegmentRef } from './call-protocol.ts';
import { addWorkletModule } from './call-capture.ts';

export interface PlayerEvents {
  /** 播放进度：约每 100ms，以及每次暂停/恢复时。unplayedMs=本地已缓冲未播的总毫秒数 */
  onProgress(segment: SegmentRef, playedSamples: number, unplayedMs: number): void;
  /** 片段真正播完：已声明结束且最后一个采样已被渲染进音频图 */
  onDrained(segment: SegmentRef, playedSamples: number): void;
  /** 片段以失败收口（缺包 / 合成失败 / 从未出声） */
  onFailed(segment: SegmentRef, playedSamples: number, code: string): void;
  /** 输出停止推进：数据没跟上（等网络或合成） */
  onStarved(): void;
}

interface Tracked {
  /** 处理器队列里的片段标识（按 attempt 区分：重试换 attempt 就是新的片段） */
  wid: number;
  responseId: string;
  segmentId: string;
  attemptId: string;
  rate: number;
  /** 下一个合法的帧序号 */
  expectedSequence: number;
  receivedSamples: number;
  /** 已经把至少一帧推进处理器队列 */
  queued: boolean;
  ended: boolean;
  /** 非空=这个片段以失败收口：有效前缀播完后回报 failed 而不是 drained */
  failure: string | null;
  playedSamples: number;
}

function refOf(tracked: Tracked): SegmentRef {
  return { responseId: tracked.responseId, segmentId: tracked.segmentId, attemptId: tracked.attemptId };
}

export class CallPlayer {
  private readonly ctx: AudioContext;
  private readonly node: AudioWorkletNode;
  private readonly gainNode: GainNode | null;
  private readonly events: PlayerEvents;
  /** 按到达顺序排列的未收口片段；队首就是正在播（或暂停）的那一段 */
  private readonly order: Tracked[] = [];
  private readonly bySegment = new Map<string, Tracked>();
  private readonly byWid = new Map<number, Tracked>();
  /** 已作废/失败的 attempt 与已舍弃的回复墓碑（有界）：防止迟到/乱序残帧复活旧段或刷屏报 sequence_gap */
  private readonly deadAttempts = new Set<string>();
  private readonly discardedResponses = new Set<string>();
  private nextWid = 1;
  private paused = false;
  private ducked = false;
  private gainValue = 1;
  private stopped = false;

  private constructor(ctx: AudioContext, events: PlayerEvents) {
    this.ctx = ctx;
    this.events = events;
    this.node = new AudioWorkletNode(ctx, 'estomago-playback', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1] });
    this.node.port.onmessage = (event) => this.receive(event.data);
    if (typeof ctx.createGain === 'function') {
      const gain = ctx.createGain();
      gain.gain.value = 1;
      this.node.connect(gain);
      gain.connect(ctx.destination);
      this.gainNode = gain;
    } else {
      this.node.connect(ctx.destination);
      this.gainNode = null;
    }
  }

  static async attach(ctx: AudioContext, workletSource: string, events: PlayerEvents): Promise<CallPlayer> {
    await addWorkletModule(ctx, workletSource);
    return new CallPlayer(ctx, events);
  }

  /** 是否有片段在出声（有在播的片段且未暂停） */
  get isAudible(): boolean {
    return !this.paused && this.order.length > 0;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  get isDucked(): boolean {
    return this.ducked;
  }

  get currentGain(): number {
    return this.gainValue;
  }

  get isEmpty(): boolean {
    return this.order.length === 0;
  }

  /** 队首片段（正在播或暂停的那一段）；队列为空时为 null */
  get current(): SegmentRef | null {
    const head = this.order[0];
    return head ? refOf(head) : null;
  }

  /** 本地已缓冲未播的毫秒数（队首按处理器最近回报的游标算） */
  get unplayedMs(): number {
    let ms = 0;
    for (const tracked of this.order) ms += (Math.max(0, tracked.receivedSamples - tracked.playedSamples) / tracked.rate) * 1000;
    return ms;
  }

  // -------------------------------------------------------------------------
  // 下行 PCM：登记、序号核对、入队
  // -------------------------------------------------------------------------

  /** pcm 头到达。返回 false=随后的二进制帧应丢弃（缺包后的残余、已作废的 attempt、已舍弃的回复） */
  beginFrame(header: PcmHeader): boolean {
    const attemptKey = `${header.segmentId}:${header.attemptId}`;
    if (this.discardedResponses.has(header.responseId) || this.deadAttempts.has(attemptKey)) return false;
    let tracked = this.bySegment.get(header.segmentId);
    if (tracked && tracked.attemptId !== header.attemptId) {
      // 同一片段换了一个 attempt：旧的立即从播放器队列摘除并记墓碑，只播新 attempt（§9.11）
      this.markDeadAttempt(tracked.segmentId, tracked.attemptId);
      const played = tracked.playedSamples;
      this.remove(tracked);
      this.events.onFailed(refOf(tracked), played, 'superseded_attempt');
      tracked = undefined;
    }
    if (!tracked) {
      tracked = {
        wid: this.nextWid++,
        responseId: header.responseId,
        segmentId: header.segmentId,
        attemptId: header.attemptId,
        rate: header.rate,
        expectedSequence: 0,
        receivedSamples: 0,
        queued: false,
        ended: false,
        failure: null,
        playedSamples: 0
      };
      this.bySegment.set(header.segmentId, tracked);
      this.byWid.set(tracked.wid, tracked);
      this.order.push(tracked);
    }
    if (tracked.failure) return false;
    if (header.sequence !== tracked.expectedSequence) {
      // 缺包 / 乱序 / 重复块：以已收到的有效前缀收口并如实上报，不补静音冒充完整
      this.markDeadAttempt(tracked.segmentId, tracked.attemptId);
      this.fail(tracked, 'sequence_gap');
      return false;
    }
    tracked.expectedSequence += 1;
    tracked.rate = header.rate;
    return true;
  }

  /** pcm 头之后紧随的二进制帧（PCM16 小端；采样率与字节数以帧头为准） */
  pushAudio(segmentId: string, bytes: Uint8Array): void {
    const tracked = this.bySegment.get(segmentId);
    if (!tracked || tracked.failure) return;
    const count = Math.floor(bytes.length / 2);
    if (count === 0) return;
    const samples = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const raw = bytes[i * 2]! | (bytes[i * 2 + 1]! << 8);
      samples[i] = ((raw << 16) >> 16) / 32768;
    }
    tracked.receivedSamples += count;
    tracked.queued = true;
    this.post({ type: 'push', id: tracked.wid, rate: tracked.rate, samples }, [samples.buffer]);
  }

  /** 帧头之后的二进制帧与帧头对不上（字节数不一致 / 半个采样）：该片段以已收到的有效前缀收口 */
  failFrame(header: PcmHeader, code: string): void {
    const tracked = this.bySegment.get(header.segmentId);
    if (tracked && tracked.attemptId === header.attemptId) this.fail(tracked, code);
  }

  /**
   * segment_end：该片段不再产生新字节（不等于播完）。
   * 校验 attempt_id、尾部缺包（receivedSamples < totalSamples）以及 completeness（截断/未确认不是成功 drained）。
   */
  endSegment(
    segment: string | (SegmentRef & { totalSamples?: number; completeness?: 'complete' | 'truncated' | 'unconfirmed' })
  ): void {
    const segmentId = typeof segment === 'string' ? segment : segment.segmentId;
    const attemptId = typeof segment === 'string' ? undefined : segment.attemptId;
    const totalSamples = typeof segment === 'string' ? undefined : segment.totalSamples;
    const completeness = typeof segment === 'string' ? undefined : segment.completeness;
    const tracked = this.bySegment.get(segmentId);
    if (!tracked) return;
    if (attemptId && tracked.attemptId !== attemptId) return; // 旧 attempt 的迟到 segment_end
    if (!tracked.queued) {
      // 一个音频帧都没收到就结束了：无从播放，如实按"从未出声"回报
      this.markDeadAttempt(tracked.segmentId, tracked.attemptId);
      this.fail(tracked, 'no_audio');
      return;
    }
    if (totalSamples !== undefined && totalSamples > 0 && tracked.receivedSamples < totalSamples) {
      // 尾部丢包：已收到有效前缀照常播完后按失败收口，绝不冒充 drained
      this.markDeadAttempt(tracked.segmentId, tracked.attemptId);
      this.fail(tracked, 'truncated_stream');
      return;
    }
    if (completeness && completeness !== 'complete') {
      // TTS 截断或未确认：照常播完已收到音频，但绝不报成功 drained（§10.6）
      this.markDeadAttempt(tracked.segmentId, tracked.attemptId);
      this.fail(tracked, completeness === 'truncated' ? 'tts_truncated' : 'tts_unconfirmed');
      return;
    }
    tracked.ended = true;
    this.post({ type: 'end', id: tracked.wid });
  }

  /**
   * segment_failed：片段合成失败。
   * playedPrefixValid=已下发的前缀有效，照常播完再以 failed 收口；否则整段作废、按从未出声回报。
   * retryAttemptId=服务端将以新 attempt 重试，旧 attempt 记入墓碑不再接受迟到帧。
   */
  failSegment(
    segment: { responseId: string; segmentId: string; attemptId: string | null },
    code: string,
    playedPrefixValid: boolean,
    retryAttemptId?: string
  ): void {
    if (segment.attemptId) this.markDeadAttempt(segment.segmentId, segment.attemptId);
    const tracked = this.bySegment.get(segment.segmentId);
    if (!tracked) {
      // 从未收到这个片段的帧：若服务端认为下发过前缀，如实告诉它这边没有出声
      if (playedPrefixValid && segment.attemptId) this.events.onFailed({ responseId: segment.responseId, segmentId: segment.segmentId, attemptId: segment.attemptId }, 0, code);
      return;
    }
    if (segment.attemptId !== null && tracked.attemptId !== segment.attemptId) return; // 旧 attempt 的迟到通知
    if (!playedPrefixValid || retryAttemptId) {
      // 整段作废或已切新重试 attempt：已入队的部分也不再播，按从未出声回报
      this.markDeadAttempt(tracked.segmentId, tracked.attemptId);
      this.remove(tracked);
      this.events.onFailed(refOf(tracked), 0, code);
      return;
    }
    this.fail(tracked, code);
  }

  /** output_discarded：这条回复的剩余待播内容被明确舍弃，立即从队列移除并记墓碑阻断迟到帧 */
  discardResponse(responseId: string): void {
    this.discardedResponses.add(responseId);
    if (this.discardedResponses.size > 64) {
      const oldest = this.discardedResponses.values().next().value;
      if (oldest) this.discardedResponses.delete(oldest);
    }
    for (const tracked of [...this.order]) {
      if (tracked.responseId === responseId) this.remove(tracked);
    }
  }

  // -------------------------------------------------------------------------
  // 暂停 / 续播（只冻结消费游标；不丢缓冲）
  // -------------------------------------------------------------------------

  pause(): void {
    if (this.paused || this.stopped) return;
    this.paused = true;
    this.post({ type: 'pause' });
    this.post({ type: 'snapshot' });
  }

  resume(): void {
    if (!this.paused || this.stopped) return;
    this.paused = false;
    this.post({ type: 'resume' });
    this.post({ type: 'snapshot' });
  }

  /** §五前台降音：在既有唯一播放器平滑调低增益，消费游标与播放持续前进（不暂停、不丢缓冲） */
  duck(targetGain = 0.22, rampMs = 80): void {
    if (this.stopped) return;
    const clamped = Math.max(0.05, Math.min(1, targetGain));
    this.ducked = true;
    this.gainValue = clamped;
    this.rampGain(clamped, rampMs);
  }

  /** 恢复正常音量（平滑回升增益） */
  unduck(rampMs = 180): void {
    if (this.stopped) return;
    this.ducked = false;
    this.gainValue = 1;
    this.rampGain(1, rampMs);
  }

  private rampGain(target: number, rampMs: number): void {
    const param = this.gainNode?.gain;
    if (!param) return;
    const now = typeof this.ctx.currentTime === 'number' ? this.ctx.currentTime : 0;
    if (typeof param.cancelScheduledValues === 'function' && typeof param.setValueAtTime === 'function' && typeof param.linearRampToValueAtTime === 'function') {
      try {
        param.cancelScheduledValues(now);
        param.setValueAtTime(param.value, now);
        param.linearRampToValueAtTime(target, now + Math.max(0, rampMs) / 1000);
        return;
      } catch { /* fallback below */ }
    }
    param.value = target;
  }

  /** 立即回报一次队首进度（同步刷新播放游标以更新服务端水位估算） */
  reportNow(): void {
    if (this.stopped) return;
    if (this.order.length > 0) this.post({ type: 'snapshot' });
  }

  stop(): void {
    if (this.stopped) return;
    this.post({ type: 'clear' });
    this.stopped = true;
    try { this.node.disconnect(); } catch { /* 已断开 */ }
    try { this.gainNode?.disconnect(); } catch { /* 已断开 */ }
    this.order.length = 0;
    this.bySegment.clear();
    this.byWid.clear();
    this.deadAttempts.clear();
    this.discardedResponses.clear();
  }

  private markDeadAttempt(segmentId: string, attemptId: string): void {
    const key = `${segmentId}:${attemptId}`;
    this.deadAttempts.add(key);
    if (this.deadAttempts.size > 128) {
      const oldest = this.deadAttempts.values().next().value;
      if (oldest) this.deadAttempts.delete(oldest);
    }
  }

  // -------------------------------------------------------------------------

  private receive(message: { type?: unknown; id?: unknown; played?: unknown } | null): void {
    if (this.stopped || !message || typeof message.type !== 'string' || typeof message.id !== 'number') return;
    const tracked = this.byWid.get(message.id);
    const played = typeof message.played === 'number' ? message.played : 0;
    if (!tracked) return;
    if (message.type === 'progress') {
      tracked.playedSamples = Math.max(tracked.playedSamples, played);
      this.emitProgress(tracked);
    } else if (message.type === 'drained') {
      // 处理器确认最后一个采样已被渲染进音频图
      tracked.playedSamples = played;
      const failure = tracked.failure;
      this.remove(tracked);
      if (failure) this.events.onFailed(refOf(tracked), played, failure);
      else this.events.onDrained(refOf(tracked), played);
    } else if (message.type === 'starved') {
      tracked.playedSamples = Math.max(tracked.playedSamples, played);
      this.events.onStarved();
    }
  }

  private emitProgress(tracked: Tracked): void {
    this.events.onProgress(refOf(tracked), tracked.playedSamples, this.unplayedMs);
  }

  /** 片段以失败收口：已进队列的有效前缀照常播出、播完后回报 failed；一帧都没进队列则立即回报 */
  private fail(tracked: Tracked, code: string): void {
    if (tracked.failure) return;
    tracked.failure = code;
    if (!tracked.queued) {
      this.events.onFailed(refOf(tracked), 0, code);
      this.remove(tracked);
      return;
    }
    tracked.ended = true;
    this.post({ type: 'end', id: tracked.wid });
  }

  private remove(tracked: Tracked): void {
    // 同一片段可能已换了 attempt 并登记了新条目：只摘掉仍指向自己的那一项
    if (this.bySegment.get(tracked.segmentId) === tracked) this.bySegment.delete(tracked.segmentId);
    this.byWid.delete(tracked.wid);
    const index = this.order.indexOf(tracked);
    if (index >= 0) this.order.splice(index, 1);
    if (tracked.queued && !this.stopped) this.post({ type: 'drop', id: tracked.wid });
  }

  private post(message: Record<string, unknown>, transfer: Transferable[] = []): void {
    try {
      this.node.port.postMessage(message, transfer);
    } catch {
      // 上下文已关闭：会话正在收口
    }
  }
}

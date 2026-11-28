// 通话采集：麦克风 → AudioWorklet 降采样到 16k → 按帧交给会话（附 RMS 与采样位置）。
//
// - 通话期间持续采集（char播放时也采），不在播放期丢帧；是否上传由会话决定；
// - 静音 = 帧不再交给会话，但采样位置照常前进（解除静音时服务端按位置记缺口，不补发静音期间的音频）；
// - 麦克风轨道被系统结束时上报丢失。申请麦克风的权限是会话的事（它决定通话生死）：
//   授权在通话收口之后才返回时，会话立即释放轨道；这里只把已经拿到的流接上。
// AudioContext 由会话创建并与播放共用（这里不拥有它）。

export const UPLINK_RATE = 16000;

export interface CaptureFrame {
  /** 16k PCM16 单声道，20ms 一帧 */
  pcm: Int16Array;
  /** 这一帧第一个采样在上行流里的位置（16k 采样帧），与 Siren 的采样位置同一单位 */
  pos: number;
  rms: number;
}

/** 把 worklet 源码作为模块加载进上下文（源码是构建期内联的字符串，不另外发请求） */
export async function addWorkletModule(ctx: AudioContext, source: string): Promise<void> {
  const url = URL.createObjectURL(new Blob([source], { type: 'application/javascript' }));
  try {
    await ctx.audioWorklet.addModule(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** 申请麦克风：保留浏览器的回声消除、降噪与自动增益（char的声音不被当成她的输入） */
export async function requestMicrophone(): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
}

export function stopTracks(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}

export function floatToPcm16(samples: Float32Array): Int16Array {
  const pcm = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i]!));
    pcm[i] = value < 0 ? value * 0x8000 : value * 0x7fff;
  }
  return pcm;
}

export class CallCapture {
  readonly captureId: string;
  private readonly onFrame: (frame: CaptureFrame) => void;
  private readonly onLost: (detail: string) => void;
  private node: AudioWorkletNode | null = null;
  private sink: GainNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private stream: MediaStream | null = null;
  private muted = false;
  private pos = 0;
  private stopped = false;
  private lostReported = false;

  private constructor(onFrame: (frame: CaptureFrame) => void, onLost: (detail: string) => void) {
    this.onFrame = onFrame;
    this.onLost = onLost;
    this.captureId = `cap_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  }

  /** 把已授权的麦克风流接入给定的 AudioContext（接入失败时释放轨道并如实上抛） */
  static async attach(ctx: AudioContext, stream: MediaStream, workletSource: string, onFrame: (frame: CaptureFrame) => void, onLost: (detail: string) => void): Promise<CallCapture> {
    const capture = new CallCapture(onFrame, onLost);
    try {
      await addWorkletModule(ctx, workletSource);
      capture.stream = stream;
      for (const track of stream.getAudioTracks()) track.addEventListener('ended', () => capture.lose('麦克风轨道已结束'));
      capture.source = ctx.createMediaStreamSource(stream);
      capture.node = new AudioWorkletNode(ctx, 'estomago-uplink', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
      capture.node.port.onmessage = (event) => capture.receive(event.data);
      // 处理器本身不输出声音；经一个零增益节点接到目的地，保证它留在渲染图里持续被调度
      capture.sink = ctx.createGain();
      capture.sink.gain.value = 0;
      capture.source.connect(capture.node);
      capture.node.connect(capture.sink);
      capture.sink.connect(ctx.destination);
      return capture;
    } catch (error) {
      capture.stop();
      throw error;
    }
  }

  /** 当前上行采样位置（16k 采样帧）：静音期间照常前进 */
  get position(): number {
    return this.pos;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    try { this.source?.disconnect(); } catch { /* 已断开 */ }
    try { this.node?.disconnect(); } catch { /* 已断开 */ }
    try { this.sink?.disconnect(); } catch { /* 已断开 */ }
    this.node = null;
    this.source = null;
    this.sink = null;
    if (this.stream) stopTracks(this.stream);
    this.stream = null;
  }

  private receive(message: { samples?: unknown; rms?: unknown } | null): void {
    const samples = message?.samples;
    if (this.stopped || !(samples instanceof Float32Array) || samples.length === 0) return;
    const rms = typeof message?.rms === 'number' && Number.isFinite(message.rms) ? message.rms : 0;
    if (!this.muted) this.onFrame({ pcm: floatToPcm16(samples), pos: this.pos, rms });
    this.pos += samples.length;
  }

  private lose(detail: string): void {
    if (this.lostReported || this.stopped) return;
    this.lostReported = true;
    this.onLost(detail);
  }
}

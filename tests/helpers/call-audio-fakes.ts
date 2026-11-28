// 通话客户端测试的浏览器边界替身：WebSocket、AudioContext / AudioWorkletNode、getUserMedia。
//
// AudioWorklet 的处理器本身不用替身：这里把 apps/web/react/src/worklets/ 下的真实 .js 加载进 Node
// （垫上 AudioWorkletProcessor / sampleRate / registerProcessor 三个全局），再桥接到替身节点的 port 上。
// 所以暂停游标、真正播完、断粮这些行为在测试里接受的是真实处理器逻辑的检验；
// 测试只负责驱动"渲染图"（调用处理器的 process）和"麦克风"（喂上下文采样率的块）。
//
// 用法：文件顶部 await installCallAudioFakes()；每个用例前 audio.reset()；
// openClient() 得到一个已完成握手、媒体已就绪的客户端，sendSegment() 模拟服务端下发一段音频。
import { CallClient, type CallClientEvents } from '../../apps/web/react/src/call-client.ts';

export type { CallClient } from '../../apps/web/react/src/call-client.ts';

/** 上下文采样率（真实设备常见值）；回复音频是 24k、上行是 16k，处理器要真实做换算 */
export const CONTEXT_RATE = 48000;
const RENDER_QUANTUM = 128;
const UPLINK_NAME = 'estomago-uplink';
const PLAYBACK_NAME = 'estomago-playback';

export type SentFrame = { kind: 'text'; obj: Record<string, unknown> } | { kind: 'binary'; bytes: Uint8Array };

export class FakeSocket {
  static OPEN = 1;
  static CONNECTING = 0;
  readyState = 0;
  binaryType = 'blob';
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number; reason?: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  readonly sent: SentFrame[] = [];
  readonly closes: Array<{ code: number; reason?: string }> = [];
  readonly url: string;
  constructor(url: string | URL) {
    this.url = String(url);
    sockets.push(this);
  }
  send(data: unknown): void {
    if (typeof data === 'string') this.sent.push({ kind: 'text', obj: JSON.parse(data) as Record<string, unknown> });
    else this.sent.push({ kind: 'binary', bytes: new Uint8Array(data as ArrayBuffer) });
  }
  /** 客户端 → 服务端的文本帧 */
  texts(type: string): Record<string, unknown>[] {
    return this.sent.flatMap((frame) => (frame.kind === 'text' && frame.obj['t'] === type ? [frame.obj] : []));
  }
  binaries(): Uint8Array[] {
    return this.sent.flatMap((frame) => (frame.kind === 'binary' ? [frame.bytes] : []));
  }
  open(): void {
    this.readyState = 1;
    this.onopen?.();
  }
  /** 服务端 → 客户端 */
  deliver(data: unknown): void {
    this.onmessage?.({ data });
  }
  json(frame: unknown): void {
    this.deliver(JSON.stringify(frame));
  }
  close(code = 1000, reason?: string): void {
    this.closes.push({ code, reason });
    // 真实浏览器的 close 事件是异步的；客户端调用 close 前已摘掉 onclose，这里不回调
    this.readyState = 3;
  }
  remoteClose(code = 1006): void {
    this.readyState = 3;
    this.onclose?.({ code });
  }
}

interface ProcessorPort {
  onmessage: ((event: { data: unknown }) => void) | null;
  postMessage(data: unknown, transfer?: unknown[]): void;
}
export type Processor = { port: ProcessorPort; process(inputs: unknown, outputs: unknown): boolean };
type ProcessorCtor = new () => Processor;

/** 替身节点：主线程一侧的 port；同名真实处理器若已加载，就接在它后面 */
export class FakeWorkletNode {
  readonly processorName: string;
  readonly processor: Processor | null;
  readonly port: ProcessorPort;
  disconnected = false;
  constructor(ctx: FakeAudioContext, name: string) {
    this.processorName = name;
    const ctor = realProcessors.get(name);
    this.processor = ctor ? new ctor() : null;
    const node = this;
    this.port = {
      onmessage: null,
      postMessage: (data) => {
        node.processor?.port.onmessage?.({ data });
      }
    };
    if (this.processor) {
      this.processor.port.postMessage = (data) => {
        node.port.onmessage?.({ data });
      };
    }
    ctx.nodes.push(this);
  }
  connect(): void {
    // 真实节点连接到目的地后才被渲染；测试里所有节点都视为已连接
  }

  disconnect(): void {
    this.disconnected = true;
  }
}

/** 直接实例化一个真实处理器（不经会话）：send=主线程→处理器，toMain=处理器→主线程 */
export function standaloneProcessor(name: string): { processor: Processor; toMain: unknown[]; send(data: unknown): void } {
  const ctor = realProcessors.get(name);
  if (!ctor) throw new Error(`没有加载名为 ${name} 的 worklet 处理器`);
  const processor = new ctor();
  const toMain: unknown[] = [];
  processor.port.postMessage = (data) => {
    toMain.push(data);
  };
  return { processor, toMain, send: (data) => processor.port.onmessage?.({ data }) };
}

export class FakeAudioContext {
  sampleRate = CONTEXT_RATE;
  state = 'suspended';
  currentTime = 0;
  onstatechange: (() => void) | null = null;
  readonly destination = {};
  readonly audioWorklet = { addModule: async (): Promise<void> => undefined };
  readonly nodes: FakeWorkletNode[] = [];
  closed = false;
  constructor() {
    contexts.push(this);
  }
  async resume(): Promise<void> {
    if (this.closed) return;
    this.state = 'running';
    this.onstatechange?.();
  }
  async close(): Promise<void> {
    this.closed = true;
    this.state = 'closed';
  }
  createMediaStreamSource(): { connect(): void; disconnect(): void } {
    return { connect() {}, disconnect() {} };
  }
  createGain(): { gain: { value: number }; connect(): void; disconnect(): void } {
    return { gain: { value: 1 }, connect() {}, disconnect() {} };
  }
}

const sockets: FakeSocket[] = [];
const contexts: FakeAudioContext[] = [];
const clients: CallClient[] = [];
const realProcessors = new Map<string, ProcessorCtor>();
let micEndedListeners: Array<() => void> = [];
let micTracksStopped = 0;
let getUserMediaImpl: (() => Promise<unknown>) | null = null;

function nodeNamed(name: string): FakeWorkletNode {
  for (const ctx of [...contexts].reverse()) {
    const node = ctx.nodes.find((item) => item.processorName === name);
    if (node) return node;
  }
  throw new Error(`没有名为 ${name} 的 worklet 节点：媒体还没打开`);
}

function concat(chunks: Float32Array[]): Float32Array {
  const out = new Float32Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

export const audio = {
  sockets,
  contexts,
  reset(): void {
    sockets.length = 0;
    contexts.length = 0;
    clients.length = 0;
    micEndedListeners = [];
    micTracksStopped = 0;
    getUserMediaImpl = null;
  },
  socket(): FakeSocket {
    return sockets.at(-1)!;
  },
  context(): FakeAudioContext {
    return contexts.at(-1)!;
  },
  playbackNode(): FakeWorkletNode {
    return nodeNamed(PLAYBACK_NAME);
  },
  /** 替换 getUserMedia（null=恢复默认：成功给一条麦克风轨道） */
  onGetUserMedia(impl: (() => Promise<unknown>) | null): void {
    getUserMediaImpl = impl;
  },
  /** 让渲染图跑若干毫秒（按量子取整）；返回首声道的输出 */
  renderMs(ms: number): Float32Array {
    return this.renderQuanta(Math.round((ms * CONTEXT_RATE) / 1000 / RENDER_QUANTUM));
  },
  /** 让渲染图跑整数个量子（每个 128 个上下文采样）；返回首声道的输出。已断开的节点不再被渲染（输出静音） */
  renderQuanta(quanta: number): Float32Array {
    const node = nodeNamed(PLAYBACK_NAME);
    const out: Float32Array[] = [];
    for (let i = 0; i < quanta; i++) {
      const channel = new Float32Array(RENDER_QUANTUM);
      if (!node.disconnected && !audio.context().closed) node.processor?.process([], [[channel]]);
      out.push(channel);
      audio.context().currentTime += RENDER_QUANTUM / CONTEXT_RATE;
    }
    return concat(out);
  },
  /** 喂给麦克风：若干个 20ms（上下文采样率下每 20ms 一组）；返回生成的 16k 帧数 */
  mic(ms: number, amplitude: number): number {
    const block = (CONTEXT_RATE * 20) / 1000;
    const frames = Math.round(ms / 20);
    for (let i = 0; i < frames; i++) {
      // 与真实渲染一致：一次 process 一个 128 采样的量子，不足的补成整量子
      for (let offset = 0; offset < block; offset += RENDER_QUANTUM) {
        const size = Math.min(RENDER_QUANTUM, block - offset);
        nodeNamed(UPLINK_NAME).processor?.process([[new Float32Array(size).fill(amplitude)]], []);
      }
      audio.context().currentTime += block / CONTEXT_RATE;
    }
    return frames;
  },
  /** 模拟系统结束麦克风轨道 */
  endMicTrack(): void {
    for (const listener of micEndedListeners) listener();
  },
  get micTracksStopped(): number {
    return micTracksStopped;
  }
};

let installed = false;
let ready: Promise<void> = Promise.resolve();

/** 安装浏览器替身并加载真实 worklet 处理器（每个测试文件调用一次） */
export function installCallAudioFakes(): Promise<void> {
  if (installed) return ready;
  installed = true;
  const g = globalThis as Record<string, unknown>;
  // worklet 里的全局：处理器在构造与渲染时读取，整个测试文件期间保持
  g['sampleRate'] = CONTEXT_RATE;
  g['AudioWorkletProcessor'] = class {
    port: ProcessorPort = { onmessage: null, postMessage() {} };
  };
  g['registerProcessor'] = (name: string, ctor: ProcessorCtor) => {
    realProcessors.set(name, ctor);
  };
  g['WebSocket'] = FakeSocket;
  g['AudioContext'] = FakeAudioContext;
  g['AudioWorkletNode'] = FakeWorkletNode;
  Object.defineProperty(g, 'isSecureContext', { value: true, configurable: true });
  const defaultGetUserMedia = async (): Promise<unknown> => {
    const track = {
      stop(): void {
        micTracksStopped += 1;
      },
      addEventListener(type: string, listener: () => void): void {
        if (type === 'ended') micEndedListeners.push(listener);
      }
    };
    return { getTracks: () => [track], getAudioTracks: () => [track] };
  };
  Object.defineProperty(g, 'navigator', {
    configurable: true,
    value: { mediaDevices: { getUserMedia: () => (getUserMediaImpl ? getUserMediaImpl() : defaultGetUserMedia()) } }
  });
  const urlCtor = URL as unknown as Record<string, unknown>;
  urlCtor['createObjectURL'] = (): string => 'blob:fake';
  urlCtor['revokeObjectURL'] = (): void => undefined;
  const base = new URL('../../apps/web/react/src/worklets/', import.meta.url);
  ready = (async () => {
    await import(new URL('uplink-processor.js', base).href);
    await import(new URL('playback-processor.js', base).href);
  })();
  return ready;
}

/** 输出里非零采样的个数（"有没有出声"） */
export function audibleSamples(chunk: Float32Array): number {
  let count = 0;
  for (let i = 0; i < chunk.length; i++) if (chunk[i] !== 0) count += 1;
  return count;
}

/** 一帧 24k PCM16 的字节数（20ms = 480 采样） */
export function pcmFrame(bytes = 960, value = 0x0100): ArrayBuffer {
  return new Uint8Array(bytes).fill(value).buffer;
}

/** 服务端的 ready 帧（Siren 默认参数；handoff_degraded=true 表示没有接入语义判定组件） */
export const SERVER_READY = {
  t: 'ready',
  protocol: 3,
  vad: { confirm_ms: 200, short_burst_ms: 80, unvoiced_after_ms: 300 },
  handoff_degraded: true,
  playback_no_progress_ms: 15000
};

export interface CallLog {
  states: string[];
  /** [回合状态, 原因]；null=回合已收口 */
  inputs: Array<[string | null, string | undefined]>;
  drafts: string[];
  finals: string[];
  replies: string[];
  notices: string[];
  errors: string[];
  levels: number[];
  connected: Array<{ handoffDegraded: boolean; outputBlocked: boolean }>;
}

export function recordEvents(): CallLog {
  const log: CallLog = { states: [], inputs: [], drafts: [], finals: [], replies: [], notices: [], errors: [], levels: [], connected: [] };
  const events: CallClientEvents = {
    onState: (state) => { log.states.push(state); },
    onInputState: (state, reason) => { log.inputs.push([state, reason]); },
    onDraft: (text) => { log.drafts.push(text); },
    onFinal: (text) => { log.finals.push(text); },
    onReply: (text) => { log.replies.push(text); },
    onNotice: (text) => { log.notices.push(text); },
    onError: (message) => { log.errors.push(message); },
    onMicLevel: (rms) => { log.levels.push(rms); },
    onConnected: (info) => { log.connected.push(info); }
  };
  return Object.assign(log, { events });
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setImmediate(resolve));
};

export interface OpenClient {
  client: CallClient;
  socket: FakeSocket;
  log: CallLog & { events: CallClientEvents };
}

/** 建一个客户端（登记在册：hangupAll 会统一挂断） */
export function newClient(events: CallClientEvents): CallClient {
  const client = new CallClient('ws://127.0.0.1:1/ws/call/synthetic', 'test-token', events, { worklets: { uplink: '', playback: '' } });
  clients.push(client);
  return client;
}

/** 每个用例结束后挂断全部客户端（幂等）：出声期间才有的定时器不会把测试进程拖住 */
export async function hangupAll(): Promise<void> {
  for (const client of clients.splice(0)) await client.hangup();
}

/** 建一个已完成握手、媒体已就绪的客户端（真实 worklet 处理器已接上） */
export async function openClient(): Promise<OpenClient> {
  const log = recordEvents();
  const client = newClient(log.events);
  const connecting = client.connect();
  const socket = audio.socket();
  socket.open();
  await connecting;
  socket.json(SERVER_READY);
  await settle();
  return { client, socket, log };
}

export interface SegmentSpec {
  responseId: string;
  segmentId: string;
  attemptId: string;
  /** 20ms 帧数（每帧 480 个 24k 采样 = 960 字节） */
  frames: number;
  /** 第一个帧的序号（默认 0） */
  fromSequence?: number;
  /** PCM16 的填充字节（高低字节相同；默认 0x01 → 采样值 0x0101）。换一个值便于在输出里区分不同片段 */
  value?: number;
  /** 是否随后发 segment_end（默认 true） */
  end?: boolean;
}

/** 服务端下发一段 24k 音频：每个 pcm 头之后紧跟一个二进制帧 */
export function sendSegment(socket: FakeSocket, spec: SegmentSpec): void {
  const from = spec.fromSequence ?? 0;
  const bytes = new Uint8Array(pcmFrame(960, spec.value ?? 0x01));
  for (let i = 0; i < spec.frames; i++) {
    socket.json({ t: 'pcm', response_id: spec.responseId, segment_id: spec.segmentId, sequence: from + i, attempt_id: spec.attemptId, rate: 24000, bytes: 960 });
    socket.deliver(bytes.buffer.slice(0));
  }
  if (spec.end !== false) socket.json({ t: 'segment_end', response_id: spec.responseId, segment_id: spec.segmentId, attempt_id: spec.attemptId, total_samples: 480 * spec.frames });
}

/** 服务端只发一个 pcm 头 + 一帧（用于构造缺包、乱序） */
export function sendPcmFrame(socket: FakeSocket, spec: SegmentSpec, sequence: number): void {
  socket.json({ t: 'pcm', response_id: spec.responseId, segment_id: spec.segmentId, sequence, attempt_id: spec.attemptId, rate: 24000, bytes: 960 });
  socket.deliver(pcmFrame(960, spec.value ?? 0x01));
}

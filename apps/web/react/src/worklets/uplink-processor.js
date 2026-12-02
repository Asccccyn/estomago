// 上行采集处理器（AudioWorklet）：把上下文采样率的麦克风信号线性插值降采样到 16kHz 单声道，
// 每 20ms（320 个 16k 采样）回传一帧，并附上这一帧的 RMS（主线程据此做起声检测）。
//
// 浏览器与 Siren 之间的格式归一化只在这里做一次：主线程拿到的永远是 16k 帧，
// 上行位置（pos）= 已产出的 16k 采样帧数，与 Siren 的采样位置同一单位。
// 静音不在这里处理：主线程决定哪些帧上传，位置照常前进。

const UPLINK_RATE = 16000;
const FRAME_SAMPLES = 320; // 20ms @ 16k

class UplinkProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    // 每产出一个 16k 采样要前进的源采样数（浮点）：48k 上下文是 3，44.1k 是 2.75625
    this.step = sampleRate / UPLINK_RATE;
    // 下一个输出采样相对当前块起点的源位置；跨块时可能落在 [-1, 0)，此时插值要用上一块的末样本
    this.pos = 0;
    this.prev = 0;
    this.frame = new Float32Array(FRAME_SAMPLES);
    this.filled = 0;
    this.muted = false;
    this.mutedSrcSamples = 0;
    // 复审 D19：静音后在音频线程直接停止重采样、RMS 计算与跨线程投递，仅累计音频时钟样本数；
    // 解除静音时回传一次精确缺口长度，从新边界续接。
    this.port.onmessage = (event) => {
      const msg = event && event.data;
      if (msg && msg.type === 'mute') {
        const nextMuted = Boolean(msg.muted);
        if (this.muted && !nextMuted && this.mutedSrcSamples > 0) {
          const skipped = Math.round(this.mutedSrcSamples / this.step);
          this.mutedSrcSamples = 0;
          if (skipped > 0) this.port.postMessage({ type: 'gap', samples: skipped });
        } else if (nextMuted) {
          this.mutedSrcSamples = 0;
        }
        this.muted = nextMuted;
        this.filled = 0;
        this.pos = 0;
        this.prev = 0;
      }
    };
  }

  process(inputs) {
    const src = inputs[0] && inputs[0][0];
    if (this.muted) {
      if (src && src.length > 0) this.mutedSrcSamples += src.length;
      return true;
    }
    if (!src || src.length === 0) return true;
    const len = src.length;
    // 只用本块内已有的样本；需要下一块首样本的位置留到下一块再算（不猜、不补）
    while (this.pos < len) {
      const i = Math.floor(this.pos);
      const frac = this.pos - i;
      if (frac !== 0 && i + 1 >= len) break;
      const a = i < 0 ? this.prev : src[i];
      const b = frac === 0 ? a : src[i + 1];
      this.frame[this.filled++] = frac === 0 ? a : a + (b - a) * frac;
      if (this.filled === FRAME_SAMPLES) this.emit();
      this.pos += this.step;
    }
    this.prev = src[len - 1];
    this.pos -= len;
    return true;
  }

  emit() {
    let energy = 0;
    for (let i = 0; i < FRAME_SAMPLES; i++) energy += this.frame[i] * this.frame[i];
    this.port.postMessage({ samples: this.frame, rms: Math.sqrt(energy / FRAME_SAMPLES) }, [this.frame.buffer]);
    this.frame = new Float32Array(FRAME_SAMPLES);
    this.filled = 0;
  }
}

registerProcessor('estomago-uplink', UplinkProcessor);

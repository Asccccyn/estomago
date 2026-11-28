// 下行播放处理器（AudioWorklet）：页面上唯一的声音输出消费者。
//
// - 所有片段按到达顺序排队，逐个把 PCM 从其采样率线性插值到上下文采样率后输出；
// - 暂停 = 不再从队列取新样本：消费游标冻结在片段内的源采样位置，恢复时从同一位置继续；
//   不靠 suspend 整个 AudioContext（麦克风也在同一个上下文上）；
// - 片段"播完" = 片段已声明结束，且最后一个源采样已经被渲染进音频图。只有渲染进程真正
//   在跑时才会发生——页面被挂起时不会发生，也不会靠墙钟推算；
// - 进度按"已渲染的源采样数"回报，单位 = 片段采样率下的采样帧，与 Siren 的播放游标同一单位；
// - 数据没跟上时输出静音并如实上报断粮，不补静音冒充连续。
//
// 主线程 → 本处理器：
//   {type:'push', id, rate, samples}  追加一段 PCM（Float32，rate 为其采样率）
//   {type:'end', id}                  该片段不再有新字节
//   {type:'drop', id}                 丢弃该片段尚未播出的部分
//   {type:'pause'} / {type:'resume'}  冻结 / 继续消费
//   {type:'snapshot'}                 立即回报当前片段的进度
//   {type:'clear'}                    丢弃全部
// 本处理器 → 主线程：
//   {type:'progress', id, played}     约每 100ms 一次
//   {type:'drained', id, played}      片段真正播完
//   {type:'starved', id, played}      等数据，播放中断粮
//   {type:'dropped', id, played}      片段被丢弃时已播出的位置

const PROGRESS_INTERVAL_SAMPLES = 0.1; // 秒

class PlaybackProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = [];
    this.paused = false;
    this.reportEvery = Math.max(1, Math.round(sampleRate * PROGRESS_INTERVAL_SAMPLES));
    this.sinceReport = 0;
    this.starving = false;
    this.port.onmessage = (event) => this.handle(event.data);
  }

  handle(message) {
    const type = message && message.type;
    if (type === 'push') {
      let segment = this.queue[this.queue.length - 1];
      if (!segment || segment.id !== message.id) {
        segment = { id: message.id, chunks: [], first: 0, base: 0, total: 0, pos: 0, ended: false };
        this.queue.push(segment);
      }
      segment.chunks.push({ data: message.samples, rate: message.rate });
      segment.total += message.samples.length;
      this.starving = false;
      return;
    }
    // 不带 id 的指令（end / snapshot）默认作用于队首片段；drop 必须指明 id
    const segment = typeof message.id === 'number' ? this.find(message.id) : this.queue[0] || null;
    if (type === 'end' && segment) {
      segment.ended = true;
    } else if (type === 'drop') {
      this.remove(message.id);
    } else if (type === 'pause') {
      this.paused = true;
    } else if (type === 'resume') {
      this.paused = false;
    } else if (type === 'clear') {
      this.queue = [];
    } else if (type === 'snapshot' && segment) {
      this.port.postMessage({ type: 'progress', id: segment.id, played: this.playedOf(segment) });
    }
  }

  process(inputs, outputs) {
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const out = output[0];
    out.fill(0);
    if (this.paused) return true;
    let written = 0;
    while (written < out.length) {
      const segment = this.queue[0];
      if (!segment) break;
      const before = written;
      // 把当前片段能渲染的样本尽量填进本量子
      while (written < out.length) {
        const whole = Math.floor(segment.pos);
        const frac = segment.pos - whole;
        if (whole >= segment.total) break; // 已收到的源采样都渲染完了
        const chunk = this.locate(segment, whole);
        const offset = whole - segment.base;
        const a = chunk.data[offset];
        let b = a;
        if (frac !== 0) {
          if (offset + 1 < chunk.data.length) b = chunk.data[offset + 1];
          else if (whole + 1 < segment.total) b = this.peekSample(segment, whole + 1);
          else if (segment.ended) b = a; // 片段最后一个采样之后的尾量
          else break; // 等下一块，不补
        }
        out[written++] = frac === 0 ? a : a + (b - a) * frac;
        segment.pos += chunk.rate / sampleRate;
      }
      this.sinceReport += written - before;
      if (segment.ended && segment.pos >= segment.total) {
        // 最后一个源采样已被渲染进音频图：这个片段真正播完
        this.queue.shift();
        this.port.postMessage({ type: 'drained', id: segment.id, played: segment.total });
        continue; // 同一量子内无缝接下一段
      }
      if (written === before) {
        // 数据没跟上：本量子余下部分保持静音
        if (!this.starving) {
          this.starving = true;
          this.port.postMessage({ type: 'starved', id: segment.id, played: this.playedOf(segment) });
        }
        break;
      }
    }
    for (let channel = 1; channel < output.length; channel++) output[channel].set(out);
    const current = this.queue[0];
    if (current && this.sinceReport >= this.reportEvery) {
      this.sinceReport = 0;
      this.port.postMessage({ type: 'progress', id: current.id, played: this.playedOf(current) });
    }
    return true;
  }

  playedOf(segment) {
    return Math.min(Math.floor(segment.pos), segment.total);
  }

  find(id) {
    return this.queue.find((segment) => segment.id === id) || null;
  }

  remove(id) {
    const index = this.queue.findIndex((segment) => segment.id === id);
    if (index < 0) return;
    const [segment] = this.queue.splice(index, 1);
    this.port.postMessage({ type: 'dropped', id, played: this.playedOf(segment) });
  }

  /** D09：非破坏性前瞻读取样本 k，绝不移动 segment.base / segment.first（防止 44.1/96kHz 回读越界产生 NaN） */
  peekSample(segment, k) {
    let base = segment.base;
    for (let i = segment.first; i < segment.chunks.length; i++) {
      const chunk = segment.chunks[i];
      if (k - base < chunk.data.length) return chunk.data[k - base];
      base += chunk.data.length;
    }
    return 0;
  }

  /** 定位包含源采样 k 的块，并把已经完全消费的块释放掉 */
  locate(segment, k) {
    let chunk = segment.chunks[segment.first];
    while (k - segment.base >= chunk.data.length) {
      segment.base += chunk.data.length;
      segment.first += 1;
      chunk = segment.chunks[segment.first];
      if (segment.first >= 8) {
        segment.chunks.splice(0, segment.first);
        segment.first = 0;
      }
    }
    return chunk;
  }
}

registerProcessor('estomago-playback', PlaybackProcessor);

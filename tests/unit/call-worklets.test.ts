// 语音升级（2026-11-27，协议 v3）：AudioWorklet 处理器的真实逻辑（在 Node 里直接实例化 worklets/ 下的 .js）。
// 上行：上下文采样率 → 16k 的降采样与分帧。
// 下行：唯一输出消费者的排队、换算、暂停游标、真正播完、断粮、丢弃。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONTEXT_RATE, installCallAudioFakes, standaloneProcessor } from '../helpers/call-audio-fakes.ts';

await installCallAudioFakes();

const QUANTUM = 128;
type Proc = ReturnType<typeof standaloneProcessor>['processor'];
type Message = { type: string; id?: number; played?: number; samples?: Float32Array; rms?: number };

/** 让处理器渲染若干量子（上下文 48k，每量子 128 个采样）；返回首声道输出 */
function render(processor: Proc, quanta: number): Float32Array {
  const out: Float32Array[] = [];
  for (let i = 0; i < quanta; i++) {
    const channel = new Float32Array(QUANTUM);
    processor.process([], [[channel]]);
    out.push(channel);
  }
  const joined = new Float32Array(out.length * QUANTUM);
  out.forEach((chunk, index) => joined.set(chunk, index * QUANTUM));
  return joined;
}

function count(chunk: Float32Array, value: number): number {
  let total = 0;
  for (let i = 0; i < chunk.length; i++) if (chunk[i] === value) total += 1;
  return total;
}

/** 一段可区分位置的信号：第 i 个源采样 = (i % 97) / 97 */
function ramp(length: number): Float32Array {
  const samples = new Float32Array(length);
  for (let i = 0; i < length; i++) samples[i] = (i % 97) / 97;
  return samples;
}

// ---------------------------------------------------------------------------
// 上行
// ---------------------------------------------------------------------------

test('上行处理器：48k 上下文降采样到 16k，每 20ms 回传一帧，帧数与 RMS 正确', () => {
  const { processor, toMain } = standaloneProcessor('estomago-uplink');
  // 200ms：48k 下 9600 个采样，应得 10 帧；按 128 一块喂（与真实渲染一致）
  const total = (CONTEXT_RATE * 200) / 1000;
  for (let offset = 0; offset < total; offset += QUANTUM) {
    const size = Math.min(QUANTUM, total - offset);
    processor.process([[new Float32Array(size).fill(0.5)]], []);
  }
  const frames = toMain as Message[];
  assert.equal(frames.length, 200 / 20);
  for (const frame of frames) {
    assert.equal(frame.samples!.length, 320);
    assert.ok(Math.abs(frame.rms! - 0.5) < 1e-6);
    assert.equal(count(frame.samples!, 0.5), 320);
  }
});

test('上行处理器：整数倍降采样不丢采样也不重采样——第 k 个输出就是第 3k 个源采样', () => {
  const { processor, toMain } = standaloneProcessor('estomago-uplink');
  let offset = 0;
  for (let block = 0; block < 30; block++) {
    // 30 块 = 3840 源采样 = 1280 个 16k 采样 = 整 4 帧
    const samples = new Float32Array(QUANTUM);
    for (let i = 0; i < QUANTUM; i++) samples[i] = ((offset + i) % 251) / 251;
    offset += QUANTUM;
    processor.process([[samples]], []);
  }
  const frames = toMain as Message[];
  assert.equal(frames.length, 4);
  for (let f = 0; f < 4; f++) {
    for (let k = 0; k < 320; k++) {
      const source = 3 * (f * 320 + k);
      assert.equal(frames[f]!.samples![k], Math.fround((source % 251) / 251)); // 输入经 Float32 取整，处理器原样拷贝
    }
  }
});

test('上行处理器：非整数倍（44.1k）降采样，产出帧数与时长吻合', () => {
  const g = globalThis as Record<string, unknown>;
  const previous = g['sampleRate'];
  g['sampleRate'] = 44100;
  let unit!: ReturnType<typeof standaloneProcessor>;
  try {
    unit = standaloneProcessor('estomago-uplink');
  } finally {
    g['sampleRate'] = previous;
  }
  // 1 秒 = 44100 源采样，应得 50 帧（上下取整只差在最后不足一帧的尾量）
  for (let offset = 0; offset < 44100; offset += QUANTUM) {
    const size = Math.min(QUANTUM, 44100 - offset);
    unit.processor.process([[new Float32Array(size).fill(0.25)]], []);
  }
  const frames = unit.toMain as Message[];
  assert.ok(frames.length === 50 || frames.length === 49, `frames=${frames.length}`);
  assert.equal(frames[0]!.samples![0], 0.25);
});

// ---------------------------------------------------------------------------
// 下行
// ---------------------------------------------------------------------------

test('播放处理器：24k→48k 每个 PCM 采样出两个输出；没声明结束时停在最后一个采样之前并如实报断粮', () => {
  const { processor, toMain, send } = standaloneProcessor('estomago-playback');
  send({ type: 'push', id: 1, rate: 24000, samples: new Float32Array(480).fill(0.25) }); // 20ms
  const out = render(processor, 16); // 2048 个输出，远多于 20ms 的 960 个
  // 480 个源采样：位置 0, 0.5, …, 479.0 共 959 个输出；最后一个采样的尾量要等"结束"声明
  assert.equal(count(out, 0.25), 959);
  assert.deepEqual(toMain.filter((m) => (m as Message).type === 'starved'), [{ type: 'starved', id: 1, played: 479 }]);
  assert.equal(toMain.some((m) => (m as Message).type === 'drained'), false); // 没有伪"播完"
  send({ type: 'end', id: 1 });
  const tail = render(processor, 2);
  assert.equal(count(tail, 0.25), 1);
  assert.deepEqual(toMain.filter((m) => (m as Message).type === 'drained'), [{ type: 'drained', id: 1, played: 480 }]);
});

test('播放处理器：暂停只冻结消费游标——暂停期间不出声不推进；恢复后接着播，拼接结果与从未暂停完全一致', () => {
  // 非周期的连续信号：位置错一个采样都会体现出来
  const signal = new Float32Array(1920);
  for (let i = 0; i < signal.length; i++) signal[i] = Math.sin(i * 0.07) * 0.5;
  const chunks = [signal.subarray(0, 480), signal.subarray(480, 960), signal.subarray(960, 1440), signal.subarray(1440, 1920)];
  const play = (pauseAfter: number): { out: Float32Array; duringPause: Message[] } => {
    const unit = standaloneProcessor('estomago-playback');
    chunks.forEach((samples) => unit.send({ type: 'push', id: 7, rate: 24000, samples: samples.slice() }));
    unit.send({ type: 'end', id: 7 });
    const total = 60; // 1920 源采样 → 3840 输出 = 60 量子
    if (pauseAfter < 0) return { out: render(unit.processor, total), duringPause: [] };
    const before = render(unit.processor, pauseAfter);
    unit.send({ type: 'pause' });
    unit.toMain.length = 0;
    const pausedOut = render(unit.processor, 5);
    const duringPause = [...unit.toMain] as Message[];
    assert.equal(count(pausedOut, 0), pausedOut.length, '暂停期间必须完全静音');
    unit.send({ type: 'resume' });
    const after = render(unit.processor, total - pauseAfter - 0);
    const joined = new Float32Array(before.length + after.length);
    joined.set(before, 0);
    joined.set(after, before.length);
    return { out: joined, duringPause };
  };
  const reference = play(-1).out;
  const paused = play(3);
  assert.deepEqual(Array.from(paused.out), Array.from(reference));
  // 暂停期间不推进：没有任何进度或播完回报（"播完"不会在暂停时被推算出来）
  assert.deepEqual(paused.duringPause, []);
});

test('播放处理器：暂停时的游标快照；恢复后下一条进度从同一位置继续', () => {
  const unit = standaloneProcessor('estomago-playback');
  unit.send({ type: 'push', id: 1, rate: 24000, samples: ramp(4800) });
  render(unit.processor, 10); // 1280 输出 = 640 源采样
  unit.send({ type: 'pause' });
  unit.send({ type: 'snapshot' });
  const snapshot = (unit.toMain as Message[]).find((m) => m.type === 'progress');
  assert.equal(snapshot!.played, 640);
  unit.toMain.length = 0;
  unit.send({ type: 'resume' });
  unit.send({ type: 'snapshot' });
  assert.equal(((unit.toMain as Message[]).find((m) => m.type === 'progress'))!.played, 640);
});

test('播放处理器：多段按到达顺序无缝接续；丢弃正在播的段后从下一段的开头出声，被丢的段不报播完', () => {
  const unit = standaloneProcessor('estomago-playback');
  unit.send({ type: 'push', id: 1, rate: 24000, samples: new Float32Array(480).fill(0.25) });
  unit.send({ type: 'end', id: 1 });
  unit.send({ type: 'push', id: 2, rate: 24000, samples: new Float32Array(480).fill(0.75) });
  unit.send({ type: 'end', id: 2 });
  const first = render(unit.processor, 8); // 1024 输出：第 1 段的 960 个 + 第 2 段的开头 64 个
  assert.equal(count(first, 0.25), 960);
  assert.equal(count(first, 0.75), 64); // 同一量子内无缝接下一段
  // 另一段进行到一半时丢弃
  const another = standaloneProcessor('estomago-playback');
  another.send({ type: 'push', id: 1, rate: 24000, samples: new Float32Array(4800).fill(0.25) });
  another.send({ type: 'end', id: 1 });
  another.send({ type: 'push', id: 2, rate: 24000, samples: new Float32Array(480).fill(0.75) });
  another.send({ type: 'end', id: 2 });
  render(another.processor, 4);
  another.send({ type: 'drop', id: 1 });
  assert.deepEqual(another.toMain.filter((m) => (m as Message).type === 'dropped'), [{ type: 'dropped', id: 1, played: 256 }]);
  const rest = render(another.processor, 8);
  assert.equal(count(rest, 0.25), 0);
  assert.equal(count(rest, 0.75), 960);
  assert.equal((another.toMain as Message[]).some((m) => m.type === 'drained' && m.id === 1), false);
});

test('播放处理器：断粮后数据到达，从断点继续并再次上报；进度约每 100ms 回报一次且单调', () => {
  const unit = standaloneProcessor('estomago-playback');
  unit.send({ type: 'push', id: 1, rate: 24000, samples: ramp(480) });
  render(unit.processor, 16);
  assert.deepEqual(unit.toMain.filter((m) => (m as Message).type === 'starved').length, 1);
  unit.send({ type: 'push', id: 1, rate: 24000, samples: ramp(4800) });
  unit.send({ type: 'end', id: 1 });
  render(unit.processor, 100); // 共 5280 源采样 → 10560 输出 = 82.5 量子，足够播完
  const progress = (unit.toMain as Message[]).filter((m) => m.type === 'progress').map((m) => m.played!);
  assert.ok(progress.length >= 2, `progress reports=${progress.length}`); // 每约 100ms（4800 输出）一次
  for (let i = 1; i < progress.length; i++) assert.ok(progress[i]! >= progress[i - 1]!);
  assert.equal((unit.toMain as Message[]).some((m) => m.type === 'drained' && m.played === 5280), true);
});

test('复审 D09：播放处理器 24kHz 跨块插值在 44.1kHz / 48kHz / 96kHz 下零非有限采样（NaN/Infinity）', () => {
  const savedRate = (globalThis as unknown as { sampleRate: number }).sampleRate;
  try {
    for (const outRate of [44100, 48000, 96000]) {
      (globalThis as unknown as { sampleRate: number }).sampleRate = outRate;
      const unit = standaloneProcessor('estomago-playback');
      for (let i = 0; i < 12; i++) {
        unit.send({ type: 'push', id: 1, rate: 24000, samples: new Float32Array(480).fill(0.5) });
      }
      unit.send({ type: 'end', id: 1 });
      const totalQuanta = Math.ceil((12 * 480 * (outRate / 24000)) / QUANTUM) + 4;
      const rendered = render(unit.processor, totalQuanta);
      let nonFinite = 0;
      for (let i = 0; i < rendered.length; i++) {
        if (!Number.isFinite(rendered[i]!)) nonFinite += 1;
      }
      assert.equal(nonFinite, 0, `rate=${outRate} produced ${nonFinite} non-finite samples`);
      assert.equal((unit.toMain as Message[]).some((m) => m.type === 'drained' && m.id === 1), true);
    }
  } finally {
    (globalThis as unknown as { sampleRate: number }).sampleRate = savedRate;
  }
});

test('复审 D19：上行处理器静音后停止重采样与跨线程投递，解除静音再恢复', () => {
  const { processor, toMain, send } = standaloneProcessor('estomago-uplink');
  send({ type: 'mute', muted: true });
  for (let i = 0; i < 40; i++) {
    processor.process([[new Float32Array(QUANTUM).fill(0.5)]], []);
  }
  assert.equal(toMain.length, 0);
  send({ type: 'mute', muted: false });
  for (let i = 0; i < 15; i++) {
    processor.process([[new Float32Array(QUANTUM).fill(0.5)]], []);
  }
  assert.ok(toMain.length > 0);
});

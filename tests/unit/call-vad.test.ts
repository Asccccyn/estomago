// 语音升级（2026-11-27，协议 v3）：起声检测只判定声学事实，不做任何"何时发送"的计时。
// 覆盖：确认窗与起声位置、短促有声、回合内的有声/无声转换、收口后的重新起声。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OnsetDetector, type VadEvent } from '../../apps/web/react/src/call-vad.ts';

// Siren 默认参数；帧长 20ms = 320 个 16k 采样
const PARAMS = { confirmMs: 200, shortBurstMs: 80, unvoicedAfterMs: 300, threshold: 0.012 };
const FRAME = 320;
const QUIET = 0.001;
const LOUD = 0.2;

/** 按帧驱动一个检测器；采样位置跨调用连续（与真实上行流一致） */
class Feeder {
  private pos = 0;
  private readonly detector: OnsetDetector;
  constructor(detector: OnsetDetector) {
    this.detector = detector;
  }
  private feed(rms: number, frames: number): VadEvent[] {
    const events: VadEvent[] = [];
    for (let i = 0; i < frames; i++) {
      events.push(...this.detector.push(rms, this.pos, FRAME));
      this.pos += FRAME;
    }
    return events;
  }
  /** 有声若干帧（20ms 一帧），返回这一段里产生的事件 */
  speech(frames: number): VadEvent[] {
    return this.feed(LOUD, frames);
  }
  silence(frames: number): VadEvent[] {
    return this.feed(QUIET, frames);
  }
  /** 单帧，指定电平（用于拼出不足一帧粒度以外的组合） */
  level(rms: number): VadEvent[] {
    return this.feed(rms, 1);
  }
  get position(): number {
    return this.pos;
  }
}

test('静音与很轻的杂音不起声；连续有声达到确认窗才起声，起点是第一帧有声的位置', () => {
  const f = new Feeder(new OnsetDetector(PARAMS, 16000));
  assert.deepEqual([...f.silence(10), ...f.speech(0)], []);
  // 很轻的信号（低于阈值）5 帧
  for (let i = 0; i < 5; i++) assert.deepEqual(f.level(0.005), []);
  // 从第 16 帧（位置 15*320）开始有声，满 200ms 确认
  assert.deepEqual(f.speech(10), [{ type: 'onset', pos: 15 * FRAME }]);
  // 回合已开：持续有声不再产生事件
  assert.deepEqual(f.speech(20), []);
});

test('不足确认窗但达到短促阈值的"嗯/好/对"：有声结束时也起声；更短的不算', () => {
  const tooShort = new Feeder(new OnsetDetector(PARAMS, 16000));
  tooShort.silence(3);
  assert.deepEqual([...tooShort.speech(2), ...tooShort.silence(5)], []); // 40ms < 80ms
  const burst = new Feeder(new OnsetDetector(PARAMS, 16000));
  burst.silence(3);
  assert.deepEqual(burst.speech(4), []); // 80ms 有声，还没撑到 200ms 确认窗
  assert.deepEqual(burst.silence(5), [{ type: 'onset', pos: 3 * FRAME }]); // 结束时起声，起点是第一帧有声
});

test('回合内：无声达到阈值只上报一次，位置是无声的起点；之后重新有声上报续说；再无声再上报', () => {
  const f = new Feeder(new OnsetDetector(PARAMS, 16000));
  f.speech(10); // 起声于 0；第 10 帧起无声
  assert.deepEqual(f.silence(14), []); // 280ms：还没到 300ms
  assert.deepEqual(f.silence(1), [{ type: 'unvoiced', pos: 10 * FRAME }]);
  assert.deepEqual(f.silence(20), []); // 持续无声不重复上报
  // 第 45 帧重新有声（续说同一条输入）
  assert.deepEqual(f.speech(3), [{ type: 'voiced', pos: 45 * FRAME }]);
  assert.deepEqual(f.silence(16), [{ type: 'unvoiced', pos: 48 * FRAME }]);
});

test('收口后 reset：允许下一次起声开新回合；她若还在说，新回合从收口位置算起并重新过确认窗', () => {
  const detector = new OnsetDetector(PARAMS, 16000);
  const f = new Feeder(detector);
  f.speech(10);
  const posAtClose = f.position;
  detector.reset(posAtClose);
  assert.equal(detector.isOpen, false);
  // 她接着说：满 200ms 确认窗后以收口位置为起点开新回合（不回头认领上一回合的音频）
  assert.deepEqual(f.speech(12), [{ type: 'onset', pos: posAtClose }]);
});

test('说话时静音再解除：保留回合并只上报一次真正的新起声', () => {
  const detector = new OnsetDetector(PARAMS, 16000);
  const f = new Feeder(detector);
  f.speech(12);
  detector.clearPending();
  assert.equal(detector.isOpen, true);
  const resumeAt = f.position;
  assert.deepEqual(f.speech(10), [{ type: 'voiced', pos: resumeAt }]);
  assert.deepEqual(f.speech(10), []);
});

test('交棒前的长思考停顿：无声再久也只是"继续等"，不产生任何发送类事件，回合保持打开', () => {
  const detector = new OnsetDetector(PARAMS, 16000);
  const f = new Feeder(detector);
  f.speech(10);
  assert.deepEqual(f.silence(15), [{ type: 'unvoiced', pos: 10 * FRAME }]);
  // 之后 8 秒 = 400 帧的停顿：什么都没有
  assert.deepEqual(f.silence(400), []);
  assert.equal(detector.isOpen, true);
});

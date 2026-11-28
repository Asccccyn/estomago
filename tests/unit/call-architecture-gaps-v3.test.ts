// estómago 前端 v3 架构审计补丁回归测试（覆盖 P0-2/3/4 与 P1-1/2/3/5）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseServerFrame } from '../../apps/web/react/src/call-protocol.ts';
import { OnsetDetector } from '../../apps/web/react/src/call-vad.ts';
import { AudioOccupancy } from '../../apps/web/react/src/audio-occupancy.ts';
import {
  audio,
  audibleSamples,
  hangupAll,
  installCallAudioFakes,
  newClient,
  openClient,
  recordEvents,
  sendPcmFrame,
  sendSegment
} from '../helpers/call-audio-fakes.ts';

await installCallAudioFakes();

test.beforeEach(() => audio.reset());
test.afterEach(() => hangupAll());

test('P0-2：播放队列短暂为空时她起声，随后到达的回复 PCM 必须保持暂停直到交棒/作废', async (t) => {
  const { client, socket } = await openClient();
  t.after(() => client.hangup());

  // 队列为空时她开始说话（超过 200ms 确认窗）
  audio.mic(240, 0.2);
  assert.equal(socket.texts('input_start').length, 1);
  const inputId = (socket.texts('input_start')[0] as { input_id: string }).input_id;
  // 她说话/思考期间，旧回复的 PCM 到达
  sendSegment(socket, { responseId: 'r_late', segmentId: 'r_late:1', attemptId: 'att1', frames: 2 });
  // 推进播放量子：因为 pausedForUser=true，必须不出声、不报 drained
  assert.equal(audibleSamples(audio.renderQuanta(30)), 0);
  assert.equal(socket.texts('playback_drained').length, 0);

  // 回合交棒后恢复播放并正常 drained
  socket.json({ t: 'input_committed', input_id: inputId, turn_id: 't1', text: '嗯', action: 'resume' });
  assert.ok(audibleSamples(audio.renderQuanta(40)) > 0);
  assert.equal(socket.texts('playback_drained').length, 1);
});

test('P0-3：segment_end 的 completeness=truncated 与尾部丢包均如实报 playback_failed，绝不冒充 drained', async (t) => {
  const { client, socket } = await openClient();
  t.after(() => client.hangup());

  // 1) completeness='truncated'
  const truncSpec = { responseId: 'r1', segmentId: 'r1:1', attemptId: 'att_trunc', frames: 2 };
  sendPcmFrame(socket, truncSpec, 0);
  sendPcmFrame(socket, truncSpec, 1);
  socket.json({ t: 'segment_end', response_id: 'r1', segment_id: 'r1:1', attempt_id: 'att_trunc', total_samples: 960, completeness: 'truncated' });

  // 2) 尾部丢包：只到了 2 帧（960 samples），但 segment_end 宣告 total_samples=1920
  const lossSpec = { responseId: 'r1', segmentId: 'r1:2', attemptId: 'att_loss', frames: 2 };
  sendPcmFrame(socket, lossSpec, 0);
  sendPcmFrame(socket, lossSpec, 1);
  socket.json({ t: 'segment_end', response_id: 'r1', segment_id: 'r1:2', attempt_id: 'att_loss', total_samples: 1920, completeness: 'complete' });

  audio.renderQuanta(80);
  assert.equal(socket.texts('playback_drained').length, 0);
  const failed = socket.texts('playback_failed') as Array<{ segment_id: string; code: string }>;
  assert.deepEqual(failed.map((f) => [f.segment_id, f.code]), [
    ['r1:1', 'tts_truncated'],
    ['r1:2', 'truncated_stream']
  ]);
});

test('P0-4 & P1-3：替换 attempt 立即丢弃旧 attempt 只播新 attempt；墓碑阻断缺包/舍弃后的残帧复活与刷屏', async (t) => {
  const { client, socket } = await openClient();
  t.after(() => client.hangup());

  // 旧 attempt 发了一帧（未结束），随即被同 segment 的新 attempt 替换
  const oldSpec = { responseId: 'r1', segmentId: 'r1:1', attemptId: 'att_old', frames: 1, value: 0x01 };
  sendPcmFrame(socket, oldSpec, 0);
  sendSegment(socket, { responseId: 'r1', segmentId: 'r1:1', attemptId: 'att_new', frames: 2, value: 0x03 });
  // 迟到的旧 attempt 帧必须被墓碑静默忽略
  sendPcmFrame(socket, oldSpec, 1);
  const out = audio.renderQuanta(60);
  // 渲染出的有效样本里绝不包含旧 attempt 的幅度（0x0101 / 32768）
  const oldAmp = 0x0101 / 32768;
  assert.equal(out.some((sample) => sample === oldAmp), false);

  const failed = socket.texts('playback_failed') as Array<{ attempt_id: string; code: string }>;
  assert.equal(failed.filter((f) => f.attempt_id === 'att_old' && f.code === 'superseded_attempt').length, 1);
  const drained = socket.texts('playback_drained') as Array<{ attempt_id: string; played_samples: number }>;
  assert.deepEqual(drained.map((d) => [d.attempt_id, d.played_samples]), [['att_new', 960]]);

  // 缺第 0 帧：后续 1..3 帧只报一次 sequence_gap，不刷屏
  const gapSpec = { responseId: 'r2', segmentId: 'r2:1', attemptId: 'att_gap', frames: 3 };
  for (const seq of [1, 2, 3]) {
    sendPcmFrame(socket, gapSpec, seq);
  }
  const gapReports = (socket.texts('playback_failed') as Array<{ segment_id: string; code: string }>).filter((f) => f.segment_id === 'r2:1');
  assert.equal(gapReports.length, 1);
  assert.equal(gapReports[0]!.code, 'sequence_gap');
});

test('P1-1 & P1-2：AudioContext.resume 挂起不卡死 media_ready(blocked)；output_end(partial_failed) 上报提示', async (t) => {
  // 临时覆盖 AudioContext.prototype.resume 模拟非手势上下文里挂起
  const proto = (globalThis as unknown as { AudioContext: { prototype: { resume: () => Promise<void> } } }).AudioContext.prototype;
  const origResume = proto.resume;
  proto.resume = function () {
    (this as unknown as { state: string }).state = 'suspended';
    return new Promise<void>(() => { /* 模拟挂起 */ });
  };
  t.after(() => { proto.resume = origResume; });

  const log = recordEvents();
  const client = newClient(log.events);
  t.after(() => client.hangup());
  const connectPromise = client.connect();
  const socket = audio.socket();
  socket.open();
  await connectPromise;
  socket.json({
    t: 'ready',
    protocol: 3,
    vad: { confirm_ms: 200, short_burst_ms: 80, unvoiced_after_ms: 300 },
    handoff_degraded: true,
    playback_no_progress_ms: 15000
  });
  // 即使 resume 挂起，250ms 限时后也必须完成 media_ready(output:'blocked')
  const deadline = Date.now() + 1500;
  while (socket.texts('media_ready').length === 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(socket.texts('media_ready').length, 1);
  assert.equal((socket.texts('media_ready')[0] as { output: string }).output, 'blocked');
  assert.equal(client.view.outputBlocked, true);

  // output_end(partial_failed) 经协议解析并在 UI 给出诚实提示
  const parsed = parseServerFrame({ t: 'output_end', response_id: 'r1', state: 'partial_failed', unplayed_segments: 1 });
  assert.deepEqual(parsed, { t: 'output_end', responseId: 'r1', state: 'partial_failed', unplayedSegments: 1 });
  socket.json({ t: 'output_end', response_id: 'r1', state: 'partial_failed', unplayed_segments: 1 });
  assert.equal(log.notices.some((n) => n.includes('一部分没能播出来')), true);
});

test('P1-5：静音打断确认窗时清空候选起声，解除静音后绝不带出静音前的 onset_pos', () => {
  const vad = new OnsetDetector({ confirmMs: 100, shortBurstMs: 80, unvoicedAfterMs: 200, threshold: 0.05 }, 16000);
  // 静音前 60ms 有声（尚未跨过 100ms 确认窗）
  assert.deepEqual(vad.push(0.2, 0, 960), []);
  // 静音：清空未确认候选
  vad.clearPending();
  // 静音 2 秒后解除静音（pos=32000），再说 100ms
  const ev = vad.push(0.2, 32000, 1600);
  assert.deepEqual(ev, [{ type: 'onset', pos: 32000 }]);
});

test('复审 D02/D10：server_floor_control 下原始电平不提前暂停，仅收到 floor:pause 才暂停；正常播放如实上报 playing/idle', async (t) => {
  const log = recordEvents();
  const client = newClient(log.events);
  t.after(() => client.hangup());
  const connectPromise = client.connect();
  const socket = audio.socket();
  socket.open();
  await connectPromise;
  socket.json({
    t: 'ready',
    protocol: 3,
    capabilities: { server_handoff: true, segment_playback: true, server_floor_control: true },
    vad: { confirm_ms: 80, short_burst_ms: 40, unvoiced_after_ms: 120 },
    handoff_degraded: true,
    playback_no_progress_ms: 15000
  });
  await new Promise((r) => setTimeout(r, 30));
  // 送入一段正常下行 PCM，客户端必须上报 playback(state='playing')
  const pcm = new Uint8Array(960);
  socket.json({ t: 'pcm', response_id: 'r1', segment_id: 'r1:1', sequence: 0, attempt_id: 'a1', rate: 24000, bytes: pcm.byteLength });
  socket.deliver(pcm.buffer);
  socket.json({ t: 'segment_end', response_id: 'r1', segment_id: 'r1:1', attempt_id: 'a1', total_samples: 480, completeness: 'complete' });
  assert.equal(socket.texts('playback').some((p) => (p as { state: string }).state === 'playing'), true);

  // 原始 RMS 触发 onset（只发候选 input_start，不提前暂停播放）
  audio.mic(120, 0.2);
  assert.equal(socket.texts('input_start').length, 1);
  assert.equal(socket.texts('playback').some((p) => (p as { state: string }).state === 'paused'), false);
  const inputId = (socket.texts('input_start')[0] as { input_id: string }).input_id;

  // 服务端授予 floor:pause 后才正式暂停播放
  socket.json({ t: 'floor', action: 'pause', input_id: inputId });
  assert.equal(socket.texts('playback').some((p) => (p as { state: string }).state === 'paused'), true);
});

test('复审 D19：addWorkletModule 挂起期间挂断立即释放已授权麦克风轨道，不留活跃采集轨', async (t) => {
  const proto = (globalThis as unknown as { AudioContext: { prototype: { audioWorklet: unknown } } }).AudioContext.prototype;
  let releaseAddModule!: () => void;
  let uplinkAddEntered!: () => void;
  const uplinkAddReady = new Promise<void>((r) => { uplinkAddEntered = r; });
  let addCount = 0;
  const origCtor = globalThis.AudioContext;
  class SlowUplinkAudioContext extends origCtor {
    override readonly audioWorklet = {
      addModule: async (): Promise<void> => {
        addCount += 1;
        if (addCount === 2) {
          uplinkAddEntered();
          await new Promise<void>((resolve) => { releaseAddModule = resolve; });
        }
      }
    };
  }
  void proto;
  (globalThis as unknown as { AudioContext: typeof origCtor }).AudioContext = SlowUplinkAudioContext;
  t.after(() => { (globalThis as unknown as { AudioContext: typeof origCtor }).AudioContext = origCtor; });

  const log = recordEvents();
  const client = newClient(log.events);
  const connectPromise = client.connect();
  const socket = audio.socket();
  socket.open();
  await connectPromise;
  socket.json({
    t: 'ready',
    protocol: 3,
    vad: { confirm_ms: 80, short_burst_ms: 40, unvoiced_after_ms: 120 },
    handoff_degraded: true,
    playback_no_progress_ms: 15000
  });
  await uplinkAddReady;
  // getUserMedia 已返回、CallCapture.attach 正在 await addWorkletModule 时用户点击挂断
  await client.hangup();
  assert.equal(audio.micTracksStopped, 1, 'addWorkletModule 挂起期间挂断必须立即释放已授权麦克风轨道');
  releaseAddModule();
  await new Promise((r) => setTimeout(r, 20));
});

test('复审 D13：AudioOccupancy 统一通话与语音条占用，通话中拒绝并发起播、挂断后恢复', () => {
  const occ = new AudioOccupancy();
  let pausedA = 0;
  let pausedB = 0;
  const fakeA = { paused: false, pause() { pausedA += 1; this.paused = true; } } as unknown as HTMLAudioElement;
  const fakeB = { paused: false, pause() { pausedB += 1; this.paused = true; } } as unknown as HTMLAudioElement;
  assert.deepEqual(occ.acquire(fakeA), { ok: true });
  assert.deepEqual(occ.acquire(fakeB), { ok: true });
  assert.equal(pausedA, 1);
  // 进入通话：立即暂停当前语音条，并拒绝通话期间新起播
  occ.setCallActive(true);
  assert.equal(pausedB, 1);
  assert.deepEqual(occ.acquire(fakeA), { ok: false, reason: 'call_active' });
  // 挂断后恢复可播
  occ.setCallActive(false);
  assert.deepEqual(occ.acquire(fakeA), { ok: true });
});

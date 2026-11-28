// estómago 前端 v3 架构审计补丁回归测试（覆盖 P0-2/3/4 与 P1-1/2/3/5）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseServerFrame } from '../../apps/web/react/src/call-protocol.ts';
import { OnsetDetector } from '../../apps/web/react/src/call-vad.ts';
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

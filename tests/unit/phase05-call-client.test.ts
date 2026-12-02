// 语音升级（2026-11-27，协议 v3）：正式通话面板的 CallClient 全链路。
// 真实 CallClient + 真实 AudioWorklet 处理器，只替换浏览器边界（WS / AudioContext / 麦克风）。
// 按执行稿的时序验证：她起声只暂停播放；思考期间不抢播；交棒后旧尾句从原游标续播、
// 新回复排在其后；真正播完才回执；缺包不补静音；明确舍弃；静音；挂断是硬终结。
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CONTEXT_RATE,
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

/** 每毫秒的上下文输出采样数 */
const PER_MS = CONTEXT_RATE / 1000;
/** 默认 PCM 帧的幅度（0x0101 / 32768） */
const LEVEL = 0x0101 / 32768;
/** 换一个幅度，便于在输出里区分不同片段 */
const OTHER = 0x0303 / 32768;

test.beforeEach(() => audio.reset());
test.afterEach(() => hangupAll());

function countAt(chunk: Float32Array, value: number): number {
  let total = 0;
  for (let i = 0; i < chunk.length; i++) if (chunk[i] === value) total += 1;
  return total;
}

test('握手：protocol 3 + 持续采集/游标回执能力；媒体就绪后才发 capture started 与 media_ready；无声期间也持续上传', async (t) => {
  const { client, socket, log } = await openClient();
  t.after(() => client.hangup());
  assert.deepEqual(socket.texts('ready')[0], { t: 'ready', protocol: 3, capabilities: { continuous_capture: true, playback_cursor: true } });
  const captureId = socket.texts('capture')[0]!['capture_id'];
  assert.equal(typeof captureId, 'string');
  assert.deepEqual(socket.texts('capture'), [{ t: 'capture', event: 'started', capture_id: captureId }]);
  assert.deepEqual(socket.texts('media_ready'), [{ t: 'media_ready', capture_id: captureId, output: 'ready' }]);
  assert.deepEqual(log.connected, [{ handoffDegraded: true, outputBlocked: false }]);
  assert.equal(log.states.at(-1), 'listening');
  // 静音 200ms = 10 帧（16k 每帧 320 采样 = 640 字节）：全部上传，没有起声
  audio.mic(200, 0);
  assert.equal(socket.binaries().length, 10);
  assert.ok(socket.binaries().every((frame) => frame.length === 640 && frame.every((sample) => sample === 0)));
  assert.equal(socket.texts('input_start').length, 0);
});

test('她起声：确认后发 input_start（起点 = 第一帧有声的位置），本地立即暂停播放；她停下思考期间不恢复', async (t) => {
  const { client, socket, log } = await openClient();
  t.after(() => client.hangup());
  sendSegment(socket, { responseId: 'r1', segmentId: 'r1:1', attemptId: 'att1', frames: 100 }); // 2 秒
  assert.equal(audibleSamples(audio.renderQuanta(112)), 112 * 128); // char正在说话（112 个量子 ≈ 299ms）
  audio.mic(300, 0); // 先 300ms 静音：15 帧，位置 4800
  const uploadedBefore = socket.binaries().length;
  audio.mic(250, 0.2);
  const starts = socket.texts('input_start');
  assert.equal(starts.length, 1); // 起声确认一次只开一个回合
  assert.equal(starts[0]!['onset_pos'], 15 * 320);
  // 有声期间的音频照样全部上传：先上传、再检测，音头不会在确认窗里丢掉
  assert.equal(socket.binaries().length, uploadedBefore + 13);
  // 本地立即暂停：之后渲染全是静音（消费游标冻结，缓冲保留）
  assert.equal(audibleSamples(audio.renderMs(500)), 0);
  const paused = socket.texts('playback').at(-1)!;
  assert.equal(paused['state'], 'paused');
  assert.equal(paused['reason'], 'user_speaking');
  assert.equal(typeof paused['pos'], 'number');
  const inputId = String(starts[0]!['input_id']);
  socket.json({ t: 'input_opened', input_id: inputId });
  socket.json({ t: 'draft', input_id: inputId, revision: 1, text: '今天' });
  socket.json({ t: 'input_state', input_id: inputId, state: 'thinking_wait' });
  audio.mic(1000, 0); // 她停了一秒
  assert.equal(audibleSamples(audio.renderMs(500)), 0); // 旧尾句不抢播
  assert.equal(socket.texts('input_start').length, 1);
  assert.deepEqual(log.drafts.at(-1), '今天');
  assert.deepEqual(log.inputs.at(-1), ['thinking_wait', undefined]);
  // 回合内续说：只上报有声转换，不再开新回合
  audio.mic(220, 0.2);
  assert.equal(socket.texts('input_start').length, 1);
  // 15 + 13 + 50 = 第 78 帧重新有声
  assert.deepEqual(socket.texts('voice').at(-1), { t: 'voice', input_id: inputId, voiced: true, pos: 78 * 320 });
});

test('她交棒：旧回复从暂停位置续播（不重播已听部分、不跳过），新回复的音频排在旧内容之后', async (t) => {
  const { client, socket, log } = await openClient();
  t.after(() => client.hangup());
  sendSegment(socket, { responseId: 'r1', segmentId: 'r1:1', attemptId: 'att1', frames: 100 }); // 2 秒
  const heard = audibleSamples(audio.renderMs(300)); // 听了约 300ms（按 128 采样的量子取整）
  audio.mic(220, 0.2); // 她起声 → 暂停在当前位置
  const inputId = String(socket.texts('input_start')[0]!['input_id']);
  assert.equal(audibleSamples(audio.renderMs(500)), 0);
  // 交棒前后服务端送来新回复（还没轮到它）
  sendSegment(socket, { responseId: 'r2', segmentId: 'r2:1', attemptId: 'att2', frames: 25, value: 0x03 }); // 0.5 秒
  socket.json({ t: 'input_state', input_id: inputId, state: 'finalizing' });
  socket.json({ t: 'input_committed', input_id: inputId, turn_id: 'turn-1', text: '今天天气怎么样', action: 'resume' });
  assert.deepEqual(log.finals, ['今天天气怎么样']);
  assert.deepEqual(log.inputs.at(-1), [null, undefined]);
  assert.equal(socket.texts('playback').at(-1)!['state'], 'playing');
  const out = audio.renderMs(2300);
  // 旧回复剩下的部分在前（不多播也不少播一个采样），新回复的 500ms 在后
  assert.equal(countAt(out, LEVEL), 2000 * PER_MS - heard);
  assert.equal(countAt(out, OTHER), 500 * PER_MS);
  assert.ok(countAt(out, LEVEL) + countAt(out, OTHER) === audibleSamples(out));
  assert.deepEqual(socket.texts('playback_drained'), [
    { t: 'playback_drained', response_id: 'r1', segment_id: 'r1:1', attempt_id: 'att1', played_samples: 48000 },
    { t: 'playback_drained', response_id: 'r2', segment_id: 'r2:1', attempt_id: 'att2', played_samples: 12000 }
  ]);
});

test('假起声：服务端作废回合后只恢复旧播放，不产生用户消息；客户端从不发取消类帧', async (t) => {
  const { client, socket, log } = await openClient();
  t.after(() => client.hangup());
  sendSegment(socket, { responseId: 'r1', segmentId: 'r1:1', attemptId: 'att1', frames: 100 });
  audio.renderMs(200);
  audio.mic(220, 0.2);
  const inputId = String(socket.texts('input_start')[0]!['input_id']);
  assert.equal(audibleSamples(audio.renderMs(200)), 0);
  socket.json({ t: 'input_state', input_id: inputId, state: 'cancelled', reason: 'no_speech' });
  assert.deepEqual(log.inputs.at(-1), [null, undefined]);
  assert.deepEqual(log.finals, []);
  assert.equal(socket.texts('playback').at(-1)!['state'], 'playing');
  const out = audio.renderMs(1900);
  assert.equal(countAt(out, LEVEL), 1800 * PER_MS); // 续播剩余的 1800ms
  // D10：整段播完排空后如实上报 idle
  assert.equal(socket.texts('playback').at(-1)!['state'], 'idle');
  // 旧协议的取消/结束类上行帧已删除：整个通话里只能有这些类型
  const allowed = new Set(['ready', 'capture', 'media_ready', 'input_start', 'voice', 'playback', 'playback_progress', 'playback_drained', 'playback_failed', 'mute', 'hangup', 'ping']);
  for (const frame of socket.sent) if (frame.kind === 'text') assert.ok(allowed.has(String(frame.obj['t'])), `unexpected frame ${String(frame.obj['t'])}`);
});

test('回执：segment_end 不等于播完；最后一个采样被渲染后才发 playback_drained；暂停期间不发；出声时定期上报未播水位', async (t) => {
  const { client, socket } = await openClient();
  t.after(() => client.hangup());
  sendSegment(socket, { responseId: 'r1', segmentId: 'r1:1', attemptId: 'att1', frames: 50 }); // 1 秒
  assert.equal(socket.texts('playback_drained').length, 0); // segment_end 已到，但一个采样都还没播
  audio.renderMs(400);
  assert.equal(socket.texts('playback_drained').length, 0); // 播了一部分
  const progress = socket.texts('playback_progress');
  assert.ok(progress.length >= 2, `progress reports=${progress.length}`); // 出声期间约每 100ms 一次
  for (const report of progress) {
    assert.equal(report['response_id'], 'r1');
    assert.equal(report['segment_id'], 'r1:1');
    assert.equal(report['attempt_id'], 'att1');
  }
  // 游标单调推进，且"已播"与"未播"相互吻合（共 24000 个采样 = 1000ms）
  const played = progress.map((report) => Number(report['played_samples']));
  for (let i = 1; i < played.length; i++) assert.ok(played[i]! >= played[i - 1]!);
  assert.ok(played.at(-1)! > 0 && played.at(-1)! < 24000, `played=${played.at(-1)}`);
  assert.equal(progress.at(-1)!['unplayed_ms'], Math.round((24000 - played.at(-1)!) / 24));
  audio.renderMs(600);
  assert.deepEqual(socket.texts('playback_drained'), [
    { t: 'playback_drained', response_id: 'r1', segment_id: 'r1:1', attempt_id: 'att1', played_samples: 24000 }
  ]);
  // 暂停中（她在说话）：不产生任何播放回执
  sendSegment(socket, { responseId: 'r2', segmentId: 'r2:1', attemptId: 'att2', frames: 50 });
  audio.renderMs(100);
  audio.mic(220, 0.2);
  const before = socket.sent.length;
  audio.renderMs(300);
  assert.equal(socket.sent.length, before);
});

test('缺包：序号跳号的片段不补静音——已收前缀照常播完后发 playback_failed(sequence_gap)，其后帧丢弃；后续片段照常', async (t) => {
  const { client, socket } = await openClient();
  t.after(() => client.hangup());
  const spec = { responseId: 'r1', segmentId: 'r1:1', attemptId: 'att1', frames: 0 };
  sendPcmFrame(socket, spec, 0);
  sendPcmFrame(socket, spec, 1);
  sendPcmFrame(socket, spec, 2);
  sendPcmFrame(socket, spec, 4); // 丢了第 3 帧
  sendPcmFrame(socket, spec, 5); // 缺包之后的残余：丢弃
  socket.json({ t: 'segment_end', response_id: 'r1', segment_id: 'r1:1', attempt_id: 'att1', total_samples: 2880 });
  sendSegment(socket, { responseId: 'r2', segmentId: 'r2:1', attemptId: 'att2', frames: 25, value: 0x03 });
  const out = audio.renderMs(1200);
  assert.equal(countAt(out, LEVEL), 60 * PER_MS); // 只有有效前缀的 60ms
  assert.equal(countAt(out, OTHER), 500 * PER_MS); // 后续片段照常，没有被永远挡住
  assert.deepEqual(socket.texts('playback_failed'), [
    { t: 'playback_failed', response_id: 'r1', segment_id: 'r1:1', attempt_id: 'att1', played_samples: 1440, code: 'sequence_gap' }
  ]);
  assert.deepEqual(socket.texts('playback_drained').map((frame) => frame['segment_id']), ['r2:1']);
});

test('明确舍弃：output_discarded 立即移除该回复的待播内容（在播的也停），下一段接着播；用户挂断之外的舍弃不产生 drained', async (t) => {
  const { client, socket } = await openClient();
  t.after(() => client.hangup());
  sendSegment(socket, { responseId: 'r1', segmentId: 'r1:1', attemptId: 'att1', frames: 100 });
  sendSegment(socket, { responseId: 'r2', segmentId: 'r2:1', attemptId: 'att2', frames: 25, value: 0x03 });
  audio.renderMs(300);
  socket.json({ t: 'output_discarded', response_id: 'r1', reason: 'user_discard' });
  const out = audio.renderMs(600);
  assert.equal(countAt(out, LEVEL), 0); // r1 剩余部分不再播
  assert.equal(countAt(out, OTHER), 500 * PER_MS); // 别的回复照常
  assert.deepEqual(socket.texts('playback_drained').map((frame) => frame['segment_id']), ['r2:1']);
});

test('静音：停止上传并发 mute，采样位置照常前进；解除静音带当前位置；静音期间不起声', async (t) => {
  const { client, socket, log } = await openClient();
  t.after(() => client.hangup());
  audio.mic(200, 0);
  client.setMuted(true);
  const uploaded = socket.binaries().length;
  audio.mic(400, 0.2); // 静音期间她说话：不上传、不起声
  assert.equal(socket.binaries().length, uploaded);
  assert.equal(socket.texts('input_start').length, 0);
  assert.deepEqual(log.levels.at(-1), 0);
  client.setMuted(false);
  // 600ms 共 30 帧：位置前进到 30*320
  assert.deepEqual(socket.texts('mute'), [
    { t: 'mute', muted: true, pos: 10 * 320 },
    { t: 'mute', muted: false, pos: 30 * 320 }
  ]);
  audio.mic(220, 0.2);
  assert.equal(socket.texts('input_start').length, 1);
  assert.equal(socket.texts('input_start')[0]!['onset_pos'], 30 * 320);
});

test('挂断：本地立即停采集与播放 → 发 hangup → 关 WS(1000)；之后不再有任何帧，麦克风轨道被释放', async (t) => {
  const { client, socket } = await openClient();
  sendSegment(socket, { responseId: 'r1', segmentId: 'r1:1', attemptId: 'att1', frames: 100 });
  audio.renderMs(100);
  await client.hangup();
  assert.equal(audio.playbackNode().disconnected, true);
  assert.equal(audibleSamples(audio.renderMs(200)), 0);
  assert.equal(audio.micTracksStopped, 1);
  assert.deepEqual(socket.texts('hangup'), [{ t: 'hangup' }]);
  assert.deepEqual(socket.closes, [{ code: 1000, reason: 'local_hangup' }]);
  const sent = socket.sent.length;
  audio.mic(200, 0.2);
  assert.equal(socket.sent.length, sent);
  assert.equal(socket.texts('input_start').length, 0);
  await client.hangup(); // 幂等
  assert.deepEqual(socket.closes, [{ code: 1000, reason: 'local_hangup' }]);
});

test('模型主动结束：服务端 ending 时界面显示"正在结束"但仍可说话；服务端 ended 后通话收口', async (t) => {
  const { client, socket, log } = await openClient();
  t.after(() => client.hangup());
  socket.json({ t: 'state', state: 'ending' });
  assert.equal(log.states.at(-1), 'ending');
  audio.mic(220, 0.2);
  assert.equal(socket.texts('input_start').length, 1); // 软结束的等待窗口里她开口 = 撤销
  socket.json({ t: 'state', state: 'ended' });
  assert.equal(log.states.at(-1), 'ended');
  assert.equal(audio.micTracksStopped, 1);
});

test('服务端拒绝旧协议（4008）：如实提示刷新，不带着旧语义继续', async (t) => {
  const log = recordEvents();
  const client = newClient(log.events);
  const connecting = client.connect();
  const socket = audio.socket();
  socket.open();
  await connecting;
  socket.remoteClose(4008);
  assert.equal(log.states.at(-1), 'ended');
  assert.deepEqual(log.errors, ['通话组件与服务端版本不匹配，请刷新页面后重试']);
});

// 2026-11-28 排障单 R01（拨号期/建连期静音继承）、R11（缩小按钮中心不被遮挡）与 §五（前台降音）回归测试
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CallClient } from '../../apps/web/react/src/call-client.ts';
import {
  audio,
  audibleSamples,
  hangupAll,
  installCallAudioFakes,
  recordEvents,
  sendSegment
} from '../helpers/call-audio-fakes.ts';

await installCallAudioFakes();

test.beforeEach(() => audio.reset());
test.afterEach(() => hangupAll());

test('R01-1：拨号期已静音（initialMuted=true）建连后首帧前即落实 mute、音轨禁用、0 音频帧上传，解除静音从新位置续传', async (t) => {
  const log = recordEvents();
  const client = new CallClient('ws://127.0.0.1:1/ws/call/c1', 'tok', log.events, {
    worklets: { uplink: '/* stub */', playback: '/* stub */' },
    initialMuted: true
  });
  t.after(() => client.hangup());

  const connectPromise = client.connect();
  const socket = audio.socket();
  socket.open();
  await connectPromise;
  socket.json({
    t: 'ready',
    protocol: 3,
    capabilities: { server_handoff: true, segment_playback: true, server_floor_control: true },
    vad: { confirm_ms: 200, short_burst_ms: 80, unvoiced_after_ms: 300 },
    handoff_degraded: true,
    playback_no_progress_ms: 15000
  });
  await new Promise((r) => setTimeout(r, 30));

  // 接通即静音：必须先发 mute=true，再发 media_ready；且本地麦克风轨道已 disabled
  assert.equal(client.view.muted, true);
  const muteFrames = socket.texts('mute') as Array<{ muted: boolean; pos: number }>;
  assert.equal(muteFrames.length, 1);
  assert.equal(muteFrames[0]!.muted, true);
  const lastStream = (audio as unknown as { tracks?: () => Array<{ enabled: boolean }> }).tracks?.();
  if (lastStream && lastStream.length > 0) {
    assert.equal(lastStream.every((tr) => tr.enabled === false), true);
  }

  // 持续喂 450ms 麦克风声音：静音期间上传二进制帧必须严格为 0，且不触发 input_start
  audio.mic(460, 0.25);
  assert.equal(socket.binaries().length, 0, '拨号期静音接通后不得泄漏任何 PCM 帧');
  assert.equal(socket.texts('input_start').length, 0);

  // 解除静音：发 mute=false（pos 前进）并开始上传新位置音频
  client.setMuted(false);
  const afterUnmute = socket.texts('mute') as Array<{ muted: boolean; pos: number }>;
  assert.equal(afterUnmute.length, 2);
  assert.equal(afterUnmute[1]!.muted, false);
  audio.mic(240, 0.25);
  assert.ok(socket.binaries().length > 0, '解除静音后应从新采集位置正常上传音频');
});

test('R01-2：WS 已连但采集节点尚未安装窗口内点击静音，安装完成后仍保持静音且零帧泄漏', async (t) => {
  const log = recordEvents();
  const client = new CallClient('ws://127.0.0.1:1/ws/call/c2', 'tok', log.events, {
    worklets: { uplink: '/* stub */', playback: '/* stub */' }
  });
  t.after(() => client.hangup());

  const connectPromise = client.connect();
  const socket = audio.socket();
  socket.open();
  await connectPromise;
  // ready 到达前就调用 setMuted(true)（模拟 WS 已连但 capture 尚未安装）
  client.setMuted(true);
  socket.json({
    t: 'ready',
    protocol: 3,
    capabilities: { server_handoff: true, segment_playback: true, server_floor_control: true },
    vad: { confirm_ms: 200, short_burst_ms: 80, unvoiced_after_ms: 300 },
    handoff_degraded: true,
    playback_no_progress_ms: 15000
  });
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(client.view.muted, true);
  audio.mic(460, 0.25);
  assert.equal(socket.binaries().length, 0, '采集安装前窗口内静音不得泄漏任何 PCM 帧');
  assert.ok((socket.texts('mute') as Array<{ muted: boolean }>).some((m) => m.muted === true));
});

test('§五前台降音：floor:duck 期间保持 playing 与游标推进（不报 paused），floor:unduck 恢复音量，明确 floor:pause 仍真暂停', async (t) => {
  const log = recordEvents();
  const client = new CallClient('ws://127.0.0.1:1/ws/call/c_duck', 'tok', log.events, {
    worklets: { uplink: '/* stub */', playback: '/* stub */' }
  });
  t.after(() => client.hangup());
  const connectPromise = client.connect();
  const socket = audio.socket();
  socket.open();
  await connectPromise;
  socket.json({
    t: 'ready',
    protocol: 3,
    capabilities: { server_handoff: true, segment_playback: true, server_floor_control: true },
    floor_mode: 'duck',
    vad: { confirm_ms: 200, short_burst_ms: 80, unvoiced_after_ms: 300 },
    handoff_degraded: true,
    playback_no_progress_ms: 15000
  });
  await new Promise((r) => setTimeout(r, 30));

  sendSegment(socket, { responseId: 'r_duck', segmentId: 'r_duck:1', attemptId: 'att1', frames: 6 });
  // 她开口产生候选 input_start
  audio.mic(240, 0.2);
  const inputId = (socket.texts('input_start')[0] as { input_id: string }).input_id;

  // 服务端下发 floor:duck（普通开口降音，不暂停）
  socket.json({ t: 'floor', action: 'duck', input_id: inputId, gain: 0.22 });
  const playbackAfterDuck = socket.texts('playback') as Array<{ state: string; ducked?: boolean }>;
  assert.ok(playbackAfterDuck.some((p) => p.state === 'playing' && p.ducked === true), '降音必须报 playing + ducked=true');
  assert.equal(playbackAfterDuck.some((p) => p.state === 'paused'), false, '绝不用 paused 表示降音');

  // 降音期间渲染音频量子：游标必须持续前进并正常播完 drained
  assert.ok(audibleSamples(audio.renderQuanta(120)) > 0, '降音期间旧回复音频及消费游标继续前进');
  assert.equal(socket.texts('playback_drained').length, 1);

  // 恢复音量
  socket.json({ t: 'floor', action: 'unduck', input_id: inputId });
  socket.json({ t: 'input_committed', input_id: inputId, turn_id: 't1', text: '我插一句', action: 'resume' });

  // 明确暂停（如“停一下”）：floor:pause 仍真冻结游标并报 paused
  sendSegment(socket, { responseId: 'r_pause', segmentId: 'r_pause:1', attemptId: 'att2', frames: 4 });
  audio.mic(240, 0.2);
  const inputId2 = (socket.texts('input_start')[1] as { input_id: string }).input_id;
  socket.json({ t: 'floor', action: 'pause', input_id: inputId2 });
  assert.equal(audibleSamples(audio.renderQuanta(40)), 0, '真实 floor:pause 仍应冻结播放游标');
  assert.ok((socket.texts('playback') as Array<{ state: string }>).some((p) => p.state === 'paused'));
});

test('C05：duck 模式下起声即刻执行低延迟可逆近端声学降音（不等 ASR 出字或 floor:duck），游标继续走且不报 paused', async (t) => {
  const log = recordEvents();
  const client = new CallClient('ws://127.0.0.1:1/ws/call/c_duck_early', 'tok', log.events, {
    worklets: { uplink: '/* stub */', playback: '/* stub */' }
  });
  t.after(() => client.hangup());
  const connectPromise = client.connect();
  const socket = audio.socket();
  socket.open();
  await connectPromise;
  socket.json({
    t: 'ready',
    protocol: 3,
    capabilities: { server_handoff: true, segment_playback: true, server_floor_control: true },
    floor_mode: 'duck',
    vad: { confirm_ms: 200, short_burst_ms: 80, unvoiced_after_ms: 300 },
    handoff_degraded: true,
    playback_no_progress_ms: 15000
  });
  await new Promise((r) => setTimeout(r, 30));

  sendSegment(socket, { responseId: 'r_early', segmentId: 'r_early:1', attemptId: 'att1', frames: 8 });
  // 起声 240ms，服务端尚未下发任何 draft 或 floor 帧
  audio.mic(240, 0.2);
  const inputId = (socket.texts('input_start')[0] as { input_id: string }).input_id;
  assert.ok(inputId);

  const playbacks = socket.texts('playback') as Array<{ state: string; ducked?: boolean }>;
  assert.ok(playbacks.some((p) => p.state === 'playing' && p.ducked === true), '起声即应近端降音（playing + ducked=true），不必等 ASR 出字');
  assert.equal(playbacks.some((p) => p.state === 'paused'), false, '近端降音不得写成 paused');
  assert.ok(audibleSamples(audio.renderQuanta(40)) > 0, '近端降音期间旧音频游标继续前进');

  // 回合作废（如旁人/附和）立即恢复原音量
  socket.json({ t: 'input_state', input_id: inputId, state: 'cancelled', reason: 'backchannel_ignored' });
  const afterCancel = socket.texts('playback') as Array<{ state: string; ducked?: boolean }>;
  assert.equal(afterCancel.at(-1)?.ducked, false, '回合作废后应立即恢复音量');
});

test('C11（CallClient）：input_committed 晚到期间说完的 240ms 短句在收口后自动续开新 input_start 不丢帧', async (t) => {
  const log = recordEvents();
  const client = new CallClient('ws://127.0.0.1:1/ws/call/c_c11', 'tok', log.events, {
    worklets: { uplink: '/* stub */', playback: '/* stub */' }
  });
  t.after(() => client.hangup());
  const connectPromise = client.connect();
  const socket = audio.socket();
  socket.open();
  await connectPromise;
  socket.json({
    t: 'ready',
    protocol: 3,
    capabilities: { server_handoff: true, segment_playback: true, server_floor_control: true },
    floor_mode: 'duck',
    vad: { confirm_ms: 200, short_burst_ms: 80, unvoiced_after_ms: 300 },
    handoff_degraded: true,
    playback_no_progress_ms: 15000
  });
  await new Promise((r) => setTimeout(r, 30));

  // 第一句：300ms 有声 + 360ms 静音
  audio.mic(300, 0.2);
  audio.mic(360, 0.001);
  const firstId = (socket.texts('input_start')[0] as { input_id: string }).input_id;
  assert.ok(firstId);

  // 服务端尚未发回 input_committed，用户说出 240ms 短句 + 80ms 静音
  audio.mic(240, 0.2);
  audio.mic(80, 0.001);
  // 此时才收到前句 input_committed
  socket.json({ t: 'input_committed', input_id: firstId, turn_id: 't1', text: '第一句。', action: 'resume' });
  const starts = socket.texts('input_start') as Array<{ input_id: string; onset_pos: number }>;
  assert.equal(starts.length, 2, '收到延迟 input_committed 后必须立刻为交叉窗内的短句开新 input_start');
  assert.notEqual(starts[1]!.input_id, firstId);
  assert.ok(starts[1]!.onset_pos > starts[0]!.onset_pos);
});

test('R11：CallPanel 缩小按钮位于状态文字之后且带 z-20，状态文字带 px-12 与 pointer-events-none 不遮挡中心点击', () => {
  const src = fs.readFileSync(path.resolve(process.cwd(), 'apps/web/react/src/CallPanel.tsx'), 'utf8');
  const statusIdx = src.indexOf('role="status"');
  const minBtnIdx = src.indexOf('aria-label="缩小为悬浮气泡"');
  assert.ok(statusIdx > 0 && minBtnIdx > statusIdx, '缩小按钮须排在状态文字之后避免层叠遮挡');
  assert.ok(src.includes('pointer-events-none px-12'), '状态文字须留出按钮水平空间且不拦截点击');
  assert.ok(src.includes('z-20'), '缩小按钮须具备更高层叠上下文确保 390x844 中心可直接点击');
});

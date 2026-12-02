// 通话客户端的终局清理（协议 v3）：所有终止源——主动挂断、远端关闭、连接失败、授权晚到、
// 麦克风被系统结束——共用幂等的终局处理：本地立即停采集与播放、释放麦克风轨道、关闭连接，
// 之后不再送出任何帧、迟到回调不复活通话。
// 真实 CallClient + 真实 AudioWorklet 处理器，只替换浏览器边界（WS / AudioContext / 麦克风）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  audio,
  hangupAll,
  installCallAudioFakes,
  newClient,
  openClient,
  recordEvents,
  sendSegment,
  SERVER_READY,
  type CallClient,
  type FakeSocket
} from '../helpers/call-audio-fakes.ts';

await installCallAudioFakes();
test.beforeEach(() => audio.reset());
test.afterEach(() => hangupAll());

const settle = async (rounds = 6): Promise<void> => {
  for (let i = 0; i < rounds; i++) await new Promise((resolve) => setImmediate(resolve));
};

type Opening = { client: CallClient; socket: FakeSocket; log: ReturnType<typeof recordEvents>; connecting: Promise<void> };

/** 建客户端。open=false 时 socket 停在 CONNECTING（握手未完成）；serverReady 控制服务端的 ready 是否到达 */
function opening(options: { open?: boolean; serverReady?: boolean } = {}): Opening {
  const log = recordEvents();
  const client = newClient(log.events);
  const connecting = client.connect();
  const socket = audio.socket();
  if (options.open !== false) {
    socket.open();
    if (options.serverReady !== false) socket.json(SERVER_READY);
  }
  return { client, socket, log, connecting };
}

test('① CONNECTING 期挂断 = 终局：socket 被关、connect 等待被 settle、之后零帧', async () => {
  const { client, log, connecting, socket } = opening({ open: false });
  assert.equal(socket.readyState, 0, '前置：握手未完成');
  await client.hangup();
  assert.ok(log.states.includes('ended'), '界面进入 ended');
  assert.equal(socket.closes.length, 1, '终局关闭 CONNECTING socket');
  const outcome = await connecting.then(() => 'opened', (err: Error) => `rejected:${err.message}`);
  assert.match(outcome, /^rejected:call_terminated:local_hangup$|^opened$/, 'connect 等待被 settle（不再悬挂）');
  // 模拟极端迟到的 open——浏览器 close(CONNECTING) 后不会发生；证明客户端不再使用
  socket.readyState = 1;
  socket.onopen?.();
  await settle();
  assert.equal(socket.sent.filter((frame) => frame.kind === 'text' && frame.obj['t'] === 'ready').length, 0, '终局后不再送出任何握手帧');
});

test('② 授权等待中远端关闭 = 终局：晚到的授权立即释放轨道、不接入采集，界面保持结束', async () => {
  let resolveMedia: ((stream: unknown) => void) | null = null;
  audio.onGetUserMedia(() => new Promise((resolve) => { resolveMedia = resolve; }));
  const { client, log } = await opening();
  const socket = audio.socket();
  await settle(1);
  assert.ok(resolveMedia, '前置：已请求麦克风、授权未回');
  socket.remoteClose(1006);
  assert.equal(log.states.at(-1), 'ended');
  assert.deepEqual(log.errors, ['通话连接中断（1006）']);
  let stopped = 0;
  const track = { stop(): void { stopped += 1; } };
  resolveMedia({ getTracks: () => [track], getAudioTracks: () => [track] });
  await settle();
  assert.equal(stopped, 1, '晚到授权的 track 立即释放');
  assert.equal(audio.contexts.length, 1, '不重建 AudioContext');
  assert.equal(audio.context().nodes.filter((node) => node.processorName === 'estomago-uplink').length, 0, '不接入采集');
  assert.equal(audio.context().closed, true);
  assert.equal(log.states.at(-1), 'ended', '界面保持 ended');
  void client;
});

test('③ 媒体已打开后连接出错：关闭连接与收音、释放麦克风，诊断交给错误出口', async () => {
  const { socket, log } = await opening();
  await settle();
  assert.equal(log.connected.length, 1);
  const sentBefore = socket.sent.length;
  socket.onerror?.();
  assert.equal(socket.closes.length, 1);
  assert.equal(audio.micTracksStopped, 1);
  assert.equal(log.states.at(-1), 'error');
  assert.deepEqual(log.errors, ['通话连接失败']);
  await settle();
  assert.equal(socket.sent.length, sentBefore);
});

test('④ 麦克风授权失败：释放已打开的 WS 与音频上下文，交付麦克风诊断；没有发过 capture started', async () => {
  audio.onGetUserMedia(async () => {
    throw new DOMException('synthetic denial', 'NotAllowedError');
  });
  const { socket, log } = await opening();
  await settle();
  assert.equal(socket.closes.length, 1);
  assert.equal(log.states.at(-1), 'error');
  assert.match(log.errors[0] ?? '', /麦克风/);
  assert.deepEqual(socket.sent.filter((frame) => frame.kind === 'text').map((frame) => frame.obj['t']), ['ready']);
  assert.equal(audio.context().closed, true);
  assert.equal(audio.context().nodes.filter((node) => node.processorName === 'estomago-uplink').length, 0);
});

test('⑤ 麦克风轨道被系统结束：上报 capture lost，本地立即收口', async () => {
  const { client, socket, log } = await openClient();
  const captureId = socket.texts('capture')[0]!['capture_id'];
  audio.endMicTrack();
  assert.deepEqual(socket.texts('capture').at(-1), { t: 'capture', event: 'lost', capture_id: captureId, detail: '麦克风轨道已结束' });
  assert.equal(audio.micTracksStopped, 1);
  assert.equal(log.states.at(-1), 'error');
  assert.deepEqual(log.errors, ['麦克风已断开，通话结束']);
  await client.hangup(); // 幂等
  assert.equal(socket.closes.length, 1);
});

test('⑥ 音频上下文被浏览器挂起：如实上报输出受阻、界面提示需要点击；用户点击恢复后继续出声', async () => {
  const { client, socket } = await openClient();
  sendSegment(socket, { responseId: 'r1', segmentId: 'r1:1', attemptId: 'att1', frames: 100 });
  audio.renderMs(100);
  const ctx = audio.context();
  ctx.state = 'suspended';
  ctx.onstatechange?.();
  assert.equal(client.view.outputBlocked, true);
  assert.deepEqual(socket.texts('playback').at(-1), { t: 'playback', state: 'paused', reason: 'output_blocked', pos: 0 });
  // 挂起期间渲染图不跑：没有任何播放回执（不会靠墙钟推算出"播完"）
  const sentBefore = socket.sent.length;
  await settle(3);
  assert.equal(socket.sent.length, sentBefore);
  client.resumeOutput(); // 在用户手势内调用
  await settle(1);
  assert.equal(ctx.state, 'running');
  assert.equal(client.view.outputBlocked, false);
  assert.equal(socket.texts('playback').at(-1)!['state'], 'playing');
});

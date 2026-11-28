// 通话面板的状态文案（协议 v3）：只说真实发生的事；持续收音下不再出现"收音暂停"。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callPhaseTitle, callStatus } from '../../apps/web/react/src/call-status.ts';
import type { CallClientState, CallView } from '../../apps/web/react/src/call-client.ts';

const BASE: CallView = { muted: false, handoffDegraded: false, outputBlocked: false, outputStalled: false, inputState: null, preparing: false };
const view = (patch: Partial<CallView>): CallView => ({ ...BASE, ...patch });
const STATES: CallClientState[] = ['connecting', 'listening', 'speaking', 'ending', 'ended', 'error'];
const INPUTS: CallView['inputState'][] = [null, 'idle', 'speech', 'thinking_wait', 'explicit_wait', 'finalizing', 'committed', 'cancelled', 'failed'];

test('任何状态组合下都不出现"收音暂停"这类与持续收音矛盾的文案', () => {
  for (const state of STATES) {
    for (const inputState of INPUTS) {
      for (const flag of [false, true]) {
        const text = callStatus(state, view({ inputState, muted: flag, preparing: flag, handoffDegraded: flag })).text;
        assert.doesNotMatch(text, /收音暂停|轮到你|半双工/);
        assert.doesNotMatch(text, /input_id|provider|队列|水位/); // 实现细节不进日常流程
      }
    }
  }
});

test('优先级：通话终结 > 输出受阻 > 静音 > 她的回合 > char在说话 > 卡住 > 准备回应 > 默认在听', () => {
  assert.equal(callStatus('ended', view({ outputBlocked: true })).text, '通话已结束');
  assert.equal(callStatus('listening', view({ outputBlocked: true, muted: true, inputState: 'speech' })).tone, 'blocked');
  assert.equal(callStatus('listening', view({ muted: true, inputState: 'speech', preparing: true })).tone, 'muted');
  // 她一开口，界面就告诉她"在听"——即使char的音频还在队列里
  assert.equal(callStatus('speaking', view({ inputState: 'speech', preparing: true })).text, '正在听你说');
  assert.equal(callStatus('speaking', view({ outputStalled: true, preparing: true })).text, 'char在说话');
  assert.equal(callStatus('listening', view({ outputStalled: true, preparing: true })).tone, 'blocked');
  assert.equal(callStatus('ending', view({ preparing: true })).text, '他想挂电话了，你开口就继续');
  assert.equal(callStatus('listening', view({ preparing: true })).text, '正在准备回应');
  assert.equal(callStatus('listening', BASE).text, '在听，随时可以说话');
});

test('她在思考：显示"等你继续"；没有接入语义判定组件时如实说明是耐心等待', () => {
  assert.equal(callStatus('listening', view({ inputState: 'thinking_wait' })).text, '等你继续');
  assert.equal(callStatus('listening', view({ inputState: 'thinking_wait', handoffDegraded: true })).text, '等你继续（耐心等待中）');
  assert.equal(callStatus('listening', view({ inputState: 'explicit_wait' })).text, '不急，你慢慢想');
  assert.equal(callStatus('listening', view({ inputState: 'finalizing' })).text, '正在确认你说的话');
});

test('阶段标题：连接中说明他可以接听或拒绝；通话中与结束后直接用状态文案', () => {
  const status = callStatus('listening', BASE);
  assert.equal(callPhaseTitle('idle', status), '正在叫char…（他可以接听或拒绝）');
  assert.equal(callPhaseTitle('connecting', status), '正在叫char…（他可以接听或拒绝）');
  assert.equal(callPhaseTitle('active', status), status.text);
  assert.equal(callPhaseTitle('error', status), '通话失败');
});

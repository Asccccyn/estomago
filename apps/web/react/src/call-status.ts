// 通话面板的状态文案：只说界面上真实发生的事，不把实现细节（input_id、队列水位、provider）塞进日常流程。
// 协议 v3 下通话期间持续收音——不再有"char说话时收音暂停"这种文案。
import type { CallClientState, CallView } from './call-client.ts';

export type CallStatusTone = 'neutral' | 'listening' | 'thinking' | 'speaking' | 'muted' | 'blocked';

export interface CallStatus {
  text: string;
  tone: CallStatusTone;
}

export function callStatus(state: CallClientState, view: CallView): CallStatus {
  if (state === 'ended') return { text: '通话已结束', tone: 'neutral' };
  if (state === 'error') return { text: '通话连接失败', tone: 'neutral' };
  if (state === 'connecting') return { text: '正在准备麦克风和声音', tone: 'neutral' };
  if (view.outputBlocked) return { text: '声音还没打开，点一下屏幕', tone: 'blocked' };
  if (view.muted) return { text: '已静音，他说的你能听到', tone: 'muted' };
  // 她的回合优先于播放状态：她一开口，界面就该告诉她"在听"
  switch (view.inputState) {
    case 'speech':
      return { text: '正在听你说', tone: 'listening' };
    case 'thinking_wait':
      // 没有接入语义判定组件：交棒按耐心退化规则工作，如实说明
      return { text: view.handoffDegraded ? '等你继续（耐心等待中）' : '等你继续', tone: 'thinking' };
    case 'explicit_wait':
      return { text: '不急，你慢慢想', tone: 'thinking' };
    case 'finalizing':
      return { text: '正在确认你说的话', tone: 'listening' };
    default:
      break;
  }
  if (state === 'speaking') return { text: 'char在说话', tone: 'speaking' };
  if (view.outputStalled) return { text: '声音卡住了，点一下屏幕试试', tone: 'blocked' };
  if (state === 'ending') return { text: '他想挂电话了，你开口就继续', tone: 'speaking' };
  if (view.preparing) return { text: '正在准备回应', tone: 'speaking' };
  return { text: '在听，随时可以说话', tone: 'listening' };
}

/** 面板顶部的阶段说明（与通话内部状态无关的那一层） */
export function callPhaseTitle(phase: 'idle' | 'connecting' | 'active' | 'ended' | 'error', status: CallStatus): string {
  switch (phase) {
    case 'idle': // 面板刚挂载、拨号还没发出的那一瞬
    case 'connecting':
      return '正在叫char…（他可以接听或拒绝）';
    case 'ended':
      return status.text;
    case 'error':
      return '通话失败';
    default:
      return status.text;
  }
}

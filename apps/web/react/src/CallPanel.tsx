// 正式通话面板：页面内真实通话入口的界面（非 Siren 测试页）。
// 会话本身——拨号 / 接听、CallClient、唯一的挂断动作——在 useCallSession；这里只负责两种展示
// （全屏面板与可拖动的小气泡），以及把会话状态说成人话。
//
// - 挂断 = 用户硬终结：本地立即停采集与播放，服务端收口该通话及其在途任务；
//   只有模型主动结束才保留"说完再挂"的短暂等待；
// - 缩小 / 展开是纯展示态：同一个会话、同一个 CallClient / call_id / 麦克风 / 播放器 / 计时全程保持，
//   通话中可以回聊天页打字。
import { useState } from 'react';
import { Mic, MicOff, Minimize2, Phone, PhoneOff } from 'lucide-react';
import { CallBubble } from './CallBubble.tsx';
import { callPhaseTitle, callStatus } from './call-status.ts';
import { useCallSession } from './useCallSession.ts';
import { secureMicrophoneUrl } from '../../src/microphone-access.js';

interface CallPanelProps {
  conversationId: string;
  onExit: () => void;
  /** 接听来电的直连信息 */
  incoming?: { ws_url: string; token: string; call_id: string };
  /** deep_listen = 专属深听电话入口（模式随拨号请求发出，由服务端记录） */
  mode?: 'ordinary' | 'deep_listen';
}

const bubbleTitle = (phase: 'idle' | 'connecting' | 'active' | 'ended' | 'error'): string =>
  phase === 'active' ? '通话中' : phase === 'connecting' ? '正在叫char…' : phase === 'ended' ? '已结束' : '连接失败';

export function CallPanel({ conversationId, onExit, incoming, mode = 'ordinary' }: CallPanelProps): React.JSX.Element | null {
  const session = useCallSession({ conversationId, onExit, incoming, mode });
  const { phase, error, callState, view, transcript, subtitle, micLevel, muted, hangup, toggleMute, resumeOutput } = session;
  const [minimized, setMinimized] = useState(false);
  const live = phase === 'active' || phase === 'connecting';
  const status = callStatus(callState, view);
  const listening = phase === 'active' && !muted && !view.outputBlocked;

  if (minimized) {
    return (
      <CallBubble
        live={live}
        title={bubbleTitle(phase)}
        status={phase === 'active' ? status.text : '点击展开'}
        micLevel={micLevel}
        listening={listening}
        onExpand={() => setMinimized(false)}
        onHangup={hangup}
      />
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-[#141310] px-6 py-10 text-[#f5f2ea]"
      onPointerDown={() => resumeOutput()}
    >
      <div className="relative mt-6 w-full text-center">
        <div className="pointer-events-none px-12 text-[15px] opacity-70" role="status">
          {callPhaseTitle(phase, status)}
        </div>
        {live && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setMinimized(true);
            }}
            title="缩小为悬浮气泡"
            aria-label="缩小为悬浮气泡"
            className="absolute right-0 top-0 z-20 flex h-10 w-10 items-center justify-center rounded-full bg-white/10 active:scale-95"
          >
            <Minimize2 size={16} />
          </button>
        )}
        {phase === 'active' && view.handoffDegraded && (
          <div className="mt-1 px-12 text-[11px] opacity-45">耐心等待模式（未接入语义停顿模型）</div>
        )}
        {error && <div className="mt-2 max-w-sm text-[13px] text-[#e08d6d]">{error}</div>}
        {error && secureMicrophoneUrl() && (
          <a className="mt-3 inline-block underline" href={secureMicrophoneUrl()!} target="_blank" rel="noopener noreferrer">
            使用 HTTPS 打开
          </a>
        )}
      </div>
      <div className="flex w-full max-w-md flex-1 flex-col justify-end gap-1 overflow-hidden pb-6">
        {transcript.map((line, index) => (
          <div
            key={index}
            className={`text-[14px] leading-relaxed ${line.startsWith('她：') ? 'self-end text-right opacity-90' : 'self-start text-left'}`}
          >
            {line}
          </div>
        ))}
        {subtitle && <div className="text-[13px] italic opacity-50">{subtitle}</div>}
      </div>
      <div className="flex items-center gap-8">
        <button
          onClick={toggleMute}
          title={muted ? '取消静音' : '静音'}
          aria-label={muted ? '取消静音' : '静音'}
          aria-pressed={muted}
          className={`flex h-14 w-14 items-center justify-center rounded-full ${muted ? 'bg-[#e08d6d] text-white' : 'bg-white/10'}`}
        >
          {muted ? <MicOff size={22} /> : <Mic size={22} />}
        </button>
        <div className="flex h-16 w-16 items-center justify-center rounded-full border border-white/20">
          <div
            className={`h-10 w-10 rounded-full transition-all ${listening ? 'bg-[#77b583]' : 'bg-white/30'}`}
            style={{ transform: `scale(${0.5 + micLevel * 0.5})`, opacity: 0.5 + micLevel * 0.5 }}
          />
        </div>
        <button
          onClick={hangup}
          title="挂断"
          aria-label="挂断"
          className="flex h-16 w-16 items-center justify-center rounded-full bg-[#d9534f] text-white shadow-lg active:scale-95"
        >
          <PhoneOff size={24} />
        </button>
      </div>
      <div className="text-[11px] opacity-40">
        同一会话 · 通话期间仅记忆能力 · <Phone size={10} className="inline" /> est↔Siren
      </div>
    </div>
  );
}

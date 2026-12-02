// 通话小气泡（面板最小化后的样子）：同一个通话会话的另一种展示，自己不持有任何通话资源。
//
// - 可用手指、鼠标或笔拖到可见范围内任意位置，不吸附边缘；挂断 / 展开按钮不是拖动起点；
// - 没超过起拖阈值的按压仍算点击（展开），拖动之后松手触发的 click 被吃掉，
//   不会误展开、误挂断、误切静音；
// - 位置是独立的本机展示偏好：不进建呼 effect 的依赖，不改变连接、录音、播放与计时；
// - 视口变化（旋转、软键盘、浏览器工具栏）只把当前位置重新约束进可见范围，不跳回默认位置。
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PhoneOff } from 'lucide-react';
import {
  clampToViewport,
  defaultPosition,
  denormalizePosition,
  DRAG_THRESHOLD_PX,
  loadBubblePosition,
  normalizePosition,
  saveBubblePosition,
  type Box,
  type Point,
  type Viewport
} from './call-bubble-position.ts';

export interface CallBubbleProps {
  /** 通话进行中（连接中或已接通）：可以挂断 */
  live: boolean;
  title: string;
  status: string;
  micLevel: number;
  /** 麦克风在听（已接通且未静音） */
  listening: boolean;
  onExpand: () => void;
  onHangup: () => void;
}

interface Geometry {
  viewport: Viewport;
  bubble: Box;
  origin: Point;
}

interface Drag {
  pointerId: number;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
  moved: boolean;
}

/** 可见范围 = 定位祖先（聊天应用容器，已跟随可视视口与软键盘）；安全区取它已算好的内边距 */
function measure(root: HTMLElement): Geometry {
  const anchor = root.offsetParent as HTMLElement | null;
  const rect = (anchor ?? document.documentElement).getBoundingClientRect();
  const style = anchor ? getComputedStyle(anchor) : null;
  const length = (value: string | undefined): number => {
    const parsed = value ? parseFloat(value) : NaN;
    return Number.isFinite(parsed) ? parsed : 0;
  };
  return {
    viewport: {
      width: rect.width,
      height: rect.height,
      insets: style
        ? { top: length(style.paddingTop), right: length(style.paddingRight), bottom: length(style.paddingBottom), left: length(style.paddingLeft) }
        : { top: 0, right: 0, bottom: 0, left: 0 }
    },
    bubble: { width: root.offsetWidth, height: root.offsetHeight },
    origin: { x: rect.left, y: rect.top }
  };
}

const stopPointer = (event: React.PointerEvent): void => event.stopPropagation();

export function CallBubble({ live, title, status, micLevel, listening, onExpand, onHangup }: CallBubbleProps): React.JSX.Element {
  const rootRef = useRef<HTMLDivElement | null>(null);
  // null = 还没量到尺寸：首次布局前不显示，避免闪现在错误的位置上
  const [position, setPosition] = useState<Point | null>(null);
  const positionRef = useRef<Point | null>(null);
  positionRef.current = position;
  const drag = useRef<Drag | null>(null);
  const suppressClick = useRef(false);
  const suppressClickAt = useRef(0);

  // 初始位置：恢复本机偏好（越界的旧坐标会被拉回可见范围），否则停在右下角
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const geometry = measure(root);
    const saved = loadBubblePosition();
    setPosition(saved ? denormalizePosition(saved, geometry.bubble, geometry.viewport) : defaultPosition(geometry.bubble, geometry.viewport));
  }, []);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const constrain = (): void => {
      const geometry = measure(root);
      setPosition((current) => (current ? clampToViewport(current, geometry.bubble, geometry.viewport) : current));
    };
    window.addEventListener('resize', constrain);
    window.addEventListener('orientationchange', constrain);
    window.visualViewport?.addEventListener('resize', constrain);
    return () => {
      window.removeEventListener('resize', constrain);
      window.removeEventListener('orientationchange', constrain);
      window.visualViewport?.removeEventListener('resize', constrain);
    };
  }, []);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    suppressClick.current = false;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const origin = positionRef.current;
    if (!origin) return;
    drag.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, originX: origin.x, originY: origin.y, moved: false };
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    const state = drag.current;
    if (!state || state.pointerId !== event.pointerId) return;
    const root = rootRef.current;
    if (!root) return;
    const dx = event.clientX - state.startX;
    const dy = event.clientY - state.startY;
    if (!state.moved) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return; // 还在点击范围内
      state.moved = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    const geometry = measure(root);
    setPosition(clampToViewport({ x: state.originX + dx, y: state.originY + dy }, geometry.bubble, geometry.viewport));
  };

  const onPointerEnd = (event: React.PointerEvent<HTMLDivElement>): void => {
    // 复审 D15：子元素（如展开按钮）在根节点接管指针时触发的 lostpointercapture 冒泡到根节点，
    // 绝不能提前结束本次拖动并种下错误的 suppressClick
    if (event.type === 'lostpointercapture' && event.target !== event.currentTarget) return;
    const state = drag.current;
    if (!state || state.pointerId !== event.pointerId) return;
    drag.current = null;
    if (event.type === 'pointercancel' || !state.moved) return;
    // 松手后浏览器只会在极短时间内对拖动源派发一次 click：限定时间窗且会被下一次新 pointerdown 清除
    suppressClick.current = true;
    suppressClickAt.current = Date.now();
    const root = rootRef.current;
    const current = positionRef.current;
    if (!root || !current) return;
    const geometry = measure(root);
    saveBubblePosition(normalizePosition(current, geometry.bubble, geometry.viewport));
  };

  const onClickCapture = (event: React.MouseEvent): void => {
    if (!suppressClick.current) return;
    const stale = Date.now() - suppressClickAt.current > 400;
    suppressClick.current = false;
    if (stale) return;
    event.preventDefault();
    event.stopPropagation();
  };

  const onHangupPointerDown = (event: React.PointerEvent): void => {
    // D15：挂断按钮的新按压一定属于新的独立点击，立即清除上一次拖动遗留的抑制标记
    suppressClick.current = false;
    stopPointer(event);
  };

  return (
    <div
      ref={rootRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onLostPointerCapture={onPointerEnd}
      onClickCapture={onClickCapture}
      className="fixed z-50 flex select-none items-center gap-2 rounded-full bg-[#141310] py-2 pl-2 pr-3 text-[#f5f2ea] shadow-xl"
      style={{ left: position?.x ?? 0, top: position?.y ?? 0, visibility: position ? 'visible' : 'hidden', touchAction: 'none' }}
    >
      <button type="button" onClick={onExpand} title="展开通话" aria-label="展开通话" className="flex items-center gap-2 rounded-full active:scale-95">
        <span className="flex h-11 w-11 items-center justify-center rounded-full border border-white/20">
          <span
            className={`block h-7 w-7 rounded-full transition-all ${listening ? 'bg-[#77b583]' : 'bg-white/30'}`}
            style={{ transform: `scale(${0.6 + micLevel * 0.4})`, opacity: 0.5 + micLevel * 0.5 }}
          />
        </span>
        <span className="flex flex-col items-start text-left">
          <span className="text-[13px] leading-tight">{title}</span>
          <span className="max-w-[9rem] text-[11px] leading-tight opacity-60">{status}</span>
        </span>
      </button>
      <button
        type="button"
        onPointerDown={onHangupPointerDown}
        onClick={onHangup}
        title="挂断"
        aria-label="挂断"
        disabled={!live}
        className={`flex h-10 w-10 items-center justify-center rounded-full bg-[#d9534f] text-white active:scale-95 disabled:opacity-40 ${live ? '' : 'opacity-40'}`}
      >
        <PhoneOff size={18} />
      </button>
    </div>
  );
}

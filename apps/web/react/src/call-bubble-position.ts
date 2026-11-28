// 通话小气泡的位置：纯本机展示偏好，不是通话业务状态（不进建呼依赖，不随通话恢复）。
//
// - 拖动中与松手时都把整个气泡约束在可见范围内（含安全边距），挂断按钮不会伸出屏幕；
// - 保存的是归一化位置（气泡中心在可移动范围里的比例），不同设备、不同视口各自落到合理位置；
//   旧坐标越界时被拉回可见范围，不会让控件丢失；
// - 可见范围由调用方给出：以带 transform 的定位祖先为准（它已经跟随可视视口与软键盘），
//   安全区取它的内边距。

export interface Point {
  x: number;
  y: number;
}

export interface Box {
  width: number;
  height: number;
}

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface Viewport {
  width: number;
  height: number;
  insets: Insets;
}

export interface NormalizedPosition {
  fx: number;
  fy: number;
}

/** 气泡四边在安全区之外再留出的空隙（CSS px） */
export const BUBBLE_PADDING = 8;
/** 起拖阈值（CSS px）：位移没超过它算点击，超过才算拖动 */
export const DRAG_THRESHOLD_PX = 8;
/** 默认停靠点：右下角（与气泡还不能拖动时一致） */
const DEFAULT_ANCHOR = { right: 16, bottom: 24 };
const STORAGE_KEY = 'estomago.callBubble.position';

/** 气泡左上角允许落在的范围 */
export function movableRange(bubble: Box, viewport: Viewport): { minX: number; maxX: number; minY: number; maxY: number } {
  const minX = viewport.insets.left + BUBBLE_PADDING;
  const minY = viewport.insets.top + BUBBLE_PADDING;
  return {
    minX,
    minY,
    // 气泡比可见范围还大时贴着左/上边，而不是被推到范围外
    maxX: Math.max(minX, viewport.width - viewport.insets.right - BUBBLE_PADDING - bubble.width),
    maxY: Math.max(minY, viewport.height - viewport.insets.bottom - BUBBLE_PADDING - bubble.height)
  };
}

export function clampToViewport(point: Point, bubble: Box, viewport: Viewport): Point {
  const range = movableRange(bubble, viewport);
  return {
    x: Math.min(Math.max(point.x, range.minX), range.maxX),
    y: Math.min(Math.max(point.y, range.minY), range.maxY)
  };
}

export function defaultPosition(bubble: Box, viewport: Viewport): Point {
  return clampToViewport(
    {
      x: viewport.width - viewport.insets.right - DEFAULT_ANCHOR.right - bubble.width,
      y: viewport.height - viewport.insets.bottom - DEFAULT_ANCHOR.bottom - bubble.height
    },
    bubble,
    viewport
  );
}

function unit(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

/** 归一化：在可移动范围里的比例；某一维没有可移动空间时记 0.5 */
export function normalizePosition(point: Point, bubble: Box, viewport: Viewport): NormalizedPosition {
  const range = movableRange(bubble, viewport);
  return {
    fx: range.maxX > range.minX ? (point.x - range.minX) / (range.maxX - range.minX) : 0.5,
    fy: range.maxY > range.minY ? (point.y - range.minY) / (range.maxY - range.minY) : 0.5
  };
}

export function denormalizePosition(saved: NormalizedPosition, bubble: Box, viewport: Viewport): Point {
  const range = movableRange(bubble, viewport);
  return clampToViewport(
    { x: range.minX + saved.fx * (range.maxX - range.minX), y: range.minY + saved.fy * (range.maxY - range.minY) },
    bubble,
    viewport
  );
}

/** 读取本机保存的位置；没有、损坏或越界的记录一律当作没有 */
export function loadBubblePosition(storage: Pick<Storage, 'getItem'> | null = typeof localStorage === 'undefined' ? null : localStorage): NormalizedPosition | null {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { fx?: unknown; fy?: unknown };
    if (!unit(saved.fx) || !unit(saved.fy)) return null;
    return { fx: saved.fx, fy: saved.fy };
  } catch {
    return null;
  }
}

/** 保存失败（隐私模式、配额）不影响本次通话里的位置 */
export function saveBubblePosition(
  saved: NormalizedPosition,
  storage: Pick<Storage, 'setItem'> | null = typeof localStorage === 'undefined' ? null : localStorage
): void {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify({ fx: saved.fx, fy: saved.fy }));
  } catch {
    // 保存不了就只在本次使用
  }
}

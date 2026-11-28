// 通话小气泡的位置（纯本机展示偏好）：约束在可见范围内、归一化保存与恢复、损坏记录不致丢失控件。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BUBBLE_PADDING,
  clampToViewport,
  defaultPosition,
  denormalizePosition,
  loadBubblePosition,
  movableRange,
  normalizePosition,
  saveBubblePosition
} from '../../apps/web/react/src/call-bubble-position.ts';

const PHONE = { width: 390, height: 844, insets: { top: 47, right: 0, bottom: 34, left: 0 } }; // 带刘海的竖屏手机
const BUBBLE = { width: 220, height: 56 };
const memoryStorage = (): Storage => {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear() { map.clear(); },
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => { map.delete(key); },
    setItem: (key: string, value: string) => { map.set(key, value); }
  } as Storage;
};

test('拖到可见范围之外会被拉回：四边都留在安全区 + 留白之内，挂断按钮不会伸出屏幕', () => {
  const range = movableRange(BUBBLE, PHONE);
  assert.deepEqual(range, { minX: BUBBLE_PADDING, maxX: 390 - BUBBLE_PADDING - 220, minY: 47 + BUBBLE_PADDING, maxY: 844 - 34 - BUBBLE_PADDING - 56 });
  assert.deepEqual(clampToViewport({ x: -500, y: -500 }, BUBBLE, PHONE), { x: range.minX, y: range.minY });
  assert.deepEqual(clampToViewport({ x: 9999, y: 9999 }, BUBBLE, PHONE), { x: range.maxX, y: range.maxY });
  assert.deepEqual(clampToViewport({ x: 100, y: 200 }, BUBBLE, PHONE), { x: 100, y: 200 }); // 范围内原样保留（不吸附边缘）
});

test('气泡比可见范围还大（横屏矮视口）时贴着上/左安全边，而不是被推到范围外', () => {
  const landscape = { width: 844, height: 120, insets: { top: 0, right: 44, bottom: 21, left: 44 } };
  const huge = { width: 400, height: 160 };
  const range = movableRange(huge, landscape);
  assert.equal(range.maxY, range.minY);
  assert.deepEqual(clampToViewport({ x: 3000, y: 3000 }, huge, landscape), { x: range.maxX, y: range.minY });
});

test('默认停在右下角；归一化与还原互逆；换一个更小的视口时旧坐标被拉回仍完整可见', () => {
  const start = defaultPosition(BUBBLE, PHONE);
  assert.deepEqual(start, { x: 390 - 16 - 220, y: 844 - 34 - 24 - 56 });
  const saved = normalizePosition(start, BUBBLE, PHONE);
  // 默认停靠点贴近右下角，但比拖动时的最小留白（8px）略靠里：右 16px、下 24px
  assert.ok(saved.fx > 0.9 && saved.fx <= 1, `fx=${saved.fx}`);
  assert.ok(saved.fy > 0.9 && saved.fy <= 1, `fy=${saved.fy}`);
  assert.deepEqual(denormalizePosition(saved, BUBBLE, PHONE), start); // 归一化与还原互逆
  // 在大屏上拖到左上角并保存，再到小屏上恢复：位置比例不变，且整只气泡在屏幕内
  const desktop = { width: 1440, height: 900, insets: { top: 0, right: 0, bottom: 0, left: 0 } };
  const topLeft = normalizePosition({ x: 400, y: 120 }, BUBBLE, desktop);
  const restored = denormalizePosition(topLeft, BUBBLE, PHONE);
  assert.deepEqual(restored, clampToViewport(restored, BUBBLE, PHONE));
  assert.ok(restored.x >= BUBBLE_PADDING && restored.x + BUBBLE.width <= 390 - BUBBLE_PADDING);
  assert.ok(restored.y >= 47 + BUBBLE_PADDING && restored.y + BUBBLE.height <= 844 - 34 - BUBBLE_PADDING);
});

test('本机保存：没有记录 / 损坏 / 越界都当作没有；保存后能读回；写不进去也不抛', () => {
  assert.equal(loadBubblePosition(memoryStorage()), null);
  const broken = memoryStorage();
  broken.setItem('estomago.callBubble.position', '{not json');
  assert.equal(loadBubblePosition(broken), null);
  const outOfRange = memoryStorage();
  outOfRange.setItem('estomago.callBubble.position', JSON.stringify({ fx: 1.5, fy: -1 }));
  assert.equal(loadBubblePosition(outOfRange), null);
  const ok = memoryStorage();
  saveBubblePosition({ fx: 0.25, fy: 0.75 }, ok);
  assert.deepEqual(loadBubblePosition(ok), { fx: 0.25, fy: 0.75 });
  const readonly = { setItem: (): never => { throw new Error('QuotaExceededError'); } } as unknown as Storage;
  assert.doesNotThrow(() => saveBubblePosition({ fx: 0.5, fy: 0.5 }, readonly));
  assert.doesNotThrow(() => loadBubblePosition(null));
});

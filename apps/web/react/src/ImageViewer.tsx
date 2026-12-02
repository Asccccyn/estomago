import { useLayoutEffect, useRef, useState } from 'react'
import { Download, Minus, Plus, Scan, X } from 'lucide-react'

const ZOOM_LEVELS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4] as const
const FIT_LEVEL = 2

/** 微信式图片查看器（2026-11-27 裁定）：点开大图、工具条保存、移动端长按原图也可存。
 *  同源下载链接由用户直接点击，WKWebView 将原始图片交给系统保存面板。
 *  聊天图片与相册条目共用；SVG/HTML 作品走沙箱预览，不进本查看器。 */
export function ImageViewer({ src, alt, fromAssistant, onClose }: { src: string; alt: string; fromAssistant: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [openedAt] = useState(() => new Date())
  const pad = (n: number) => String(n).padStart(2, '0')
  const downloadName = `${fromAssistant ? 'char的画' : 'estomago'}-${openedAt.getFullYear()}${pad(openedAt.getMonth() + 1)}${pad(openedAt.getDate())}-${pad(openedAt.getHours())}${pad(openedAt.getMinutes())}${pad(openedAt.getSeconds())}`
  const [zoomLevel, setZoomLevel] = useState(FIT_LEVEL)
  const [image, setImage] = useState<{ src: string; width: number; height: number }>()
  const [frame, setFrame] = useState({ width: 0, height: 0 })
  const viewport = useRef<HTMLDivElement>(null)
  const zoom = ZOOM_LEVELS[zoomLevel]!
  const fit = image?.src === src && frame.width && frame.height
    ? Math.min(1, frame.width / image.width, frame.height / image.height)
    : 0
  const size = image && fit ? { width: image.width * fit * zoom, height: image.height * fit * zoom } : undefined

  useLayoutEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    return () => modal.close()
  }, [])

  useLayoutEffect(() => {
    const element = viewport.current
    if (!element) return
    const update = () => {
      const { width, height } = element.getBoundingClientRect()
      setFrame({ width, height })
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    const element = viewport.current
    if (!element) return
    element.scrollLeft = (element.scrollWidth - element.clientWidth) / 2
    element.scrollTop = (element.scrollHeight - element.clientHeight) / 2
  }, [size?.width, size?.height, frame.width, frame.height])

  return (
    <dialog ref={dialog} aria-label="图片查看" onCancel={e => { e.preventDefault(); onClose() }}
      className="image-viewer fixed inset-0 m-0 flex h-dvh w-full max-h-none max-w-none flex-col overflow-hidden border-0 bg-[#f3f1eb] text-[#3c3934]">
      <header className="flex shrink-0 items-center justify-between gap-3 px-3 pb-2">
        <a href={src} download={downloadName} className="inline-flex h-11 items-center gap-2 rounded-full bg-white px-4 text-sm font-medium shadow-sm">
          <Download size={18} />保存原图
        </a>
        <button type="button" autoFocus aria-label="关闭大图" title="关闭大图" onClick={onClose}
          className="grid size-11 shrink-0 place-items-center rounded-full bg-[#3c3934] text-white shadow-sm">
          <X size={24} />
        </button>
      </header>
      <div ref={viewport} onClick={onClose} className="min-h-0 flex-1 overflow-auto overscroll-contain">
        <div className="flex w-max min-w-full" style={{ minHeight: frame.height }}>
          <img src={src} alt={alt} style={size ?? { width: 0, height: 0 }} className="m-auto block shrink-0 select-none object-contain"
            onLoad={e => setImage({ src, width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
            onClick={e => e.stopPropagation()} />
        </div>
      </div>
      <footer className="flex shrink-0 justify-center pt-1">
        <div className="flex items-center">
          <button type="button" aria-label="缩小图片" title="缩小图片" disabled={!size || zoomLevel === 0}
            onClick={() => setZoomLevel(level => Math.max(0, level - 1))}
            className="grid size-11 place-items-center rounded-md hover:bg-black/5 disabled:opacity-35">
            <Minus size={18} />
          </button>
          <span aria-live="polite" className="min-w-10 text-center text-xs tabular-nums">{Math.round(zoom * 100)}%</span>
          <button type="button" aria-label="放大图片" title="放大图片" disabled={!size || zoomLevel === ZOOM_LEVELS.length - 1}
            onClick={() => setZoomLevel(level => Math.min(ZOOM_LEVELS.length - 1, level + 1))}
            className="grid size-11 place-items-center rounded-md hover:bg-black/5 disabled:opacity-35">
            <Plus size={18} />
          </button>
          <button type="button" aria-label="适应窗口" title="适应窗口" disabled={!size || zoomLevel === FIT_LEVEL}
            onClick={() => setZoomLevel(FIT_LEVEL)}
            className="grid size-11 place-items-center rounded-md hover:bg-black/5 disabled:opacity-35">
            <Scan size={18} />
          </button>
        </div>
      </footer>
    </dialog>
  )
}

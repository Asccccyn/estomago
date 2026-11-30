import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Download, Minus, Plus, Scan, X } from 'lucide-react'

const ZOOM_LEVELS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4] as const
const FIT_LEVEL = 2

/** 微信式图片查看器（2026-11-27 裁定）：点开大图、工具条保存、移动端长按原图也可存。
 *  保存走同源 fetch→blob→download（资产路由 Cookie 鉴权，同源可用），文件名带说话人前缀。
 *  聊天图片与相册条目共用；SVG/HTML 作品走沙箱预览，不进本查看器。 */
export function ImageViewer({ src, alt, fromAssistant, onClose }: { src: string; alt: string; fromAssistant: boolean; onClose: () => void }) {
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const save = async () => {
    if (saveState === 'saving') return
    setSaveState('saving')
    try {
      const res = await fetch(src)
      if (!res.ok) throw new Error(String(res.status))
      const blob = await res.blob()
      const ext = (blob.type.split('/')[1] ?? 'png').replace(/[^a-z0-9]/gi, '') || 'png'
      const now = new Date()
      const pad = (n: number) => String(n).padStart(2, '0')
      const name = `${fromAssistant ? 'char的画' : 'estomago'}-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.${ext}`
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 30_000)
      setSaveState('saved')
    } catch {
      // 下载失败兜底：新开原图页，移动端长按仍可保存
      setSaveState('error')
      window.open(src, '_blank', 'noopener')
    }
  }
  return (
    <div role="dialog" aria-label="图片查看" className="fixed inset-0 z-50 flex flex-col bg-[#f3f1eb] text-[#3c3934]" onClick={onClose}>
      <div className="flex flex-wrap items-center justify-between gap-x-2 px-2 py-1" onClick={e => e.stopPropagation()}>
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
        <div className="flex items-center">
          <button type="button" onClick={() => void save()} aria-label="保存到本地" className="grid size-11 place-items-center rounded-md hover:bg-black/5">
            <Download size={18} />
          </button>
          <button type="button" onClick={onClose} aria-label="关闭" className="grid size-11 place-items-center rounded-md hover:bg-black/5">
            <X size={18} />
          </button>
        </div>
        {saveState !== 'idle' && <span role="status" className="w-full px-2 pb-1 text-xs text-[#66615a]">
          {saveState === 'saving' ? '正在保存…' : saveState === 'saved' ? '已保存' : '浏览器拦截了下载，已打开原图，长按可保存'}
        </span>}
      </div>
      <div ref={viewport} className="min-h-0 flex-1 overflow-auto overscroll-contain">
        <div className="flex w-max min-w-full" style={{ minHeight: frame.height }}>
          <img src={src} alt={alt} style={size ?? { width: 0, height: 0 }} className="m-auto block shrink-0 select-none object-contain"
            onLoad={e => setImage({ src, width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
            onClick={e => e.stopPropagation()} />
        </div>
      </div>
      <p className="pb-2 text-center text-xs text-[#66615a]">长按图片可以保存 · 点空白处关闭</p>
    </div>
  )
}

import { useEffect, useState } from 'react'
import { Download, X } from 'lucide-react'

/** 微信式图片查看器（2026-11-27 裁定）：点开大图、工具条保存、移动端长按原图也可存。
 *  保存走同源 fetch→blob→download（资产路由 Cookie 鉴权，同源可用），文件名带说话人前缀。
 *  聊天图片与相册条目共用；SVG/HTML 作品走沙箱预览，不进本查看器。 */
export function ImageViewer({ src, alt, fromAssistant, onClose }: { src: string; alt: string; fromAssistant: boolean; onClose: () => void }) {
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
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
    <div role="dialog" aria-label="图片查看" className="fixed inset-0 z-50 flex flex-col bg-black/92" onClick={onClose}>
      <div className="flex items-center justify-between px-3 py-2 text-white" onClick={e => e.stopPropagation()}>
        <span className="truncate pl-1 text-[13px] text-white/70">{saveState === 'saving' ? '正在保存…' : saveState === 'saved' ? '已保存' : saveState === 'error' ? '浏览器拦截了下载，已打开原图，长按可保存' : ''}</span>
        <div className="flex items-center">
          <button type="button" onClick={() => void save()} aria-label="保存到本地" className="rounded-md p-2 text-white/85 transition hover:bg-white/10 hover:text-white">
            <Download size={18} />
          </button>
          <button type="button" onClick={onClose} aria-label="关闭" className="rounded-md p-2 text-white/85 transition hover:bg-white/10 hover:text-white">
            <X size={18} />
          </button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center px-3 pb-3">
        <img src={src} alt={alt} className="max-h-full max-w-full select-none object-contain" onClick={e => e.stopPropagation()} />
      </div>
      <p className="pb-3 text-center text-[12px] text-white/45">长按图片也可以保存 · 点空白处关闭</p>
    </div>
  )
}

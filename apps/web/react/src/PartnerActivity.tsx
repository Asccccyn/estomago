import { useCallback, useEffect, useRef, useState } from 'react'
import { Inbox, X } from 'lucide-react'

type Entry = {key: string; label: string; href: string; at?: string; receipt?: string}
type Hint = {receipt: string; label: string; href: string}
type Page = {items: Entry[]; pending: Hint[]; next_cursor: string | null; unavailable: string[]}
const endpoint = '/api/v1/partner-activity'
const formatTime = new Intl.DateTimeFormat('zh-CN',{dateStyle:'medium',timeStyle:'short'})

export function PartnerActivityButton() {
  const [open, setOpen] = useState(false)
  const [entries, setEntries] = useState<Entry[]>([])
  const [hint, setHint] = useState<Hint[]>([])
  const [next, setNext] = useState<string | null>(null)
  const [status, setStatus] = useState('')
  const [loaded, setLoaded] = useState(false)
  const shown = useRef(new Set<string>())
  const unconfirmed = useRef(new Set<string>())
  const generation = useRef(0)
  const anchor = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)

  const confirm = useCallback(async () => {
    const ids = [...unconfirmed.current]
    for (let pos = 0; pos < ids.length; pos += 500) {
      const receipts = ids.slice(pos, pos + 500)
      try {
        const res = await fetch(endpoint + '/received', {method:'POST',keepalive:true,headers:{'Content-Type':'application/json'},
          body:JSON.stringify({receipts})})
        if (!res.ok) return
        for (const id of receipts) unconfirmed.current.delete(id)
      } catch { return }
    }
  }, [])
  const load = useCallback(async (after: string | null = null) => {
    const request = ++generation.current
    try {
      const res = await fetch(endpoint + (after ? '?after=' + encodeURIComponent(after) : ''), {cache:'no-store'})
      if (!res.ok) throw Error('动态暂时无法载入')
      const page: Page = await res.json()
      if (request !== generation.current) return
      setLoaded(true)
      setStatus(page.unavailable.length ? page.unavailable.join('、') + '暂时无法读取' : '')
      setEntries(previous => after ? [...previous,...page.items.filter(item => !previous.some(old => old.key === item.key))] : page.items)
      setNext(page.next_cursor)
      if (!after && !dialog.current?.open && document.visibilityState === 'visible') {
        const fresh = page.pending.filter(item => !shown.current.has(item.receipt))
        if (fresh.length) setHint(fresh)
      }
    } catch { if (request === generation.current) setStatus('动态暂时无法载入') }
  }, [])
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === 'visible') { void confirm(); void load() } }
    refresh()
    const timer = window.setInterval(() => { if (!dialog.current?.open) refresh() }, 60000)
    document.addEventListener('visibilitychange',refresh)
    return () => { ++generation.current; clearInterval(timer); document.removeEventListener('visibilitychange',refresh) }
  },[load,confirm])
  const viewed = useCallback((items: Hint[]) => {
    for (const item of items) { shown.current.add(item.receipt); unconfirmed.current.add(item.receipt) }
    void confirm()
  },[confirm])
  useEffect(() => {
    if (!hint.length) return
    let paint = 0
    const first = requestAnimationFrame(() => { paint = requestAnimationFrame(() => {
      if (!dialog.current?.open && document.visibilityState === 'visible') viewed(hint)
    }) })
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(paint) }
  },[hint,viewed])
  useEffect(() => {
    if (open) dialog.current?.showModal()
    else if (dialog.current?.open) dialog.current.close()
  },[open])
  function openList() {
    if (hint.length) viewed(hint)
    setHint([]); setOpen(true); void load()
  }
  return <>
    <button ref={anchor} type="button" title="新动态" aria-label="新动态" onClick={openList}
      className="relative grid h-9 w-9 place-items-center rounded-full text-[#675d52] hover:bg-black/5">
      <Inbox size={17}/>{hint.length > 0 && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#c96442]"/>}
    </button>
    {!open && hint.length > 0 && <div role="status" aria-live="polite"
      className="absolute left-3 right-3 top-full z-30 mx-auto mt-2 flex max-w-lg items-center gap-3 rounded-xl border border-[#d9ccbb] bg-[#fffaf0] px-4 py-2 text-sm text-[#493c34] shadow-sm">
      <span className="min-w-0 flex-1">{hint.length === 1 ? hint[0]!.label : 'char留下了 ' + hint.length + ' 项新动态'}</span>
      {hint.length === 1 ? <a className="font-medium underline" href={hint[0]!.href} onClick={() => viewed(hint)}>查看</a>
        : <button className="font-medium underline" onClick={openList}>查看动态</button>}
      <button aria-label="收起提示" onClick={() => {viewed(hint);setHint([])}}><X size={16}/></button>
    </div>}
    <dialog ref={dialog} aria-labelledby="partner-activity-heading" onClose={() => {setOpen(false);anchor.current?.focus()}}
      className="m-auto max-h-[72dvh] w-[min(92vw,28rem)] overflow-auto rounded-2xl bg-[#faf9f5] p-5 text-[#493c34] shadow-xl backdrop:bg-black/25">
      <div className="mb-3 flex items-center justify-between"><h2 id="partner-activity-heading" className="text-lg font-medium">新动态</h2>
        <button onClick={() => setOpen(false)} aria-label="关闭新动态"><X size={18}/></button></div>
      {status && <p role="status" className="mb-2 text-sm">{status} <button onClick={() => void load()} className="underline">重试</button></p>}
      {!entries.length && !status && <p className="text-sm text-[#786f66]">{loaded ? '还没有新动态' : '正在读取…'}</p>}
      <ul>{entries.map(item => <li key={item.key} className="border-b border-black/5">
        <a className="flex items-center justify-between gap-3 py-3 text-sm" href={item.href} onClick={() => {if (item.receipt) viewed([{...item, receipt:item.receipt}])}}><span>{item.label}
          {item.at && <time dateTime={item.at} className="mt-0.5 block text-xs text-[#786f66]">{formatTime.format(new Date(item.at))}</time>}</span><span aria-hidden="true">›</span></a>
      </li>)}</ul>
      {next && <button className="mt-3 text-sm underline" onClick={() => void load(next)}>更早的动态</button>}
    </dialog>
  </>
}

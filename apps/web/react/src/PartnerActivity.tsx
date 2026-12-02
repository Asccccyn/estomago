import { useCallback, useEffect, useRef, useState } from 'react'
import { Inbox, X } from 'lucide-react'

type OpenedEntry = {key: string; label: string; href: string; at: string | null; detail?: string | null}
type OpenProof = {receipt: string; detail_receipt: string; receipt_scope?: string}
type Detail = OpenedEntry & OpenProof
type Entry = OpenedEntry & {receipt: string; pending: boolean}
type Hint = {receipt: string; label: string}
type Page = {items: Entry[]; hints: Hint[]; pending_count: number; next_cursor: string | null; unavailable: string[]}
const endpoint = '/api/v1/partner-activity'
const formatTime = new Intl.DateTimeFormat('zh-CN',{dateStyle:'medium',timeStyle:'short'})

const proofPrefix = 'estomago.activity.opened.'

function restoreProofs(): Map<string,OpenProof> {
  const entries = new Map<string,OpenProof>()
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (!key.startsWith(proofPrefix)) continue
      const raw = sessionStorage.getItem(key)
      if (!raw) continue
      let proof
      try { proof = JSON.parse(raw) } catch { continue }
      if (typeof proof?.receipt === 'string' && key === proofPrefix + proof.receipt &&
          typeof proof.detail_receipt === 'string' && typeof proof.receipt_scope === 'string')
        entries.set(proof.receipt,proof)
    }
  } catch { /* The in-memory queue remains usable if storage is unavailable. */ }
  return entries
}

function persistProof(proof: OpenProof, pending: boolean) {
  if (!proof.receipt_scope) return
  const key = proofPrefix + proof.receipt
  try {
    const value = JSON.stringify(proof)
    if (pending) sessionStorage.setItem(key,value)
    else if (sessionStorage.getItem(key) === value) sessionStorage.removeItem(key)
  } catch { /* Keep the live confirmation attempt. */ }
}

export function PartnerActivityButton() {
  const [open, setOpen] = useState(false)
  const [entries, setEntries] = useState<Entry[]>([])
  const [hint, setHint] = useState<Hint>()
  const [pendingCount, setPendingCount] = useState(0)
  const [selected, setSelected] = useState<Detail>()
  const [opening, setOpening] = useState(false)
  const [next, setNext] = useState<string | null>(null)
  const [status, setStatus] = useState('')
  const [loaded, setLoaded] = useState(false)
  const shown = useRef(new Set<string>())
  const unconfirmed = useRef(new Set<string>())
  const [displayedDetails] = useState(restoreProofs)
  const lastDisplay = useRef<Detail | undefined>(undefined)
  const generation = useRef(0)
  const anchor = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)

  const confirm = useCallback(async () => {
    for (const [receipt, proof] of displayedDetails) {
      try {
        const response = await fetch(endpoint+'/opened', {method:'POST',keepalive:true,
          headers:{'Content-Type':'application/json'},body:JSON.stringify(proof)})
        if (response.ok || [401,404,409].includes(response.status)) {
          if (displayedDetails.get(receipt) === proof) displayedDetails.delete(receipt)
          persistProof(proof,false)
        }
        if (response.ok) setEntries(previous => previous.map(item => item.receipt === receipt ? {...item,pending:false} : item))
      } catch { /* Retry the same detail receipt on refresh. */ }
    }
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
  }, [displayedDetails])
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
      setPendingCount(page.pending_count)
      if (!after && !dialog.current?.open && document.visibilityState === 'visible') {
        const fresh = page.hints.find(item => !shown.current.has(item.receipt))
        if (fresh) setHint(fresh)
      }
    } catch { if (request === generation.current) setStatus('动态暂时无法载入') }
  }, [])
  useEffect(() => {
    let active = true
    const refresh = () => {
      if (document.visibilityState !== 'visible') return
      const hadPendingDetail = displayedDetails.size > 0
      void confirm().then(() => {
        if (active && document.visibilityState === 'visible' && (!dialog.current?.open || (hadPendingDetail && displayedDetails.size === 0))) void load()
      })
    }
    refresh()
    const timer = window.setInterval(refresh, 60000)
    document.addEventListener('visibilitychange',refresh)
    return () => { active = false; ++generation.current; clearInterval(timer); document.removeEventListener('visibilitychange',refresh) }
  },[load,confirm,displayedDetails])
  const viewed = useCallback((item: Hint) => {
    shown.current.add(item.receipt); unconfirmed.current.add(item.receipt)
    void confirm()
  },[confirm])
  useEffect(() => {
    if (!hint) return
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
  const recordDisplay = useCallback((detail: Detail) => {
    if (lastDisplay.current === detail || !dialog.current?.open || document.visibilityState !== 'visible') return
    lastDisplay.current = detail
    const {receipt,detail_receipt,receipt_scope} = detail
    const proof = {receipt,detail_receipt,receipt_scope}
    displayedDetails.set(receipt,proof)
    persistProof(proof,true)
    void confirm().then(() => load())
  },[displayedDetails,confirm,load])
  useEffect(() => {
    if (!open || !selected) return
    let first = 0, second = 0
    const schedule = () => {
      cancelAnimationFrame(first); cancelAnimationFrame(second)
      first = requestAnimationFrame(() => { second = requestAnimationFrame(() => {
        recordDisplay(selected)
      }) })
    }
    schedule()
    document.addEventListener('visibilitychange',schedule)
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); document.removeEventListener('visibilitychange',schedule) }
  },[open,selected,recordDisplay])
  function openList() {
    setSelected(undefined); setHint(undefined); setOpen(true); void load()
  }
  async function openItem(receipt: string) {
    if (opening) return
    setStatus(''); setHint(undefined); setOpen(true); setOpening(true)
    try {
      const res = await fetch(endpoint + '/open', {method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({receipt})})
      if (!res.ok) throw Error('这条动态暂时无法打开')
      const entry: Detail = await res.json()
      if (entry.receipt !== receipt || typeof entry.detail_receipt !== 'string' || !entry.detail_receipt || typeof entry.key !== 'string'
        || (entry.at !== null && typeof entry.at !== 'string') || (entry.detail !== null && typeof entry.detail !== 'string')
        || typeof entry.label !== 'string' || typeof entry.href !== 'string') throw Error('动态内容不完整')
      setSelected(entry)

    } catch { setStatus('这条动态暂时无法打开，请从列表重试。'); void load() }
    finally { setOpening(false) }
  }
  return <>
    <button ref={anchor} type="button" title="新动态" aria-label="新动态" onClick={openList}
      className="relative grid h-9 w-9 place-items-center rounded-full text-[#675d52] hover:bg-black/5">
      <Inbox size={17}/>{pendingCount > 0 && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#c96442]"/>}
    </button>
    {!open && hint && <div role="status" aria-live="polite"
      className="absolute left-3 right-3 top-full z-30 mx-auto mt-2 flex max-w-lg items-center gap-3 rounded-xl border border-[#d9ccbb] bg-[#fffaf0] px-4 py-2 text-sm text-[#493c34] shadow-sm">
      <span className="min-w-0 flex-1">{hint.label}</span>
      <button className="font-medium underline" onClick={() => void openItem(hint.receipt)}>查看</button>
      <button aria-label="收起提示" onClick={() => {viewed(hint);setHint(undefined)}}><X size={16}/></button>
    </div>}
    <dialog ref={dialog} aria-labelledby="partner-activity-heading" onClose={() => {setOpen(false);anchor.current?.focus()}}
      className="m-auto max-h-[72dvh] w-[min(92vw,28rem)] overflow-auto rounded-2xl bg-[#faf9f5] p-5 text-[#493c34] shadow-xl backdrop:bg-black/25">
      <div className="mb-3 flex items-center justify-between"><h2 id="partner-activity-heading" className="text-lg font-medium">新动态</h2>
        <button onClick={() => setOpen(false)} aria-label="关闭新动态"><X size={18}/></button></div>
      {status && <p role="status" className="mb-2 text-sm">{status} <button onClick={() => void load()} className="underline">重试</button></p>}
      {opening && <p role="status">正在打开动态…</p>}
      {selected ? <section className="space-y-3">
        <button className="text-sm underline" onClick={() => setSelected(undefined)}>返回动态列表</button>
        <p>{selected.label}</p>
        {selected.detail && <p className="whitespace-pre-wrap">{selected.detail}</p>}
        {selected.at && <time dateTime={selected.at} className="block text-xs text-[#786f66]">{formatTime.format(new Date(selected.at))}</time>}
        {selected.href && <a className="inline-block text-sm underline" href={selected.href} onClick={() => recordDisplay(selected)}>查看相关内容</a>}
      </section> : <>
        {!entries.length && !status && <p className="text-sm text-[#786f66]">{loaded ? '还没有新动态' : '正在读取…'}</p>}
        <ul>{entries.map(item => <li key={item.key} className="border-b border-black/5">
          <button className="flex w-full items-center justify-between gap-3 py-3 text-left text-sm" disabled={opening} onClick={() => void openItem(item.receipt)}><span>{item.label}
            {item.at && <time dateTime={item.at} className="mt-0.5 block text-xs text-[#786f66]">{formatTime.format(new Date(item.at))}</time>}</span>
            <span>{item.pending ? '待看' : '›'}</span></button>
        </li>)}</ul>
        {next && <button className="mt-3 text-sm underline" onClick={() => void load(next)}>更早的动态</button>}
      </>}
    </dialog>
  </>
}

import { useEffect, useLayoutEffect, useRef, useState } from 'react'

type Prompt = { id: string; model: string; purpose: string; reply_to: string | null; requested_at: string }
const reasons: Record<string, string> = {
  chat: '本条回复', living_room: '本次客厅回复', pre_rotate_review: '本次换窗评审',
  proactive_turn: '本次自主回合', cache_keepalive: '本次缓存保温'
}

export function OpenRouterConsentDialog() {
  const [prompt, setPrompt] = useState<Prompt | null>(null)
  const [sending, setSending] = useState<string | null>(null)
  const [error, setError] = useState<{ id: string; text: string } | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const stream = new EventSource('/api/v1/openrouter-consent')
    stream.onmessage = event => setPrompt(JSON.parse(event.data) as Prompt | null)
    stream.onerror = () => setPrompt(null)
    return () => stream.close()
  }, [])
  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    element.showModal()
    return () => element.close()
  }, [prompt?.id])

  if (!prompt) return null
  const decide = async (choice: 'allow' | 'decline') => {
    if (sending === prompt.id) return
    setSending(prompt.id)
    try {
      const response = await fetch('/api/v1/openrouter-consent', { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: prompt.id, choice }) })
      if (!response.ok && response.status !== 409) throw Error('操作未确认，请重试。')
      setPrompt(current => current?.id === prompt.id ? null : current)
    } catch { setError({ id: prompt.id, text: '操作未确认，请重试。' }) }
    finally { setSending(null) }
  }
  return <dialog ref={dialog} aria-labelledby="or-consent-title" onCancel={e => { e.preventDefault(); void decide('decline') }}
    className="fixed inset-0 m-auto w-[min(90vw,26rem)] rounded-2xl border-0 bg-[#faf9f5] p-5 text-[#383630] shadow-xl backdrop:bg-black/40">
    <h2 id="or-consent-title" className="text-lg font-semibold">允许这一次使用 OpenRouter？</h2>
    <p className="mt-3 text-sm">Claude 订阅额度已用尽。允许后，est 会将{reasons[prompt.purpose] ?? '本次请求'}所需的对话上下文发送给 OpenRouter，使用 {prompt.model}，可能产生 API 费用。此授权仅对这一次有效。</p>
    {prompt.reply_to && <blockquote className="mt-2 max-h-24 overflow-auto border-l-2 pl-3 text-sm">{prompt.reply_to}</blockquote>}
    {error?.id === prompt.id && <p role="alert" className="mt-2 text-sm">{error.text}</p>}
    <div className="mt-5 flex justify-end gap-3">
      <button type="button" autoFocus disabled={sending === prompt.id} onClick={() => void decide('decline')} className="rounded-lg border px-4 py-2">不允许</button>
      <button type="button" disabled={sending === prompt.id} onClick={() => void decide('allow')} className="rounded-lg bg-[#3c3934] px-4 py-2 text-white">允许本条</button>
    </div>
  </dialog>
}

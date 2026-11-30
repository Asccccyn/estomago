import { useEffect, useState } from 'react'
import type { EstomagoClient } from './chat-client'

export function VoiceSettings({client, onClose}: {client: EstomagoClient; onClose: () => void}) {
  const [choices, setChoices] = useState<{id: string; name: string}[] | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [saving, setSaving] = useState<string | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let current = true
    void client.voiceProfiles().then(data => {
      if (current) { setChoices(data.choices); setSelected(data.defaultProfileId) }
    }).catch(e => { if (current) setError((e as Error).message) })
    return () => { current = false }
  }, [client])
  async function choose(id: string) {
    if (saving || id === selected) return
    setError(''); setSaving(id)
    try {
      const result = await client.setDefaultVoice(id)
      if (result.default_profile_id !== id) throw Error('还没收到所选声线的确认。')
      setSelected(id)
    } catch (e) { setError((e as Error).message) }
    finally { setSaving(null) }
  }
  return <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/25" onClick={onClose}>
    <section role="dialog" aria-modal="true" aria-labelledby="voice-choice-title" onClick={e => e.stopPropagation()}
      className="sheet-in max-h-[75dvh] w-full max-w-xl overflow-auto rounded-t-3xl bg-[#faf9f5] p-5 pb-[max(env(safe-area-inset-bottom),24px)] text-[#3d3929]">
      <div className="mb-3 flex items-center justify-between">
        <h2 id="voice-choice-title" className="text-[18px] font-medium">默认声音</h2>
        <button type="button" onClick={onClose} className="rounded-lg px-3 py-2 text-[14px]">完成</button>
      </div>
      {choices === null && !error && <p role="status">正在读取音色…</p>}
      {choices?.length === 0 && <p role="status">还没有已保存的 Breeze 音色。</p>}
      {choices?.map(voice => <button key={voice.id} type="button" aria-pressed={selected === voice.id} disabled={saving !== null}
        onClick={() => void choose(voice.id)} className="my-1 flex w-full items-center justify-between rounded-xl bg-white px-4 py-3 text-left">
        <span>{voice.name}</span><span className="text-[13px] text-[#786c59]">{saving === voice.id ? '保存中…' : selected === voice.id ? '当前默认' : '设为默认'}</span>
      </button>)}
      {error && <p role="alert" className="mt-3 text-sm text-[#98533f]">{error}</p>}
    </section>
  </div>
}

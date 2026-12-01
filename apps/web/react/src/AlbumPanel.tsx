import { useCallback, useEffect, useRef, useState } from 'react'
import { Heart, Image as ImageIcon, Library, Sparkles, Upload, X } from 'lucide-react'
import { ImageViewer } from './ImageViewer'
import { albumUploadReceipt, readAlbumUploadReceipt, reselectAlbumUpload, startAlbumUpload, uploadAlbumEntry,
  type AlbumUpload, type PhotoAlbum, type UploadAlbum } from './album-upload'

// 相册重构 P3/P4（GLM_ALBUM_REFACTOR_EXECUTION 20261108）：四个入口的统一面板——
// 作品（creations）/ 我们的相册（important_photos）/ 对话存档（archives，争吵/甜蜜）/
// 表情包（stickers）。只读现有 content/archives HTTP 面（经 host 代理，同源鉴权）；
// 携带模式（仅收藏/下次滚窗一次/每次滚窗）与移除走既有 If-Match/幂等键合同。
// 字节经 /api/v1/assets/:id/content 读取（host 授权代理），面板不接触存储路径。
// R5/R6（复审 2026-11-08）：表情上传归类、作品入表情、非图片作品预览链接、
// 存档卡片展开选中原文（/archives/:id/messages 只读端点）。

type ImageAlbum = Exclude<UploadAlbum, 'creations'>
type AlbumEntry = { id: string; kind: ImageAlbum; asset_id: string; caption: string | null; meaning: string | null; added_by: string; carry_mode: 'none' | 'next_once' | 'always'; revision: number; created_at: string }
type Creation = { id: string; creator: string; title: string | null; work_asset_id: string | null; work_kind: string | null; created_at: string; revision: number }
type ArchiveItem = { id: string; kind: 'quarrel' | 'sweet'; note: string | null; created_by: string; messages: Array<{ message_id: string }>; created_at: string; revision: number }
type CollectionRows = Record<ImageAlbum, AlbumEntry> & { creations: Creation; archives: ArchiveItem }
type Collection = keyof CollectionRows
type PageState<T> = { items: T[]; cursor: string | null; hasMore: boolean }
type Collections = { [K in Collection]?: { page?: PageState<CollectionRows[K]>; loading: boolean; error?: string } }
type ArchiveOriginal = { message_id: string; revision: number; sequence: number | null; speaker: string | null; text: string | null; occurred_at: string | null; attachments?: Array<{ asset_id: string; presentation: string; caption: string | null }> }

const TABS = [
  { key: 'creations', label: '作品', icon: Sparkles },
  { key: 'photos', label: '我们的相册', icon: Heart },
  { key: 'archives', label: '对话存档', icon: Library },
  { key: 'stickers', label: '表情包', icon: ImageIcon },
] as const
type TabKey = (typeof TABS)[number]['key']
const UPLOAD_RECEIPT_KEY = 'estomago.album-upload.receipt'

function pendingAlbumUpload(): AlbumUpload | null {
  try { return readAlbumUploadReceipt(sessionStorage.getItem(UPLOAD_RECEIPT_KEY)) }
  catch { return null }
}

const COLLECTION_LABELS: Record<Collection, string> = { important_photos: '重要照片', chat_screenshots: '聊天截图', stickers: '表情包', creations: '作品库', archives: '存档' }
const CARRY_LABELS: Record<AlbumEntry['carry_mode'], string> = { none: '仅收藏', next_once: '下次滚窗一次', always: '每次滚窗' }
const KIND_LABELS: Record<ArchiveItem['kind'], string> = { quarrel: '争吵', sweet: '甜蜜' }
const SPEAKER_LABELS: Record<string, string> = { owner: '乔乔', assistant: 'char' }

async function jfetch<T>(url: string, init?: RequestInit): Promise<{ status: number; body: T }> {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init })
  return { status: res.status, body: (await res.json().catch(() => ({}))) as T }
}

function opId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export default function AlbumPanel({ onClose, initialTab = 'creations' }: { onClose: () => void; initialTab?: TabKey }) {
  const linkedCreation = new URLSearchParams(location.search).get('creation')
  const [tab, setTab] = useState<TabKey>(linkedCreation ? 'creations' : initialTab)
  const [viewing, setViewing] = useState<{ src: string; alt: string; fromAssistant: boolean } | null>(null)
  const [mutating, setMutating] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [openArchive, setOpenArchive] = useState<string | null>(null)
  const [originals, setOriginals] = useState<ArchiveOriginal[] | null>(null)
  const archiveRequest = useRef<{ id: string; controller: AbortController } | null>(null)
  const [photoAlbum, setPhotoAlbum] = useState<PhotoAlbum>('important_photos')
  const [upload, setUpload] = useState<AlbumUpload | null>(pendingAlbumUpload)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const uploadInputRef = useRef<HTMLInputElement | null>(null)
  const pickingAlbum = useRef<UploadAlbum | null>(null)
  const uploadInFlight = useRef(false)
  const [collections, setCollections] = useState<Collections>({})
  const requests = useRef(new Map<Collection, AbortController>())
  const collection = tab === 'photos' ? photoAlbum : tab
  const current = collections[collection]
  const busy = uploading || mutating || !current || current.loading
  const entries = collections[tab === 'stickers' ? 'stickers' : photoAlbum]?.page?.items ?? []
  const creations = collections.creations?.page?.items ?? []
  const archives = collections.archives?.page?.items ?? []
  const error = current?.error ?? err
  const uploadAlbum = upload?.album ?? (collection === 'archives' ? null : collection)

  const load = useCallback(async <C extends Collection,>(scope: C, cursor: string | null = null) => {
    if (cursor && requests.current.has(scope)) return
    requests.current.get(scope)?.abort()
    const controller = new AbortController()
    requests.current.set(scope, controller)
    setCollections(prev => ({ ...prev, [scope]: { page: prev[scope]?.page, loading: true } }))
    try {
      const suffix = cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''
      const path = scope === 'creations' ? '/api/v1/content/creations' : scope === 'archives' ? '/api/v1/archives' : `/api/v1/content/albums/${scope}/entries`
      const { status, body } = await jfetch<{ items?: CollectionRows[C][]; next_cursor?: string | null; has_more?: boolean }>(
        `${path}?limit=50${suffix}`, { signal: controller.signal })
      if (requests.current.get(scope) !== controller) return
      if (status !== 200) throw new Error(`${COLLECTION_LABELS[scope]}读取失败 ${status}`)
      if (!cursor && scope === 'creations' && linkedCreation) {
        const target = await jfetch<Creation>(path + '/' + encodeURIComponent(linkedCreation), {signal:controller.signal})
        if (target.status !== 200) throw Error('这件作品目前无法打开')
        if (requests.current.get(scope) !== controller) return
        const match = target.body as CollectionRows[C]
        body.items = [match, ...(body.items || []).filter(row => row.id !== linkedCreation)]
      }
      setCollections(prev => ({ ...prev, [scope]: { loading: false, page: {
        items: [...(cursor ? prev[scope]?.page?.items ?? [] : []), ...(body.items ?? [])],
        cursor: body.next_cursor ?? null, hasMore: body.has_more === true,
      } } }))
    } catch (e) {
      if (requests.current.get(scope) === controller) {
        setCollections(prev => ({ ...prev, [scope]: { page: prev[scope]?.page, loading: false, error: e instanceof Error ? e.message : String(e) } }))
      }
    } finally {
      if (requests.current.get(scope) === controller) requests.current.delete(scope)
    }
  }, [linkedCreation])
  useEffect(() => {
    setErr(null)
    void load(collection)
    return () => {
      requests.current.get(collection)?.abort()
      requests.current.delete(collection)
    }
  }, [collection, load])
  useEffect(() => () => archiveRequest.current?.controller.abort(), [])

  const cursor = current?.page?.cursor
  const more = !busy && current?.page?.hasMore && cursor
    ? <button onClick={() => void load(collection, cursor)} className="mt-1 rounded-xl border border-black/10 px-3 py-2 text-[12.5px] text-[#5e5d59] hover:bg-black/5">加载更多</button>
    : null

  const setCarry = async (entry: AlbumEntry, mode: AlbumEntry['carry_mode']) => {
    setMutating(true); setErr(null)
    try {
      const { status, body } = await jfetch<{ error?: { message?: string } }>(`/api/v1/content/album-entries/${encodeURIComponent(entry.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'If-Match': `"${entry.revision}"`, 'Idempotency-Key': `ui-carry:${entry.id}:${mode}:${Date.now()}` },
        body: JSON.stringify({ carry_mode: mode }),
      })
      if (status !== 200) throw new Error(body?.error?.message ?? ('设置失败 ' + status))
      await load(entry.kind)
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setMutating(false) }
  }

  const removeEntry = async (entry: AlbumEntry) => {
    if (!confirm(`从${COLLECTION_LABELS[entry.kind]}移除，保留原件和已发聊天？`)) return
    setMutating(true); setErr(null)
    try {
      const { status, body } = await jfetch<{ error?: { message?: string } }>(`/api/v1/content/album-entries/${encodeURIComponent(entry.id)}`, {
        method: 'DELETE',
        headers: { 'If-Match': `"${entry.revision}"`, 'Idempotency-Key': `ui-album-del:${entry.id}:${entry.revision}` },
      })
      if (status !== 200) throw new Error(body?.error?.message ?? ('移除失败 ' + status))
      await load(entry.kind)
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setMutating(false) }
  }

  const removeCreation = async (creation: Creation) => {
    if (!confirm('从作品库移除此作品关系？保留原件与已有聊天引用。')) return
    setMutating(true); setErr(null)
    try {
      const { status, body } = await jfetch<{ error?: { message?: string } }>(`/api/v1/content/creations/${encodeURIComponent(creation.id)}`, {
        method: 'DELETE',
        headers: { 'If-Match': `"${creation.revision}"`, 'Idempotency-Key': `ui-creation-del:${creation.id}:${creation.revision}` },
      })
      if (status !== 200) throw new Error(body?.error?.message ?? ('移除作品失败 ' + status))
      await load('creations')
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setMutating(false) }
  }

  const removeArchive = async (a: ArchiveItem) => {
    if (!confirm(`撤销这条${KIND_LABELS[a.kind]}存档？（只取消存档关系，原文与记忆不受影响）`)) return
    setMutating(true); setErr(null)
    try {
      const { status, body } = await jfetch<{ error?: { message?: string } }>(`/api/v1/archives/${encodeURIComponent(a.id)}`, {
        method: 'DELETE',
        headers: { 'If-Match': `"${a.revision}"`, 'Idempotency-Key': `ui-arc-del:${a.id}:${Date.now()}` },
      })
      if (status !== 200) throw new Error(body?.error?.message ?? ('删除失败 ' + status))
      if (archiveRequest.current?.id === a.id) {
        archiveRequest.current.controller.abort()
        archiveRequest.current = null
      }
      setOpenArchive(current => current === a.id ? null : current)
      await load('archives')
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setMutating(false) }
  }

  /** R6 存档打开链：展开存档钉住版本的原文明文（只读端点，E 库按修订取正文）。 */
  const toggleArchive = async (a: ArchiveItem) => {
    archiveRequest.current?.controller.abort()
    archiveRequest.current = null
    if (openArchive === a.id) { setOpenArchive(null); setOriginals(null); return }
    setOpenArchive(a.id); setOriginals(null)
    const controller = new AbortController()
    archiveRequest.current = { id: a.id, controller }
    try {
      const { status, body } = await jfetch<{ items?: ArchiveOriginal[]; error?: { message?: string } }>(
        `/api/v1/archives/${encodeURIComponent(a.id)}/messages`, { signal: controller.signal })
      if (controller.signal.aborted) return
      if (status !== 200) throw new Error(body?.error?.message ?? ('原文读取失败 ' + status))
      setOriginals(body.items ?? [])
    } catch (e) {
      if (!controller.signal.aborted) { setErr(e instanceof Error ? e.message : String(e)); setOpenArchive(null) }
    } finally {
      if (archiveRequest.current?.controller === controller) archiveRequest.current = null
    }
  }

  const updateUpload = (next: AlbumUpload | null) => {
    try {
      if (next) sessionStorage.setItem(UPLOAD_RECEIPT_KEY, albumUploadReceipt(next))
      else sessionStorage.removeItem(UPLOAD_RECEIPT_KEY)
    } catch { throw new Error('无法更新此浏览器的上传恢复记录，请重试。') }
    setUpload(next)
  }

  const finishUpload = async (prepare: () => AlbumUpload | Promise<AlbumUpload>) => {
    if (uploadInFlight.current) return
    uploadInFlight.current = true
    setUploading(true); setUploadError(null)
    try {
      const attempt = await prepare()
      updateUpload(attempt)
      await uploadAlbumEntry(attempt, updateUpload)
      updateUpload(null)
      if (collection === attempt.album) await load(attempt.album)
      else if (attempt.album === 'stickers' || attempt.album === 'creations') setTab(attempt.album)
      else {
        setPhotoAlbum(attempt.album)
        setTab('photos')
      }
    } catch (e) {
      setUploadError(e instanceof Error ? e.message : String(e))
    } finally {
      uploadInFlight.current = false
      setUploading(false)
    }
  }

  const addToStickers = (assetId: string) => {
    void finishUpload(() => ({ assetId, album: 'stickers', key: opId('ui-add-sticker') }))
  }

  const pickFile = (album: UploadAlbum) => {
    pickingAlbum.current = album
    uploadInputRef.current?.click()
  }

  const cancelUpload = () => {
    try { updateUpload(null); setUploadError(null) }
    catch (e) { setUploadError(e instanceof Error ? e.message : String(e)) }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 sm:items-center" onClick={() => { if (!uploadInFlight.current) onClose() }}>
      <div role="dialog" aria-label="相册" onClick={(e) => e.stopPropagation()}
        className="flex h-[78vh] w-full max-w-[560px] flex-col rounded-t-3xl bg-[#faf8f2] shadow-2xl sm:rounded-3xl">
        <div className="flex items-center justify-between px-5 pb-2 pt-4">
          <div className="text-[16px] font-medium text-[#3d3929]">相册</div>
          <button aria-label="关闭" disabled={uploading} onClick={onClose} className="rounded-xl p-1.5 text-[#8a8780] hover:bg-black/5"><X size={18} /></button>
        </div>
        <div className="flex gap-1 px-4 pb-2" role="tablist">
          {TABS.map(({ key, label, icon: I }) => (
            <button key={key} role="tab" aria-selected={tab === key} disabled={uploading} onClick={() => setTab(key)}
              className={`flex flex-1 items-center justify-center gap-1 rounded-xl px-2 py-1.5 text-[13px] transition ${tab === key ? 'bg-[#c96442] text-white' : 'text-[#5e5d59] hover:bg-black/5'}`}>
              <I size={14} />{label}
            </button>
          ))}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
          {error && <p className="rounded-xl bg-[#f7e8e4] px-3 py-2 text-[13px] text-[#b3554d]">{error}</p>}
          {uploadError && <p role="alert" className="rounded-xl bg-[#f7e8e4] px-3 py-2 text-[13px] text-[#b3554d]">{uploadError}</p>}
          {upload && !busy && <div className="space-y-1 py-2 text-[13px]">
            <p className="text-[#5e5d59]">{upload.assetId ? '原件已保存，入库尚未确认。' : '上传尚未确认。'}目标：{COLLECTION_LABELS[upload.album]}</p>
            <div className="flex flex-wrap gap-2">
              <button className="rounded-lg bg-[#c96442] px-2 py-1 text-white" onClick={() => {
                if (upload.assetId || upload.file) void finishUpload(() => upload)
                else pickFile(upload.album)
              }}>
                {upload.assetId ? '继续入库' : upload.file ? '重试上传' : '重选原文件'}
              </button>
              <button className="rounded-lg bg-black/5 px-2 py-1" onClick={cancelUpload}>
                {upload.assetId ? '暂不入库（保留原件）' : '结束此次操作'}
              </button>
            </div>
          </div>}
          {tab === 'photos' && <label className="flex items-center gap-2 py-1 text-[13px] text-[#5e5d59]">
            相册
            <select className="rounded-lg border border-black/10 bg-white px-2 py-1" value={photoAlbum} disabled={uploading} onChange={(e) => setPhotoAlbum(e.target.value as PhotoAlbum)}>
              <option value="important_photos">重要照片</option>
              <option value="chat_screenshots">聊天截图</option>
            </select>
          </label>}
          {busy && <p role="status" className="py-3 text-center text-[13px] text-[#a3a099]">{uploading ? (upload?.assetId ? '确认并入库…' : '上传中…大图在手机网络上可能需要十几秒，请留在此页') : '读取中…'}</p>}
          {!busy && tab === 'creations' && <>
            <button disabled={upload !== null} onClick={() => pickFile('creations')}
              className="flex w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-black/15 px-3 py-2.5 text-[13px] text-[#5e5d59] hover:bg-black/5 disabled:opacity-50">
              <Upload size={14} />导入 HTML / SVG 代码作品
            </button>
            <p className="px-1 py-2 text-[11.5px] text-[#8a8780]">图片画作（含静态 SVG）请上传到相册。仅导入原文件；外部依赖未补齐的作品不保证完整运行。</p>
          </>}
          {!busy && tab === 'creations' && (creations.length === 0
            ? <Empty text="还没有作品——char画完会自动进来" />
            : <div className="grid grid-cols-2 gap-3 pt-1 sm:grid-cols-3">
              {creations.map((c) => c.work_asset_id && c.work_kind === 'image'
                ? <div key={c.id} className="overflow-hidden rounded-2xl border border-black/10 bg-white">
                    <img src={`/api/v1/assets/${encodeURIComponent(c.work_asset_id)}/content`} alt={c.title ?? '作品'} className="aspect-square w-full object-cover" />
                    <div className="flex items-center justify-between gap-1 px-2 py-1.5">
                      <span className="truncate text-[12px] text-[#5e5d59]">{c.title ?? '未命名作品'}</span>
                      <button disabled={upload !== null} onClick={() => addToStickers(c.work_asset_id!)} title="加入表情包"
                        className="shrink-0 rounded-lg px-1.5 py-0.5 text-[11px] text-[#5e5d59] hover:bg-black/5">入表情</button>
                      {c.creator === 'qiaosheng' && <button aria-label="移除作品" onClick={() => void removeCreation(c)} className="rounded-lg p-1 text-[#a3a099] hover:text-[#b3554d]"><X size={15} /></button>}
                    </div>
                  </div>
                : <div key={c.id} className="rounded-2xl border border-black/10 bg-white px-3 py-3 text-[13px] text-[#5e5d59]">
                    <div className="flex items-start justify-between gap-2">
                      <p>{c.title ?? '作品'}（{c.work_kind ?? 'svg'}）</p>
                      {c.creator === 'qiaosheng' && <button aria-label="移除作品" onClick={() => void removeCreation(c)} className="rounded-lg p-1 text-[#a3a099] hover:text-[#b3554d]"><X size={15} /></button>}
                    </div>
                    {c.work_asset_id && (c.work_kind === 'svg' || c.work_kind === 'html') && (
                      <a href={`/api/v1/assets/${encodeURIComponent(c.work_asset_id)}/preview`} target="_blank" rel="noreferrer"
                        className="mt-1 inline-block rounded-lg bg-black/5 px-2 py-0.5 text-[12px] text-[#3d3929] hover:bg-black/10">沙箱预览打开 ↗</a>
                    )}
                  </div>)}
            </div>)}
          {!busy && tab === 'creations' && more}
          {!busy && (tab === 'photos' || tab === 'stickers') && (
            <div className="flex flex-col gap-2 pt-1">
              <button disabled={upload !== null} onClick={() => pickFile(tab === 'photos' ? photoAlbum : 'stickers')}
                className="flex items-center justify-center gap-1.5 rounded-2xl border border-dashed border-black/15 px-3 py-2.5 text-[13px] text-[#5e5d59] hover:bg-black/5 disabled:opacity-50">
                <Upload size={14} />{tab === 'photos' ? '上传图片到此相册' : '上传表情'}
              </button>
              {entries.length === 0
                ? <Empty text={tab === 'photos' ? '此相册还没有图片' : '表情包还是空的'} />
                : entries.map((e) => (
                  <div key={e.id} className="flex items-center gap-3 rounded-2xl border border-black/10 bg-white p-2.5">
                    <button type="button" onClick={() => setViewing({ src: `/api/v1/assets/${encodeURIComponent(e.asset_id)}/content`, alt: [e.caption, e.meaning].filter(Boolean).join(' · ') || '相册图片', fromAssistant: e.added_by !== 'qiaosheng' })} aria-label="查看大图" title="点开查看大图" className="shrink-0 cursor-zoom-in rounded-xl transition hover:brightness-[.97]">
                      <img src={`/api/v1/assets/${encodeURIComponent(e.asset_id)}/content?view=image`} alt="" className="h-16 w-16 rounded-xl object-cover" />
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] text-[#3d3929]">{[e.caption, e.meaning].filter(Boolean).join(' · ') || '（无留言）'}</p>
                      <p className="mt-0.5 text-[11px] text-[#a3a099]">{e.added_by === 'qiaosheng' ? '乔乔' : 'char'} 收藏 · {new Date(e.created_at).toLocaleDateString()}</p>
                      {tab === 'photos' && photoAlbum === 'important_photos' && (
                        <div className="mt-1.5 flex gap-1">
                          {(['none', 'next_once', 'always'] as const).map((m) => (
                            <button key={m} disabled={busy} onClick={() => void setCarry(e, m)}
                              className={`rounded-lg px-2 py-0.5 text-[11px] transition ${e.carry_mode === m ? 'bg-[#c96442] text-white' : 'bg-black/5 text-[#5e5d59] hover:bg-black/10'}`}>
                              {CARRY_LABELS[m]}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    {tab === 'photos' && <button disabled={upload !== null} onClick={() => addToStickers(e.asset_id)}
                      className="shrink-0 rounded-lg px-1.5 py-0.5 text-[11px] text-[#5e5d59] hover:bg-black/5">入表情</button>}
                    <button aria-label="移除" disabled={busy} onClick={() => void removeEntry(e)} className="shrink-0 rounded-xl p-1.5 text-[#a3a099] hover:bg-black/5 hover:text-[#b3554d]"><X size={15} /></button>
                  </div>
                ))}
              {more}
            </div>)}
          {viewing && <ImageViewer src={viewing.src} alt={viewing.alt} fromAssistant={viewing.fromAssistant} onClose={() => setViewing(null)} />}
          {!busy && tab === 'archives' && (archives.length === 0
            ? <Empty text="还没有对话存档——多选消息后可存为争吵/甜蜜存档" />
            : <div className="flex flex-col gap-2 pt-1">
              {archives.map((a) => (
                <div key={a.id} className="rounded-2xl border border-black/10 bg-white p-3" data-open={openArchive === a.id}>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className={`rounded-lg px-2 py-0.5 text-[11px] ${a.kind === 'quarrel' ? 'bg-[#f7e8e4] text-[#b3554d]' : 'bg-[#f0e6d2] text-[#8a6d1f]'}`}>{KIND_LABELS[a.kind]}存档</span>
                      <button disabled={busy} onClick={() => void toggleArchive(a)} className="rounded-lg px-2 py-0.5 text-[11px] text-[#3d3929] hover:bg-black/5">
                        {openArchive === a.id ? '收起原文' : '展开原文'}
                      </button>
                    </div>
                    <button aria-label="撤销存档" disabled={busy} onClick={() => void removeArchive(a)} className="rounded-xl p-1.5 text-[#a3a099] hover:bg-black/5 hover:text-[#b3554d]"><X size={15} /></button>
                  </div>
                  <p className="mt-1.5 text-[13px] text-[#3d3929]">{a.note ?? '（无说明）'}</p>
                  <p className="mt-0.5 text-[11px] text-[#a3a099]">{a.messages.length} 条消息 · {a.created_by === 'qiaosheng' ? '乔乔' : 'char'} · {new Date(a.created_at).toLocaleString()}</p>
                  {openArchive === a.id && (
                    <div className="mt-2 rounded-xl bg-[#f6f4ec] px-3 py-2">
                      {originals === null
                        ? <p className="text-[12px] text-[#a3a099]">原文读取中…</p>
                        : originals.length === 0
                          ? <p className="text-[12px] text-[#a3a099]">原文暂不可读（存档关系仍在）</p>
                          : <ol className="flex flex-col gap-2">
                            {originals.map((o) => (
                              <li key={o.message_id} className="text-[13px] leading-relaxed">
                                <span className="mr-1 text-[11px] text-[#a3a099]">{SPEAKER_LABELS[o.speaker ?? ''] ?? o.speaker}：</span>
                                <span className="whitespace-pre-wrap text-[#3d3929]">{o.text ?? '（正文缺失）'}</span>
                                {(o.attachments ?? []).filter((a) => a.presentation === 'image' || a.presentation === 'sticker').map((a) => (
                                  <img key={a.asset_id} src={`/api/v1/assets/${encodeURIComponent(a.asset_id)}/content`} alt={a.caption ?? ''} title={a.caption ?? undefined} className="mt-1 max-h-44 rounded-xl object-contain" />
                                ))}
                              </li>
                            ))}
                          </ol>}
                    </div>
                  )}
                </div>
              ))}
              {more}
            </div>)}
        </div>
        <input ref={uploadInputRef} type="file" accept={uploadAlbum === 'creations' ? '.html,.htm,.svg,text/html,image/svg+xml' : uploadAlbum === 'stickers' ? 'image/png,image/jpeg,image/webp,image/gif' : 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml'} hidden onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          const album = pickingAlbum.current ?? uploadAlbum
          pickingAlbum.current = null
          if (!file || !album) return
          if (upload) {
            if (!upload.assetId && !upload.file) void finishUpload(() => reselectAlbumUpload(upload, file))
            return
          }
          void finishUpload(() => startAlbumUpload(album === 'creations'
            ? { album, title: file.name, key: opId('ui-creation-upload') }
            : { album, key: opId('ui-album-upload') }, file))
        }} />
      </div>
    </div>
  )
}

function Empty({ text }: { text: string }) {
  return <p className="py-10 text-center text-[13px] text-[#a3a099]">{text}</p>
}

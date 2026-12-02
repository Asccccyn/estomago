import { canSend, buildOutgoingDraft } from '../../src/composer-logic.js'
import type { SystemAlert } from './SystemAlerts'
export type Step = { kind: 'think' | 'tool'; text: string; id?: string; sequence?: number; at?: string; label?: string; state?: 'running' | 'completed' | 'failed' }
export type Media = { kind: 'voice' | 'image' | 'work'; src: string; text?: string; assetId?: string }
export type ChatMessage = { id: string; role: 'user' | 'ai'; text: string; time: string; dateKey?: string; dateLabel?: string; tokens?: number; publicationBreaks?: { before_message_id: string; end_char: number }[]; thinkSecs?: number; thinking?: boolean; steps?: Step[]; pending?: boolean; streaming?: boolean; system?: boolean; heartbeat?: boolean; silent?: boolean; kind?: 'voice' | 'image' | 'work'; src?: string; media?: Media[]; turnId?: string; replyState?: string; canRetry?: boolean; retryReason?: string; canEdit?: boolean; editPending?: boolean; editUnconfirmed?: boolean; lateMedia?: boolean }
export type Attachment = { id: string; file: Blob; name: string; kind: 'image' | 'voice'; assetId?: string; status: 'uploading' | 'transcribing' | 'ready' | 'failed' | 'uncertain'; error?: string; operationId: string; transcriptionId?: string; busy?: boolean; uploadRejected?: boolean; removal?: 'pending' | 'unconfirmed' }
export type WorkItem = { id: string; t: string; d: string; at: string; icon?: string; href?: string; imageAuthor?: 'qiaosheng' | 'jiaming' }
export type ActivityItem = { id: string; at: string; t: string; d: string }
type Json = Record<string, any>
// A card drawn while chatting does not turn that ordinary turn into a heartbeat turn.
const isHeartbeatMessage = (message: Json) => Boolean(message.heartbeat
  || (message.heartbeat_card?.run_id && message.heartbeat_card.origin !== 'chat'))
class LifecycleEnded extends Error {}
const terminalStates = new Set(['completed','failed','blocked','interrupted','cancelled'])
// Host errors guaranteed to occur strictly BEFORE message acceptance (http-leaf / conversations pre-validation).
// Network errors, 500s, and unclassified errors are excluded so unknown-delivery retries keep their original key & payload.
const preAcceptanceRejectionCodes = new Set([
  'payload_too_large', 'invalid_json', 'missing_idempotency', 'bad_content',
  'blank_content', 'invalid_occurred_at', 'conversation_not_found',
  'too_many_attachments', 'bad_attachment', 'attachment_mix_invalid',
  'asset_not_found', 'asset_not_ready', 'asset_type_unsupported',
])
type Dependencies = { fetch?: typeof fetch; eventSource?: (url: string) => EventSource; redirect?: () => void }
export type Snapshot = {
  messages: ChatMessage[]; draft: string; composing: boolean; sending: boolean; attachments: Attachment[];
  models: string[]; modelIds: string[]; model: number; efforts: string[]; effort: number; canConfigure: boolean;
  context: { used: number | null; limit: number | null; lastActual: number | null; cacheRead: number | null; soft: number | null; reference: number | null };
  workbench: WorkItem[]; activity: ActivityItem[]; panelNote: string;
  notice: string; ready: boolean; hasEarlier: boolean; selected: Set<string>; selectionMode: boolean; draftEstimate: Json | null;
  hasLater: boolean; loadingEarlier: boolean; loadingLater: boolean; historyLoading: boolean; historyError: string;
  historyMode: 'latest' | 'date'; historyDate: string | null; historyTimezone: string; historyVersion: number; newMessages: boolean;
  route: Json | null; alerts: SystemAlert[]; unreadAlerts: number; openAlerts: number;
  alertsError: string; alertsHasMore: boolean; usage: Record<string, Json>;
}
const number = (x: unknown): number | null => typeof x === 'number' && Number.isFinite(x) ? x : null
const time = (x: string,timezone?:string) => new Date(x).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false,...(timezone?{timeZone:timezone}:{}) })
const HISTORY_PAGE_SIZE = 50
const historyFormatters = new Map<string,Intl.DateTimeFormat>()
const historyDay = (x:string,timezone:string):string => {
  const value=new Date(x);if(!Number.isFinite(value.getTime()))return ''
  let formatter=historyFormatters.get(timezone)
  if(!formatter){formatter=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'});historyFormatters.set(timezone,formatter)}
  return formatter.format(value)
}
const sdkProbeExpired = '本次发送时，Claude SDK 的本机验证已过期。消息已保存，验证恢复后可重试。'
const retryReasons: Record<string,string> = {
  RETRY_NOT_LATEST:'这条之后已有新消息，仅保存修改，不重新生成后续对话。',
  RETRY_CONVERSATION_BUSY:'当前正在回复，请等本轮结束。',
  RETRY_ROUTE_PENDING:'请先处理当前待确认的操作。',
  RETRY_HAS_REPLY:'本轮已有回复内容，不能直接重放整轮。',
  RETRY_HAS_TOOL_ACTIVITY:'本轮已调用工具，不能直接重复执行。',
  RETRY_CONTEXT_CHANGED:'聊天窗口已变化，不能在原窗口重试。',
  RETRY_CONTEXT_UNAVAILABLE:'原窗口状态暂不可核实。',
  RETRY_INPUT_IN_HISTORY:'这条已进入后续对话历史，仅保存修改。',
  RETRY_DRIVER_UNSUPPORTED:'当前通道暂不支持原位重试。',
  RETRY_RESPONSE_STARTED:'服务端已开始处理过本轮，暂不直接重放，以免重复回复或工具操作。',
}
type EditOperation = { key:string; content:string; revision:number; resend:boolean }
const operationId = () => {
  if (globalThis.crypto.randomUUID) return globalThis.crypto.randomUUID()
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128
  const hex = [...bytes].map(b=>b.toString(16).padStart(2,'0')).join('')
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`
}
export const shortModel = (x: string) => x.split('/').pop()!.replace(/^claude-/, '').replace(/(opus|sonnet|haiku|fable)-(?=\d)/g, '$1').replace(/(\d)-(\d)/g, '$1.$2')
export class EstomagoClient {
  private transport: typeof fetch
  private sourceFactory: (url: string) => EventSource
  private redirect: () => void
  private listeners = new Set<() => void>()
  private raw = new Map<string, Json>()
  private blocks = new Map<string, Json[]>()
  private toolSteps = new Map<string, Step[]>()
  private running = new Set<string>()
  private turnFailures = new Map<string, ActivityItem>()
  private refreshes = new Map<string, { dirty: boolean; busy: boolean; attempt?: string }>()
  private source: EventSource | null = null
  private disposed = false
  private requests = new Set<AbortController>()
  private turnStates = new Map<string, { attempt?: string; state: string }>()
  private retiredAttempts = new Set<string>()
  private selectionBusy = false
  private started = false
  private redirecting = false
  private generation = 0
  private cursor = 0
  private draftRevision = 0
  private pending: { id: string; draft: string; revision: number; entries: Attachment[]; body: Json; confirmedUnsent: boolean } | null = null
  private edits = new Map<string,EditOperation>()
  private editBusy = new Set<string>()
  private replyRefreshes = new Map<string,{dirty:boolean;busy:boolean}>()
  private historyEpoch = 0
  private viewSnapshotFloor = 0
  private historyEvents: Json[] = []
  private detailsLoaded = new Set<string>()
  private estimateTimer: ReturnType<typeof setTimeout> | undefined
  private estimateGeneration = 0
  private runtime: Json = {}
  private selectionKey: string | null = null
  private routeEdit: string | null = null
  private panelRequest = 0
  private alertsOpen = false
  private alertsRefresh: Promise<void> | null = null
  private alertsDirty = false
  private alertsListRequested = false
  private alertsCursor: string | null = null
  snapshot: Snapshot = {
    messages: [], draft: '', composing: false, sending: false, attachments: [],
    models: ['未配置'], modelIds: [], model: 0, efforts: ['未知'], effort: 0, canConfigure: false,
    context: {used:null,limit:null,lastActual:null,cacheRead:null,soft:null,reference:null},
    workbench: [], activity: [], panelNote: '', notice: '', ready: false, hasEarlier: false,
    selected: new Set(), selectionMode: false, draftEstimate:null, route: null,
    hasLater:false,loadingEarlier:false,loadingLater:false,historyLoading:false,historyError:'',
    historyMode:'latest',historyDate:null,historyTimezone:'Asia/Shanghai',historyVersion:0,newMessages:false,
    alerts: [], unreadAlerts: 0, openAlerts: 0, alertsError: '', alertsHasMore: false, usage: {},
  }
  constructor(deps: Dependencies = {}) {
    this.transport = deps.fetch ?? globalThis.fetch.bind(globalThis)
    this.sourceFactory = deps.eventSource ?? (url => new EventSource(url))
    this.redirect = deps.redirect ?? (() => location.replace('/login'))
  }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  getSnapshot = () => this.snapshot
  private patch(change: Partial<Snapshot>) { if(this.disposed)return; this.snapshot = {...this.snapshot,...change}; this.listeners.forEach(fn=>fn()) }
  notify = (message: string) => this.patch({notice:message})
  private report(error: unknown, suffix='') { if(!(error instanceof LifecycleEnded))this.notify((error as Error).message+suffix) }
  private async request(url: string, init: RequestInit = {}): Promise<Json> {
    if(this.disposed)throw new LifecycleEnded()
    const generation=this.generation,controller=new AbortController()
    this.requests.add(controller)
    try {
    const response = await this.transport('/api/v1'+url,{credentials:'same-origin',cache:'no-store',...init,signal:controller.signal})
    if(this.disposed||generation!==this.generation)throw new LifecycleEnded()
    if (response.status===401) { if(!this.redirecting){this.redirecting=true;this.patch({ready:false});this.stop();this.redirect()} throw new Error('需要重新登录') }
    const data = await response.json().catch(()=>{throw new Error('服务器返回格式错误，操作结果尚未确认')})
    if(this.disposed||generation!==this.generation)throw new LifecycleEnded()
    if (!response.ok) { const error = new Error(data.error?.message || '请求未完成，请重试') as Error & {code?:string;status?:number}; error.code=data.error?.code;error.status=response.status; throw error }
    return data
    } catch(error) {
      if(controller.signal.aborted||generation!==this.generation)throw new LifecycleEnded()
      throw error
    } finally { this.requests.delete(controller) }
  }
  private json(method: string, body: unknown, headers: Record<string,string> = {}): RequestInit {
    return {method,headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)}
  }
  voiceProfiles = async (): Promise<{ defaultProfileId: string | null; choices: {id: string; name: string}[] }> => {
    const data = await this.request('/voice/profiles')
    const choices = (Array.isArray(data.profiles) ? data.profiles : [])
      .filter(p => p?.provider === 'local' && p.has_recipe === true && typeof p.id === 'string')
      .map(p => ({id:p.id, name:typeof p.display_name === 'string' ? p.display_name : p.id}))
    return {defaultProfileId:typeof data.defaultProfileId === 'string' ? data.defaultProfileId : null, choices}
  }
  setDefaultVoice = (id: string): Promise<Json> => this.request('/voice/profiles/' + encodeURIComponent(id) + '/default', this.json('POST', {}))
  // —— SOL_RECALL_REFACTOR（2026-10-30）：自动浮现设置面（SurfacingSettings 用；凭据只显示状态）——
  surfacingSettings = (): Promise<Json> => this.request('/memory-surfacing/settings')
  surfacingPutSettings = (patch: Json): Promise<Json> =>
    this.request('/memory-surfacing/settings', this.json('PUT', patch))
  // —— WAKE_KEEPWARM_V1（2026-10-22）：后台设置/预约管理面（BackgroundControls 用；独立拉取不进主 Snapshot）——
  backgroundSettings = (): Promise<Json> => this.request('/background/settings')
  backgroundPutSettings = (ifMatch: number, patch: Json, opKey: string): Promise<Json> =>
    this.request('/background/settings', this.json('PUT', patch, {'If-Match':`"${ifMatch}"`,'Idempotency-Key':opKey}))
  backgroundTasks = (cursor?: string | null): Promise<Json> => this.request('/background/tasks' + (cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''))
  backgroundTaskDetail = (id: string): Promise<Json> => this.request('/background/tasks/' + encodeURIComponent(id))
  backgroundUpdateTask = (id: string, ifMatch: number, body: Json, opKey: string): Promise<Json> =>
    this.request('/background/tasks/' + encodeURIComponent(id), this.json('PUT', body, {'If-Match':`"${ifMatch}"`,'Idempotency-Key':opKey}))
  backgroundCancelTask = (id: string, ifMatch: number, opKey: string): Promise<Json> =>
    this.request('/background/tasks/' + encodeURIComponent(id), {method:'DELETE',headers:{'If-Match':`"${ifMatch}"`,'Idempotency-Key':opKey}})
  backgroundResumeHeartbeat = (opKey: string): Promise<Json> =>
    this.request('/background/heartbeat/resume', {method:'POST',headers:{'Idempotency-Key':opKey}})
  backgroundRuns = (cursor?: string | null): Promise<Json> => this.request('/background/runs' + (cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''))
  backgroundStopRun = (id: string, opKey: string): Promise<Json> =>
    this.request('/background/runs/' + encodeURIComponent(id) + '/stop', {method:'POST',headers:{'Idempotency-Key':opKey}})
  start = async () => {
    if(this.started||this.redirecting)return
    this.disposed=false;this.started=true; const generation=++this.generation
    this.patch({sending:false,historyLoading:false,loadingEarlier:false,loadingLater:false})
    try {
      await this.request('/auth/session')
      if(!this.started||generation!==this.generation)return
      const data=await this.request('/conversations/primary/messages?limit='+HISTORY_PAGE_SIZE+'&order=latest&snapshot=1')
      if(!this.started||generation!==this.generation)return
      if(!Array.isArray(data.messages))throw new Error('聊天记录暂不可用')
      this.replacePage(data,'latest',null)
      this.patch({ready:true})
      this.connect()
      await this.loadRuntime()
      if(!this.started||generation!==this.generation)return
      for(const id of this.running)this.refreshReasoning(id)
      void this.loadContext();void this.loadAlerts(false)
    } catch(error) { if(this.started&&generation===this.generation){this.started=false;this.notify((error as Error).message)} }
  }
  stop = () => { this.patch({ready:false});this.started=false;this.disposed=true;this.generation++;this.estimateGeneration++;this.panelRequest++;for(const request of this.requests)request.abort();this.requests.clear();this.historyEpoch++;this.source?.close();this.source=null;this.historyEvents=[];clearTimeout(this.estimateTimer) }
  private replacePage(data:Json,mode:'latest'|'date',date:string|null) {
    this.raw.clear();this.blocks.clear();this.toolSteps.clear();this.detailsLoaded.clear();this.running.clear()
    for(const message of data.messages??[])this.absorb(message,false)
    for(const turn of data.active_turns??[]){if(turn.trigger!=='cache_keepalive'&&['pending','running'].includes(turn.state))this.running.add(turn.turn_id)}
    const floor=number(data.event_cursor)
    if(floor!==null&&Number.isSafeInteger(floor)&&floor>=0){
      this.viewSnapshotFloor=floor
      if(mode==='latest')this.cursor=floor
    }
    // Publish page metadata and its message projection together, so scroll
    // anchoring never observes a new page version with the previous page rows.
    this.snapshot={...this.snapshot,historyMode:mode,historyDate:date,historyTimezone:data.timezone??'Asia/Shanghai',
      hasEarlier:data.has_earlier??(data.messages??[]).length>=HISTORY_PAGE_SIZE,hasLater:data.has_later??false,
      route:data.pending_route??null,usage:{},newMessages:false,historyError:'',historyVersion:this.snapshot.historyVersion+1}
    this.render()
  }
  private historyFetching() {return this.snapshot.historyLoading||this.snapshot.loadingEarlier||this.snapshot.loadingLater}
  private representedBySnapshot(data:Json) {return typeof data.sequence==='number'&&data.sequence<=this.viewSnapshotFloor&&(['message.persisted','message.published','message.edited','turn.started','turn.status','turn.completed','turn.interrupted','route.pending','route.resolved'].includes(data.kind))}
  private drainHistoryEvents() {const buffered=this.historyEvents.splice(0);for(const event of buffered){if(!this.representedBySnapshot(event))this.applyEvent(event)}}
  private async changeHistory(mode:'latest'|'date',date:string|null):Promise<boolean> {
    if(this.editBusy.size||this.edits.size||this.snapshot.selectionMode){this.notify('请先完成编辑或退出多选，再切换历史');return false}
    const epoch=++this.historyEpoch,generation=this.generation
    const reconnect=mode==='latest'
    // Keep events already consumed from SSE until a successful snapshot covers
    // them. If this read fails they must still be applied before reconnecting.
    if(reconnect){this.source?.close();this.source=null}
    this.patch({historyLoading:true,loadingEarlier:false,loadingLater:false,historyError:''})
    try{
      const locator=mode==='latest'?'order=latest':'date='+encodeURIComponent(date!)
      const data=await this.request('/conversations/primary/messages?limit='+HISTORY_PAGE_SIZE+'&'+locator+'&snapshot=1')
      if(epoch!==this.historyEpoch||generation!==this.generation||!this.started)return false
      if(!Array.isArray(data.messages))throw new Error('历史记录暂不可用，请重试')
      this.replacePage(data,mode,date)
      for(const id of this.running){if(this.visibleTurn(id))this.refreshReasoning(id)}
      return true
    }catch(error){if(epoch===this.historyEpoch&&generation===this.generation)this.patch({historyError:(error as Error).message});return false}
    finally{
      if(epoch===this.historyEpoch&&generation===this.generation&&this.started){
        this.patch({historyLoading:false});this.drainHistoryEvents()
        if(!this.source)this.connect()
      }
    }
  }
  jumpToDate = (date:string):Promise<boolean> => this.changeHistory('date',date)
  returnToLatest = ():Promise<boolean> => this.changeHistory('latest',null)
  private connect() {
    this.source?.close()
    const source=this.sourceFactory('/api/v1/events?conversation_id=primary&cursor='+this.cursor)
    this.source=source
    // 全局告警可能在断线期间产生；每次 SSE 建立/重连都重查持久快照。
    source.onopen=()=>{if(this.source===source&&this.started){void this.loadAlerts(this.alertsOpen);this.refreshLatestReply()}}
    source.onmessage=event=>{
      if(this.source!==source||!this.started)return
      try {this.handleEvent(JSON.parse(event.data))}catch{/* Invalid events do not become messages. */}
    }
    let checking=false
    source.onerror=()=>{
      if(checking||this.source!==source)return
      checking=true
      void this.request('/auth/session').catch(()=>{}).finally(()=>{checking=false})
    }
  }
  private absorb(dto: Json, update=true):boolean {
    if(typeof dto.id!=='string'||!dto.revision||typeof dto.revision.content!=='string')return false
    const old=this.raw.get(dto.id)
    if(old&&(old.revision.revision>dto.revision.revision||(!update&&old.revision.revision===dto.revision.revision)))return false
    if(old&&old.revision.revision===dto.revision.revision){
      // A delayed POST snapshot must not regress an attempt already completed by SSE.
      const previous=old.reply_status,next=dto.reply_status
      const regresses=previous?.attempt_id&&previous.attempt_id===next?.attempt_id
        &&['completed','failed','blocked','interrupted'].includes(previous.state)&&['pending','running'].includes(next.state)
      const mutation=old.mutation_status?.reason==='MESSAGE_ALREADY_DISPATCHED'?old.mutation_status:(dto.mutation_status??old.mutation_status)
      const reply=next&&!regresses?next:previous
      // B2（2026-11-04）：同修订号附件合并——晚到的通话回复音频不改正文，只补附件。
      // 迟到旧快照的空附件数组不能撤销已合并的附件（空≠已删除；删除走修订/既有删除合同）。
      const oldAtt=old.revision.attachments??[]
      const dtoAtt=Array.isArray(dto.revision.attachments)?dto.revision.attachments:null
      const attChanged=dtoAtt&&dtoAtt.length>0&&JSON.stringify(oldAtt)!==JSON.stringify(dtoAtt)
      if(JSON.stringify(previous)!==JSON.stringify(reply)||JSON.stringify(old.mutation_status)!==JSON.stringify(mutation)||attChanged){
        this.raw.set(dto.id,{...old,reply_status:reply,mutation_status:mutation,
          revision:{...old.revision,attachments:attChanged?dtoAtt:oldAtt},
          late_media:attChanged?true:old.late_media})
        return true
      }
      return false
    }
    this.raw.set(dto.id,dto)
    return true
  }
  private latestOwner() {return [...this.raw.values()].filter(m=>m.speaker==='owner').sort((a,b)=>b.sequence-a.sequence)[0]}
  private refreshLatestReply(turnId?:string) {
    const owner=this.latestOwner()
    if(owner&&(!turnId||owner.turn_id===turnId))void this.refreshReply(owner.id)
  }
  private async refreshReply(id:string):Promise<void> {
    let entry=this.replyRefreshes.get(id)
    if(!entry){entry={dirty:false,busy:false};this.replyRefreshes.set(id,entry)}
    entry.dirty=true
    if(entry.busy)return
    entry.busy=true
    const generation=this.generation,epoch=this.historyEpoch
    try{
      do{
        entry.dirty=false
        const data=await this.request('/conversations/primary/messages/'+encodeURIComponent(id))
        if(this.started&&generation===this.generation&&epoch===this.historyEpoch&&!entry.dirty&&data.message&&this.raw.has(id)){if(this.absorb(data.message))this.render()}
      }while(entry.dirty&&this.started&&generation===this.generation)
    }catch{/* Unknown retry eligibility stays disabled; never discard message text. */}
    finally{entry.busy=false}
  }
  private turnDetails(id: string) {
    const blocks = this.blocks.get(id) ?? []
    const tools = this.toolSteps.get(id) ?? []
    const steps: Step[] = blocks.map(block => ({
      id: block.id, at: block.created_at, kind: 'think' as const,
      text: block.text || ({redacted:'已删隐',omitted:'未返回可读摘要',no_block:'本轮未返回可读摘要'} as Json)[block.visibility] || '',
    })).filter(step => step.text)
    steps.push(...tools)
    steps.sort((a,b) => a.at && b.at ? a.at.localeCompare(b.at) : 0)
    const ms = blocks.reduce((total, b) => total + (Math.max(0, Date.parse(b.updated_at) - Date.parse(b.created_at)) || 0), 0)
    return { steps, thinking: blocks.some(b => b.visibility === 'summary' && b.state === 'streaming'),
      thinkSecs: ms > 0 ? Math.max(1, Math.round(ms / 1000)) : undefined }
  }
  private render() {
    const messages: ChatMessage[]=[]
    const latestOwner=this.latestOwner()?.id
    const rows=[...this.raw.values()]
    const latestSequence=Math.max(0,...rows.map(m=>m.sequence))
    const heartbeatTurns=new Set(rows.filter(isHeartbeatMessage).map(m=>m.turn_id))
    // A finished turn he left unanswered still has a thinking chain to read. Date view
    // loads one day only, so a reply past midnight cannot be told apart from silence there.
    const answered=new Set(rows.filter(m=>m.speaker==='assistant').map(m=>m.turn_id))
    const silentTurns=this.snapshot.historyMode==='date'?new Set<string>()
      :new Set(rows.filter(m=>m.speaker==='owner'&&m.turn_id&&m.reply_status?.state==='completed'&&!answered.has(m.turn_id)).map(m=>m.turn_id))
    for(const m of rows.sort((a,b)=>a.sequence-b.sequence)){
      if(!['owner','assistant','system'].includes(m.speaker))continue
      if(m.speaker==='system'&&(m.heartbeat==='progress'||m.heartbeat_card?.run_id))continue
      const heartbeat=heartbeatTurns.has(m.turn_id)
      const media:Media[]=(m.revision.attachments??[]).map((a:Json)=>({
        // M02（包1 2026-11-15）：work=SVG/HTML 代码作品——用已有沙箱 /preview 隔离展示，
        // 不走 /content（Content-Disposition 附件下载头，旧映射把作品当图片渲染成坏图）。
        kind:a.presentation==='voice'?'voice':a.presentation==='work'?'work':'image',
        src:'/api/v1/assets/'+encodeURIComponent(a.asset_id)+(a.presentation==='work'?'/preview':'/content'),
        text:a.derived_text??'',assetId:String(a.asset_id),
      }))
      const displayText = m.display_content ?? m.revision.content
      if (m.display_content === '' && media.length === 0) continue
      messages.push({id:m.id,role:m.speaker==='owner'?'user':'ai',text:displayText||media.find(a=>a.kind==='voice')?.text||'',
        time:time(m.created_at??m.revision.occurred_at,this.snapshot.historyTimezone),dateKey:historyDay(m.created_at??m.revision.occurred_at,this.snapshot.historyTimezone),dateLabel:historyDay(m.created_at??m.revision.occurred_at,this.snapshot.historyTimezone),tokens:m.speaker==='assistant'&&displayText?Math.ceil([...displayText].length/2.5):undefined,
        publicationBreaks:m.publication_breaks,...this.turnDetails(m.turn_id),...(heartbeat?{heartbeat}:{}),turnId:m.turn_id,system:m.speaker==='system',kind:media[0]?.kind,src:media[0]?.src,media,lateMedia:m.late_media===true,
        replyState:m.reply_status?.state,
        canEdit:m.speaker==='owner'&&m.mutation_status?.can_edit===true,
        canRetry:m.speaker==='owner'&&Boolean(this.edits.has(m.id)?this.edits.get(m.id)!.resend:(m.id===latestOwner&&m.sequence===latestSequence&&m.reply_status?.can_retry&&!this.running.size)),
        retryReason:[m.reply_status?.failure_code==='SDK_PROBE_EVIDENCE_EXPIRED' ? sdkProbeExpired : '', retryReasons[m.reply_status?.reason]].filter(Boolean).join(' ')||undefined,editPending:this.editBusy.has(m.id),editUnconfirmed:this.edits.has(m.id)&&!this.editBusy.has(m.id),
      })
      if(m.speaker==='owner'&&silentTurns.has(m.turn_id)){
        const owner=messages[messages.length-1]!
        messages.push({id:'silent:'+m.turn_id,turnId:m.turn_id,role:'ai',text:'',time:'',dateKey:owner.dateKey,dateLabel:owner.dateLabel,silent:true,...this.turnDetails(m.turn_id)})
      }
    }
    for(const id of this.running){
      if(heartbeatTurns.has(id))continue
      if(this.snapshot.historyMode==='date'&&!messages.some(m=>m.turnId===id))continue
      const last=messages.filter(m=>m.turnId===id&&m.role==='ai'&&!m.system&&!m.silent).at(-1)
      if(last){last.streaming=true;continue}
      messages.push({id:'pending:'+id,turnId:id,role:'ai',text:'',time:'',pending:true,...this.turnDetails(id)})
    }
    this.patch({messages})
  }
  handleEvent(data: Json) {
    if(this.disposed||(data.conversation_id!=null&&data.conversation_id!=='primary'))return
    if(typeof data.sequence==='number'){if(data.sequence<=this.cursor)return;this.cursor=data.sequence}
    if(this.historyFetching()){this.historyEvents.push(data);return}
    if(this.representedBySnapshot(data))return
    this.applyEvent(data)
  }
  private applyEvent(data:Json) {
    const id=data.turn_id as string|undefined
    if(id){
      const current=this.turnStates.get(id),attempt=typeof data.attempt_id==='string'?data.attempt_id:undefined
      const state=data.kind==='turn.started'?'running':data.kind==='turn.completed'?'completed':data.kind==='turn.interrupted'?'interrupted':data.kind==='turn.status'?data.state:undefined
      if(current&&attempt&&current.attempt&&attempt!==current.attempt){
        if(data.kind!=='turn.started'||this.retiredAttempts.has(id+':'+attempt))return
        this.retiredAttempts.add(id+':'+current.attempt)
        this.blocks.delete(id); this.toolSteps.delete(id); this.detailsLoaded.delete(id)
      }
      if(current&&terminalStates.has(current.state)&&(!attempt||attempt===current.attempt)&&['running','pending'].includes(state))return
      if(state)this.turnStates.set(id,{attempt:attempt??current?.attempt,state})
    }
    if(['message.persisted','message.published','message.edited','message.media.updated'].includes(data.kind)&&data.message){
      const message=data.message
      const visible=this.raw.has(message.id)
      const min=Math.min(...[...this.raw.values()].map(m=>m.sequence))
      const max=Math.max(0,...[...this.raw.values()].map(m=>m.sequence))
      if(visible||(this.snapshot.historyMode==='latest'&&(!Number.isFinite(min)||message.sequence>=min))){
        if(this.absorb(message))this.render()
        if(message.speaker==='owner')void this.refreshReply(message.id)
      }else if(data.kind!=='message.edited'&&data.kind!=='message.media.updated'&&message.sequence>max)this.patch({newMessages:true,hasLater:this.raw.size>0})
    }
    if(id&&data.kind==='turn.started'){this.running.add(id);this.markReplyState(id,'running',data.attempt_id);this.render()}
    if(id&&data.kind==='turn.status'){
      this.markReplyState(id,data.state,data.attempt_id,data.reason)
      if(data.state==='running')this.running.add(id)
      else {
        this.running.delete(id)
        if(data.state==='blocked'||data.state==='failed'){
          const reason=typeof data.reason==='string'?data.reason:''
          // DBG-01（包2 2026-11-16）：有脱敏具体原因（detail）时直接展示——不再一律"可在活动日志查看状态"
          const detail=typeof data.detail==='string'&&data.detail.trim()?data.detail.trim():''
          this.notify(reason==='SDK_PROBE_EVIDENCE_EXPIRED' ? sdkProbeExpired
            :reason.split(':')[0]==='DS_PROTOCOL_HISTORY_REQUIRES_NEW_WINDOW'
            ?'旧窗口缺少此前已发送的模型协议内容。请通过正常手动换窗选择原文后继续；已有历史保持不变，本轮没有发出模型请求。'
            :reason.split(':')[0]==='MODEL_VISION_UNAVAILABLE'
            ?'暂时无法核实模型的图片能力，本轮未发送；消息已保存，请稍后重试。'
            :detail
            ?`本轮暂未完成：${detail}`
            :'本轮暂未完成，可在活动日志查看状态')
          // The context event endpoint omits turn.status; retain failures from live
          // events and SSE replay so opening the activity panel does not hide them.
          const failure:ActivityItem={id:'turn-status:'+id+':'+(data.sequence??data.attempt_id??data.state),at:typeof data.occurred_at==='string'?time(data.occurred_at):'',t:'本轮未完成',d:[data.state,reason].filter(Boolean).join(' · ')}
          this.turnFailures.set(failure.id,failure)
          this.patch({activity:[failure,...this.snapshot.activity.filter(item=>item.id!==failure.id)]})
        }
      }
      this.render()
      this.refreshLatestReply(id)
    }
    if(id&&['turn.completed','turn.interrupted'].includes(data.kind)){this.running.delete(id);this.markReplyState(id,data.kind==='turn.completed'?'completed':'interrupted',data.attempt_id);this.render();this.refreshLatestReply(id);if(this.visibleTurn(id))this.refreshReasoning(id,data.attempt_id);void this.loadContext()}
    if(id&&data.kind?.startsWith('reasoning.')&&this.visibleTurn(id))this.applyReasoning(id,data)
    if(id&&data.kind==='turn.tool'){
      if(this.visibleTurn(id)){this.updateToolStep(id,data);this.render()}
    }
    if(id&&data.kind==='usage.updated'&&this.visibleTurn(id))void this.loadUsage(id)
    if(data.kind==='route.pending')this.patch({route:data})
    if(data.kind==='route.observed'&&data.already_switched===true&&data.scope!=='local')this.notify('Anthropic 已将本轮路由到其他型号，本轮已暂停。')
    if(data.kind==='route.resolved'){this.patch({route:null});if(data.message){this.absorb(data.message);this.render()}}
    if(data.kind==='system.alert.changed')void this.loadAlerts(this.alertsOpen)
    if(data.kind==='context.warning')void this.loadContext()
    if(data.kind==='window.rotated'){void this.loadRuntime();void this.loadContext()}
  }
  private visibleTurn(id:string) {return [...this.raw.values()].some(message=>message.turn_id===id)}
  private updateToolStep(turnId:string,data:Json) {
    const id=[data.attempt_id??'',data.request_id??'',data.tool_call_id??data.event_id??data.sequence].join(':')
    const steps=this.toolSteps.get(turnId)??[]
    const index=steps.findIndex(step=>step.id===id)
    if(index>=0&&(steps[index].sequence??0)>(data.sequence??0))return
    const tool=String(data.effective_tool??data.tool??'')
    // Historical lifecycle events can still carry the former Chinese label.
    const anchor=tool==='identity_milestone_write'
    const label=anchor ? (data.tool==='tool_define'?'读取工具定义 · ':'')+'我们的锚点'
      : String(data.label??data.effective_tool??data.tool??'工具')
    const state=data.phase==='error'||data.ok===false?'failed':data.phase==='result'&&data.ok===true?'completed':'running'
    const errors:Record<string,string>={TOOL_ARG_TYPE:'参数格式错误',TOOL_ARG_INVALID:'参数无效',TOOL_ARG_MISSING:'缺少参数',TOOL_ARG_UNKNOWN:'包含未知参数',TOOL_DEFINITION_NOT_SEEN:'尚未读取工具定义',TOOL_NOT_IN_ALLOWLIST:'本窗口未开放此工具',TOOL_UNAVAILABLE_IN_CALL:'通话期间不可用',I_FORBIDDEN:'无权访问该项',CANCELLED:'已取消'}
    const reason=data.error_code?(errors[data.error_code]?`${errors[data.error_code]}（${data.error_code}）`:String(data.error_code)):''
    const status=state==='failed'?'失败'+(reason?'：'+reason:''):state==='completed'?'完成':'进行中'
    const step:Step={id,sequence:data.sequence??0,at:steps[index]?.at??data.occurred_at,kind:'tool',state,label,text:label+(!anchor&&tool&&tool!==label?' · '+tool:'')+' · '+status}
    if(index<0)steps.push(step);else steps[index]=step
    this.toolSteps.set(turnId,steps)
  }
  private markReplyState(turnId:string,state:string,attemptId?:string,failureCode?:string) {
    for(const [id,m] of this.raw){if(m.speaker==='owner'&&m.turn_id===turnId){
      this.raw.set(id,{...m,reply_status:{...m.reply_status,state,attempt_id:attemptId??m.reply_status?.attempt_id,
        failure_code:state==='blocked'&&failureCode==='SDK_PROBE_EVIDENCE_EXPIRED'?failureCode:undefined,can_retry:false}})
      const refresh=this.replyRefreshes.get(id);if(refresh)refresh.dirty=true
    }}
  }
  private applyReasoning(id: string, event: Json) {
    const blocks = this.blocks.get(id) ?? []
    const current = blocks.find(b => b.id === event.block_id)
    const revision = event.block_revision
    const change = event.payload
    // Complete-only provider packets and older events can omit the text.
    // Recover those (and gaps on reconnect) from the existing turn endpoint.
    if (!event.block_id || !Number.isSafeInteger(revision) || !change ||
        (!current && event.kind !== 'reasoning.started' && event.kind !== 'reasoning.snapshot' && !(event.kind === 'reasoning.delta' && revision === 2)) ||
        (current && revision > current.revision + 1 && event.kind !== 'reasoning.snapshot')) {
      this.refreshReasoning(id, event.attempt_id)
      return
    }
    if (current && (revision < current.revision ||
        (revision === current.revision && (event.kind === 'reasoning.delta' || event.kind === 'reasoning.started')))) return
    const block = current ?? { id: event.block_id, attempt_id: event.attempt_id, visibility: 'summary', text: '', created_at:event.occurred_at }
    if (event.occurred_at) block.updated_at = event.occurred_at
    block.eventSequence = event.sequence
    block.revision = revision
    block.state = change.state ?? 'streaming'
    if (change.visibility) block.visibility = change.visibility
    if (block.visibility !== 'summary') block.text = ''
    else if (event.kind === 'reasoning.delta') block.text += change.delta
    else if (event.kind === 'reasoning.snapshot') block.text = change.text
    if (!current) this.blocks.set(id, [...blocks, block])
    this.render()
  }
  private acceptReasoningSnapshot(id: string, data: Json, readCursor: number, attempt?: string) {
    const activeAttempt = this.turnStates.get(id)?.attempt
    if (attempt && activeAttempt && attempt !== activeAttempt) return
    // An HTTP read begun before a stream update must not rewind the visible
    // prefix, resurrect a finished block, or remove a newly started one.
    const latest = new Map((this.blocks.get(id) ?? []).filter(b => !attempt || b.attempt_id === attempt).map(b => [b.id, b]))
    const merged = (data.blocks ?? []).map((incoming: Json) => {
      const live = latest.get(incoming.id)
      latest.delete(incoming.id)
      if (live && (incoming.revision < live.revision ||
          (incoming.revision === live.revision && (live.eventSequence > readCursor || (incoming.state === 'streaming' && live.state !== 'streaming'))))) return live
      return incoming
    })
    this.blocks.set(id, [...merged, ...latest.values()])
    for (const tool of data.tools ?? []) this.updateToolStep(id, tool)
    this.render()
  }
  private refreshReasoning(id:string,attempt?:string) {
    let entry=this.refreshes.get(id)
    if(!entry){entry={dirty:false,busy:false};this.refreshes.set(id,entry)}
    entry.dirty=true;entry.attempt=attempt??entry.attempt
    if(entry.busy)return
    entry.busy=true
    void (async()=>{
      try {
        while (entry!.dirty && this.started) {
          entry!.dirty = false
          const epoch = this.historyEpoch, readCursor = this.cursor, attempt = entry!.attempt
          const result = await this.request('/turns/'+encodeURIComponent(id)+'/reasoning'+(attempt?'?attempt_id='+encodeURIComponent(attempt):''))
          if (epoch === this.historyEpoch && this.visibleTurn(id)) this.acceptReasoningSnapshot(id, result, readCursor, attempt)
        }
      }
      catch {/* A failed projection does not discard saved messages. */}
      finally{entry!.busy=false;if(entry!.dirty&&this.started)this.refreshReasoning(id,entry!.attempt)}
    })()
  }
  private async loadUsage(id:string) {const epoch=this.historyEpoch;try{const data=await this.request('/turns/'+encodeURIComponent(id)+'/usage');if(epoch===this.historyEpoch&&this.visibleTurn(id))this.patch({usage:{...this.snapshot.usage,[id]:data}})}catch{}}
  loadSurfacedMemories = (turnId:string):Promise<Json> =>
    this.request('/conversations/primary/turns/'+encodeURIComponent(turnId)+'/memories')
  loadSurfacedMemoryDetail = (turnId:string,ref:string,cursor?:string,section:'memory'|'relations'|'source'='memory'):Promise<Json> =>
    this.request('/conversations/primary/turns/'+encodeURIComponent(turnId)+'/memories/'+encodeURIComponent(ref)+'?section='+section+(cursor?'&cursor='+encodeURIComponent(cursor):''))
  loadTurnDetails = async (id:string):Promise<void> => {
    if(this.detailsLoaded.has(id)||!this.visibleTurn(id))return
    const epoch=this.historyEpoch
    const currentAttempt=this.turnStates.get(id)?.attempt, readCursor=this.cursor
    const attempt=this.running.has(id)?currentAttempt:undefined
    const data=await this.request('/turns/'+encodeURIComponent(id)+'/reasoning'+(attempt?'?attempt_id='+encodeURIComponent(attempt):''))
    if(epoch!==this.historyEpoch||!this.visibleTurn(id)||currentAttempt!==this.turnStates.get(id)?.attempt)return
    this.acceptReasoningSnapshot(id,data,readCursor,attempt);this.detailsLoaded.add(id)
    await this.loadUsage(id)
  }
  private async extendHistory(direction:'before'|'after'):Promise<boolean> {
    if(this.historyFetching()||!this.started||(direction==='before'?!this.snapshot.hasEarlier:!this.snapshot.hasLater))return false
    const values=[...this.raw.values()].map(m=>m.sequence)
    const boundary=direction==='before'?Math.min(...values):Math.max(...values)
    if(!Number.isFinite(boundary))return false
    const epoch=this.historyEpoch,generation=this.generation
    this.patch({loadingEarlier:direction==='before',loadingLater:direction==='after',historyError:''})
    try{
      const data=await this.request('/conversations/primary/messages?limit='+HISTORY_PAGE_SIZE+'&'+direction+'='+boundary)
      if(epoch!==this.historyEpoch||generation!==this.generation||!this.started)return false
      if(!Array.isArray(data.messages))throw new Error('历史记录暂不可用，请重试')
      for(const message of data.messages)this.absorb(message,false)
      this.patch(direction==='before'?{hasEarlier:data.has_earlier??data.messages.length>=HISTORY_PAGE_SIZE}:{hasLater:data.has_later??data.messages.length>=HISTORY_PAGE_SIZE})
      this.render();return true
    }catch(error){if(epoch===this.historyEpoch&&generation===this.generation)this.patch({historyError:(error as Error).message});return false}
    finally{if(epoch===this.historyEpoch&&generation===this.generation&&this.started){this.patch({loadingEarlier:false,loadingLater:false});this.drainHistoryEvents()}}
  }
  loadEarlier = ():Promise<boolean> => this.extendHistory('before')
  loadLater = ():Promise<boolean> => this.extendHistory('after')
  private scheduleEstimate() {if(this.disposed)return;this.estimateGeneration++;this.patch({draftEstimate:null});clearTimeout(this.estimateTimer);this.estimateTimer=setTimeout(()=>void this.estimate(),250)}
  setDraft = (draft:string) => {this.draftRevision++;this.patch({draft});this.scheduleEstimate()}
  setComposing = (composing:boolean) => this.patch({composing})
  private async estimate() {
    const generation=this.estimateGeneration, revision=this.draftRevision
    if(!this.snapshot.draft.trim())return
    const attachments=this.settledAttachments().filter(a=>a.status==='ready').map(a=>({asset_id:a.assetId}))
    const signature=JSON.stringify(attachments),modelSignature=JSON.stringify(this.runtime)
    try {
      const data=await this.request('/token-estimates',this.json('POST',{conversation_id:'primary',client_draft_revision:revision,content:this.snapshot.draft,attachments,include_request_estimate:true}))
      if(generation!==this.estimateGeneration||revision!==this.draftRevision||data.client_draft_revision!==revision)return
      if(signature!==JSON.stringify(this.settledAttachments().filter(a=>a.status==='ready').map(a=>({asset_id:a.assetId})))||modelSignature!==JSON.stringify(this.runtime))return
      this.patch({draftEstimate:data.estimate??null})
    } catch {/* Estimates must not gate sending. */}
  }
  // R5（2026-10-23）：无转写语音可发——ASR failed/uncertain 的语音附件照常发送（服务端
  // 持可信状态：无转写走按需深听路径；unknown 绝不自动重放转写防双收费）。图片仍须 ready。
  /** A chip being removed is still on the server, but the user asked for it to go: it is neither sent nor estimated. */
  private settledAttachments = () => this.snapshot.attachments.filter(a => !a.removal)
  private sendableAttachments = () => this.settledAttachments().filter(a => a.kind !== 'voice' ? a.status === 'ready' : a.status !== 'uploading' && a.status !== 'transcribing' && Boolean(a.assetId))
  get canSend() {
    return this.snapshot.ready && !this.redirecting && !this.snapshot.composing && !this.snapshot.sending && !this.historyFetching()
      && (Boolean(this.pending && !this.pending.confirmedUnsent)
        || canSend(this.snapshot.draft, { composing:false, hasAttachment:this.sendableAttachments().length>0 }))
  }
  send = async () => {
    if(!this.canSend)return
    const draft=this.snapshot.draft
    if(this.routeEdit){
      const revision=this.draftRevision;this.patch({sending:true})
      try{const result=await this.request('/route-decisions/'+encodeURIComponent(this.routeEdit),this.json('POST',{choice:'edit',content:draft}));this.absorb(result.message);this.routeEdit=null;if(revision===this.draftRevision)this.setDraft('');this.patch({route:null});this.render()}catch(e){this.report(e)}finally{this.patch({sending:false})}
      return
    }
    const entries=this.sendableAttachments()
    const previous=this.pending
    const changedAfterRejection = previous?.confirmedUnsent && (
      buildOutgoingDraft(draft, previous.id).content !== previous.body.content
      || entries.length !== previous.entries.length
      || entries.some((entry,index) => entry.assetId !== previous.entries[index]?.assetId || entry.kind !== previous.entries[index]?.kind)
    )
    if (!previous || changedAfterRejection || (previous.entries.length === 0 && draft !== '' && draft !== previous.draft)) {
      const id=operationId()
      const body:Json=buildOutgoingDraft(draft,id)
      if(entries.length){delete body.kind;body.attachments=entries.map(a=>({asset_id:a.assetId,presentation:a.kind}))}
      this.pending={id,draft,revision:this.draftRevision,entries,body,confirmedUnsent:false}
    }
    const pending=this.pending!,generation=this.generation
    pending.confirmedUnsent=false
    this.patch({sending:true,notice:''})
    try{
      const data=await this.request('/conversations/primary/messages',this.json('POST',pending.body,{'Idempotency-Key':pending.id}))
      if(typeof data.message?.id!=='string'||typeof data.message?.revision?.content!=='string')throw new Error('消息回执不完整，发送结果尚未确认')
      this.absorb(data.message);this.render()
      if(this.pending===pending)this.pending=null
      if(this.draftRevision===pending.revision&&this.snapshot.draft===pending.draft)this.setDraft('')
      this.patch({attachments:this.snapshot.attachments.filter(a=>!pending.entries.includes(a))})
    }catch(e){
      const error=e as Error & {status?:number;code?:string}
      if (pending.entries.length > 0 && error.code) {
        // These Host errors precede message acceptance. An unclassified or
        // missing receipt keeps the original attachments available for replay.
        pending.confirmedUnsent = error.status === 503 && error.code === 'asset_master_commit_failed'
          || error.status !== undefined && error.status >= 400 && error.status < 500 && preAcceptanceRejectionCodes.has(error.code)
      }
      this.report(e,'；草稿已保留，可以重试')
    }
    finally{if(generation===this.generation)this.patch({sending:false})}
  }
  editMessage = async (id:string,content:string,resend=false,expectedRevision?:number):Promise<boolean> => {
    const raw=this.raw.get(id);if(!raw||raw.speaker!=='owner'||this.editBusy.has(id)||this.redirecting||!this.snapshot.ready)return false
    if(content!==raw.revision.content&&raw.mutation_status?.can_edit!==true){this.notify('这条消息已派发或编辑资格尚未确认，不能修改已发送的内容。');return false}
    let operation=this.edits.get(id)
    if(operation&&(operation.content!==content||operation.resend!==resend)){
      this.notify('上次提交结果尚未确认，请先按原提交内容重试，确认后再修改。');return false
    }
    if(!operation){
      if(!resend&&content===raw.revision.content)return true
      operation={key:operationId(),content,revision:expectedRevision??raw.current_revision,resend}
      this.edits.set(id,operation)
    }
    this.editBusy.add(id);const refresh=this.replyRefreshes.get(id);if(refresh)refresh.dirty=true
    this.patch({notice:''});this.render()
    try{
      const result=await this.request('/conversations/primary/messages/'+encodeURIComponent(id)+(operation.resend?'/retry':''),
        this.json(operation.resend?'POST':'PUT',{content:operation.content},{'If-Match':'"'+operation.revision+'"','Idempotency-Key':operation.key}))
      if(!result.message)throw new Error('提交结果尚未确认，请重试')
      this.absorb(result.message);this.edits.delete(id)
      void this.refreshReply(id)
      this.notify(operation.resend?'已重新发起回复':'修改已保存')
      return true
    }catch(error){
      const e=error as Error&{status?:number;code?:string}
      if(e.status&&e.status<500){this.edits.delete(id);void this.refreshReply(id)}
      this.report(e,'；编辑内容已保留')
      return false
    }finally{this.editBusy.delete(id);this.render()}
  }
  retryMessage = async (id:string):Promise<boolean> => {
    const pending=this.edits.get(id)
    return this.editMessage(id,pending?.content??this.originalText(id),pending?.resend??true,pending?.revision)
  }
  messageRevision = (id:string):number => this.edits.get(id)?.revision??this.raw.get(id)?.current_revision??0
  editText = (id:string):string => this.edits.get(id)?.content??this.originalText(id)
  originalText = (id:string) => this.raw.get(id)?.revision.content??''
  stopTurn = async (id:string) => {try{await this.request('/turns/'+encodeURIComponent(id)+'/stop',{method:'POST'})}catch(e){this.report(e)}}
  queue = async (file:Blob,name:string,kind:'image'|'voice'='image') => {
    if(this.snapshot.attachments.some(a=>a.kind==='voice')||(kind==='voice'&&this.snapshot.attachments.length)){this.notify('请先发送或移除当前附件');return}
    const attachment:Attachment={id:operationId(),file,name,kind,status:'uploading',operationId:operationId()}
    this.patch({attachments:[...this.snapshot.attachments,attachment]});await this.upload(attachment)
  }
  isAttachmentLocked = (id:string) => Boolean(this.pending && !this.pending.confirmedUnsent && this.pending.entries.some(a=>a.id===id))
  removeAttachment = (id:string) => {
    if(this.isAttachmentLocked(id))return
    const a=this.snapshot.attachments.find(a=>a.id===id)
    if(!a||a.removal==='pending')return
    if(a.uploadRejected){this.forgetAttachment(a);return}
    // The staged upload belongs to the server: the chip only goes away once it acknowledged the discard.
    a.removal='pending';this.patch({attachments:[...this.snapshot.attachments]});this.scheduleEstimate()
    // Without an upload receipt there is no asset to discard yet: upload() discards once the receipt
    // arrives (an upload still in flight, or one retried here under the same asset key).
    if(a.assetId)void this.discard(a);else if(!a.busy)void this.upload(a)
  }
  /** An unsent file must not outlive its draft; the server's own sweep covers drafts abandoned by a closed page. */
  private async discard(a:Attachment) {
    try { await this.request('/assets/'+encodeURIComponent(a.assetId!)+'?staged=1',{method:'DELETE'}) }
    catch(error) {
      if(error instanceof LifecycleEnded)return
      const e=error as Error & {status?:number;code?:string}
      if(e.status!==404&&!(e.status===409&&e.code==='asset_not_staged')){
        // Not reliably received: the chip stays so the removal can be retried, and it is never sent.
        if(this.snapshot.attachments.includes(a)){a.removal='unconfirmed';this.patch({attachments:[...this.snapshot.attachments]});this.scheduleEstimate()}
        this.notify(e.status===409?'服务器没有删除这份附件：它已被发出的消息引用':'附件还没有从服务器移除，请点 × 重试')
        return
      }
    }
    this.forgetAttachment(a)
  }
  private forgetAttachment(a:Attachment) {
    this.patch({attachments:this.snapshot.attachments.filter(x=>x.id!==a.id)});this.scheduleEstimate()
  }
  retryAttachment = async (id:string) => {const a=this.snapshot.attachments.find(a=>a.id===id);if(a&&!this.isAttachmentLocked(id))await this.upload(a)}
  private async upload(a:Attachment) {
    if(a.busy)return
    a.busy=true;a.uploadRejected=false;a.status='uploading';this.patch({attachments:[...this.snapshot.attachments]})
    try{
      // Staged: the file stays on estómago and reaches Mariposa only when the message is actually sent.
      if(!a.assetId){const asset=await this.request('/assets?purpose='+(a.kind==='voice'?'chat_voice':'chat_image')+'&staged=1',{method:'POST',headers:{'Content-Type':'application/octet-stream','Idempotency-Key':a.operationId},body:a.file});a.assetId=asset.asset_id}
      // Removing an upload invalidates the draft; a late upload receipt must not start paid ASR.
      if(a.removal||!this.snapshot.attachments.includes(a)){if(a.assetId)await this.discard(a);return}
      if(a.kind==='voice'){
        a.status='transcribing';this.patch({attachments:[...this.snapshot.attachments]})
        a.transcriptionId??=operationId()
        await this.request('/assets/'+encodeURIComponent(a.assetId!)+'/transcribe',this.json('POST',{conversation_id:'primary'},{'Idempotency-Key':a.transcriptionId}))
      }
      a.status='ready'
    }catch(error){
      if(error instanceof LifecycleEnded)return
      const e=error as Error&{code?:string;status?:number};a.error=e.message
      a.status=['voice_transcription_unconfirmed','siren_outcome_unknown'].includes(e.code??'')?'uncertain':'failed'
      if(!a.assetId){
        // These upload rejections occur before an asset is created. Transport failures can lose a receipt.
        a.uploadRejected=[400,413,415,422].includes(e.status??0)
        if(a.removal==='pending'){
          if(a.uploadRejected)this.forgetAttachment(a)
          else a.removal='unconfirmed'
        }
      }
      if(e.code&&a.status==='failed')a.transcriptionId=undefined
    }finally{a.busy=false;this.patch({attachments:[...this.snapshot.attachments]});this.scheduleEstimate()}
  }
  loadRuntime = async () => {
    try {
      const data=await this.request('/runtime-settings');this.runtime=data
      const editable=data.driver==='openrouter'
      let exact=editable?data.or_model?.effective:data.driver==='claude-agent-sdk'?data.sdk_model:null
      if(!editable && data.driver!=='claude-agent-sdk'){try{const c=await this.request('/conversations/primary/context-records');if(c.driver===data.driver)exact=c.exactModel}catch{}}
      const ids=[...new Set<string>([...(editable?data.model_options??[]:data.driver==='claude-agent-sdk'?data.sdk_model_options??[]:[]),exact].filter((x):x is string=>typeof x==='string'&&x.length>0))]
      const efforts:string[]=(editable || data.driver==='claude-agent-sdk')?(data.effort_options??[]).filter((e:string)=>e!=='default'):[]
      const current=data.reasoning_effort?.override??data.reasoning_effort?.effective??'default'
      this.patch({modelIds:ids,models:ids.length?ids.map(shortModel):['未配置'],model:Math.max(0,ids.indexOf(exact)),efforts,effort:efforts.indexOf(current),canConfigure:editable || data.driver==='claude-agent-sdk'})
    }catch(e){this.report(e)}
  }
  accessSettings = (): Promise<Json> => this.request('/runtime-settings')
  accountSettings = (): Promise<Json> => this.request('/auth/account')
  setAccount = (username: string, password: string, confirmation: string): Promise<Json> =>
    this.request('/auth/account', this.json('PUT', { username, password, confirm_password: confirmation }))
  setAccessPolicy = async (policy: 'configured' | 'subscription-first'): Promise<void> => {
    await this.request('/runtime-settings', this.json('PUT', { access_policy: policy }))
    await this.loadRuntime()
  }
  setModel = async (index:number) => {
    if(!this.snapshot.canConfigure){this.notify('当前通道不支持此处切换模型');return}
    const id=this.snapshot.modelIds[index];if(!id)return
    try{await this.request('/runtime-settings',this.json('PUT',this.runtime?.driver==='claude-agent-sdk'?{sdk_model:id}:{or_model:id}));this.estimateGeneration++;await this.loadRuntime();this.notify('模型已选择，下一次回复使用；当前上下文继续保留')}catch(e){this.report(e)}
  }
  setEffort = async (index:number) => {
    if(!this.snapshot.canConfigure)return
    const effort=index===-1?'default':this.snapshot.efforts[index];if(!effort)return
    try{await this.request('/runtime-settings',this.json('PUT',{reasoning_effort:effort}));this.estimateGeneration++;await this.loadRuntime()}catch(e){this.report(e)}
  }
  loadContext = async () => {
    try{const c=await this.request('/conversations/primary/context-records');this.patch({context:{used:number(c.context?.estimatedInput),limit:number(c.context?.hardCapacity),lastActual:number(c.context?.lastActualInput),soft:number(c.context?.effectiveSoft),cacheRead:number(c.cache?.lastRead),reference:number(c.context?.uiReference)||null}})}catch{}
  }
  loadPanel = async (kind:'bench'|'log') => {
    const request=++this.panelRequest
    this.patch({panelNote:'正在读取…'})
    try{
      if(kind==='bench'){
        const data=await this.request('/content/creations?limit=100')
        if(request!==this.panelRequest)return
        this.patch({workbench:(data.items??[]).map((x:Json)=>({imageAuthor:x.work_kind==='image' ? (x.creator==='qiaosheng'?'qiaosheng':'jiaming') : undefined,id:x.id,t:x.title||'未命名作品',d:({image:'图片作品',video:'视频作品',html:'小作品'} as Json)[x.work_kind]||'',at:new Date(x.created_at).toLocaleDateString(),icon:x.icon_asset_id?'/api/v1/assets/'+encodeURIComponent(x.icon_asset_id)+'/content':undefined,href:x.work_asset_id?'/api/v1/assets/'+encodeURIComponent(x.work_asset_id)+'/'+(x.work_kind==='html'?'preview':'content'):undefined})),panelNote:data.items?.length?'':'还没有作品'})
      }else{
        const data=await this.request('/conversations/primary/context-records/events?last=1&limit=30')
        if(request!==this.panelRequest)return
        const labels:Json={'archive.sync':'原文同步','context.warning':'上下文提示','review.sent':'换窗检查','review.failed':'检查未完成','window.rotated':'已换窗','system.notice':'系统通知'}
        const events=(data.events??[]).slice().reverse().map((e:Json)=>({id:e.eventId,at:time(e.occurredAt),t:labels[e.kind]??e.kind,d:typeof e.payload?.state==='string'?e.payload.state:(typeof e.payload?.text==='string'?e.payload.text:'')}))
        const usage=Object.entries(this.snapshot.usage).map(([id,value])=>({id:'usage:'+id,at:'',t:'整轮实际用量',d:`输入 ${value.totals?.input_tokens ?? '未知'} · 输出 ${value.totals?.output_tokens ?? '未知'}`}))
        const failures=[...this.turnFailures.values()].reverse()
        this.patch({activity:[...failures,...events,...usage],panelNote:failures.length||events.length||usage.length?'':'暂无活动记录'})
      }
    }catch(e){if(!(e instanceof LifecycleEnded)&&request===this.panelRequest)this.patch({panelNote:(e as Error).message})}
  }
  beginSelection = () => {this.selectionKey??=operationId();this.patch({selectionMode:true})}

  /** 相册整改 R5（复审 2026-11-08）：聊天图片收藏——把消息里的图片收入"我们的相册"
   *  （important_photos）。逐资产建条目（服务端同 (kind,asset) 幂等）；留言不在此处
   *  编造，收藏后可在相册里补。失败如实提示，不影响聊天。 */
  favoriteImages = async (assetIds: string[]) => {
    if (assetIds.length === 0) { this.notify('这条消息没有可收藏的图片'); return }
    const key = 'ui-fav:' + operationId()
    let done = 0
    for (const assetId of assetIds) {
      try {
        const res = await fetch('/api/v1/content/albums/important_photos/entries', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `${key}:${assetId}` },
          body: JSON.stringify({ asset_id: assetId }),
        })
        if (res.status === 201 || res.status === 200) done++
        else {
          const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } }
          this.notify(body.error?.message ?? (`收藏未完成（${res.status}）`))
          return
        }
      } catch { this.notify('收藏暂不可达，稍后可重试'); return }
    }
    this.notify(done > 0 ? `已收藏 ${done} 张到「我们的相册」` : '收藏未完成')
  }

  /** 相册重构 P4：把当前多选消息存为对话存档（争吵/甜蜜）。争吵存档服务端会先停止
   *  正在输出的回复；成功后退出多选并提示一次（03 §3.1/§4：双状态如实分开显示）。 */
  archiveSelection = async (kind: 'quarrel' | 'sweet') => {
    const ids = [...this.snapshot.selected]
    if (ids.length === 0) { this.notify('先选择要存档的消息'); return }
    const label = kind === 'quarrel' ? '争吵' : '甜蜜'
    if (!confirm(`把所选 ${ids.length} 条消息存入「${label}存档」？${kind === 'quarrel' ? '未开始派发的回复会停止；已开始生成的按 2026-11-15 裁定跑完（不再中断）。' : ''}`)) return
    try {
      const res = await fetch('/api/v1/archives', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `ui-archive:${this.selectionKey ?? operationId()}` },
        body: JSON.stringify({ kind, message_ids: ids }),
      })
      const body = (await res.json().catch(() => ({}))) as { error?: { message?: string }; stopped?: boolean }
      if (res.status !== 201 && res.status !== 200) {
        this.notify(body.error?.message ?? (`存档未完成（${res.status}）${body.stopped ? '；输出已停止' : ''}`))
        return
      }
      this.notify(`${label}存档已保存（${ids.length} 条）${body.stopped ? '；当前输出已停止' : ''}`)
      this.patch({ selectionMode: false, selected: new Set() })
      this.selectionKey = null
    } catch {
      this.notify('存档暂不可达，选择已保留——稍后重试')
    }
  }
  select = (id: string | string[]) => {
    const ids = typeof id === 'string' ? [id] : id
    const selected = new Set(this.snapshot.selected)
    const remove = ids.every(key => selected.has(key))
    for (const key of ids) { if (remove) selected.delete(key); else selected.add(key) }
    this.selectionKey ??= operationId()
    this.patch({selected, selectionMode:true})
  }
  cancelSelection = () => {this.selectionKey=null;this.patch({selected:new Set(),selectionMode:false})}
  /** 手动换窗策略（她 2026-10-19 裁定）：选集确认即换窗——确认返回 rotated=false
   *  （无被阻断输入、窗口还开着）时主动调 /rotate 立即换，不等 600k 软线兜底。 */
  rotateNow = async () => {
    try {
      const runtime=await this.request('/conversations/primary/runtime')
      const id=runtime.active_window?.id
      if(!id){this.notify('当前没有活动窗口');return}
      const res=await this.request('/windows/'+encodeURIComponent(id)+'/rotate',this.json('POST',{}))
      this.notify(res?.window?.id?'已换窗':'换窗结果未知，请看活动记录')
      void this.loadContext()
    }catch(e){if(e instanceof LifecycleEnded)throw e;this.notify('换窗未执行：'+(e as Error).message);throw e}
  }
  confirmSelection = async (empty=false) => {
    if(this.selectionBusy)return
    this.selectionBusy=true
    try {
      const runtime=await this.request('/conversations/primary/runtime')
      let id=runtime.active_window?.id
      if(!id){const pending=await this.request('/conversations/primary/context-selection');id=pending.selection?.source_window_id}
      if(!id){this.notify('当前没有需要换窗的历史');return}
      const items=empty?[]:[...this.snapshot.selected].map(id=>this.raw.get(id)).filter(Boolean).map(m=>({message_id:m!.id,revision:m!.revision.revision,content_hash:m!.revision.content_hash}))
      if(!items.length&&!empty){this.notify('请选择历史，或明确选择不带历史');return}
      if(!empty)await this.request('/windows/'+encodeURIComponent(id)+'/context-selection/preview',this.json('POST',{conversation_id:'primary',items}))
      const confirmed=await this.request('/windows/'+encodeURIComponent(id)+'/context-selection/confirm',this.json('POST',{conversation_id:'primary',items,explicit_empty:empty,idempotency_key:this.selectionKey??=operationId()}))
      if(typeof confirmed.selection?.rotated!=='boolean')throw new Error('选集回执不完整，换窗结果尚未确认')
      // 确认结果的唯一合同是 selection.rotated；已换窗时不得再次操作新窗口。
      if(confirmed.selection.rotated){this.notify('已换窗');void this.loadContext()}
      else{this.notify('选集已确认，正在换窗…');await this.rotateNow()}
      this.cancelSelection()
    }catch(e){this.report(e)}finally{this.selectionBusy=false}
  }
  resolveRoute = async (choice:'cancel'|'edit'|'approve') => {
    const route=this.snapshot.route;if(!route)return
    if(choice==='edit'){
      const original=[...this.raw.values()].find(m=>m.turn_id===route.turn_id&&m.speaker==='owner')
      this.routeEdit=route.decision_id;this.setDraft(original?.revision.content??'');this.patch({route:null});this.notify('修改后点发送，将保存为原消息的新修订');return
    }
    // approve：接受路由结果并继续（同轮续跑；部分回答保留为已中断，新回答为独立消息）
    try{await this.request('/route-decisions/'+encodeURIComponent(route.decision_id),this.json('POST',{choice}));this.patch({route:null})}catch(e){this.report(e)}
  }
  setAlertsOpen = (open:boolean) => {this.alertsOpen=open;if(open)void this.loadAlerts()}
  loadAlerts = (list=true):Promise<void> => {
    // 同时只保留一次请求；SSE burst 合并为一次后续重查，旧响应不覆盖新快照。
    this.alertsDirty=true;this.alertsListRequested ||= list
    if(this.alertsRefresh)return this.alertsRefresh
    this.alertsRefresh=(async()=>{
      do{
        this.alertsDirty=false
        const includeList=this.alertsListRequested;this.alertsListRequested=false
        try{
          const summary=await this.request('/system-alerts/summary')
          this.patch({unreadAlerts:summary.unread_anomaly_count??0,openAlerts:summary.open_count??0,alertsError:''})
          if(includeList){
            const data=await this.request('/system-alerts?lifecycle=all&limit=50')
            this.alertsCursor=data.next_cursor??null
            this.patch({alerts:data.items??[],alertsHasMore:Boolean(data.has_more)})
          }
        }catch(error){if(error instanceof LifecycleEnded)return;this.patch({alertsError:'系统异常状态暂时无法读取，请重试'})}
      }while(this.alertsDirty&&!this.redirecting)
    })().finally(()=>{this.alertsRefresh=null})
    return this.alertsRefresh
  }
  loadMoreAlerts = async () => {
    const cursor=this.alertsCursor;if(!cursor)return
    try{
      const data=await this.request('/system-alerts?lifecycle=all&limit=50&cursor='+encodeURIComponent(cursor))
      if(this.alertsCursor!==cursor)return // 新快照已替换列表，旧续页不得混入。
      const known=new Set(this.snapshot.alerts.map(a=>a.alert_id))
      this.alertsCursor=data.next_cursor??null
      this.patch({alerts:[...this.snapshot.alerts,...(data.items??[]).filter((a:Json)=>!known.has(a.alert_id))],alertsHasMore:Boolean(data.has_more),alertsError:''})
    }catch(error){if(error instanceof LifecycleEnded)return;this.patch({alertsError:'更早的系统异常暂时无法读取，请重试'})}
  }
  markAlertsRead = async () => {
    try{await this.request('/system-alerts/read',this.json('POST',{items:this.snapshot.alerts.map(a=>({alert_id:a.alert_id,seen_event_sequence:a.last_event_sequence}))}));await this.loadAlerts()}catch(e){this.report(e)}
  }
}

import type { HeartbeatProjection, HeartbeatSource, HeartbeatSpeechSlice } from '../../../../../packages/contracts/src/heartbeat.ts';
import { toolCapability } from '../../capabilities/domain-factory.ts';
import type { CapabilityRegistry } from '../../capabilities/registry.ts';
import type { ToolExecContext, ToolExecResult } from '../../capabilities/contracts.ts';
import { tx, type Db } from '../../db/connection.ts';
import type { EventService, StreamEventRow } from '../../events/service.ts';
import { contentForward, type ContentClient } from '../../integrations/content/client.ts';
import { CONTENT_OPERATION_TARGET } from '../../integrations/content/coordinator.ts';
import { recoverMomentEdits } from '../../integrations/content/moment-edit-outbox.ts';
import { unwrapToolInvocation } from '../../capabilities/model-arguments.ts';
import { windowDiaryIds, windowDiaryDrawExclusions } from '../../memory-surfacing/window-coverage.ts';
import type { MediaService } from '../../media/assets.ts';
import { HEARTBEAT_CHAT_REVEAL_SOURCE, type MessageService } from '../../messages/service.ts';
import type { ManifestEntry } from '../../context/review-policy.ts';
import type { CarryPlan } from '../../context/carry-images.ts';
import { ContractError } from '../../runtime/or-contract.ts';
import type { OrMessage } from '../../runtime/or-payload.ts';
import { readTurnCompletion } from '../../runtime/turn-completion.ts';
import { isMorningWakeRun } from '../../runtime/wake-activity.ts';
import { modelClockText } from '../../time/context.ts';
import { genId } from '../../util/id.ts';
import type { ArchiveService } from '../archives/service.ts';
import { OidoSourceRepository } from '../oido/source-repository.ts';
import { canDrawHeartbeat, canStartChatDraw, drawRoundId, heartbeatBusinessDate, heartbeatContentKindAtPath, heartbeatContentSourcePath,
  DIARY_READ_TARGET, HEARTBEAT_DRAW_TOOL, HeartbeatCards, RESERVED_NOTE_IDENTITY, type HeartbeatMode, type HeartbeatRun, type HeartbeatSpeechHold } from './service.ts';
export { heartbeatBusinessDate } from './service.ts';
import { HeartbeatSources, heartbeatCardByteLimit } from './sources.ts';
import { heartbeatActions } from './actions.ts';

export { HEARTBEAT_DRAW_TOOL } from './service.ts';
const PROJECTION_TARGET = 'content_heartbeat_projection';
const DIARY_DISPATCH_TARGET = 'mariposa.heartbeat_diary_dispatch';
const MEMORY_DISPATCH_TARGET = 'mariposa.heartbeat_memory_dispatch';
const WISHSTAR_DISPATCH_TARGET = 'superposition.heartbeat_star_dispatch';
const READING_DISPATCH_TARGET = 'antinomy.heartbeat_highlight_dispatch';
const LIVING_ROOM_DISPATCH_TARGET = 'zashidele.heartbeat_moment_dispatch';
const SOURCE_DISPATCH_TARGETS = [
  DIARY_DISPATCH_TARGET, MEMORY_DISPATCH_TARGET, WISHSTAR_DISPATCH_TARGET, READING_DISPATCH_TARGET, LIVING_ROOM_DISPATCH_TARGET,
] as const;
type RemoteDispatchTarget = typeof SOURCE_DISPATCH_TARGETS[number];

/** Host tail event. The clock is read when this run is prepared for dispatch; the
 *  frozen system prefix is never rebuilt to carry a time. */
function wakeEvent(now: Date | undefined, body: readonly string[]): string {
  // The leading marker is the stable host-source label; only the clock after it changes per run.
  return [`[心跳唤醒] ${modelClockText((now ?? new Date()).toISOString(), 'Asia/Shanghai')}`, ...body].join('\n');
}

function plainText(message: OrMessage | undefined): string {
  if (!message) return '';
  if (typeof message.content === 'string') return message.content;
  return message.content?.map(block => block.type === 'text' ? block.text : '').join('') ?? '';
}

function cardOperations(messages: OrMessage[]): string[] {
  return messages.flatMap(message => {
    if (message.role !== 'tool' || typeof message.tool_call_id !== 'string') return [];
    const text = plainText(message);
    if (!text.includes('"heartbeat_card"')) return [];
    try {
      const result = JSON.parse(text) as { heartbeat_card?: { operation_id?: string } };
      return result.heartbeat_card?.operation_id === message.tool_call_id ? [message.tool_call_id] : [];
    } catch { return []; }
  });
}

type HeartbeatFinish = {
  runId: string;
  conversationId: string;
  turnId: string;
  attemptId: string;
  hostText: string;
  finalMessages: OrMessage[];
  responseOffset?: number;
  mode: HeartbeatMode;
  completed: boolean;
  hadSent: boolean;
  terminal?: NonNullable<HeartbeatProjection['terminal']>;
  /** A stop condition at publication time: generated speech is neither sent now, resent later, nor shown as a reply. */
  speechHold?: HeartbeatSpeechHold | null;
  morningWake?: boolean;
};

export class HeartbeatRuntime {
  private readonly db: Db;
  private readonly content: ContentClient | null;
  private readonly media: MediaService;
  private readonly messages: MessageService;
  private readonly events: EventService;
  readonly cards: HeartbeatCards;
  readonly sources: HeartbeatSources;
  private latestAlbumContext: { requestId: string; seen: Set<string> } | undefined;
  private readonly liveSourceDispatches = new Set<string>();
  private readonly contentDispatches = new Map<string, () => void>();
  private readonly nativeQueries = new Map<string, AbortController>();
  private diaryReadWork: Promise<void> | null = null;
  private diaryReadPending = false;
  private readonly diaryReadStop = new AbortController();
  private readonly liveImages = new Map<string, { conversationId: string; ids: string[] }>();
  private readonly sourceGates = new Map<string, Promise<void>>();

  constructor(
    db: Db,
    content: ContentClient | null,
    media: MediaService,
    archives: ArchiveService,
    messages: MessageService,
    events: EventService,
    external?: ConstructorParameters<typeof HeartbeatSources>[4],
  ) {
    this.db = db;
    this.content = content;
    this.media = media;
    this.messages = messages;
    this.events = events;
    this.sources = new HeartbeatSources(content, media, archives, messages, { ...external, voice: new OidoSourceRepository(db) });
    this.cards = new HeartbeatCards(db, Date.now, source => this.sources.candidateEnabled(source)
      && (source.kind !== 'album' || this.windowAlbumAllows(source)));
  }

  async begin(input: { runId: string; conversationId: string; windowId?: string; signal: AbortSignal; now?: () => Date; morningWake?: boolean; allowDraw?: boolean }): Promise<{
    mode: HeartbeatMode; hostText: string; unavailable?: HeartbeatSource['kind'][];
  }> {
    const businessDate = heartbeatBusinessDate(input.now?.());
    const unavailable: HeartbeatSource['kind'][] = [];
    const windowId = input.windowId ?? this.activeWindowId(input.conversationId);
    const candidates = await this.todayCandidates(input.conversationId, windowId, businessDate, input.signal, unavailable);
    if (input.signal.aborted) return { mode: 'unprepared', hostText: '' };
    const run = this.cards.begin({ runId: input.runId, businessDate, candidates,
      seenDiaries: windowDiaryDrawExclusions(this.db, windowId) });
    if (!run) return { mode: 'unprepared', hostText: '', unavailable };
    let effectiveMode = run.mode;
    if (input.morningWake && effectiveMode === 'draw' && input.allowDraw === false) {
      effectiveMode = 'unprepared';
      this.db.prepare('UPDATE heartbeat_runs SET mode=? WHERE run_id=?').run(effectiveMode, input.runId);
    }
    if (!input.morningWake && (effectiveMode === 'unprepared' || effectiveMode === 'source_unavailable')) {
      return { mode: effectiveMode, hostText: '', unavailable };
    }
    const now = input.now?.();
    let hostText: string;
    if (input.morningWake) {
      if (effectiveMode === 'draw') {
        hostText = wakeEvent(now, [
          '醒了，这是今天的晨间活动机会。可以直接找乔乔说话，也可以先抽一张，再决定要不要找她；也可以安静结束。',
          `可抽号码：${run.deck!.availableNumbers.join('、')}。`,
          '这一轮的聊天正文会直接发给乔乔。',
        ]);
      } else if (effectiveMode === 'exhausted_keepwarm') {
        hostText = wakeEvent(now, [
          '醒了，这是今天的晨间活动机会。今天十张牌已经全部交付，本轮不能再抽牌；可以直接找乔乔说话，也可以安静结束。',
          '这一轮的聊天正文会直接发给乔乔。',
        ]);
      } else {
        const reasonLine = input.allowDraw === false
          ? '当前窗口未装载抽牌工具，本轮不能抽牌；可以直接找乔乔说话，也可以安静结束。'
          : effectiveMode === 'source_unavailable'
            ? '今天牌组里已没有可用的牌，本轮不能抽牌；可以直接找乔乔说话，也可以安静结束。'
            : '今天凑不够十张可用卡源，本轮不能抽牌；可以直接找乔乔说话，也可以安静结束。';
        hostText = wakeEvent(now, [
          `醒了，这是今天的晨间活动机会。${reasonLine}`,
          '这一轮的聊天正文会直接发给乔乔。',
        ]);
      }
    } else {
      hostText = effectiveMode === 'exhausted_keepwarm'
        ? wakeEvent(now, ['今天十张牌已经全部交付。请回复 1 保温。'])
        : wakeEvent(now, [
          '醒了。可以直接找乔乔说话，也可以先抽一张，再决定要不要找她；也可以安静结束。',
          `可抽号码：${run.deck!.availableNumbers.join('、')}。`,
          '这一轮的聊天正文会直接发给乔乔。',
        ]);
    }
    this.db.prepare('UPDATE heartbeat_runs SET invite_text=COALESCE(invite_text,?) WHERE run_id=?').run(hostText, input.runId);
    return { mode: effectiveMode, hostText, ...(unavailable.length ? { unavailable } : {}) };
  }

  /** Today's fixed deck, or the ten candidates to fix it with when it does not exist yet. */
  private async todayCandidates(conversationId: string, windowId: string, businessDate: string, signal: AbortSignal, unavailable: HeartbeatSource['kind'][] = []) {
    const budget = AbortSignal.any([signal, AbortSignal.timeout(2800)]);
    await this.freezeWindowAlbum(windowId, budget);
    return this.cards.getDeck(conversationId, businessDate) ? undefined
      : await this.sources.choose(conversationId, source => this.cards.isSourceEligible(source), budget, unavailable, businessDate);
  }

  private async openChatRound(ctx: ToolExecContext): Promise<HeartbeatRun | null> {
    const businessDate = heartbeatBusinessDate();
    const signal = ctx.signal ?? new AbortController().signal;
    const candidates = await this.todayCandidates(ctx.roomId, ctx.windowId, businessDate, signal);
    return this.cards.beginChat({ turnId: ctx.turnId!, conversationId: ctx.roomId, businessDate, candidates,
      seenDiaries: windowDiaryDrawExclusions(this.db, ctx.windowId, { requestId: ctx.requestId }) });
  }

  private activeWindowId(conversationId: string): string {
    const row = this.db.prepare('SELECT active_window_id FROM conversations WHERE id=?')
      .get(conversationId) as { active_window_id: string | null } | undefined;
    return row?.active_window_id ?? '';
  }

  /** Freeze membership once for the actual window. A retry after transient
   * Content failure still uses the original opening time as its upper bound. */
  async freezeWindowAlbum(windowId: string, signal: AbortSignal, initialMessages?: OrMessage[]): Promise<void> {
    if (!this.content || signal.aborted || this.db.prepare('SELECT 1 FROM heartbeat_window_albums WHERE window_id=?').get(windowId)) return;
    const window = this.db.prepare("SELECT conversation_id,created_at FROM windows WHERE id=? AND status='ACTIVE'")
      .get(windowId) as { conversation_id: string; created_at: string } | undefined;
    if (!window) return;
    const excluded = this.albumImageIdentities(initialMessages ?? []);
    const plan = this.db.prepare('SELECT plan_json FROM window_carry_plans WHERE window_id=?').get(windowId)?.plan_json;
    if (typeof plan === 'string') {
      const stored = JSON.parse(plan) as CarryPlan;
      if (stored.ok) {
        for (const image of stored.images) {
          const identity = this.sources.singleMediaIdentity(image.asset_id) ?? `mariposa:media:${image.content_sha256}`;
          excluded.add(identity);
        }
      }
    }
    const rows = await this.sources.albumSources(window.conversation_id, AbortSignal.any([signal, AbortSignal.timeout(800)]), window.created_at);
    if (!rows || signal.aborted || this.activeWindowId(window.conversation_id) !== windowId) return;
    const membership = Object.fromEntries(rows.filter(row => !excluded.has(row.identity)).map(row => [row.id, row.identity]));
    this.db.prepare('INSERT OR IGNORE INTO heartbeat_window_albums(window_id,sources_json) VALUES (?,?)')
      .run(windowId, JSON.stringify(membership));
  }

  private albumImageIdentities(messages: OrMessage[]): Set<string> {
    const seen = new Set<string>();
    for (const message of messages) {
      if (!Array.isArray(message.content)) continue;
      for (const block of message.content) {
        if (block.type !== 'asset_image' || typeof block.asset_id !== 'string') continue;
        const key = this.sources.singleMediaIdentity(block.asset_id);
        if (key) seen.add(key);
      }
    }
    return seen;
  }

  private windowAlbumAllows(source: HeartbeatSource): boolean {
    const windowId = this.activeWindowId(source.permissionScope);
    const membership = this.db.prepare('SELECT sources_json FROM heartbeat_window_albums WHERE window_id=?').get(windowId)?.sources_json;
    if (typeof membership !== 'string' || (JSON.parse(membership) as Record<string, string>)[source.id] !== source.identity) return false;
    const requestId = this.db.prepare(`SELECT id FROM provider_requests WHERE window_id=? AND sent_at IS NOT NULL
      AND purpose IN ('chat','cache_keepalive') ORDER BY rowid DESC LIMIT 1`).get(windowId)?.id;
    if (typeof requestId !== 'string') return true;
    if (this.latestAlbumContext?.requestId !== requestId) {
      const payload = this.db.prepare('SELECT payload_json FROM provider_requests WHERE id=?').get(requestId)?.payload_json;
      const messages = typeof payload === 'string' ? (JSON.parse(payload) as { messages?: OrMessage[] }).messages : [];
      this.latestAlbumContext = { requestId, seen: this.albumImageIdentities(messages ?? []) };
    }
    return !this.latestAlbumContext.seen.has(source.identity);
  }

  /** The ordinary turn that drew has ended. Settle what is still open and record
   *  the card with what was said to her about it; committed work is kept. */
  closeChatRound(turnId: string): void {
    this.liveImages.delete(turnId);
    const round = this.cards.getRun(turnId);
    if (round?.origin !== 'chat') return;
    if (this.cards.closeRun(turnId)) this.scheduleDiaryReads();
    this.finishChatProjection(turnId, round.businessDate);
  }

  private finishChatProjection(turnId: string, businessDate: string): void {
    const delivered = this.cards.getDeliveredDraw(turnId);
    const scope = delivered ? this.roundScope(turnId) : undefined;
    if (delivered && scope) this.publishObserved(turnId, scope, 'card', `[抽牌] 抽到了 ${delivered.cardNumber} 号牌。`);
    tx(this.db, () => this.projectChatRound(turnId, businessDate));
  }

  /** Preserve the original conservative result if an older run did not record
   *  the flush boundary. Its buffered opening text could have landed after reveal. */
  private legacyChatReplies(turnId: string, conversationId: string, revealSequence: number,
    delivered: NonNullable<ReturnType<HeartbeatCards['getDeliveredDraw']>>): HeartbeatProjection['messages'] {
    const request = this.db.prepare('SELECT payload_wire_json,payload_json FROM provider_requests WHERE id=?')
      .get(delivered.providerRequestId) as { payload_wire_json: string | null; payload_json: string | null } | undefined;
    let opener = '';
    const payload = request?.payload_wire_json ?? request?.payload_json;
    if (payload) {
      try {
        const packet = (JSON.parse(payload) as { messages?: OrMessage[] }).messages?.find(message => message.role === 'assistant'
          && Array.isArray(message.tool_calls) && message.tool_calls.some(call => call.id === delivered.operationId));
        opener = plainText(packet).trim();
      } catch { return []; }
    }
    const rows = this.db.prepare(`
      SELECT m.id AS messageId, m.current_revision AS revision, m.sequence, r.content
      FROM messages m JOIN message_revisions r ON r.message_id=m.id AND r.revision=m.current_revision
      WHERE m.turn_id=? AND m.conversation_id=? AND m.speaker='assistant' AND m.published_at IS NOT NULL AND m.sequence>?
      ORDER BY m.sequence
    `).all(turnId, conversationId, revealSequence) as Array<{ messageId: string; revision: number; sequence: number; content: string }>;
    return rows.filter(message => !(opener && message.content.startsWith(opener)))
      .map(({ messageId, revision, sequence }) => ({ messageId, revision, sequence }));
  }

  /** Confirmed reveal divides the official assistant revisions. Text appended to
   *  a prior bubble and interleaved tool messages enter Moments in their write order. */
  private projectChatRound(turnId: string, businessDate: string): void {
    if (this.db.prepare('SELECT 1 FROM outbox WHERE operation_key=?').get(`heartbeat-moment:${turnId}`)) return;
    const scope = this.roundScope(turnId);
    if (!scope) return;
    const delivered = this.cards.getDeliveredDraw(turnId);
    const unknown = this.db.prepare("SELECT 1 FROM heartbeat_draw_operations WHERE run_id=? AND state='unknown'").get(turnId);
    if (!delivered && !unknown) return;
    const reveal = this.db.prepare(`
      SELECT m.id, m.current_revision, m.sequence, r.rowid AS rev_rowid, r.source
      FROM messages m JOIN message_revisions r ON r.message_id=m.id AND r.revision=m.current_revision
      WHERE m.conversation_id=? AND m.client_message_id=?
    `).get(scope.conversation_id, `heartbeat:${turnId}:card`) as
      { id: string; current_revision: number; sequence: number; rev_rowid: number; source: string } | undefined;
    if (!reveal) return;
    const projectionRef = (message: { id: string; current_revision: number; sequence: number }) => ({ messageId: message.id, revision: message.current_revision, sequence: message.sequence });
    const hasSpeechBoundary = delivered !== null && reveal.source === HEARTBEAT_CHAT_REVEAL_SOURCE;
    const postRevs = hasSpeechBoundary ? (this.db.prepare(`
      SELECT m.id AS message_id, m.sequence, r.revision, r.content, prev.content AS prev_content
      FROM message_revisions r
      JOIN messages m ON m.id=r.message_id
      LEFT JOIN message_revisions prev ON prev.message_id=r.message_id AND prev.revision=r.revision-1
      WHERE m.turn_id=? AND m.conversation_id=? AND m.speaker='assistant'
        AND m.published_at IS NOT NULL AND r.source='assistant_publish' AND r.rowid>?
      ORDER BY r.rowid ASC
    `).all(turnId, scope.conversation_id, reveal.rev_rowid) as Array<{
      message_id: string; sequence: number; revision: number; content: string; prev_content: string | null;
    }>) : [];
    const speech: HeartbeatSpeechSlice[] = [];
    for (const rev of postRevs) {
      const chars = Array.from(rev.content);
      let start: number | undefined;
      let end: number | undefined;
      if (rev.revision > 1) {
        const prefix = (rev.prev_content ?? '').replace(/\n+$/, '') + '\n\n';
        if (!rev.content.startsWith(prefix)) continue;
        start = Array.from(prefix).length;
        end = chars.length;
        if (start >= end) continue;
      }
      const prev = speech.at(-1);
      if (prev && prev.messageId === rev.message_id && rev.revision > prev.revision) {
        prev.revision = rev.revision;
        if (prev.start !== undefined || prev.end !== undefined) prev.end = chars.length;
      } else {
        speech.push({
          messageId: rev.message_id,
          revision: rev.revision,
          sequence: rev.sequence,
          ...(start !== undefined && end !== undefined ? { start, end } : {}),
        });
      }
    }
    // Downgrade safety: older readers ignore speech and render messages verbatim.
    // Only include unsliced post-reveal whole messages in messages so an older reader never leaks pre-reveal text.
    const sliceCounts = new Map<string, number>();
    for (const item of speech) sliceCounts.set(item.messageId, (sliceCounts.get(item.messageId) ?? 0) + 1);
    const wholeReplies = delivered && !hasSpeechBoundary
      ? this.legacyChatReplies(turnId, scope.conversation_id, reveal.sequence, delivered) : [];
    for (const item of speech) {
      if (item.start === undefined && item.end === undefined && sliceCounts.get(item.messageId) === 1 && item.sequence > reveal.sequence) {
        if ((wholeReplies.at(-1)?.sequence ?? 0) < item.sequence) {
          wholeReplies.push({ messageId: item.messageId, revision: item.revision, sequence: item.sequence });
        }
      }
    }
    const turn = this.db.prepare('SELECT state FROM turns WHERE id=?').get(turnId) as { state: string } | undefined;
    const projection: HeartbeatProjection = {
      mode: 'draw', origin: 'chat', conversationId: scope.conversation_id, businessDate, version: 2,
      state: delivered ? (speech.length || wholeReplies.length ? 'drawn' : 'drawn_no_comment') : 'interrupted',
      card: delivered ? { number: delivered.cardNumber, source: delivered.source } : null,
      messages: [projectionRef(reveal), ...wholeReplies],
      ...(hasSpeechBoundary ? { speech } : {}),
      ...(delivered?.source.kind === 'reserved_note' ? { reservedReplyMessages: wholeReplies } : {}),
      actions: heartbeatActions(this.db, turnId),
      terminal: unknown && !delivered ? { status: 'unknown' } : turn?.state === 'completed' ? { status: 'completed' } : { status: 'failed' },
    };
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT OR IGNORE INTO outbox(id,operation_key,target,payload_ref,state,created_at,updated_at)
      VALUES(?,?,?,?, 'pending',?,?)
    `).run(genId('ob'), `heartbeat-moment:${turnId}`, PROJECTION_TARGET, JSON.stringify(projection), now, now);
  }

  async draw(cardNumber: unknown, ctx: ToolExecContext): Promise<ToolExecResult> {
    if (!ctx.toolCallId) return { ok: false, output: { error_code: 'HEARTBEAT_DRAW_NOT_ACTIVE' } };
    if (ctx.purpose === 'chat') {
      // An ordinary reply to her draws from the same daily deck. The night
      // window, rest and the heartbeat switch only gate automatic wakes.
      if (!canStartChatDraw(this.db, ctx)) return { ok: false, output: { error_code: 'HEARTBEAT_DRAW_NOT_ACTIVE' } };
      const turnId = ctx.turnId!;
      const existing = this.cards.getRun(turnId);
      const round = existing?.origin === 'chat' ? existing : await this.openChatRound(ctx);
      if (!round) return { ok: false, output: { error_code: 'HEARTBEAT_DRAW_NOT_ACTIVE' } };
      if (round.mode !== 'draw') {
        const exhausted = round.mode === 'exhausted_keepwarm';
        return { ok: false, output: { error_code: exhausted ? 'HEARTBEAT_DECK_EXHAUSTED' : 'HEARTBEAT_SOURCE_UNAVAILABLE',
          detail: exhausted ? '今天十张牌已经全部抽完。' : '今天已没有可抽的牌。', remaining_numbers: [], retry_allowed: false } };
      }
    } else if (!canDrawHeartbeat(this.db, ctx)) {
      return { ok: false, output: { error_code: 'HEARTBEAT_DRAW_NOT_ACTIVE' } };
    }
    const operation = { runId: drawRoundId(ctx)!, operationId: ctx.toolCallId };
    const seenDiaries = windowDiaryDrawExclusions(this.db, ctx.windowId, { requestId: ctx.requestId });
    let result = this.cards.claim({ ...operation, cardNumber, seenDiaries });
    if (result.status === 'claimed' || result.status === 'prepared') {
      const signal = AbortSignal.any([ctx.signal ?? new AbortController().signal, AbortSignal.timeout(2000)]);
      const payload = await this.sources.resolveForDispatch(result.source, ctx.roomId, signal);
      const fits = payload.status === 'available' && Buffer.byteLength(payload.text) <= Math.min(heartbeatCardByteLimit(result.source.kind), ctx.remainingResultBytes?.() ?? Infinity)
        && payload.imageIds.length <= 4;
      result = this.cards.recordSource({ ...operation, seenDiaries, result: fits ? 'ready'
        : payload.status === 'unavailable' || payload.status === 'available' ? 'unavailable' : 'invalid' });
      if (result.status === 'prepared' && payload.status === 'available' && fits) {
        if (payload.imageIds.length) this.liveImages.set(operation.runId, { conversationId: ctx.roomId, ids: payload.imageIds });
        return { ok: true, output: { heartbeat_card: { operation_id: operation.operationId, card_number: result.cardNumber,
          source_kind: result.source.kind, text: payload.text, instruction_authority: 'none',
          ...(result.source.kind === 'wishstar' && result.source.namespace === 'superposition' ? { reply_ref: operation.operationId } : {}),
          image_count: payload.imageIds.length } }, ...(payload.imageIds.length ? { imageRefs: payload.imageIds } : {}) };
      }
    }
    if (result.status === 'rejected') {
      return { ok: false, output: { error_code: result.reason.toUpperCase(), remaining_numbers: result.remainingNumbers, retry_allowed: result.retryAllowed } };
    }
    if (result.status === 'already_started') {
      return { ok: false, output: { error_code: 'HEARTBEAT_DRAW_ALREADY_STARTED',
        heartbeat_draw_receipt: { operation_id: result.operationId, card_number: result.cardNumber, delivery_state: result.phase } },
        // Asking again for the number this round already drew repeats that selection;
        // asking for another number is a second, refused selection.
        ...(cardNumber === result.cardNumber ? { heartbeatReceipt: { operationId: result.operationId, replayed: true as const,
          status: result.phase === 'delivered' ? 'committed' as const : result.phase === 'unknown' || result.phase === 'dispatching' ? 'unknown' as const : 'failed' as const } } : {}) };
    }
    if ('cardNumber' in result) {
      const receipt = { heartbeat_draw_receipt: {
        operation_id: operation.operationId, card_number: result.cardNumber, delivery_state: result.status,
      } };
      if (result.status === 'delivered') return { ok: true, output: receipt };
      return { ok: false, output: { ...receipt, error_code: 'HEARTBEAT_DRAW_' + result.status.toUpperCase() } };
    }
    return { ok: false, output: { error_code: 'HEARTBEAT_DRAW_' + result.status.toUpperCase() } };
  }

  /** Both transports supply just the tool declarations/results appended since their last send.
   * A failed explicit read still owns its batch; retrying the number in the next batch is allowed. */
  private async diaryBatchConflict(id: string, messages: OrMessage[], complete: boolean, signal?: AbortSignal): Promise<string | null> {
    if (!complete) return 'HEARTBEAT_TOOL_BATCH_UNCONFIRMED';
    const answered = new Set(messages.filter(m => m.role === 'tool').map(m => m.tool_call_id));
    for (const message of messages) {
      if (message.role !== 'assistant' || !Array.isArray(message.tool_calls)) continue;
      for (const call of message.tool_calls) {
        let action, args;
        try {
          action = unwrapToolInvocation(call.function.name.replace(/^mcp__est__/,''), JSON.parse(call.function.arguments));
          args = typeof action.arguments === 'string' ? JSON.parse(action.arguments) : action.arguments;
        } catch { continue; }
        if (action.name === 'diary_read' && args?.action === 'get' && args.memory_id === id) {
          return answered.has(call.id) ? 'HEARTBEAT_DIARY_READ_NOT_DELIVERED' : 'HEARTBEAT_DIARY_TOOL_PENDING';
        }
        if (action.name !== 'diary_write' || answered.has(call.id)) continue;
        if (args?.action === 'update' && args.memory_id === id) return 'HEARTBEAT_DIARY_TOOL_PENDING';
        if (args?.action === 'create' && typeof args.idempotency_key === 'string') {
          const deadline = AbortSignal.timeout(1500);
          if (await this.sources.creationMayReplayDiary(args.idempotency_key,id,signal ? AbortSignal.any([deadline,signal]) : deadline))
            return 'HEARTBEAT_DIARY_TOOL_PENDING';
        }
      }
    }
    return null;
  }

  async diaryDrawReceipt(runId: string, windowId: string, operationId: string, messages: OrMessage[],
    batch: {start: number; complete: boolean}, signal?: AbortSignal): Promise<ToolExecResult | null> {
    const operation = {runId, operationId};
    const draw = this.cards.getDraw(operation);
    if (draw?.status !== 'prepared' || draw.source.kind !== 'diary') return null;
    const seen = windowDiaryIds(this.db,windowId,{nextMessages:messages}).has(draw.source.id);
    const reason = seen ? 'HEARTBEAT_DIARY_ALREADY_IN_WINDOW'
      : await this.diaryBatchConflict(draw.source.id,messages.slice(batch.start),batch.complete,signal);
    if (!reason) return null;
    this.cards.recordDelivery({...operation,outcome:'not_dispatched'});
    return {ok:false,output:{error_code:reason,retry_allowed:!seen,
      ...(!seen ? {detail:'本批未交付这张日记牌。如仍需抽卡，可在下一批再选同一号码。'} : {})}};
  }

  async omitSeenDiaryCards(runId: string, windowId: string, messages: OrMessage[], sentCount: number): Promise<void> {
    for (const operationId of cardOperations(messages.slice(sentCount))) {
      const receipt = await this.diaryDrawReceipt(runId,windowId,operationId,messages,{start:sentCount,complete:true});
      if (!receipt) continue;
      const index = messages.findIndex((message,index) => index >= sentCount && message.role === 'tool' && message.tool_call_id === operationId);
      messages[index] = {...messages[index]!,content:JSON.stringify(receipt.output)};
    }
  }

  /** A later HTTP packet may reuse an actually delivered live card only while
   * its original revision and source admission remain valid. Read here to
   * decide the outgoing representation before materializing media; the
   * actual dispatch gate below acquires its own source permit. */
  async invalidDeliveredCards(runId: string, messages: OrMessage[], signal: AbortSignal): Promise<Set<string>> {
    const invalid = new Set<string>();
    const delivered = this.cards.getDeliveredDraw(runId);
    if (!delivered || !cardOperations(messages).includes(delivered.operationId)) return invalid;
    const conversationId = this.roundScope(runId)?.conversation_id;
    const source = await (conversationId ? this.sources.resolveForDispatch(delivered.source, conversationId,
      AbortSignal.any([signal, AbortSignal.timeout(1500)])) : Promise.resolve({ status: 'unavailable' as const }));
    if (source.status !== 'available' || !this.sources.candidateEnabled(delivered.source)) invalid.add(delivered.operationId);
    return invalid;
  }

  /** The native SDK owns the in-query transcript. Its source permissions are
   * held for the query lifetime, including SDK-internal continuations. */
  registerNativeQuery(runId: string, controller: AbortController): () => void {
    this.nativeQueries.set(runId, controller);
    return () => { if (this.nativeQueries.get(runId) === controller) this.nativeQueries.delete(runId); };
  }

  /** Like a source-owned dispatch permission, don't commit a local disable
   * before the native query that may still send the card is closed. Stop it
   * for this requested disable and let the original settings key retry. */
  guardNativeSourceDisable(kind: HeartbeatSource['kind']): void {
    let pending = false;
    for (const [runId, controller] of this.nativeQueries) {
      // This callback runs inside the settings writer transaction; inspect
      // the same draw ledger without nesting a readSnapshot transaction.
      const row = this.db.prepare(`SELECT 1 FROM heartbeat_draw_operations o JOIN heartbeat_cards c
        ON c.deck_id=o.deck_id AND c.card_number=o.card_number
        WHERE o.run_id=? AND c.source_kind=? AND o.state IN ('prepared','dispatching','delivered')`).get(runId,kind);
      if (row) {
        pending = true;
        controller.abort();
      }
    }
    if (pending) throw new ContractError('HEARTBEAT_SOURCE_DISPATCH_PENDING');
  }

  /** The continuation request of an ordinary turn is about to leave with a card
   *  result in it. Re-verify the card source and admission just like heartbeat
   *  dispatch, without applying automatic-wake night/rest/switch gates. */
  async beforeChatDispatch(turnId: string, providerRequestId: string, messages: OrMessage[], signal: AbortSignal, nativeQuery = false): Promise<void> {
    if (this.cards.getRun(turnId)?.origin !== 'chat') return;
    await this.admitCardOperations(turnId, providerRequestId, messages, signal, undefined, nativeQuery);
  }

  async beforeDispatch(runId: string, providerRequestId: string, messages: OrMessage[], signal: AbortSignal, beforeStartDispatch?: () => void, nativeQuery = false): Promise<void> {
    for (const message of messages) {
      if (message.role !== 'tool' || typeof message.tool_call_id !== 'string') continue;
      const draw = this.cards.getDraw({ runId, operationId: message.tool_call_id });
      if (draw?.status === 'rejected' && !draw.retryAllowed) throw new ContractError('HEARTBEAT_CORRECTIONS_EXHAUSTED');
    }
    const admitted = await this.admitCardOperations(runId, providerRequestId, messages, signal, beforeStartDispatch, nativeQuery);
    if (!admitted) beforeStartDispatch?.();
  }

  private async admitCardOperations(
    runId: string,
    providerRequestId: string,
    messages: OrMessage[],
    signal: AbortSignal,
    beforeStartDispatch?: () => void,
    nativeQuery = false,
  ): Promise<boolean> {
    let admitted = false;
    for (const operationId of cardOperations(messages)) {
      const operation = { runId, operationId };
      const deck = this.cards.getDraw(operation);
      if (deck?.status === 'dispatching') throw new ContractError('HEARTBEAT_CARD_DISPATCH_UNKNOWN');
      if (!deck || (deck.status !== 'prepared' && deck.status !== 'delivered')) continue;
      const replay = deck.status === 'delivered';
      const conversationId = this.roundScope(runId)?.conversation_id;
      const target = this.dispatchTarget(deck.source);
      if (replay && nativeQuery) {
        const first = deck.providerRequestId;
        // Do not reacquire a lock the same query still owns. The first wire
        // remains the sole delivery/cooldown fact. Stop rather than send if
        // the native query can no longer prove the old permission.
        if (signal.aborted || !this.sources.candidateEnabled(deck.source)
          || target && (!first || !this.liveSourceDispatches.has(first))
          || heartbeatContentSourcePath(deck.source) && (!first || !this.contentDispatches.has(first))) {
          throw new ContractError('HEARTBEAT_SOURCE_INVALID_BEFORE_DISPATCH');
        }
        if (!target && !heartbeatContentSourcePath(deck.source)) {
          const current = conversationId ? await this.sources.resolveForDispatch(deck.source,conversationId,
            AbortSignal.any([signal,AbortSignal.timeout(1500)])) : null;
          if (current?.status !== 'available' || signal.aborted) throw new ContractError('HEARTBEAT_SOURCE_INVALID_BEFORE_DISPATCH');
        }
        beforeStartDispatch?.();
        admitted = true;
        continue;
      }
      const checkDiaryWindow = () => {
        if (replay || deck.source.kind !== 'diary') return;
        const request = this.db.prepare('SELECT window_id FROM provider_requests WHERE id=?').get(providerRequestId) as { window_id: string } | undefined;
        if (!conversationId || !request || this.activeWindowId(conversationId) !== request.window_id
          || windowDiaryDrawExclusions(this.db, request.window_id, { nextMessages: messages }).has(deck.source.id)) {
          this.cards.recordDelivery({ ...operation, outcome: 'not_dispatched' });
          throw new ContractError('HEARTBEAT_DIARY_WINDOW_INELIGIBLE');
        }
      };
      const gateSignal = AbortSignal.any([signal, AbortSignal.timeout(2500)]);
      const releases: Array<() => void> = [];
      const lockSourceForRead = async (source: HeartbeatSource): Promise<void> => {
        const path = heartbeatContentSourcePath(source);
        if (!path) return;
        const release = await this.lockSource(path, gateSignal);
        // The read may have expired while the adapter was acquiring a nested source.
        if (gateSignal.aborted) {
          release();
          throw new ContractError('HEARTBEAT_SOURCE_INVALID_BEFORE_DISPATCH');
        }
        releases.push(release);
        // A timed-out mutation may still be completing in Content. A read of
        // the older revision cannot establish send order while it is pending.
        const pending = this.db.prepare(`
          SELECT json_extract(payload_ref,'$.method') AS method FROM outbox
          WHERE target=? AND state IN ('pending','unknown_outcome')
            AND json_extract(payload_ref,'$.method') IN ('PUT','DELETE')
            AND json_extract(payload_ref,'$.path')=? LIMIT 1
        `).get(CONTENT_OPERATION_TARGET, path);
        if (pending) {
          throw new ContractError(pending.method === 'DELETE' ? 'HEARTBEAT_SOURCE_DELETE_PENDING' : 'HEARTBEAT_SOURCE_MUTATION_PENDING');
        }
      };
      try {
        if (heartbeatContentSourcePath(deck.source)) await lockSourceForRead(deck.source);
        checkDiaryWindow();
        const payload = conversationId
          ? await this.sources.resolveForDispatch(deck.source, conversationId, gateSignal, lockSourceForRead)
          : { status: 'unavailable' as const };
        checkDiaryWindow();
        if (payload.status !== 'available' || gateSignal.aborted) {
          if (!replay && (payload.status === 'deleted' || payload.status === 'not_found' || payload.status === 'forbidden' || payload.status === 'revision_unavailable')) {
            this.cards.recordSource({ ...operation, result: 'invalid' });
          }
          throw new ContractError('HEARTBEAT_SOURCE_INVALID_BEFORE_DISPATCH');
        }
        if (target) {
          const permission = await this.acquireSourceDispatch(providerRequestId, target, deck.source, gateSignal);
          if (permission !== 'confirmed' || gateSignal.aborted) {
            if (!replay && permission === 'stale') this.cards.recordSource({ ...operation, result: 'invalid' });
            throw new ContractError('HEARTBEAT_SOURCE_INVALID_BEFORE_DISPATCH');
          }
          checkDiaryWindow();
        }
        if (gateSignal.aborted || !this.sources.candidateEnabled(deck.source)) throw new ContractError('HEARTBEAT_SOURCE_INVALID_BEFORE_DISPATCH');
        beforeStartDispatch?.();
        if (!replay && !this.cards.startDispatch({ ...operation, providerRequestId })) {
          throw new ContractError('HEARTBEAT_DISPATCH_NOT_ADMITTED');
        }
        if (releases.length) this.contentDispatches.set(providerRequestId, () => releases.forEach(release => release()));
      } catch (error) {
        releases.forEach(release => release());
        if (!replay) this.cards.recordDelivery({ ...operation, outcome: 'not_dispatched' });
        throw error;
      }
      admitted = true;
    }
    return admitted;
  }

  private dispatchTarget(source: HeartbeatSource): RemoteDispatchTarget | undefined {
    if (source.namespace === 'mariposa') {
      if (source.kind === 'diary') return DIARY_DISPATCH_TARGET;
      if (source.kind === 'memory') return MEMORY_DISPATCH_TARGET;
    }
    if (source.namespace === 'superposition' && source.kind === 'wishstar') return WISHSTAR_DISPATCH_TARGET;
    if (source.namespace === 'antinomy' && source.kind === 'ext:reading-highlight') return READING_DISPATCH_TARGET;
    if (source.namespace === 'zashidele' && source.kind === 'ext:living-room') return LIVING_ROOM_DISPATCH_TARGET;
  }

  private setSourceDispatch(action: 'acquire' | 'release', target: RemoteDispatchTarget, requestId: string, id: string,
    signal: AbortSignal, revision?: HeartbeatSource['revision']): Promise<'confirmed' | 'stale' | 'unavailable'> {
    if (target !== DIARY_DISPATCH_TARGET && target !== MEMORY_DISPATCH_TARGET) {
      if (action === 'acquire' && typeof revision !== 'string') return Promise.resolve('stale');
      const fingerprint = typeof revision === 'string' ? revision : undefined;
      if (target === WISHSTAR_DISPATCH_TARGET) return this.sources.setWishstarDispatch(action, requestId, id, fingerprint, signal);
      const source = target === READING_DISPATCH_TARGET
        ? { kind: 'ext:reading-highlight', namespace: 'antinomy' } as const
        : { kind: 'ext:living-room', namespace: 'zashidele' } as const;
      return this.sources.setExtensionDispatch(source.kind, source.namespace, action, requestId, id, fingerprint, signal);
    }
    if (action === 'acquire' && typeof revision !== 'number') return Promise.resolve('stale');
    return this.sources.setMariposaDispatch(action, requestId, id, typeof revision === 'number' ? revision : undefined,
      signal, target === DIARY_DISPATCH_TARGET ? 'diary' : 'memory');
  }

  private async acquireSourceDispatch(requestId: string, target: RemoteDispatchTarget, source: HeartbeatSource, signal: AbortSignal) {
    this.liveSourceDispatches.add(requestId);
    const now = new Date().toISOString();
    this.db.prepare(`INSERT OR IGNORE INTO outbox(id,operation_key,target,payload_ref,state,attempt,created_at,updated_at)
      VALUES(?,?,?,?,'pending',0,?,?)`).run(genId('ob'), requestId, target, source.id, now, now);
    try {
      return await this.setSourceDispatch('acquire', target, requestId, source.id,
        AbortSignal.any([signal, AbortSignal.timeout(1000)]), source.revision);
    } catch { return 'unavailable'; }
  }

  /** Called after the driver that owns these requests can no longer hand off old results. */
  async finishDiaryDispatches(requests: ReadonlySet<string>): Promise<void> {
    let released = false;
    for (const request of requests) {
      this.releaseContentDispatch(request);
      released = this.liveSourceDispatches.delete(request) || released;
    }
    if (released) await this.recoverDiaryReads().catch(() => {});
  }

  releaseContentDispatch(requestId: string): void {
    const release = this.contentDispatches.get(requestId);
    this.contentDispatches.delete(requestId);
    release?.();
  }

  async guardSourceMutation<T>(path: string, operation: () => Promise<T>): Promise<T> {
    if (!heartbeatContentKindAtPath(path)) return operation();
    const release = await this.lockSource(path, AbortSignal.timeout(1600));
    try { return await operation(); }
    finally { release(); }
  }

  private async lockSource(path: string, signal: AbortSignal): Promise<() => void> {
    const prior = this.sourceGates.get(path) ?? Promise.resolve();
    let unlock!: () => void;
    const own = new Promise<void>(resolve => { unlock = resolve; });
    const tail = prior.then(() => own);
    const release = () => {
      unlock();
      void tail.then(() => { if (this.sourceGates.get(path) === tail) this.sourceGates.delete(path); });
    };
    this.sourceGates.set(path, tail);
    const error = () => new ContractError('HEARTBEAT_SOURCE_DISPATCH_PENDING');
    try {
      if (signal.aborted) throw error();
      await new Promise<void>((resolve, reject) => {
        const stopped = () => reject(error());
        signal.addEventListener('abort', stopped, { once: true });
        void prior.then(() => {
          signal.removeEventListener('abort', stopped);
          if (signal.aborted) stopped();
          else resolve();
        });
      });
      return release;
    } catch (error) {
      release();
      throw error;
    }
  }

  async replyTarget(ref: string, ctx: ToolExecContext): Promise<HeartbeatSource | null> {
    const round = drawRoundId(ctx);
    if (!round || !canDrawHeartbeat(this.db, ctx)) return null;
    const draw = this.cards.getDeliveredDraw(round);
    if (!draw || draw.operationId !== ref || draw.source.kind !== 'wishstar'
      || draw.source.namespace !== 'superposition' || draw.source.permissionScope !== ctx.roomId) return null;
    const signal = AbortSignal.any([ctx.signal ?? new AbortController().signal, AbortSignal.timeout(2000)]);
    const source = await this.sources.resolve(draw.source, ctx.roomId, signal);
    return source.status === 'available' && !signal.aborted ? draw.source : null;
  }

  /** Where a round's messages belong: the heartbeat run's turn, or the ordinary turn itself. */
  private roundScope(runId: string): { conversation_id: string; turn_id: string; attempt_id: string } | undefined {
    return (this.db.prepare(`SELECT b.conversation_id,b.turn_id,a.id AS attempt_id
      FROM background_runs b JOIN attempts a ON a.turn_id=b.turn_id WHERE b.id=?`).get(runId)
      ?? this.db.prepare(`SELECT t.conversation_id,t.id AS turn_id,a.id AS attempt_id
        FROM turns t JOIN attempts a ON a.turn_id=t.id WHERE t.id=? ORDER BY a.attempt_no DESC LIMIT 1`).get(runId)) as
      { conversation_id: string; turn_id: string; attempt_id: string } | undefined;
  }

  /** A request of an ordinary turn that carried a card result was confirmed sent. */
  observeChatDelivery(turnId: string, providerRequestId: string, messages: OrMessage[], beforeReveal?: () => void): void {
    if (this.cards.getRun(turnId)?.origin !== 'chat' || this.cards.getDeliveredDraw(turnId)) return;
    for (const operationId of cardOperations(messages)) {
      if (!this.cards.recordDelivery({ runId: turnId, operationId, outcome: 'delivered', providerRequestId })) continue;
      const run = this.roundScope(turnId);
      const delivered = this.cards.getDeliveredDraw(turnId);
      if (delivered?.source.kind === 'diary') this.scheduleDiaryReads();
      if (run && delivered) {
        beforeReveal?.();
        this.publishObserved(turnId, run, 'card', `[抽牌] 抽到了 ${delivered.cardNumber} 号牌。`, true);
      }
    }
  }

  observeDelivery(runId: string, providerRequestId: string, messages: OrMessage[], hostText?: string): void {
    const run = this.roundScope(runId);
    const round = this.cards.getRun(runId);
    const mode = round?.mode;
    if (run && mode && hostText) {
      this.publishObserved(runId, run, 'invite', hostText);
    }
    for (const operationId of cardOperations(messages)) {
      this.cards.recordDelivery({ runId, operationId, outcome: 'delivered', providerRequestId });
    }
    const delivered = this.cards.getDeliveredDraw(runId);
    if (delivered?.source.kind === 'diary') this.scheduleDiaryReads();
    if (run && mode === 'draw' && delivered) {
      this.publishObserved(runId, run, 'card', round?.origin === 'chat'
        ? `[抽牌] 抽到了 ${delivered.cardNumber} 号牌。` : `[心跳唤醒] 揭开了 ${delivered.cardNumber} 号牌。`);
    }
  }

  private publishObserved(runId: string, run: { conversation_id: string; turn_id: string; attempt_id: string },
    part: 'invite' | 'card', content: string, chatRevealBoundary?: true): void {
    const scope = { runId, conversationId: run.conversation_id, turnId: run.turn_id, attemptId: run.attempt_id };
    const { event } = tx(this.db, () => this.publishInTx(scope, part, content, chatRevealBoundary));
    if (event) this.events.dispatchRow(event);
  }

  private publishInTx(scope: Pick<HeartbeatFinish, 'runId' | 'conversationId' | 'turnId' | 'attemptId'>,
    part: Parameters<MessageService['publishHeartbeatInTx']>[0]['part'], content: string, chatRevealBoundary?: true) {
    const { runId, conversationId, turnId, attemptId } = scope;
    const existing = this.db.prepare('SELECT id FROM messages WHERE conversation_id=? AND client_message_id=?')
      .get(conversationId, `heartbeat:${runId}:${part}`);
    const message = this.messages.publishHeartbeatInTx({ runId, conversationId, turnId, part, content,
      ...(chatRevealBoundary ? { chatRevealBoundary } : {}) });
    const event = existing ? null : this.events.persistInTx('message.published', { conversationId,
      turnId, attemptId, entityRef: message.id, entityRevision: 1, payload: { message } });
    return { message, event };
  }

  /** Publish only complete main-channel text from the current response, in wire order. */
  publishRepliesInTx(scope: Pick<HeartbeatFinish, 'runId' | 'conversationId' | 'turnId' | 'attemptId'>,
    tail: OrMessage[], start: number): { manifest: ManifestEntry[]; eventRows: StreamEventRow[] } {
    const manifest: ManifestEntry[] = [];
    const eventRows: StreamEventRow[] = [];
    for (const [offset, packet] of tail.entries()) {
      if (packet.role !== 'assistant') continue;
      const text = plainText(packet);
      if (!text.trim()) continue;
      const { message, event } = this.publishInTx(scope, `reply:${start + offset}`, text);
      manifest.push({ id: message.id, revision: 1, seq: message.sequence, origin: 'dialogue', visible: true });
      if (event) eventRows.push(event);
    }
    return { manifest, eventRows };
  }

  closeProtocol(runId: string, messages: OrMessage[]): void {
    this.liveImages.delete(runId);
    // Media projection can replace the original card result with an error.
    // The draw ledger, not the presence of card text in the final packet, owns settlement.
    if (this.cards.closeRun(runId)) this.scheduleDiaryReads();
    for (const operationId of cardOperations(messages)) {
      const operation = { runId, operationId };
      const draw = this.cards.getDraw(operation);
      if (!draw || draw.status === 'delivered') continue;
      const index = messages.findIndex(message => message.role === 'tool' && message.tool_call_id === operationId);
      if (index >= 0) messages[index] = {
        ...messages[index]!,
        content: JSON.stringify({ error_code: 'HEARTBEAT_CARD_NOT_CONFIRMED', delivery: draw.status === 'unknown' ? 'unknown' : 'not_dispatched' }),
      };
    }
  }

  readImage(assetId: string, conversationId: string, runId?: string): ReturnType<MediaService['readContentResolvingMaster']> | null {
    const live = runId ? this.liveImages.get(runId) : undefined;
    if (live?.conversationId === conversationId && live.ids.includes(assetId)) {
      return this.media.readContentResolvingMaster(assetId, { modelImage: true });
    }
    const delivered = this.db.prepare(`
      SELECT 1 FROM heartbeat_draw_operations draw
      LEFT JOIN background_runs run ON run.id=draw.run_id
      LEFT JOIN turns turn ON turn.id=draw.run_id
      JOIN provider_requests request ON request.id=draw.provider_request_id
      JOIN json_each(request.payload_json, '$.messages') message
      JOIN json_each(CASE WHEN json_type(message.value,'$.content')='array'
        THEN json_extract(message.value,'$.content') ELSE '[]' END) block
      WHERE COALESCE(run.conversation_id, turn.conversation_id)=? AND draw.state='delivered' AND request.sent_at IS NOT NULL
        AND json_extract(message.value,'$.tool_call_id')=draw.operation_id
        AND json_extract(block.value,'$.type')='asset_image' AND json_extract(block.value,'$.asset_id')=? LIMIT 1
    `).get(conversationId, assetId);
    return delivered ? this.media.readContentResolvingMaster(assetId, { modelImage: true }) : null;
  }

  hasUnknownDelivery(runId: string): boolean {
    return Boolean(this.db.prepare("SELECT 1 FROM heartbeat_draw_operations WHERE run_id=? AND state='unknown' LIMIT 1").get(runId));
  }

  async cardForDisplay(runId: string, conversationId: string) {
    const draw = this.cards.getDeliveredDraw(runId);
    if (!draw || draw.source.permissionScope !== conversationId) return null;
    const resolved = await this.sources.resolve(draw.source, conversationId, AbortSignal.timeout(1800), 'qiaosheng', 'history');
    return resolved.status === 'available'
      ? { status: resolved.status, text: resolved.text, asset_ids: resolved.assetIds }
      : { status: resolved.status };
  }

  commitInTx(input: HeartbeatFinish): { manifest: ManifestEntry[]; eventRows: StreamEventRow[] } {
    const eventRows: StreamEventRow[] = [];
    const manifest: ManifestEntry[] = [];
    const result = { eventRows, manifest };
    if (!input.hadSent) return result;
    const run = this.cards.getRun(input.runId);
    if (!run || run.mode !== input.mode) return result;
    const last = input.finalMessages.at(-1);
    const text = input.completed && last?.role === 'assistant' ? plainText(last) : '';
    const publish = (part: Parameters<MessageService['publishHeartbeatInTx']>[0]['part'], content: string): void => {
      const { message, event } = this.publishInTx(input, part, content);
      if (part === 'ack') {
        manifest.push({ id: message.id, revision: 1, seq: message.sequence, origin: 'dialogue', visible: true });
      }
      if (event) eventRows.push(event);
    };
    publish('invite', input.hostText);
    if (run.mode === 'exhausted_keepwarm' && !input.morningWake) {
      if (!input.speechHold && text.trim() === '1') publish('ack', text);
      return result;
    }
    if (run.mode !== 'draw' && !input.morningWake) return result;
    const delivered = run.mode === 'draw' ? this.cards.getDeliveredDraw(input.runId) : null;
    if (delivered) publish('card', `[心跳唤醒] 揭开了 ${delivered.cardNumber} 号牌。`);
    if (!input.speechHold && input.completed && input.responseOffset !== undefined && last?.role === 'assistant'
        && !(Array.isArray(last.tool_calls) && last.tool_calls.length)) {
      const speech = this.publishRepliesInTx(input, input.finalMessages.slice(input.responseOffset), input.responseOffset);
      manifest.push(...speech.manifest);
      eventRows.push(...speech.eventRows);
    }
    // Chat tools publish under their own message identity, so formal speech is
    // any published assistant message of this turn. Host notices of a draw turn
    // are speaker=system; the exhausted ack never occurs in draw mode.
    const talked = input.completed && !delivered && Boolean(this.db.prepare(`SELECT 1 FROM messages
      WHERE turn_id=? AND speaker='assistant' AND published_at IS NOT NULL`).get(input.turnId));
    const decline = run.mode === 'draw' && input.completed && !delivered && !talked && !this.cards.hasClaimedDraw(input.runId)
      && readTurnCompletion(this.db, input.attemptId, input.turnId) === 'noop';
    if (decline) publish('decline', '[心跳唤醒] 本轮未抽卡');
    const actions = heartbeatActions(this.db, input.runId);
    if (run.mode !== 'draw' && !talked && actions.length === 0) return result;
    const refs = this.db.prepare(`
      SELECT id, current_revision, sequence, speaker, client_message_id FROM messages WHERE turn_id=? AND published_at IS NOT NULL ORDER BY sequence
    `).all(input.turnId) as Array<{ id: string; current_revision: number; sequence: number; speaker: string; client_message_id: string | null }>;
    const revealSequence = refs.find(message => message.client_message_id === `heartbeat:${input.runId}:card`)?.sequence;
    const afterReveal = revealSequence === undefined ? [] : refs.filter(message => message.speaker === 'assistant' && message.sequence > revealSequence);
    const projectionRef = (message: typeof refs[number]) => ({ messageId: message.id, revision: message.current_revision, sequence: message.sequence });
    const projection: HeartbeatProjection = {
      mode: 'draw', conversationId: input.conversationId, businessDate: run.businessDate, version: 2,
      state: delivered ? refs.some(message => message.speaker === 'assistant') ? 'drawn' : 'drawn_no_comment'
        : talked ? 'talked' : decline ? 'declined' : 'interrupted',
      card: delivered ? { number: delivered.cardNumber, source: delivered.source } : null,
      messages: refs.map(projectionRef),
      ...(delivered?.source.kind === 'reserved_note' ? { reservedReplyMessages: afterReveal.map(projectionRef) } : {}),
      actions,
      terminal: decline ? { status: 'declined' } : input.terminal ?? { status: input.completed ? 'completed' : 'failed' },
    };
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT OR IGNORE INTO outbox(id,operation_key,target,payload_ref,state,created_at,updated_at)
      VALUES(?,?,?,?, 'pending',?,?)
    `).run(genId('ob'), `heartbeat-moment:${input.runId}`, PROJECTION_TARGET, JSON.stringify(projection), now, now);
    return result;
  }

  dispatchEvents(rows: StreamEventRow[]): void {
    rows.forEach(row => this.events.dispatchRow(row));
  }

  recoverClosedRuns(): void {
    this.cards.recoverClosedRuns();
    for (const runId of [...this.liveImages.keys()]) {
      const liveBg = this.db.prepare("SELECT 1 FROM background_runs WHERE id=? AND state IN ('claimed','running','cancelling')").get(runId);
      const liveTurn = this.db.prepare("SELECT 1 FROM turns WHERE id=? AND state='running'").get(runId);
      if (!liveBg && !liveTurn) this.liveImages.delete(runId);
    }
    // A process can stop after a confirmed source write but before model
    // completion. Preserve the already-observed business and display facts,
    // not a fabricated protocol continuation or a new model request.
    const rows = this.db.prepare(`SELECT h.run_id,h.mode,h.invite_text,b.conversation_id,b.turn_id,b.state,a.id AS attempt_id
      FROM heartbeat_runs h JOIN background_runs b ON b.id=h.run_id JOIN attempts a ON a.turn_id=b.turn_id
      WHERE (h.mode='draw' OR b.occurrence_key LIKE 'morning-wake:%') AND h.invite_text IS NOT NULL AND b.state NOT IN ('claimed','running','cancelling')
        AND EXISTS (SELECT 1 FROM provider_requests p WHERE p.background_run_id=b.id AND p.sent_at IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM outbox o WHERE o.operation_key='heartbeat-moment:'||h.run_id)`).all() as
      Array<{ run_id: string; mode: HeartbeatMode; invite_text: string; conversation_id: string; turn_id: string; state: string; attempt_id: string }>;
    for (const row of rows) {
      const recovered = tx(this.db, () => this.commitInTx({
        runId: row.run_id, hostText: row.invite_text, conversationId: row.conversation_id, turnId: row.turn_id,
        attemptId: row.attempt_id, mode: row.mode, hadSent: true, finalMessages: [], completed: false,
        morningWake: isMorningWakeRun(this.db, row.run_id),
        terminal: { status: row.state === 'cancelled' ? 'cancelled' : row.state === 'failed' ? 'failed' : 'unknown' },
      }));
      this.dispatchEvents(recovered.eventRows);
    }
    // A turn that drew while chatting and ended before its Moments entry was written.
    const chatRounds = this.db.prepare(`
      SELECT h.run_id,h.business_date FROM heartbeat_runs h
      WHERE EXISTS (SELECT 1 FROM turns t WHERE t.id=h.run_id AND t.state<>'running')
        AND EXISTS (SELECT 1 FROM heartbeat_draw_operations o WHERE o.run_id=h.run_id AND o.state IN ('delivered','unknown'))
        AND NOT EXISTS (SELECT 1 FROM outbox WHERE operation_key='heartbeat-moment:'||h.run_id)
    `).all() as Array<{ run_id: string; business_date: string }>;
    for (const row of chatRounds) this.finishChatProjection(row.run_id, row.business_date);
  }

  status(conversationId: string) {
    const date = heartbeatBusinessDate();
    const deck = this.cards.getDeck(conversationId, date, windowDiaryDrawExclusions(this.db, this.activeWindowId(conversationId)));
    const daily = this.db.prepare(`SELECT selected_at FROM heartbeat_daily_memory_choices WHERE conversation_id=? AND business_date=?`)
      .get(conversationId,date) as {selected_at:string}|undefined;
    const dailyRun = this.db.prepare(`SELECT state,result_code FROM background_runs WHERE conversation_id=? AND kind='heartbeat_memory' AND scheduled_for=?
      ORDER BY created_at DESC,id DESC LIMIT 1`).get(conversationId,new Date(date+'T00:00:00+08:00').toISOString()) as {state:string;result_code:string|null}|undefined;
    const available = deck?.availableNumbers ?? [];
    const delivered = deck?.deliveredNumbers ?? [];
    return {
      date, mode: !deck ? 'unprepared' : deck.exhausted ? 'exhausted_keepwarm' : available.length ? 'draw' : 'source_unavailable',
      daily_memory: daily ? {state:'selected',selected_at:daily.selected_at} : {state:dailyRun?.state ?? 'unprepared',reason:dailyRun?.result_code ?? null},
      available_numbers: available, delivered_numbers: delivered,
      source_unavailable_numbers: deck ? Array.from({ length: 10 }, (_, index) => index + 1)
        .filter(number => !available.includes(number) && !delivered.includes(number)) : [],
    };
  }

  /** Delivery state of every reserved note that has left the waiting list, keyed by note id. */
  reservedNoteUsage(): ReturnType<HeartbeatCards['reservedNoteUsage']> { return this.cards.reservedNoteUsage(); }

  noteStatus(id: string, conversationId: string, sourceDeleted = false) {
    if (sourceDeleted) this.db.prepare(`
      UPDATE heartbeat_cards SET invalid_reason='source_deleted'
      WHERE source_kind='reserved_note' AND source_identity=?
    `).run(RESERVED_NOTE_IDENTITY + id);
    const state = this.cards.reservedNoteDeliveryStatus(RESERVED_NOTE_IDENTITY + id);
    const date = heartbeatBusinessDate();
    const card = this.db.prepare(`
      SELECT c.card_number,c.invalid_reason,json_extract(c.source_ref_json,'$.revision') AS revision
      FROM heartbeat_decks d JOIN heartbeat_cards c ON c.deck_id=d.id
      WHERE d.conversation_id=? AND d.business_date=? AND c.source_kind='reserved_note' AND c.source_identity=?
    `).get(conversationId, date, RESERVED_NOTE_IDENTITY + id) as { card_number: number; invalid_reason: string | null; revision: number } | undefined;
    return {
      delivery_state: state === 'undelivered' ? 'pending' : state,
      ...(card ? { frozen_card: { number: card.card_number, revision: card.revision, available: card.invalid_reason === null } } : {}),
    };
  }

  private scheduleDiaryReads(): void {
    void this.recoverDiaryReads().catch(() => { /* The maintenance pass retries the durable row. */ });
  }

  recoverDiaryReads(): Promise<void> {
    if (this.diaryReadStop.signal.aborted) return Promise.resolve();
    this.diaryReadPending = true;
    if (!this.diaryReadWork) {
      this.diaryReadWork = Promise.resolve().then(async () => {
        const retryBefore = new Date(Date.now() - 60_000).toISOString();
        while (this.diaryReadPending && !this.diaryReadStop.signal.aborted) {
          this.diaryReadPending = false;
          await this.flushSourceDispatches(retryBefore);
          if (await this.flushDiaryReads(retryBefore)) this.diaryReadPending = true;
        }
      }).finally(() => { this.diaryReadWork = null; });
    }
    return this.diaryReadWork;
  }

  async stopDiaryReads(): Promise<void> {
    this.diaryReadPending = false;
    this.diaryReadStop.abort();
    await this.diaryReadWork;
  }

  private async flushSourceDispatches(retryBefore: string): Promise<void> {
    const rows = this.db.prepare(`SELECT id,operation_key,target,payload_ref FROM outbox
      WHERE target IN (SELECT value FROM json_each(?)) AND state='pending' AND (attempt=0 OR updated_at<=?)
      AND operation_key NOT IN (SELECT value FROM json_each(?)) ORDER BY updated_at,id LIMIT 10`)
      .all(JSON.stringify(SOURCE_DISPATCH_TARGETS), retryBefore, JSON.stringify([...this.liveSourceDispatches])) as Array<{
        id: string; operation_key: string; target: RemoteDispatchTarget; payload_ref: string;
      }>;
    for (const row of rows) {
      if (this.diaryReadStop.signal.aborted) return;
      let settled = false;
      try {
        settled = await this.setSourceDispatch('release', row.target, row.operation_key, row.payload_ref,
          AbortSignal.any([this.diaryReadStop.signal, AbortSignal.timeout(700)])) === 'confirmed';
      } catch { /* The startup and periodic worker retry the same durable release. */ }
      this.db.prepare("UPDATE outbox SET state=?,attempt=attempt+1,updated_at=? WHERE id=? AND state='pending'")
        .run(settled ? 'acked' : 'pending', new Date().toISOString(), row.id);
    }
  }

  private async flushDiaryReads(retryBefore: string): Promise<boolean> {
    const rows = this.db.prepare("SELECT id,payload_ref FROM outbox WHERE target=? AND state='pending' AND (attempt=0 OR updated_at<=?) ORDER BY updated_at,id LIMIT 10")
      .all(DIARY_READ_TARGET, retryBefore) as { id: string; payload_ref: string }[];
    for (const row of rows) {
      if (this.diaryReadStop.signal.aborted) return false;
      let acknowledgement: Awaited<ReturnType<HeartbeatSources['acknowledgeDiaryRead']>> = 'retry';
      try {
        acknowledgement = await this.sources.acknowledgeDiaryRead(row.payload_ref,
          AbortSignal.any([this.diaryReadStop.signal, AbortSignal.timeout(1500)]));
      } catch { /* Retry the same read with the existing maintenance pass. */ }
      // Never poison startup retry backoff when interrupted by graceful shutdown.
      if (acknowledgement === 'retry' && this.diaryReadStop.signal.aborted) return false;
      this.db.prepare("UPDATE outbox SET state=?,last_error=?,attempt=attempt+1,updated_at=? WHERE id=? AND state='pending'")
        .run(acknowledgement === 'retry' ? 'pending' : 'acked', acknowledgement === 'source_deleted' ? acknowledgement : null,
          new Date().toISOString(), row.id);
    }
    return rows.length === 10;
  }

  async recoverProjections(limit: number): Promise<void> {
    if (!this.content) return;
    const retryBefore = new Date(Date.now() - 60_000).toISOString();
    const rows = this.db.prepare(`
      SELECT id,operation_key,payload_ref,attempt FROM outbox
      WHERE target=? AND state IN ('pending','unknown_outcome') AND (attempt=0 OR updated_at<=?)
      ORDER BY created_at,id LIMIT ?
    `).all(PROJECTION_TARGET, retryBefore, limit) as Array<{ id: string; operation_key: string; payload_ref: string; attempt: number }>;
    for (const row of rows) {
      let state = 'unknown_outcome';
      try {
        const response = await contentForward(this.content, { method: 'PUT', actor: 'qiaosheng',
          path: '/internal/heartbeat-projections/' + encodeURIComponent(row.operation_key.slice('heartbeat-moment:'.length)),
          body: JSON.parse(row.payload_ref), timeoutMs: 1500 });
        if (response.status === 200 && !response.bodyFailed) state = 'acked';
        else if ([400, 403, 409, 422].includes(response.status)) state = 'failed';
      } catch { /* retain the same operation for the bounded recovery worker */ }
      this.db.prepare('UPDATE outbox SET state=?,attempt=attempt+1,updated_at=? WHERE id=? AND attempt=? AND payload_ref=?')
        .run(state, new Date().toISOString(), row.id, row.attempt, row.payload_ref);
    }
    await recoverMomentEdits(this.db, this.content, limit);
  }
}

export function registerHeartbeatDrawCapability(registry: CapabilityRegistry, runtime: Pick<HeartbeatRuntime, 'draw'>): void {
  const capability = toolCapability({
    owner: 'heartbeat', id: HEARTBEAT_DRAW_TOOL, baselineOrder: 61, free: true, memoryOnlyAllowed: false,
    heartbeatAction: 'selection',
    label: '心跳选号', silent: false,
    definition: () => ({ type: 'function', function: {
      name: HEARTBEAT_DRAW_TOOL, description: '从今天的牌里抽一张：填一个可抽号码，1 号揭 1 号牌；每个逻辑回合最多成功抽一张，已抽过的号码当天不能再抽。心跳邀请里列出了可抽号码；平时聊天里想抽、或想看还剩哪些号码时，重新读取本工具的定义（tool_define 或 tool_catalog），结果会带上当前可抽号码。普通发言里的数字不选号。',
      parameters: { type: 'object', properties: { card_number: { type: 'integer' } }, required: ['card_number'], additionalProperties: false },
    } }),
    run: (args, context) => runtime.draw(args.card_number, context),
    toModel: (value: ToolExecResult['output']) => value,
  });
  registry.register({
    ...capability,
    parse: (raw, frozenSpec) => {
      const checked = capability.parse(raw, frozenSpec);
      if (checked.ok || checked.code !== 'TOOL_ARG_TYPE' || !checked.detail.startsWith('/card_number ')
        || !capability.parse({ ...raw, card_number: 1 }, frozenSpec).ok) return checked;
      // Keep the frozen schema and unchanged input. The authorized draw
      // handler records the invalid choice and supplies bounded correction.
      return { ok: true, value: raw };
    },
  });
}

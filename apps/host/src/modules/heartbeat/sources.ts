import { isHeartbeatExtensionKind, readHeartbeatProjection, readHeartbeatSource, type HeartbeatExtensionKind, type HeartbeatProjection, type HeartbeatSource, type HeartbeatSpeechSlice } from '../../../../../packages/contracts/src/heartbeat.ts';
import type { MessageDto } from '../../../../../packages/contracts/src/api.ts';
import { heartbeatSourceKeys } from './service.ts';
import type { DiaryCursor, MariposaClient } from '../../integrations/mariposa/client.ts';
import type { WishstarClient } from '../../integrations/wishstar/client.ts';
import { contentForward, readAllContentPages, type ContentClient } from '../../integrations/content/client.ts';
import type { MediaService } from '../../media/assets.ts';
import type { MessageService } from '../../messages/service.ts';
import { sha256Hex } from '../../util/id.ts';
import type { ArchiveService } from '../archives/service.ts';
import type { OidoSourceRepository } from '../oido/source-repository.ts';

type SourceActor = 'jiaming' | 'qiaosheng';
type PublishedSpeech = { text: string; assetIds: string[] };

/** Moments and subsequent card draws resolve the same fixed publications. */
export function resolveHeartbeatSpeech(messages: Pick<MessageService, 'getMessageAtRevision'>, reveal: MessageDto,
  ref: HeartbeatSpeechSlice): PublishedSpeech | null {
  const message = messages.getMessageAtRevision(reveal.conversation_id, ref.messageId, ref.revision);
  if (!reveal.heartbeat_card || !reveal.turn_id || !message || message.speaker !== 'assistant'
    || message.turn_id !== reveal.turn_id || message.sequence !== ref.sequence) return null;
  // A bubble published before reveal can contribute an explicit appended
  // section only. Its original text and attachments stay in the chat.
  if (ref.sequence <= reveal.sequence && !(ref.start !== undefined && ref.start > 0)) return null;
  if (ref.start === undefined && ref.end === undefined) {
    return { text: message.revision.content, assetIds: message.revision.attachments.map(attachment => attachment.asset_id) };
  }
  const chars = Array.from(message.revision.content);
  const start = ref.start ?? 0;
  const end = ref.end ?? chars.length;
  if (start < 0 || end > chars.length || start >= end) return null;
  return { text: chars.slice(start, end).join(''), assetIds: start === 0 ? message.revision.attachments.map(attachment => attachment.asset_id) : [] };
}

export type SourceStatus = 'deleted' | 'not_found' | 'forbidden' | 'revision_unavailable' | 'unavailable';
export type CardPayload = {
  status: 'available'; text: string; assetIds: string[]; imageIds: string[]; voiceTranscriptRevision?: string;
  /** A first-response candidate gains its current nested source revision at bind. */
  boundRevision?: string;
} | { status: SourceStatus };
type ContentItem = {
  id: string;
  revision: number;
  kind?: string;
  deleted?: boolean;
  created_at?: string;
  carry_mode?: string;
  asset_id?: string;
  asset_ids?: string[];
  title?: string | null;
  body?: string | null;
  caption?: string | null;
  messages?: Array<{ message_id: string; revision: number }>;
  reference?: unknown;
};
type ContentRead = { status: 'available'; item: ContentItem } | { status: SourceStatus };
type LocalSource = Extract<HeartbeatSource['kind'], 'album' | 'archive' | 'moments' | 'reserved_note'>;
type MemorySource = { memory_id: string; version: number; text: string; original_title?: string };
type SharedStar = { id: string; content: string; author_name?: string; note?: string; state: 'SHARED' };
type ExternalSources = {
  memory?: (Pick<MariposaClient, 'memoryGet'> & Partial<Pick<MariposaClient, 'diaryList' | 'diaryGet' | 'diaryOperationReceipt' | 'diaryDispatch'>>) | null;
  wishstar?: (Pick<WishstarClient, 'forward'> & Partial<Pick<WishstarClient, 'starDispatch'>>) | null;
  voice?: Pick<OidoSourceRepository, 'readyTranscript'>;
  extensions?: readonly HeartbeatSourceAdapter[];
  dailyMemorySelection?: HeartbeatDailyMemorySelection;
};

export function heartbeatCardByteLimit(kind: HeartbeatSource['kind']): number {
  return kind === 'diary' ? 65_536 : 16_000;
}

/** Internal, trusted Host composition port. Not an HTTP/model registration surface.
 * Source identities are authoritative (including cross-source canonical aliases),
 * and list/resolve must honor the supplied room, actor, deadline, and revision.
 * enabled controls participation in draws only. It is not a source permission;
 * resolve must independently enforce the actor's current read access. */
export type HeartbeatSourceAdapter = {
  kind: HeartbeatExtensionKind;
  namespace: string;
  enabled(conversationId: string): boolean;
  list(conversationId: string, signal: AbortSignal): Promise<readonly HeartbeatSource[] | null>;
  resolve(source: HeartbeatSource, conversationId: string, signal: AbortSignal, actor: SourceActor): Promise<CardPayload>;
  dispatch?(action: 'acquire' | 'release', operationId: string, id: string, revision: string | undefined,
    signal: AbortSignal): Promise<'confirmed' | 'stale' | 'unavailable'>;
};

/** The daily owner (Sol) has frozen exactly one memory at Shanghai midnight.
 * Host only reads its fixed reference and independently checks permissions,
 * revision and actual-delivery cooldown. No model dispatch or reroll here. */
export type HeartbeatDailyMemorySelection = (conversationId: string, businessDate: string, signal: AbortSignal) => Promise<{
  businessDate: string; frozenAt: string; memoryId: string; revision: number;
} | null>;

const ROUTES = {
  archive: '/api/v1/content/archives',
  moments: '/api/v1/content/posts',
  reserved_note: '/api/v1/content/future-notes',
  album: '/api/v1/content/album-entries',
} satisfies Record<LocalSource, string>;
const PHOTO_ALBUMS = ['important_photos', 'chat_screenshots'] as const;
const CATALOGUE_BUDGET_MS = 1200;
const CARD_CHECK_BUDGET_MS = 300;

function readWithin<T>(signal: AbortSignal, load: () => Promise<T>): Promise<T | null> {
  if (signal.aborted) return Promise.resolve(null);
  return new Promise(resolve => {
    const stop = () => resolve(null);
    signal.addEventListener('abort', stop, { once: true });
    void Promise.resolve().then(load).then(value => resolve(signal.aborted ? null : value), stop)
      .finally(() => signal.removeEventListener('abort', stop));
  });
}

export class HeartbeatSources {
  private readonly content: ContentClient | null;
  private readonly media: MediaService;
  private readonly archives: ArchiveService;
  private readonly messages: Pick<MessageService, 'getMessageAtRevision'>;
  private readonly external: ExternalSources;
  private readonly random: () => number;
  private readonly extensions = new Map<HeartbeatExtensionKind, HeartbeatSourceAdapter>();

  constructor(
    content: ContentClient | null,
    media: MediaService,
    archives: ArchiveService,
    messages: Pick<MessageService, 'getMessageAtRevision'>,
    external: ExternalSources = {},
    random: () => number = Math.random,
  ) {
    this.content = content;
    this.media = media;
    this.archives = archives;
    this.messages = messages;
    this.external = external;
    this.random = random;
    for (const adapter of external.extensions ?? []) {
      if (!isHeartbeatExtensionKind(adapter.kind) || !adapter.namespace || this.extensions.has(adapter.kind)) {
        throw new Error('HEARTBEAT_SOURCE_REGISTRATION_INVALID');
      }
      this.extensions.set(adapter.kind, adapter);
    }
  }

  async choose(conversationId: string, eligible: (source: HeartbeatSource) => boolean, signal: AbortSignal,
    unavailable: HeartbeatSource['kind'][] = [], businessDate?: string): Promise<HeartbeatSource[]> {
    const catalogueSignal = AbortSignal.any([signal, AbortSignal.timeout(CATALOGUE_BUDGET_MS)]);
    const [archives, album, moments, notes, memories, diaries, stars, extensions] = await Promise.all([
      readWithin(catalogueSignal, () => this.list('archive', ROUTES.archive + '?conversation_id=' + encodeURIComponent(conversationId), conversationId, catalogueSignal)),
      readWithin(catalogueSignal, () => this.albumSources(conversationId, catalogueSignal)),
      readWithin(catalogueSignal, () => this.list('moments', ROUTES.moments + '?body_preview=1&include_references=1', conversationId, catalogueSignal)),
      readWithin(catalogueSignal, () => this.list('reserved_note', ROUTES.reserved_note + '?', conversationId, catalogueSignal)),
      readWithin(catalogueSignal, () => this.memoryCandidates(conversationId, businessDate, catalogueSignal)),
      readWithin(catalogueSignal, () => this.diaryCandidates(conversationId, catalogueSignal)),
      readWithin(catalogueSignal, () => this.sharedStars(catalogueSignal)).then(rows => rows?.map(star => ({
        kind: 'wishstar' as const, namespace: 'superposition', id: star.id, revision: this.starVersion(star),
        identity: 'superposition:star:' + star.id, permissionScope: conversationId,
      })) ?? null),
      Promise.all([...this.extensions.values()].filter(adapter => adapter.enabled(conversationId)).map(async adapter => {
        try {
          const rows = await readWithin(catalogueSignal, () => adapter.list(conversationId, catalogueSignal));
          const candidates = rows?.map(readHeartbeatSource);
          if (!candidates || candidates.some(source => !source || source.kind !== adapter.kind
            || source.namespace !== adapter.namespace || source.permissionScope !== conversationId)) return [adapter.kind, null] as const;
          return [adapter.kind, candidates as HeartbeatSource[]] as const;
        } catch { return [adapter.kind, null] as const; }
      })),
    ]);
    const catalogues: Array<readonly [HeartbeatSource['kind'], readonly HeartbeatSource[] | null]> = [
      ['archive', archives], ['album', album],
      ['moments', moments], ['reserved_note', notes], ['memory', memories], ['diary', diaries], ['wishstar', stars],
    ] as const;
    catalogues.push(...extensions);
    const buckets = new Map<HeartbeatSource['kind'], HeartbeatSource[]>();
    const bucketKeys = new Map<HeartbeatSource['kind'], Set<string>>();
    for (const [kind, candidates] of catalogues) {
      if (!candidates) {
        unavailable.push(kind);
        continue;
      }
      for (const source of candidates) {
        if (!eligible(source)) continue;
        const keys = heartbeatSourceKeys(source);
        const seen = bucketKeys.get(source.kind) ?? new Set<string>();
        if (keys.some(key => seen.has(key))) continue;
        for (const key of keys) seen.add(key);
        bucketKeys.set(source.kind, seen);
        const bucket = buckets.get(source.kind) ?? [];
        bucket.push(source);
        buckets.set(source.kind, bucket);
      }
    }
    const chosen: HeartbeatSource[] = [];
    while (chosen.length < 10 && buckets.size && !signal.aborted) {
      const entries = [...buckets.entries()];
      const [, bucket] = entries[Math.floor(this.random() * entries.length)]!;
      const source = bucket[Math.floor(this.random() * bucket.length)]!;
      const keys = new Set(heartbeatSourceKeys(source));
      for (const [group, sources] of buckets) {
        const remaining = sources.filter(candidate => heartbeatSourceKeys(candidate).every(key => !keys.has(key)));
        if (remaining.length) buckets.set(group, remaining);
        else buckets.delete(group);
      }
      const bindingSignal = AbortSignal.any([signal, AbortSignal.timeout(CARD_CHECK_BUDGET_MS)]);
      const payload = await readWithin(bindingSignal, () => this.resolve(source, conversationId, bindingSignal, 'jiaming', 'bind'));
      const maxBytes = heartbeatCardByteLimit(source.kind);
      if (payload?.status === 'available' && (payload.text.trim() || payload.imageIds.length)
        && Buffer.byteLength(payload.text) <= maxBytes && payload.imageIds.length <= 4) {
        chosen.push({ ...source,
          ...(payload.boundRevision ? { revision: payload.boundRevision } : {}),
          ...(payload.voiceTranscriptRevision ? { selection: { ...source.selection, voiceTranscriptRevision: payload.voiceTranscriptRevision } } : {}),
        });
      }
    }
    return chosen;
  }

  candidateEnabled(source: HeartbeatSource): boolean {
    if (!isHeartbeatExtensionKind(source.kind)) return true;
    const adapter = this.extensions.get(source.kind);
    return Boolean(adapter && adapter.namespace === source.namespace && adapter.enabled(source.permissionScope));
  }

  async albumSources(conversationId: string, signal: AbortSignal, openedAt?: string): Promise<HeartbeatSource[] | null> {
    const pages = await Promise.all(PHOTO_ALBUMS.map(album =>
      this.list('album', `/api/v1/content/albums/${album}/entries?`, conversationId, signal, openedAt)));
    return pages.every(page => page !== null) ? pages.flatMap(page => page ?? []) : null;
  }

  async resolveForDispatch(source: HeartbeatSource, conversationId: string, signal: AbortSignal,
    lockRelatedSource?: (source: HeartbeatSource) => Promise<void>): Promise<CardPayload> {
    return await readWithin(signal, () => this.resolve(source, conversationId, signal, 'jiaming', 'resolve', lockRelatedSource))
      ?? { status: 'unavailable' };
  }

  async resolve(source: HeartbeatSource, conversationId: string, signal: AbortSignal, actor: SourceActor = 'jiaming',
    phase: 'bind' | 'resolve' | 'history' = 'resolve', lockRelatedSource?: (source: HeartbeatSource) => Promise<void>): Promise<CardPayload> {
    if (source.permissionScope !== conversationId) return { status: 'forbidden' };
    if (isHeartbeatExtensionKind(source.kind)) {
      const adapter = this.extensions.get(source.kind);
      if (!adapter || adapter.namespace !== source.namespace) return { status: 'forbidden' };
      // A preference change is neither deletion nor permission revocation.
      // Only the authorized historical display route skips candidate admission;
      // it still must read this exact revision under the actor's current grant.
      if (phase !== 'history' && !adapter.enabled(conversationId)) return { status: 'unavailable' };
      try {
        const payload = await adapter.resolve(source, conversationId, signal, actor);
        return signal.aborted || phase !== 'history' && !adapter.enabled(conversationId) ? { status: 'unavailable' } : payload;
      }
      catch { return { status: 'unavailable' }; }
    }
    if (source.kind === 'memory' && source.namespace === 'mariposa') {
      if (!this.external.memory) return { status: 'unavailable' };
      try {
        const result = await this.external.memory.memoryGet(source.id, signal);
        if (!result.ok) return { status: result.httpStatus === 403 ? 'forbidden' : result.httpStatus === 404 ? 'deleted' : 'unavailable' };
        if (result.result.visibility !== 'active') return { status: 'forbidden' };
        // Existing daily choices/cards may predate diary exclusion. Keep their
        // explicit history readable, but never surface diaries as memory cards.
        if (phase !== 'history' && Array.isArray(result.result.categories)
          && result.result.categories.includes('diary')) return { status: 'unavailable' };
        const memory = this.activeMemory(result.result);
        if (!memory || memory.memory_id !== source.id || phase !== 'history' && memory.version !== source.revision) return { status: 'revision_unavailable' };
        return this.payload([memory.original_title, memory.text].filter(Boolean).join('\n\n'), []);
      } catch { return { status: 'unavailable' }; }
    }
    if (source.kind === 'diary' && source.namespace === 'mariposa') {
      if (!this.external.memory?.diaryGet) return { status: 'unavailable' };
      try {
        const result = await this.external.memory.diaryGet(source.id, {
          markRead: false, // source and dispatch checks precede confirmed delivery
          signal,
        });
        if (!result.ok) {
          if (result.httpStatus === 410 && result.code === 'DIARY_DELETED') return { status: 'deleted' };
          return { status: result.httpStatus === 403 ? 'forbidden' : result.httpStatus === 404 ? 'not_found' : 'unavailable' };
        }
        const d = result.result as {
          memory_id?: unknown; version?: unknown; visibility?: unknown;
          original_title?: unknown; written_date?: unknown; author?: unknown;
          mood?: unknown; text?: unknown; our_words?: unknown;
        };
        if (d.visibility !== 'active') return { status: 'forbidden' };
        if (d.memory_id !== source.id || phase !== 'history' && d.version !== source.revision || typeof d.text !== 'string' || !d.text.trim()) {
          return { status: 'revision_unavailable' };
        }
        const authorLabel = d.author === 'qiaosheng' ? '宿主用户' : d.author === 'jiaming' ? 'char' : '';
        const meta = [authorLabel, typeof d.written_date === 'string' ? `写于 ${d.written_date}` : '',
          typeof d.mood === 'string' && d.mood.trim() ? `心情：${d.mood.trim()}` : ''].filter(Boolean).join(' · ');
        const words = Array.isArray(d.our_words)
          ? (d.our_words as Array<{ speaker?: string; text?: string }>)
              .filter(w => typeof w?.text === 'string' && w.text.trim())
              .map(w => `${w.speaker === 'qiaosheng' ? '宿主用户' : w.speaker === 'jiaming' ? 'char' : ''}：${w.text!.trim()}`)
          : [];
        const sections = [
          typeof d.original_title === 'string' ? d.original_title : '',
          meta,
          d.text,
          ...(words.length ? ['我们的话\n' + words.join('\n')] : []),
        ].filter(Boolean);
        return this.payload(sections.join('\n\n'), []);
      } catch { return { status: 'unavailable' }; }
    }
    if (source.kind === 'wishstar' && source.namespace === 'superposition') {
      const stars = await this.sharedStars(signal);
      if (!stars) return { status: 'unavailable' };
      const star = stars.find(item => item.id === source.id);
      if (!star) return { status: 'forbidden' };
      if (phase !== 'history' && this.starVersion(star) !== source.revision) return { status: 'revision_unavailable' };
      return this.payload([star.author_name, star.content, star.note].filter(Boolean).join('\n\n'), []);
    }
    if (source.namespace !== 'content' || source.kind === 'wishstar' || source.kind === 'memory' || source.kind === 'diary') return { status: 'unavailable' };
    if (!this.content) return { status: 'unavailable' };
    try {
      const read = await this.readContent(source.kind, source.id, actor, signal);
      if (read.status !== 'available') return read;
      const item = read.item;
      // A photo and a sticker can refer to the same asset but membership
      // grants are distinct. Only the two admitted photo collections qualify.
      if (source.kind === 'album' && item.kind !== 'important_photos' && item.kind !== 'chat_screenshots') return { status: 'forbidden' };
      if (phase !== 'history' && source.kind === 'album' && item.carry_mode && item.carry_mode !== 'none') return { status: 'unavailable' };
      if (source.kind === 'moments' && source.replay) {
        const projection = readHeartbeatProjection(item.reference);
        const replay = projection?.conversationId === conversationId ? this.firstReservedReplay(projection) : null;
        if (item.id !== source.id || !replay || !projection || replay.original.namespace !== 'content'
          || replay.original.permissionScope !== conversationId) return { status: 'revision_unavailable' };
        const legacy = typeof source.revision === 'number' ? projection.version === source.revision && replay.legacyExact : replay.revision === source.revision;
        const prefix = `${replay.revision}:v2:`;
        const bound = typeof source.revision === 'string' && source.revision.startsWith(prefix)
          && /^[a-f0-9]{64}$/.test(source.revision.slice(prefix.length));
        if (!legacy && !bound) {
          return { status: 'revision_unavailable' };
        }
        await lockRelatedSource?.(replay.original);
        let letter: CardPayload;
        let boundRevision: string | undefined;
        if (bound || phase === 'bind' && source.revision === replay.revision) {
          // The projection fixes which letter and which independent response
          // were published, not the letter revision for every future deck.
          // On new bind read the current letter once; at dispatch the very
          // same read (under the existing related-source lock) must still
          // match the bound revision, including a verified voice projection.
          const current = await this.readContent('reserved_note', replay.original.id, actor, signal);
          if (current.status !== 'available') return current;
          if (current.item.id !== replay.original.id || !Number.isSafeInteger(current.item.revision)) return { status: 'revision_unavailable' };
          letter = this.contentPayload(replay.original, current.item, actor, 'bind');
          if (letter.status !== 'available') return letter;
          boundRevision = prefix + sha256Hex(JSON.stringify([current.item.revision, letter.voiceTranscriptRevision ?? null]));
          if (bound && phase !== 'history' && source.revision !== boundRevision) return { status: 'revision_unavailable' };
        } else {
          // Existing prepared cards keep their original exact-version check;
          // only a newly enumerated candidate may bind a newer revision.
          letter = await this.resolve(replay.original, conversationId, signal, actor, phase);
        }
        if (letter.status !== 'available') return letter;
        const result = this.payload(['先前留下的话', letter.text, ...replay.replies.map(reply => 'char：' + reply.text)].join('\n\n'),
          [...letter.assetIds, ...replay.replies.flatMap(reply => reply.assetIds)]);
        return result.status === 'available' && phase === 'bind' && boundRevision ? { ...result, boundRevision } : result;
      }
      if (item.id !== source.id || phase !== 'history' && item.revision !== source.revision) return { status: 'revision_unavailable' };
      if (source.kind === 'archive') {
        const archive = await this.archives.archiveOriginals(conversationId, source.id, { actor, signal });
        if (!archive.ok) return { status: 'unavailable' };
        const rows = archive.items.slice(source.selection?.start ?? 0, source.selection?.end);
        if (!rows.length || rows.some(row => row.text === null)) return { status: 'revision_unavailable' };
        const text = rows.flatMap(row => {
          const revision = this.messages.getMessageAtRevision(conversationId, row.message_id, row.revision)?.revision;
          const transcript = revision?.attachments.filter(attachment => attachment.presentation === 'voice' && attachment.derived_text)
            .map(attachment => '[原声转写] ' + attachment.derived_text).join('\n');
          const spoken = [row.text, transcript].filter(value => value?.trim()).join('\n');
          return spoken ? [`${row.speaker === 'assistant' ? 'char' : '宿主用户'}：${spoken}`] : [];
        }).join('\n');
        return this.payload(text, rows.flatMap(row => row.attachments?.map(attachment => attachment.asset_id) ?? []));
      }
      return this.contentPayload(source, item, actor, phase);
    } catch {
      return { status: 'unavailable' };
    }
  }

  private async readContent(kind: LocalSource, id: string, actor: SourceActor, signal: AbortSignal): Promise<ContentRead> {
    if (!this.content) return { status: 'unavailable' };
    const response = await contentForward(this.content, { method: 'GET', path: ROUTES[kind] + '/' + encodeURIComponent(id), actor, signal });
    if (response.status === 401 || response.status === 403) return { status: 'forbidden' };
    if (response.status === 410) return { status: 'deleted' };
    if (response.status === 404 && !response.bodyFailed) {
      const code = (response.body as { error?: { code?: string } }).error?.code;
      return { status: code === 'revision_unavailable' ? 'revision_unavailable' : 'not_found' };
    }
    if (response.status !== 200 || response.bodyFailed) return { status: 'unavailable' };
    const item = response.body as ContentItem;
    return item.deleted ? { status: 'deleted' } : { status: 'available', item };
  }

  private contentPayload(source: HeartbeatSource, item: ContentItem, actor: SourceActor, phase: 'bind' | 'resolve' | 'history'): CardPayload {
    const text = [item.title, item.body ?? item.caption].filter(Boolean).join('\n\n');
    // Content's own read authorizes the attachment relationship. Only the
    // model path also needs a frozen, verified voice projection.
    const voice = actor === 'jiaming' && (source.kind === 'moments' || source.kind === 'reserved_note')
      ? { conversationId: source.permissionScope, expectedRevision: source.selection?.voiceTranscriptRevision, phase: phase === 'bind' ? 'bind' as const : 'resolve' as const } : undefined;
    return this.payload(text, item.asset_id ? [item.asset_id] : item.asset_ids ?? [], voice);
  }

  private activeMemory(value: unknown): MemorySource | null {
    const memory = value as Partial<MemorySource> & { visibility?: string; representation?: string; content_gap?: unknown } | null;
    if (!memory || memory.visibility !== 'active' || memory.representation === 'forgotten_summary' || memory.content_gap
      || typeof memory.memory_id !== 'string' || typeof memory.version !== 'number' || typeof memory.text !== 'string' || !memory.text.trim()) return null;
    return memory as MemorySource;
  }

  /** The deck already identifies an existing diary. A still-uncommitted creation
   * gets a new ID. Only a successful replay of this key can refer to that diary. */
  async creationMayReplayDiary(key: string, id: string, signal?: AbortSignal): Promise<boolean> {
    const memory = this.external.memory;
    if (!memory?.diaryOperationReceipt) return true;
    try {
      const answer = await memory.diaryOperationReceipt('create',key,false,signal);
      if (answer.ok) return answer.result.diary_operation_status !== 'unknown'
        && (typeof answer.result.memory_id !== 'string' || answer.result.memory_id === id);
      return answer.code !== 'OPERATION_REPLAY_STALE' && answer.detail?.diary_operation_status !== 'not_committed';
    } catch { return true; }
  }

  async acknowledgeDiaryRead(id: string, signal: AbortSignal): Promise<'read' | 'source_deleted' | 'retry'> {
    if (!this.external.memory?.diaryGet) return 'retry';
    const reply = await this.external.memory.diaryGet(id, { markRead: true, signal });
    if (reply.ok) return reply.result.memory_id === id && reply.result.unread === false ? 'read' : 'retry';
    return reply.httpStatus === 410 && reply.code === 'DIARY_DELETED' ? 'source_deleted' : 'retry';
  }

  async setMariposaDispatch(action: 'acquire' | 'release', operationId: string, id: string, version: number | undefined,
    signal: AbortSignal, kind: 'diary' | 'memory'): Promise<'confirmed' | 'stale' | 'unavailable'> {
    if (!this.external.memory?.diaryDispatch) return 'unavailable';
    const reply = await this.external.memory.diaryDispatch(action, operationId, id, version, signal, kind);
    const code = kind === 'diary' ? 'DIARY' : 'MEMORY';
    if (!reply.ok) return reply.httpStatus === 404 || reply.code === code + '_DISPATCH_STALE' || reply.code === code + '_DISPATCH_CLOSED'
      ? 'stale' : 'unavailable';
    return reply.result.operation_id === operationId && reply.result.phase === (action === 'acquire' ? 'active' : 'released')
      ? 'confirmed' : 'unavailable';
  }

  async setWishstarDispatch(action: 'acquire' | 'release', operationId: string, id: string, revision: string | undefined,
    signal: AbortSignal): Promise<'confirmed' | 'stale' | 'unavailable'> {
    const reply = await this.external.wishstar?.starDispatch?.(action, operationId, id, revision, signal);
    if (reply?.status !== 200 || reply.body.operation_id !== operationId) return 'unavailable';
    if (reply.body.phase === 'stale') return 'stale';
    return reply.body.phase === (action === 'acquire' ? 'active' : 'released') ? 'confirmed' : 'unavailable';
  }

  async setExtensionDispatch(kind: HeartbeatExtensionKind, namespace: string,
    action: 'acquire' | 'release', operationId: string, id: string, revision: string | undefined,
    signal: AbortSignal): Promise<'confirmed' | 'stale' | 'unavailable'> {
    const adapter = this.extensions.get(kind);
    return adapter?.namespace === namespace && adapter.dispatch
      ? adapter.dispatch(action, operationId, id, revision, signal) : 'unavailable';
  }

  private async diaryCandidates(conversationId: string, signal: AbortSignal): Promise<HeartbeatSource[] | null> {
    if (!this.external.memory?.diaryList) return [];
    if (signal.aborted) return null;
    try {
      const out: HeartbeatSource[] = [];
      const seenCursors = new Set<string>();
      let cursor: DiaryCursor | undefined;
      while (true) {
        if (signal.aborted) return null;
        const page = await this.external.memory.diaryList({ limit: 100, ...(cursor ? { cursor } : {}) }, { signal });
        if (!page.ok || !Array.isArray(page.result.items)) return null;
        for (const raw of page.result.items as Array<{ memory_id?: unknown; version?: unknown }>) {
          if (typeof raw?.memory_id !== 'string' || !raw.memory_id || typeof raw.version !== 'number') continue;
          const source = readHeartbeatSource({
            kind: 'diary', namespace: 'mariposa', id: raw.memory_id, revision: raw.version,
            identity: 'mariposa:diary:' + raw.memory_id, permissionScope: conversationId,
          });
          if (source) out.push(source);
        }
        const next = page.result.next_cursor as DiaryCursor | null | undefined;
        if (!next) return page.result.has_more === true ? null : out;
        if (!page.result.items.length || typeof next.memory_id !== 'string' || !next.memory_id
          || seenCursors.has(next.memory_id)) return null;
        seenCursors.add(next.memory_id);
        cursor = next;
      }
    } catch { return null; }
  }

  private async memoryCandidates(conversationId: string, businessDate: string | undefined, signal: AbortSignal): Promise<HeartbeatSource[] | null> {
    if (!this.external.memory || !this.external.dailyMemorySelection || !businessDate || signal.aborted) return null;
    try {
      const selection = await this.external.dailyMemorySelection(conversationId, businessDate, signal);
      if (signal.aborted || !selection || selection.businessDate !== businessDate
        || Date.parse(selection.frozenAt) !== Date.parse(businessDate + 'T00:00:00+08:00')) return null;
      const source = readHeartbeatSource({ kind: 'memory', namespace: 'mariposa', id: selection.memoryId, revision: selection.revision,
        identity: 'mariposa:memory:' + selection.memoryId, permissionScope: conversationId });
      return source && typeof source.revision === 'number' ? [source] : null;
    } catch { return null; }
  }

  private async sharedStars(signal: AbortSignal): Promise<SharedStar[] | null> {
    if (!this.external.wishstar) return null;
    try {
      // The source's shared listing is read-only. Its detail route records a view.
      const response = await this.external.wishstar.forward('GET', '/api/stars/shared', undefined, undefined, signal);
      if (response.status !== 200 || !Array.isArray(response.body.items)) return null;
      return response.body.items.filter((star): star is SharedStar => star?.state === 'SHARED'
        && typeof star.id === 'string' && typeof star.content === 'string' && Boolean(star.content.trim()));
    } catch { return null; }
  }

  private starVersion(star: SharedStar): string {
    return sha256Hex(JSON.stringify([star.content, star.author_name, star.note]));
  }

  private firstReservedReplay(projection: HeartbeatProjection): { original: HeartbeatSource; revision: string; legacyExact: boolean;
    replies: PublishedSpeech[] } | null {
    const original = projection.card?.source;
    if (projection.state !== 'drawn' || original?.kind !== 'reserved_note') return null;
    // Older projections had no explicit response references. Only retain old
    // replies provably after the real card publication, never all assistants
    // in the surrounding turn. An unreadable historical boundary fails closed.
    const rows = projection.messages.map(ref => ({ ref,
      message: this.messages.getMessageAtRevision(projection.conversationId, ref.messageId, ref.revision) }));
    const reveals = rows.filter(row => row.message?.heartbeat_card && row.message.sequence === row.ref.sequence);
    const reveal = reveals.length === 1 ? reveals[0]!.message : null;
    if (!reveal?.turn_id) return null;
    if (projection.speech !== undefined) {
      if (!projection.speech.length) return null;
      const replies: PublishedSpeech[] = [];
      for (const ref of projection.speech) {
        const reply = resolveHeartbeatSpeech(this.messages, reveal, ref);
        if (!reply) return null;
        replies.push(reply);
      }
      return { original, revision: `reply:${sha256Hex(JSON.stringify([original, projection.speech]))}`, replies, legacyExact: false };
    }
    // No fixed old response list exists. If a post-reveal reference is no
    // longer readable, we cannot tell whether a missing assistant belonged to
    // the original response; do not silently shorten a frozen old payload.
    if (!projection.reservedReplyMessages && rows.some(row => row.ref.sequence > reveal.sequence
      && (!row.message || row.message.sequence !== row.ref.sequence || row.message.turn_id !== reveal.turn_id))) return null;
    const fixed = projection.reservedReplyMessages ?? rows.filter(row => row.message?.speaker === 'assistant'
      && row.message.turn_id === reveal.turn_id && row.ref.sequence > reveal.sequence).map(row => row.ref);
    if (!fixed.length) return null;
    const replies: PublishedSpeech[] = [];
    for (const ref of fixed) {
      const message = rows.find(row => row.ref.messageId === ref.messageId && row.ref.revision === ref.revision)?.message;
      if (!message || message.speaker !== 'assistant' || message.turn_id !== reveal.turn_id
        || message.sequence !== ref.sequence || ref.sequence <= reveal.sequence) return null;
      replies.push({
        text: message.revision.content,
        assetIds: message.revision.attachments.map(attachment => attachment.asset_id),
      });
    }
    // The reading revision belongs to the frozen source and original response
    // references, not the mutable article version (which can advance only for
    // late business receipts). Keep the old numeric revisions readable above.
    // The old numeric source revision encoded every assistant ref. Only keep
    // that fixed source readable if this produces the exact same reply set.
    const legacyExact = projection.reservedReplyMessages === undefined && rows.every(row => row.message)
      && rows.filter(row => row.message?.speaker === 'assistant').every(row => fixed.some(ref => ref.messageId === row.ref.messageId));
    return { original, revision: `reply:${sha256Hex(JSON.stringify([original, fixed]))}`, replies, legacyExact };
  }

  private async list(kind: LocalSource, route: string, conversationId: string, signal: AbortSignal, openedAt?: string): Promise<HeartbeatSource[] | null> {
    if (!this.content) return null;
    const result = await readAllContentPages<ContentItem>(this.content, {
      signal,
      buildPath: cursor => `${route}&limit=100${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`,
    });
    if (!result.ok) return null;
    return result.items.flatMap<HeartbeatSource>(item => {
      if (item.deleted || typeof item.id !== 'string' || !Number.isSafeInteger(item.revision)) return [];
      if (kind === 'album' && item.kind !== 'important_photos' && item.kind !== 'chat_screenshots') return [];
      if (kind === 'album' && (item.carry_mode && item.carry_mode !== 'none'
        || openedAt && (!item.created_at || item.created_at > openedAt))) return [];
      if (kind === 'moments' && item.kind === 'reference') {
        const projection = readHeartbeatProjection(item.reference);
        const replay = projection?.conversationId === conversationId ? this.firstReservedReplay(projection) : null;
        if (!replay) return [];
        return [{ kind, namespace: 'content', id: item.id, revision: replay.revision,
          identity: `content:moments:first-reserved:${item.id}`, permissionScope: conversationId, replay: 'first_reserved_response' }];
      }
      let identity = `content:${kind}:${item.id}`;
      let mediaIdentity: string | undefined;
      let selection: HeartbeatSource['selection'];
      if (kind === 'album' || (kind === 'moments' && item.asset_ids?.length === 1)) {
        const id = item.asset_id ?? item.asset_ids?.[0];
        const key = id ? this.singleMediaIdentity(id, kind === 'moments') : undefined;
        if (!key && (kind === 'album' || !item.body?.trim())) return [];
        if (kind === 'album') identity = key!;
        else mediaIdentity = key;
      } else if (kind === 'archive') {
        if (!item.messages?.length) return [];
        selection = { start: 0, end: Math.min(item.messages.length, 6) };
        identity = 'estomago:chat-range:' + sha256Hex(JSON.stringify([
          conversationId, item.messages.slice(0, selection.end).map(message => message.message_id),
        ]));
      }
      return [{ kind, namespace: 'content', id: item.id, revision: item.revision, identity,
        ...(mediaIdentity ? { mediaIdentity } : {}), permissionScope: conversationId, selection }];
    });
  }

  singleMediaIdentity(id: string, allowAudio = false): string | undefined {
    try {
      const asset = this.media.getAsset(id);
      const eligibleMime = asset.mime_type.startsWith('image/') || allowAudio && asset.mime_type.startsWith('audio/');
      if (asset.state !== 'available' || asset.m_sync_state !== 'synced' || !asset.m_content_hash || !eligibleMime) return;
      if (asset.mime_type === 'image/svg+xml' && !this.media.canProvideImage(asset)) return;
      const original = asset.ingest_purpose === 'derived_view' ? this.media.originalImageAsset(asset) : asset;
      if (original.state !== 'available' || original.m_sync_state !== 'synced' || !original.m_content_hash) return;
      return `mariposa:media:${original.m_content_hash}`;
    } catch { return; }
  }

  private payload(text: string, ids: string[], voice?: {
    conversationId: string; expectedRevision?: string; phase: 'bind' | 'resolve';
  }): CardPayload {
    const assetIds = [...new Set(ids)];
    const images: string[] = [];
    const transcripts: Array<{ id: string; assetHash: string; source: string; text: string }> = [];
    for (const id of assetIds) {
      try {
        const asset = this.media.getAsset(id);
        if (asset.state !== 'available') return { status: 'revision_unavailable' };
        if (asset.mime_type === 'image/svg+xml' && !this.media.canProvideImage(asset)) return { status: 'unavailable' };
        if (asset.mime_type.startsWith('image/')) images.push(id);
        if (voice && asset.mime_type.startsWith('audio/')) {
          if (asset.m_sync_state !== 'synced' || !asset.m_content_hash) return { status: 'unavailable' };
          const transcript = this.external.voice?.readyTranscript(id, voice.conversationId, asset.content_sha256);
          if (!transcript?.derived_text?.trim() || !transcript.derived_source) return { status: 'revision_unavailable' };
          transcripts.push({ id, assetHash: asset.content_sha256, source: transcript.derived_source, text: transcript.derived_text });
        }
      } catch { return { status: 'revision_unavailable' }; }
    }
    const voiceTranscriptRevision = transcripts.length ? sha256Hex(JSON.stringify(transcripts)) : undefined;
    if (voice?.phase === 'resolve' && voice.expectedRevision !== voiceTranscriptRevision) {
      return { status: 'revision_unavailable' };
    }
    const modelText = [text, ...transcripts.map(transcript => '[原声转写] ' + transcript.text)].filter(Boolean).join('\n\n');
    return modelText.trim() || assetIds.length
      ? { status: 'available', text: modelText, assetIds, imageIds: images, ...(voiceTranscriptRevision ? { voiceTranscriptRevision } : {}) }
      : { status: 'revision_unavailable' };
  }
}

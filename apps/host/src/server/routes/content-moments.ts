import type { IncomingMessage } from 'node:http';
import { readHeartbeatProjection, type HeartbeatAction, type HeartbeatProjection, type HeartbeatSource } from '../../../../../packages/contracts/src/heartbeat.ts';
import { contentForward, readAllContentPages, resolveContentOperation, type ContentClient } from '../../integrations/content/client.ts';
import type { ContentWriteResult } from '../../integrations/content/coordinator.ts';
import { associateMomentEdit } from '../../integrations/content/moment-edit-outbox.ts';
import type { HeartbeatRuntime } from '../../modules/heartbeat/runtime.ts';
import { resolveHeartbeatSpeech, type SourceStatus } from '../../modules/heartbeat/sources.ts';
import { PRIMARY_CONVERSATION } from '../../messages/constants.ts';
import { sha256Hex } from '../../util/id.ts';
import { readJson } from '../http-leaf.ts';
import type { RequestDeps } from '../http.ts';

const ACTOR = 'qiaosheng' as const;

type ContentRow = {
  id: string;
  revision: number;
  author?: string | null;
  body?: string | null;
  asset_ids?: string[];
  kind?: string;
  deleted?: boolean;
  reference?: unknown;
  display_edits?: Record<string, { revision: number; editor: string }>;
};

type ResolvedBlock = {
  id: string;
  /** main = the card face and what was actually said to her; detail = how the turn ran. */
  layer: 'main' | 'detail';
  source_label: string;
  author?: string | null;
  status: SourceStatus | 'available';
  text?: string | null;
  asset_ids?: string[];
  observed_revision?: number;
  display_revision?: number;
  current_revision?: number;
  editor?: string;
  management_href?: string;
  editable: boolean;
  outcome?: HeartbeatAction['status'];
};

type Deps = Pick<RequestDeps, 'contentClient' | 'contentOps' | 'messages' | 'db' | 'media'> & {
  heartbeat?: Pick<HeartbeatRuntime, 'sources'> & {
    noteStatus?(id: string, conversationId: string, sourceDeleted?: boolean): ReturnType<HeartbeatRuntime['noteStatus']>;
    reservedNoteUsage?(): ReturnType<HeartbeatRuntime['reservedNoteUsage']>;
  };
};

const sourceLabels: Partial<Record<HeartbeatSource['kind'], string>> = {
  wishstar: '许愿星', memory: '记忆', diary: '日记', archive: '存档对话', album: '相册',
  moments: '日常', reserved_note: '预留留言',
};

const actionLabels: Record<HeartbeatAction['kind'], string> = {
  selection: '选号', star_reply: '回应原星', star_write: '写星', star_request: '请求对方开星',
  star_respond: '回应开星请求', star_offer: '递一颗星', star_accept: '收下递来的星',
  memory_hold: '写记忆', memory_update: '修订记忆', relation_link: '建立记忆关系', relation_correct: '订正记忆关系',
  diary_write: '写或修改日记', diary_pin: '调整日记携带', diary_delete: '处理日记删除',
  anchor_write: '更新我们的锚点', plan_write: '写计划', i_write: '更新 I', post: '发日常',
  comment: '发表评论', album: '收藏图片', creation: '保存作品', image: '生成图片', archive: '保存对话存档',
  wake: '设置自主唤醒', chat: '发送聊天消息',
};

function displayActions(actions: readonly HeartbeatAction[]) {
  const indexed = actions.map((action, index) => ({ action, index,
    memoryId: (action.kind === 'memory_hold' || action.kind === 'memory_update') && action.source?.namespace === 'mariposa:memory'
      ? action.source.id : undefined,
  }));
  const latest = new Map<string, { index: number; revision: number }>();
  for (const { action, index, memoryId } of indexed) {
    if (!memoryId || action.status !== 'committed') continue;
    const value = Number(action.source?.revision);
    const revision = Number.isSafeInteger(value) && value > 0 ? value : 0;
    if (revision >= (latest.get(memoryId)?.revision ?? 0)) latest.set(memoryId, { index, revision });
  }
  // Older receipts and pending attempts never replace a confirmed result.
  return indexed.filter(({ index, memoryId }) => {
    const selected = memoryId === undefined ? undefined : latest.get(memoryId);
    return !selected || selected.index === index;
  });
}

function actionBlock(action: HeartbeatAction, index: number): ResolvedBlock {
  const label = action.kind === 'wake' && action.wakeOperation ? {
    schedule: '设置自主预约', update: '修改自主预约', cancel: '取消自主预约',
  }[action.wakeOperation] : action.kind === 'diary_delete' && action.diaryOperation ? {
    self_delete: '删除自己的日记', request: '申请删除日记', approve: '批准删除日记', reject: '拒绝删除日记', withdraw: '撤回日记删除申请',
  }[action.diaryOperation] : actionLabels[action.kind];
  const verb = action.kind === 'selection' && action.cardNumber ? `选择 ${action.cardNumber} 号牌` : label;
  const phrase = {
    committed: action.kind === 'selection' ? '已选中' : '已完成',
    partial: '部分完成，仍有步骤待确认', failed: '未成功', cancelled: action.kind === 'selection' ? '卡面未送达' : '已取消或未派发', unknown: '结果待核，暂不能确认成功',
  }[action.status];
  return { id: `action:${index}`, layer: 'detail', source_label: label, status: 'available', editable: false,
    outcome: action.status, text: `${verb} · ${phrase}。` };
}

const fail = (status: number, code: string, message: string, details: Record<string, unknown> = {}): ContentWriteResult =>
  ({ status, body: { error: { code, message }, ...details } });
const ok = (result: ContentWriteResult) => result.status >= 200 && result.status < 300;
const postPath = (id: string) => `/api/v1/content/posts/${encodeURIComponent(id)}`;
const projectionPath = (id: string) => `/internal/heartbeat-posts/${encodeURIComponent(id)}`;
const projectionInScope = (projection: HeartbeatProjection | null): projection is HeartbeatProjection =>
  projection?.conversationId === PRIMARY_CONVERSATION;
const writeKey = (key: string, stage: 'source' | 'projection') => `moment-ref-v1:${stage}:${sha256Hex(key)}`;
const referenceRoute = /^\/api\/v1\/content\/moment-references\/([a-zA-Z0-9_-]+)(?:\/blocks\/([^/]+))?$/;
const postRoute = /^\/api\/v1\/content\/posts(?:\/[a-zA-Z0-9_-]+)?$/;
const noteRoute = /^\/api\/v1\/content\/future-notes(?:\/[a-zA-Z0-9_-]+)?$/;

function sourcePath(source: HeartbeatSource): string | null {
  if (source.namespace !== 'content' || source.permissionScope !== PRIMARY_CONVERSATION || source.replay) return null;
  if (source.kind === 'moments') return postPath(source.id);
  if (source.kind === 'reserved_note') return `/api/v1/content/future-notes/${encodeURIComponent(source.id)}`;
  return null;
}

function contentStatus(result: Awaited<ReturnType<typeof contentForward>>): ResolvedBlock['status'] {
  if (result.status === 401 || result.status === 403) return 'forbidden';
  if (result.status === 410) return 'deleted';
  if (result.status === 404 && !result.bodyFailed) {
    const code = String((result.body as { error?: { code?: string } })?.error?.code ?? '').toLowerCase();
    return code === 'revision_unavailable' ? 'revision_unavailable' : 'not_found';
  }
  if (result.status !== 200 || result.bodyFailed) return 'unavailable';
  return (result.body as ContentRow)?.deleted ? 'deleted' : 'available';
}

async function readSource(client: ContentClient, path: string, signal: AbortSignal): Promise<
  { status: 'available'; row: ContentRow } | { status: SourceStatus }
> {
  try {
    const result = await contentForward(client, { method: 'GET', path, actor: ACTOR, signal });
    const status = contentStatus(result);
    if (status !== 'available') return { status };
    const row = result.body as ContentRow | null;
    if (!row || typeof row.id !== 'string' || !Number.isSafeInteger(row.revision)) return { status: 'unavailable' };
    return { status, row };
  } catch { return { status: 'unavailable' }; }
}

function canEditSource(row: ContentRow): boolean {
  return row.author === ACTOR && row.kind !== 'reference' && !row.deleted;
}

function noteResponse(value: unknown, deps: Deps): unknown {
  if (!value || typeof value !== 'object') return value;
  const row = value as Partial<ContentRow>;
  const status = typeof row.id === 'string'
    ? deps.heartbeat?.noteStatus?.(row.id, PRIMARY_CONVERSATION, row.deleted === true) : undefined;
  return status ? { ...row, ...status } : value;
}

/** The waiting list and the used list are two views of the same notes. Which view
 *  a note belongs to comes from the delivery ledger alone: nothing is stored on
 *  the note, older notes need no backfill, and leaving the waiting list never
 *  deletes or rewrites the source. Paging happens after the view is applied. */
export async function listFutureNotes(url: URL, deps: Deps): Promise<{ status: number; body: unknown }> {
  const unavailable = { status: 503, body: { error: { code: 'content_unavailable', message: '内容服务未启用或不可达（聊天不受影响）' } } };
  if (!deps.contentClient) return unavailable;
  const view = url.searchParams.get('view') ?? 'pending';
  const rawLimit = url.searchParams.get('limit');
  const limit = rawLimit === null ? 20 : Number(rawLimit);
  if (view !== 'pending' && view !== 'used') return { status: 400, body: { error: { code: 'view_invalid', message: 'view 只能是 pending 或 used' } } };
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) return { status: 400, body: { error: { code: 'limit_invalid', message: 'limit 必须为 1..100 的整数' } } };
  const cursor = url.searchParams.get('cursor');
  let after: { after: string; id: string } | null = null;
  if (cursor) {
    try {
      const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { after?: unknown; id?: unknown } | null;
      if (typeof value?.after !== 'string' || typeof value.id !== 'string') throw new Error('shape');
      after = { after: value.after, id: value.id };
    } catch { return { status: 400, body: { error: { code: 'cursor_invalid', message: '留言游标无效' } } }; }
  }
  const all = await readAllContentPages<ContentRow & { created_at: string }>(deps.contentClient, {
    actor: ACTOR, buildPath: next => `/api/v1/content/future-notes?limit=100${next ? '&cursor=' + encodeURIComponent(next) : ''}`,
  });
  if (!all.ok) return unavailable;
  const usage = deps.heartbeat?.reservedNoteUsage?.() ?? new Map();
  const used = (row: ContentRow & { created_at: string }) => usage.get(row.id) === 'delivered';
  const counts = { pending: 0, used: 0, uncertain: 0 };
  for (const row of all.items) {
    if (used(row)) counts.used++;
    else { counts.pending++; if (usage.has(row.id)) counts.uncertain++; }
  }
  const page = all.items.filter(row => used(row) === (view === 'used')
    && (!after || row.created_at < after.after || (row.created_at === after.after && row.id < after.id)));
  const items = page.slice(0, limit);
  const hasMore = page.length > limit;
  const last = items.at(-1);
  return { status: 200, body: {
    items: items.map(item => noteResponse(item, deps)), has_more: hasMore, view, counts,
    next_cursor: hasMore && last ? Buffer.from(JSON.stringify({ after: last.created_at, id: last.id })).toString('base64url') : null,
  } };
}

export function decorateFutureNoteResponse(path: string, payload: unknown, deps: Deps): unknown {
  if (!noteRoute.test(path)) return payload;
  const page = payload as { items?: unknown[] } | null;
  return Array.isArray(page?.items)
    ? { ...page, items: page.items.map(item => noteResponse(item, deps)) }
    : noteResponse(payload, deps);
}

async function displayReference(row: ContentRow, deps: Deps, signal: AbortSignal): Promise<unknown> {
  // Only resolved, authorized blocks cross the browser boundary. The durable
  // projection remains a list of source identities and revisions.
  const { reference: raw, display_edits: edits, ...entry } = row;
  const projection = readHeartbeatProjection(raw);
  if (!projectionInScope(projection)) return null;
  const blocks: ResolvedBlock[] = [];
  let cardBlock: ResolvedBlock | undefined;
  if (projection.card) {
    const source = projection.card.source;
    const edit = edits?.card;
    const observed = typeof source.revision === 'number' ? source.revision : undefined;
    const editPath = sourcePath(source);
    const reserved = source.kind === 'reserved_note';
    const current = editPath && deps.contentClient ? await readSource(deps.contentClient, editPath, signal) : undefined;
    // A note's author manages it only on the heartbeat page.
    const managed = reserved && current?.status === 'available' && current.row.id === source.id && canEditSource(current.row);
    const display = current?.status === 'available' && current.row.id === source.id ? current.row.revision : undefined;
    const base: ResolvedBlock = {
      id: 'card', layer: 'main', source_label: `${projection.card.number} 号 · ${sourceLabels[source.kind] ?? '扩展来源'}`,
      status: 'unavailable', editable: false, observed_revision: observed,
      ...(display !== undefined ? { display_revision: display, editor: managed ? ACTOR : edit?.editor } : {}),
      ...(managed ? { management_href: `/home/heartbeat?note=${encodeURIComponent(source.id)}` } : {}),
    };
    const payload = await deps.heartbeat?.sources.resolve(source, projection.conversationId, signal, ACTOR, 'history');
    const editable = !reserved && payload?.status === 'available' && current?.status === 'available' && canEditSource(current.row);
    const block: ResolvedBlock = {
      ...base, status: payload?.status ?? 'unavailable', editable,
      ...(current?.status === 'available' ? { author: current.row.author, current_revision: current.row.revision } : {}),
    };
    if (payload?.status === 'available') {
      block.text = payload.text;
      block.asset_ids = payload.assetIds;
    }
    cardBlock = block;
    if (!projection.actions) blocks.push(block);
  }
  const actions = displayActions(projection.actions ?? []);
  let nextAction = 0;
  const flushActions = (before: number) => {
    while (nextAction < actions.length && actions[nextAction]!.action.afterSequence < before) {
      const { action, index } = actions[nextAction++]!;
      blocks.push(actionBlock(action, index));
    }
  };
  let publishedDecline = false;
  if (projection.speech !== undefined) {
    const revealRef = projection.messages[0];
    const revealMessage = revealRef ? deps.messages.getMessageAtRevision(projection.conversationId, revealRef.messageId, revealRef.revision) : null;
    if (revealRef) {
      flushActions(revealRef.sequence);
      blocks.push({
        id: `message:${revealRef.messageId}`, layer: revealMessage?.speaker === 'assistant' ? 'main' : 'detail',
        source_label: revealMessage?.speaker === 'system' ? '心跳状态' : '本轮聊天', observed_revision: revealRef.revision,
        ...(revealMessage ? {
          status: 'available', author: revealMessage.speaker === 'assistant' ? 'jiaming' : revealMessage.speaker === 'owner' ? ACTOR : null,
          text: revealMessage.revision.content, asset_ids: revealMessage.revision.attachments.map(attachment => attachment.asset_id),
        } : { status: 'revision_unavailable' }),
        editable: false,
      });
      if (projection.actions && cardBlock && revealMessage?.heartbeat_card) {
        blocks.push(cardBlock);
        cardBlock = undefined;
      }
    }
    const revealSequence = revealRef?.sequence ?? 0;
    for (const ref of projection.speech) {
      if (ref.sequence > revealSequence) flushActions(ref.sequence);
      const reply = revealMessage && resolveHeartbeatSpeech(deps.messages, revealMessage, ref);
      blocks.push({
        id: ref.start !== undefined ? `message:${ref.messageId}:r${ref.revision}:${ref.start}-${ref.end}` : `message:${ref.messageId}`,
        layer: 'main', source_label: '本轮聊天', observed_revision: ref.revision,
        ...(reply ? {
          status: 'available', author: 'jiaming', text: reply.text, asset_ids: reply.assetIds,
        } : { status: 'revision_unavailable' }),
        editable: false,
      });
    }
  } else {
    for (const ref of projection.messages) {
      flushActions(ref.sequence);
      const message = deps.messages.getMessageAtRevision(projection.conversationId, ref.messageId, ref.revision);
      if (message?.speaker === 'system' && message.revision.content === '[心跳唤醒] 本轮未抽卡') publishedDecline = true;
      blocks.push({
        id: `message:${ref.messageId}`, layer: message?.speaker === 'assistant' ? 'main' : 'detail',
        source_label: message?.speaker === 'system' ? '心跳状态' : '本轮聊天', observed_revision: ref.revision,
        ...(message ? {
          status: 'available', author: message.speaker === 'assistant' ? 'jiaming' : message.speaker === 'owner' ? ACTOR : null,
          text: message.revision.content, asset_ids: message.revision.attachments.map(attachment => attachment.asset_id),
        } : { status: 'revision_unavailable' }),
        editable: false,
      });
      if (projection.actions && cardBlock && message?.heartbeat_card) {
        blocks.push(cardBlock);
        cardBlock = undefined;
      }
    }
  }
  if (projection.actions && cardBlock) blocks.push(cardBlock);
  flushActions(Infinity);
  if (projection.terminal) {
    const terminal = projection.terminal;
    const end = terminal.status === 'declined' ? '本轮拒抽。' : terminal.status === 'unknown' ? '本轮结果有待核对。'
      : terminal.reason === 'budget' ? '本轮已达预算上限，未继续。'
      : terminal.reason === 'quote' ? '缺少可核实的工具报价，本轮未继续。'
      : terminal.reason === 'sleep' ? '本轮因睡眠时段结束。'
      : terminal.reason === 'rest' ? '本轮因乔乔休息而结束，回复没有发出。'
      : terminal.reason === 'yield' ? '本轮为新聊天让位。'
      : terminal.status === 'cancelled' ? '本轮已取消，已经发生的动作保留。'
      : terminal.status === 'failed' ? '本轮未能正常完成。'
      : projection.state === 'talked' ? '本轮只说了话。'
      : projection.state === 'drawn_no_comment' ? '本轮结束，没有另发聊天留言。' : '本轮结束。';
    blocks.push({ id: 'outcome', layer: 'detail', source_label: '结束状态', status: 'available', editable: false, text: end });
  } else if ((projection.state === 'declined' && !publishedDecline) || projection.state === 'drawn_no_comment') {
    blocks.push({
      id: 'outcome', layer: 'detail', source_label: '[心跳唤醒]', status: 'available', editable: false,
      text: projection.state === 'declined' ? '本轮未抽卡。' : '本轮没有留言。',
    });
  }
  return { ...entry, origin: projection.origin === 'chat' ? 'chat' : 'heartbeat', blocks };
}

export async function decorateMomentResponse(url: URL, payload: unknown, deps: Deps): Promise<unknown> {
  if (!postRoute.test(url.pathname)) return payload;
  if (url.pathname === '/api/v1/content/posts' && url.searchParams.get('include_references') !== '1') return payload;
  const signal = AbortSignal.timeout(3000);
  const page = payload as { items?: ContentRow[] } | null;
  if (Array.isArray(page?.items)) {
    // Bound concurrent lookups for the expanded feed, including per-card owner
    // checks. Cursor remains the source list's cursor even if a row disappears.
    const items: unknown[] = [];
    for (let offset = 0; offset < page.items.length; offset += 6) {
      const batch = await Promise.all(page.items.slice(offset, offset + 6).map(row =>
        row?.kind === 'reference' ? displayReference(row, deps, signal) : row));
      items.push(...batch.filter(row => row != null));
    }
    return { ...page, items };
  }
  const row = payload as ContentRow | null;
  if (row?.kind !== 'reference') return payload;
  if (row.deleted) return row;
  return await displayReference(row, deps, signal);
}

function sourceUnavailable(status: SourceStatus): ContentWriteResult {
  const states = {
    deleted: [410, 'source_deleted', '对应来源已删除。'],
    not_found: [404, 'source_not_found', '没有找到对应来源。'],
    forbidden: [403, 'source_forbidden', '当前没有访问这处来源的权限。'],
    revision_unavailable: [404, 'source_revision_unavailable', '对应来源修订不可读。'],
    unavailable: [503, 'source_unavailable', '对应来源暂时不可用。'],
  } as const;
  const [code, key, message] = states[status];
  return fail(code, key, message);
}

async function readProjection(client: ContentClient, id: string, signal: AbortSignal): Promise<
  { active: true; row: ContentRow; projection: HeartbeatProjection } | { active: false; result: ContentWriteResult }
> {
  const result = await readSource(client, postPath(id), signal);
  if (result.status !== 'available') return { active: false, result: sourceUnavailable(result.status) };
  const projection = readHeartbeatProjection(result.row.reference);
  if (result.row.kind !== 'reference' || !projectionInScope(projection)) {
    return { active: false, result: fail(404, 'reference_not_found', '没有找到这条朋友圈映射。') };
  }
  return { active: true, row: result.row, projection };
}

export async function handleMomentReference(
  req: IncomingMessage, url: URL, deps: Deps, headers: Record<string, string>,
): Promise<ContentWriteResult | null> {
  const route = referenceRoute.exec(url.pathname);
  if (!route) return null;
  const client = deps.contentClient;
  if (!client) return fail(503, 'content_unavailable', '内容服务暂不可用。');
  const id = route[1]!;
  let blockId: string | undefined;
  try { blockId = route[2] ? decodeURIComponent(route[2]) : undefined; }
  catch { return fail(400, 'source_block_invalid', '来源块地址无效。'); }
  const method = req.method;
  const key = headers['idempotency-key'];
  const expected = /^"?(\d+)"?$/.exec(headers['if-match'] ?? '')?.[1];
  const projectionRevision = expected === undefined ? null : Number(expected);
  const signal = AbortSignal.timeout(3500);
  if (method !== 'GET' && (!key || !Number.isSafeInteger(projectionRevision) || !projectionRevision)) {
    return fail(400, 'reference_precondition_required', '需要附上映射的 If-Match 和本次操作的 Idempotency-Key。');
  }
  if (method === 'DELETE' && !blockId) {
    const target = projectionPath(id);
    const projectedKey = writeKey(key!, 'projection');
    try {
      // Replays do not require the deleted relationship to become visible.
      const resolved = await resolveContentOperation(client, { actor: ACTOR, method, path: target, idempotencyKey: projectedKey, ifMatch: headers['if-match'] });
      if (resolved.outcome !== 'new') return { status: resolved.status, body: resolved.body };
      const ref = await readProjection(client, id, signal);
      if (!ref.active) return ref.result;
      const deleted = await contentForward(client, { method, actor: ACTOR, path: target,
        headers: { ...headers, 'idempotency-key': projectedKey }, signal });
      return deleted.bodyFailed ? fail(502, 'reference_delete_result_unknown', '移除结果待核。请用同一操作重试。')
        : { status: deleted.status, body: deleted.body };
    } catch { return fail(502, 'reference_delete_result_unknown', '移除结果待核。请用同一操作重试。'); }
  }

  const reference = await readProjection(client, id, signal);
  if (!reference.active) return reference.result;
  if (method === 'GET' && !blockId) return { status: 200, body: await displayReference(reference.row, deps, signal) };
  if (method === 'PUT' && !blockId) {
    const body = await readJson(req) as { title?: unknown } | null;
    if (typeof body?.title !== 'string' || body.title.length > 200) return fail(422, 'reference_title_invalid', '展示标题最多 200 字符。');
    try {
      const saved = await contentForward(client, { method, actor: ACTOR, path: projectionPath(id),
        headers: { ...headers, 'idempotency-key': writeKey(key!, 'projection') }, body: { title: body.title }, signal });
      return saved.bodyFailed ? fail(502, 'reference_edit_result_unknown', '标题保存结果待核。请用同一操作重试。')
        : { status: saved.status, body: saved.body };
    } catch { return fail(502, 'reference_edit_result_unknown', '标题保存结果待核。请用同一操作重试。'); }
  }

  const card = reference.projection.card?.source;
  if (blockId !== 'card' || !card) return fail(403, 'source_block_read_only', '这处来源没有可用的编辑入口。');
  const editPath = sourcePath(card);
  if (!editPath) return fail(403, 'source_block_read_only', '这处来源由原服务管理。');
  if (method === 'GET') {
    const observed = url.searchParams.get('revision');
    if (observed !== null && observed !== String(card.revision)) return fail(404, 'source_revision_unavailable', '对应来源修订不可读。');
    const source = await readSource(client, editPath + (observed === null ? '' : `?revision=${encodeURIComponent(observed)}`), signal);
    if (source.status !== 'available') return sourceUnavailable(source.status);
    if (source.row.id !== card.id || observed !== null && String(source.row.revision) !== observed) return sourceUnavailable('revision_unavailable');
    const body: ResolvedBlock = {
      id: 'card', layer: 'main', source_label: sourceLabels[card.kind] ?? '扩展来源', status: 'available',
      text: source.row.body, asset_ids: source.row.asset_ids ?? [], author: source.row.author,
      current_revision: source.row.revision, editable: card.kind !== 'reserved_note' && observed === null && canEditSource(source.row),
      ...(card.kind === 'reserved_note' && canEditSource(source.row) ? { management_href: `/home/heartbeat?note=${encodeURIComponent(card.id)}` } : {}),
    };
    return { status: 200, body };
  }
  if (method !== 'PUT') return fail(405, 'reference_method_invalid', '该操作不可用。');
  if (card.kind === 'reserved_note') return fail(403, 'reserved_note_managed_in_heartbeat', '预留留言只在心跳页面管理。', { management_href: `/home/heartbeat?note=${encodeURIComponent(card.id)}` });
  if (!deps.contentOps) return fail(503, 'content_unavailable', '内容写入暂不可用。');
  const raw = await readJson(req) as { body?: unknown; asset_ids?: unknown; expected_source_revision?: unknown; notify_again?: unknown } | null;
  if (!raw || typeof raw.body !== 'string' || !Number.isSafeInteger(raw.expected_source_revision)
      || typeof raw.expected_source_revision !== 'number' || raw.expected_source_revision <= 0
      || raw.notify_again !== undefined && typeof raw.notify_again !== 'boolean'
      || (raw.asset_ids !== undefined && (!Array.isArray(raw.asset_ids) || !raw.asset_ids.every(value => typeof value === 'string' && value.length > 0)))) {
    return fail(422, 'invalid_source_edit', '需要正文、有效的源修订号，以及合法的附件列表。');
  }

  const current = await readSource(client, editPath, signal);
  if (current.status !== 'available') return sourceUnavailable(current.status);
  if (current.row.id !== card.id || !canEditSource(current.row)) return fail(403, 'source_block_read_only', '只能编辑自己的来源原文。');
  const expectedSource = raw.expected_source_revision;
  const updatedSource = expectedSource + 1; // Both supported Content owners increment this CAS by one.
  const sourceIfMatch = `"${expectedSource}"`;
  const target = projectionPath(id) + '/blocks/card';
  const sourceKey = writeKey(key!, 'source');
  const projectedKey = writeKey(key!, 'projection');
  const payload = {
    body: raw.body,
    ...(raw.notify_again === true ? { notify_again: true } : {}),
    ...(raw.asset_ids === undefined ? {} : { asset_ids: raw.asset_ids }),
    _moment_ref: { post_id: id, projection_revision: projectionRevision, block_id: 'card' },
  };
  const displayPayload = { display_revision: updatedSource };
  let state: Awaited<ReturnType<typeof resolveContentOperation>>;
  try {
    state = await resolveContentOperation(client, { actor: ACTOR, method, path: editPath, body: payload, idempotencyKey: sourceKey, ifMatch: sourceIfMatch });
    if (state.outcome !== 'new' && state.outcome !== 'replay') return { status: state.status, body: state.body };
  } catch { return fail(503, 'source_edit_receipt_unavailable', '暂时无法核对原操作。请用同一操作重试。'); }

  const partial = (status: number, code: string, message: string) =>
    fail(status, code, message, { source_committed: true, source_id: card.id, source_revision: updatedSource, display_updated: false });
  if (state.outcome === 'new') {
    try {
      const existing = await resolveContentOperation(client, { actor: ACTOR, method, path: target, body: displayPayload, idempotencyKey: projectedKey, ifMatch: headers['if-match'] });
      if (existing.outcome === 'replay') return fail(502, 'source_edit_receipt_unavailable', '映射回执存在，来源回执仍待确认。');
      if (existing.outcome !== 'new') return { status: existing.status, body: existing.body };
    } catch { return fail(503, 'reference_edit_receipt_unavailable', '暂时无法核对映射操作。请用同一操作重试。'); }
    if (reference.row.revision !== projectionRevision || current.row.revision !== expectedSource) {
      return fail(409, 'reference_revision_conflict', '映射或来源已更新。请核对当前修订。');
    }
  }
  const written = state.outcome === 'replay' ? state : await deps.contentOps.write({
    actor: ACTOR, method, path: editPath, body: payload,
    headers: { 'if-match': sourceIfMatch, 'idempotency-key': sourceKey },
  });
  if (!ok(written)) return written;
  const sourceReceipt = written.body as ContentRow | null;
  if (sourceReceipt?.id !== card.id || sourceReceipt.revision !== updatedSource) {
    return fail(502, 'source_edit_result_unknown', '来源编辑回执不完整。请用同一操作核对。');
  }

  try {
    const display = await associateMomentEdit(deps.db, client, projectedKey, {
      postId: id, ifMatch: headers['if-match']!, sourceRevision: updatedSource,
    });
    if (display && ok(display) && !display.bodyFailed) return { status: display.status, body: display.body };
    if (display && display.status >= 400 && display.status < 500) {
      return partial(display.status, 'reference_display_conflict', '来源已经修改；映射、来源或权限已有后续变化，本次未更新显示。');
    }
  } catch { /* Only retry the association after an observed source receipt. */ }
  return partial(502, 'reference_update_pending', '来源已经修改，映射显示仍待确认。请用原操作重试。');
}

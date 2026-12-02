// 消息服务 v0.2.2（AUD-15 修复版）：用户输入持久事务。
// submitUserMessageWithTurn：同一事务内完成 message+revision+sequence+输入归档 outbox+
// turn+attempt+turn_id 回填+幂等判定；commit 后才进 executor 队列。
// 幂等自愈：同 key 重试不只查 message，还校验并补齐缺失 side effects（turn/attempt/outbox）。
import type { Db } from '../db/connection.ts';
import { withoutPublishedVoiceEcho } from '../media/voice-publication.ts';
import type { MessageLifecycleHooks } from './lifecycle.ts';
import { tx } from '../db/connection.ts';
import { genId, sha256Hex } from '../util/id.ts';
import { isBlankContent, normalizeNewlines, type MessageAttachmentInput, type MessageDto, type MessageKind, type MessagePageDto } from '../../../../packages/contracts/src/api.ts';
import { sha256Hex as sha256HexOf } from '../util/id.ts';
import { validateAbsoluteIso } from '../util/time.ts';
import { assertMessageMutable } from './mutation.ts';
import { effectiveRevisionText } from './effective-text.ts';
import type { EventService, StreamEventRow } from '../events/service.ts';

export const HEARTBEAT_CHAT_REVEAL_SOURCE = 'heartbeat_chat_reveal';

export type SubmitResult = { message: MessageDto; duplicate: boolean };
export type SubmitWithTurnResult = SubmitResult & { turnId: string; attemptId: string; repaired: boolean };

export class BlankMessageError extends Error {}

const MESSAGE_COLUMNS = `m.id, m.conversation_id, m.sequence, m.speaker, m.turn_id, m.kind,
  m.current_revision, m.published_at, m.created_at, m.client_message_id, t.trigger AS turn_trigger,
  r.revision, r.content, r.content_hash, r.kind AS rkind, r.occurred_at, r.received_at,
  r.supersedes_revision, r.token_estimate_json`;

// P05.2：通用生命周期合同在 ./lifecycle.ts（事实+inTx/afterCommit）。本类型保留为
// 浮现域既有结构面（application/message-lifecycle 与兼容适配消费）；P09 复核命名。

export class MessageService {
  private db: Db;
  private lifecycle: MessageLifecycleHooks | null;
  /** WAKE_KEEPWARM_V1 §05（2026-10-22）：真实活动锚点投影——正式发布事务内更新 L；
   *  未注入（旧测试/最小装配）=零变化。 */
  private activity: { noteRealPublication(conversationId: string, messageId: string, revision: number, atIso: string): void } | null;
  constructor(db: Db, lifecycle: MessageLifecycleHooks | null = null, activity: { noteRealPublication(conversationId: string, messageId: string, revision: number, atIso: string): void } | null = null) {
    this.lifecycle = lifecycle;
    this.db = db;
    this.activity = activity;
  }

  ensureConversation(conversationId: string, title: string | null = null): void {
    const exists = this.db.prepare('SELECT 1 FROM conversations WHERE id = ?').get(conversationId);
    if (!exists) {
      tx(this.db, () => {
        this.db
          .prepare('INSERT INTO conversations(id, owner_service, scope, title, created_at) VALUES (?, ?, ?, ?, ?)')
          .run(conversationId, 'estomago', 'private', title, new Date().toISOString());
        // members 表随迁移 v20 清退（1 写 0 读；她 2026-10-10 批）——
        // 建房只落 conversations 行
      });
    }
  }

  // —— 用户输入 + turn 原子事务（AUD-15 核心）——
  submitUserMessageWithTurn(opts: {
    conversationId: string;
    content: string;
    clientMessageId: string;
    occurredAt?: string | null;
    kind?: MessageKind;
    attachments?: MessageAttachmentInput[]; // EXEC_V1 §03.5.2：先经 http 层 validateForSend，此处只固定绑定
    tokenEstimateJson?: string | null; // EXEC_V1 §05.7.2：发送前估计快照（调用方算好；与 content_hash 无关）
    /** 联合审计 A03：输入已真实发生、但回复在派发前已取消（电话准备阶段挂断）——消息/修订/归档
     *  outbox 照常落库；turn+attempt 同事务落 failed 终态（blocked_reason=该码），启动恢复与追赶
     *  只扫 pending，不会再派发。生命周期事实 dispatchable=false。 */
    cancelledBeforeDispatch?: string;
  }): SubmitWithTurnResult {
    const content = normalizeNewlines(opts.content);
    const attachments = opts.attachments ?? [];
    // §03.3/5.2：空正文仅在至少一个有效附件时允许；§3.2 语音不与其他附件混合
    if (isBlankContent(content) && attachments.length === 0) throw new BlankMessageError('正文仅空白且无附件，拒绝发送（不 trim 重写用户正文）');
    if (attachments.some((a) => a.presentation === 'voice') && attachments.length > 1) throw new Error('ATTACHMENT_MIX_INVALID: 语音消息不能与其他附件混合');
    // kind 推导（§3.2）：voice/sticker 看附件；图片消息仍 kind=text（是否含图以附件 DTO 为准）
    const derivedKind: MessageKind = attachments.length === 0 ? (opts.kind ?? 'text')
      : attachments[0]!.presentation === 'voice' ? 'voice'
        : attachments[0]!.presentation === 'sticker' ? 'sticker'
          : 'text';
    if (opts.kind !== undefined && opts.kind !== derivedKind && !(opts.kind === 'text' && derivedKind === 'text')) {
      throw new Error(`KIND_MISMATCH: 声明 kind=${opts.kind} 与附件组合推导 ${derivedKind} 不一致`);
    }
    const fingerprint = messageFingerprint(content, attachments);
    this.ensureConversation(opts.conversationId);
    const nowIso = new Date().toISOString();
    // F14：occurred_at 必须是逐项日历校验通过的带时区 ISO 8601 绝对时间字符串或 null
    // （拒绝数字/空串/无时区/2月30日/99月——Date.parse 的宽松归一化不作依据）
    let occurredAt = opts.occurredAt ?? nowIso;
    if (opts.occurredAt !== null && opts.occurredAt !== undefined && opts.occurredAt !== '') {
      const v = validateAbsoluteIso(opts.occurredAt);
      if (!v.ok) {
        throw new Error(`INVALID_OCCURRED_AT: 客户端时间必须是带时区的合法 ISO 8601 日历日期（拒绝原因 ${v.reason}；收到 "${String(opts.occurredAt).slice(0, 30)}"）`);
      }
      occurredAt = v.iso; // 有效值保持原字符串（不重新序列化——避免精度/格式变化影响排序）
    }

    const result = tx(this.db, () => {
      const dup = this.db
        .prepare('SELECT id, current_revision FROM messages WHERE conversation_id = ? AND client_message_id = ?')
        .get(opts.conversationId, opts.clientMessageId) as { id: string; current_revision: number } | undefined;
      if (dup) {

        // AUD-29（她 1011 裁定）：同键不同内容=幂等冲突——只在双方 fingerprint 非 null 时比较
        const dupFp = (this.db.prepare('SELECT message_fingerprint FROM message_revisions WHERE message_id = ? AND revision = (SELECT current_revision FROM messages WHERE id = ?)').get(dup.id, dup.id) as { message_fingerprint: string | null } | undefined)?.message_fingerprint ?? null;
        if (dupFp !== null && fingerprint !== dupFp) {
          throw new Error('IDEMPOTENCY_CONFLICT: 同 client_message_id 对应不同正文/附件——请用新 ID 重新发送');
        }
        // 幂等自愈：校验整套 side effects，缺什么补什么（同一事务）
        let repaired = false;
        const outbox = this.db
          .prepare('SELECT 1 FROM outbox WHERE target = ? AND operation_key = ?')
          .get('mariposa.archive', `archive:${dup.id}:1`);
        if (!outbox) {
          this.insertOutbox(`archive:${dup.id}:1`, { message_id: dup.id }, nowIso);
          repaired = true;
        }
        let turn = this.db.prepare('SELECT id FROM turns WHERE input_message_id = ? ORDER BY created_at DESC LIMIT 1').get(dup.id) as { id: string } | undefined;
        if (turn) {
          const attempt = this.db.prepare('SELECT 1 FROM attempts WHERE turn_id = ?').get(turn.id);
          if (!attempt) {
            this.db.prepare("INSERT INTO attempts(id, turn_id, attempt_no, input_revision, state) VALUES (?,?,1,1,'pending')")
              .run(genId('att'), turn.id);
            repaired = true;
          }
        } else {
          const turnId = genId('turn');
          this.db
            .prepare("INSERT INTO turns(id, conversation_id, trigger, state, input_message_id, created_at) VALUES (?,?, 'user_message', 'pending', ?, ?)")
            .run(turnId, opts.conversationId, dup.id, nowIso);
          this.db.prepare("INSERT INTO attempts(id, turn_id, attempt_no, input_revision, state) VALUES (?,?,1,1,'pending')").run(genId('att'), turnId);
          this.db.prepare('UPDATE messages SET turn_id = ? WHERE id = ?').run(turnId, dup.id);
          turn = { id: turnId };
          repaired = true;
        }
        const attemptRow = this.db.prepare('SELECT id FROM attempts WHERE turn_id = ? ORDER BY attempt_no LIMIT 1').get(turn.id) as { id: string };
        const dupDto = this.getMessage(dup.id)!;
        // 幂等重放：作业缺失则补（同逻辑作业唯一键，不增加作业）——P05.4：不当新真实活动
        this.lifecycle?.inTransaction({ kind: 'accepted', conversationId: opts.conversationId, messageId: dup.id, revision: dup.current_revision,
          sequence: dupDto.sequence, content: effectiveRevisionText(this.db, dup.id, dup.current_revision, dupDto.revision.content), contentHash: dupDto.revision.content_hash,
          occurredAt: dupDto.revision.occurred_at, firstAcceptance: false, dispatchable: true });
        return { message: dupDto, duplicate: true, turnId: turn.id, attemptId: attemptRow.id, repaired };
      }

      const messageId = genId('msg');
      const seqRow = this.db
        .prepare('SELECT COALESCE(MAX(sequence),0)+1 AS next FROM messages WHERE conversation_id = ?')
        .get(opts.conversationId) as { next: number };
      this.db
        .prepare(
          `INSERT INTO messages(id, conversation_id, sequence, speaker, kind, client_message_id, current_revision, published_at, created_at)
           VALUES (?,?,?,?,?,?,1,?,?)`,
        )
        .run(messageId, opts.conversationId, seqRow.next, 'owner', derivedKind, opts.clientMessageId, occurredAt, nowIso);
      this.insertRevision({ messageId, revision: 1, kind: derivedKind, content, occurredAt, receivedAt: nowIso, source: 'client_submit', tokenEstimateJson: opts.tokenEstimateJson ?? null, fingerprint });
      for (let i = 0; i < attachments.length; i++) {
        // Only copy a trusted transcript of these exact stored bytes and this
        // conversation. Client-supplied derived_text is deliberately ignored.
        const transcript = attachments[i]!.presentation === 'voice'
          ? this.db.prepare(`SELECT t.derived_text,t.derived_source FROM voice_transcripts t JOIN media_assets a ON a.id=t.asset_id
              WHERE t.asset_id=? AND t.conversation_id=? AND t.state='ready' AND t.content_sha256=a.content_sha256`)
              .get(attachments[i]!.asset_id, opts.conversationId) as { derived_text: string; derived_source: string } | undefined
          : undefined;
        this.db.prepare(
          `INSERT INTO message_attachments(message_id, revision, position, asset_id, presentation, caption, derived_text, derived_source, created_at)
           VALUES (?,?,?,?,?,?,?,?,?)`,
        ).run(messageId, 1, i, attachments[i]!.asset_id, attachments[i]!.presentation, attachments[i]!.caption ?? null, transcript?.derived_text ?? null, transcript?.derived_source ?? null, nowIso);
      }
      this.insertOutbox(`archive:${messageId}:1`, { message_id: messageId }, nowIso);
      const turnId = genId('turn');
      const attemptId = genId('att');
      const cancelled = opts.cancelledBeforeDispatch ?? null;
      this.db
        .prepare("INSERT INTO turns(id, conversation_id, trigger, state, input_message_id, created_at, completed_at) VALUES (?,?, 'user_message', ?, ?, ?, ?)")
        .run(turnId, opts.conversationId, cancelled ? 'failed' : 'pending', messageId, nowIso, cancelled ? nowIso : null);
      this.db.prepare("INSERT INTO attempts(id, turn_id, attempt_no, input_revision, state, blocked_reason, completed_at) VALUES (?,?,1,1,?,?,?)")
        .run(attemptId, turnId, cancelled ? 'failed' : 'pending', cancelled, cancelled ? nowIso : null);
      this.db.prepare('UPDATE messages SET turn_id = ? WHERE id = ?').run(turnId, messageId);
      // 自动浮现（2026-10-19）：接受事务内登记事实（SQL only；docs/02 数据入口）
      const msgDto = this.getMessage(messageId)!;
      this.lifecycle?.inTransaction({ kind: 'accepted', conversationId: opts.conversationId, messageId, revision: 1,
        sequence: seqRow.next, content: effectiveRevisionText(this.db, messageId, 1, content), contentHash: msgDto.revision.content_hash,
        occurredAt, receivedAt: nowIso, firstAcceptance: true, dispatchable: cancelled === null });
      // WAKE_KEEPWARM_V1 §05：真实发布（非幂等重放路径）同事务更新 L 锚点
      this.activity?.noteRealPublication(opts.conversationId, messageId, 1, nowIso);
      return { message: msgDto, duplicate: false, turnId, attemptId, repaired: false };
    });
    // 事务提交后唤醒（worker 网络面绝不进本事务）
    this.lifecycle?.afterCommit(opts.conversationId);
    return result;
  }

  // 用户编辑：新 revision + supersedes + 归档 outbox 同事务（AUD-15/07）
  editUserMessage(messageId: string, newContent: string, tokenEstimateJson?: string | null): MessageDto {
    const content = normalizeNewlines(newContent);
    if (isBlankContent(content)) throw new BlankMessageError('编辑后正文仅空白，拒绝');
    const msg = this.getMessage(messageId);
    if (!msg) throw new Error('message not found');
    if (msg.speaker !== 'owner') throw new Error('只有用户消息可编辑');
    const nowIso = new Date().toISOString();
    tx(this.db, () => {
      assertMessageMutable(this.db, messageId);
      const nextRev = msg.current_revision + 1;
      // §3.3：文字编辑沿用原附件——同一套绑定复制到新修订；旧修订附件引用原样保留
      const oldAttachments = this.db.prepare('SELECT asset_id, presentation, caption FROM message_attachments WHERE message_id = ? AND revision = ? ORDER BY position').all(messageId, msg.current_revision) as Array<{ asset_id: string; presentation: string; caption: string | null }>;
      const fingerprint = messageFingerprint(content, oldAttachments.map((a) => ({ asset_id: a.asset_id, presentation: a.presentation as MessageAttachmentInput['presentation'] })));
      this.insertRevision({
        messageId,
        revision: nextRev,
        kind: msg.kind,
        content,
        occurredAt: nowIso,
        receivedAt: nowIso,
        source: 'client_edit',
        supersedes: msg.current_revision,
        tokenEstimateJson: tokenEstimateJson ?? null, // 编辑=新 revision+新快照；旧修订旧快照不动
        fingerprint,
      });
      for (let i = 0; i < oldAttachments.length; i++) {
        this.db.prepare(
          `INSERT INTO message_attachments(message_id, revision, position, asset_id, presentation, caption, derived_text, derived_source, created_at)
           SELECT message_id, ?, position, asset_id, presentation, caption, derived_text, derived_source, ? FROM message_attachments WHERE message_id = ? AND revision = ? AND position = ?`,
        ).run(nextRev, nowIso, messageId, msg.current_revision, i);
      }
      this.db.prepare('UPDATE messages SET current_revision = ? WHERE id = ?').run(nextRev, messageId);
      this.insertOutbox(`archive:${messageId}:${nextRev}`, { message_id: messageId, revision: nextRev }, nowIso);
      // 自动浮现：编辑撤销旧修订作业事实（docs/02 数据入口）
      this.lifecycle?.inTransaction({ kind: 'revised', conversationId: msg.conversation_id, messageId, supersededRevision: msg.current_revision, revision: nextRev });
    });
    this.lifecycle?.afterCommit(msg.conversation_id);
    return this.getMessage(messageId)!;
  }

  // 供路由事务内直接修订（同一外部 tx；AUD-06/07）
  editMessageInTx(messageId: string, newContent: string, opts: { source?: string; tokenEstimateJson?: string | null; notifySurfacing?: boolean; resubmitSurfacing?: boolean; allowBlankWithAttachments?: boolean } = {}): { revision: number; contentHash: string } {
    assertMessageMutable(this.db, messageId);
    const row = this.db
      .prepare('SELECT current_revision, kind, conversation_id FROM messages WHERE id = ?')
      .get(messageId) as { current_revision: number; kind: string; conversation_id: string } | undefined;
    if (!row) throw new Error('message not found');
    const content = normalizeNewlines(newContent);
    if (isBlankContent(content) && !(opts.allowBlankWithAttachments && this.db.prepare('SELECT 1 FROM message_attachments WHERE message_id=? AND revision=? LIMIT 1').get(messageId, row.current_revision))) throw new BlankMessageError('编辑后正文仅空白，拒绝');
    const nowIso = new Date().toISOString();
    const nextRev = row.current_revision + 1;
    // AUD-28 P2：路由编辑复制附件到新修订（与普通编辑一致）
    const oldAtts = this.db.prepare('SELECT asset_id, presentation, caption FROM message_attachments WHERE message_id = ? AND revision = ? ORDER BY position').all(messageId, row.current_revision) as Array<{ asset_id: string; presentation: string; caption: string | null }>;
    const fp = messageFingerprint(content, oldAtts.map((a) => ({ asset_id: a.asset_id, presentation: a.presentation as MessageAttachmentInput['presentation'] })));
    this.insertRevision({ messageId, revision: nextRev, kind: row.kind as MessageKind, content, occurredAt: nowIso, receivedAt: nowIso, source: opts.source ?? 'route_edit', supersedes: row.current_revision, fingerprint: fp, tokenEstimateJson: opts.tokenEstimateJson });
    for (let i = 0; i < oldAtts.length; i++) {
      this.db.prepare(
        `INSERT INTO message_attachments(message_id, revision, position, asset_id, presentation, caption, derived_text, derived_source, created_at)
         SELECT message_id, ?, position, asset_id, presentation, caption, derived_text, derived_source, ? FROM message_attachments WHERE message_id = ? AND revision = ? AND position = ?`,
      ).run(nextRev, nowIso, messageId, row.current_revision, i);
    }
    this.db.prepare('UPDATE messages SET current_revision = ? WHERE id = ?').run(nextRev, messageId);
    this.insertOutbox(`archive:${messageId}:${nextRev}`, { message_id: messageId, revision: nextRev }, nowIso);
    if (opts.notifySurfacing || opts.resubmitSurfacing) {
      const msg = this.getMessage(messageId)!;
      this.lifecycle?.inTransaction({ kind: 'revised', conversationId: msg.conversation_id, messageId, supersededRevision: row.current_revision, revision: nextRev });
      // Only an explicit edit-and-resend registers work for the new revision.
      // The caller's attempt/receipt transaction owns this SQL-only hook;
      // ordinary history edits never replay retrieval or rewrite the trajectory.
      if (opts.resubmitSurfacing) this.registerResubmittedRevisionInTx(messageId);
    }
    return { revision: nextRev, contentHash: sha256Hex(content) };
  }

  /** Explicit resend only; unique revision key never resets an existing job's deadline. */
  registerResubmittedRevisionInTx(messageId: string): void {
    const msg = this.getMessage(messageId);
    if (!msg || msg.speaker !== 'owner' || msg.current_revision <= 1) return;
    this.lifecycle?.inTransaction({ kind: 'accepted', conversationId: msg.conversation_id, messageId, revision: msg.current_revision,
      sequence: msg.sequence, content: effectiveRevisionText(this.db, messageId, msg.current_revision, msg.revision.content),
      contentHash: msg.revision.content_hash, occurredAt: msg.revision.occurred_at, firstAcceptance: false, dispatchable: true });
  }

  notifyAfterEditCommit(): void { this.lifecycle?.afterCommit(''); } // S17b 批次5：通用 afterCommit 通知

  // 助手气泡正式发布（发布边界才落 message；含归档 outbox）
  publishAssistantMessage(opts: { conversationId: string; turnId: string; content: string; kind?: MessageKind; clientMessageId?: string; attachments?: MessageAttachmentInput[]; events?: EventService | null }): MessageDto {
    const nowIso = new Date().toISOString();
    // EXEC_V1 §03.6.3：chat_send_attachment 幂等——同 client_message_id 重发返回原消息，
    // 复用既有 (conversation, client_message_id) 唯一索引，不另建工具专用消息通道
    if (opts.clientMessageId) {
      const dup = this.db.prepare('SELECT id FROM messages WHERE conversation_id = ? AND client_message_id = ?').get(opts.conversationId, opts.clientMessageId) as { id: string } | undefined;
      if (dup) {
        const existing = this.getMessage(dup.id)!;
        const sameAttachments = JSON.stringify(existing.revision.attachments.map(a => ({ asset_id:a.asset_id,presentation:a.presentation }))) === JSON.stringify((opts.attachments ?? []).map(a => ({asset_id:a.asset_id,presentation:a.presentation})));
        if (existing.revision.content !== opts.content || !sameAttachments) throw Object.assign(new Error('同一发送动作的内容不一致'), { code: 'IDEMPOTENCY_CONFLICT' });
        return existing;
      }
    }
    const publishedEvents: StreamEventRow[] = [];
    let result: MessageDto;
    tx(this.db, () => {
      const message = this.insertPublicationInTx({ ...opts, now: nowIso, speaker: 'assistant', source: 'assistant_publish' });
      result = message;
      // WAKE_KEEPWARM_V1 §05：assistant 正式发布（含后台正式发言）同事务更新 L
      this.activity?.noteRealPublication(opts.conversationId, message.id, 1, nowIso);
      if (opts.events) publishedEvents.push(opts.events.persistInTx('message.published', {
        conversationId:opts.conversationId, turnId:opts.turnId, entityRef:message.id, entityRevision:1,
        payload:{message},
      }));
    });
    for (const event of publishedEvents) opts.events!.dispatchRow(event);
    return result!;
  }

  /** 2026-10-17 她裁定（Claude 官端说话方式）：一轮回复合成一条消息——
   *  后续段落以新修订追加到既有 assistant 消息（内容增长，不改写已发布文本；
   *  修订链+归档 outbox 同 publishAssistantMessage 口径）。返回更新后的 dto。 */
  appendAssistantPublication(messageId: string, additionalContent: string): MessageDto | null {
    const nowIso = new Date().toISOString();
    const row = this.db.prepare('SELECT id, conversation_id, current_revision FROM messages WHERE id = ? AND speaker = \'assistant\'').get(messageId) as { id: string; conversation_id: string; current_revision: number } | undefined;
    if (!row) return null;
    const cur = this.db.prepare('SELECT content FROM message_revisions WHERE message_id = ? AND revision = ?').get(messageId, row.current_revision) as { content: string } | undefined;
    const base = (cur?.content ?? '').replace(/\n+$/, '');
    const merged = base + '\n\n' + additionalContent.replace(/^\n+/, '');
    tx(this.db, () => {
      this.insertRevision({ messageId, revision: row.current_revision + 1, kind: 'text', content: merged, occurredAt: nowIso, receivedAt: nowIso, source: 'assistant_publish', fingerprint: messageFingerprint(merged, []), supersedes: row.current_revision });
      this.db.prepare('UPDATE messages SET current_revision = ? WHERE id = ?').run(row.current_revision + 1, messageId);
      this.insertOutbox(`archive:${messageId}:${row.current_revision + 1}`, { message_id: messageId }, nowIso);
      // WAKE_KEEPWARM_V1 §05（K-05/B18）：同一 assistant 消息真正追加的新段落=新真实活动
      this.activity?.noteRealPublication(row.conversation_id, messageId, row.current_revision + 1, nowIso);
    });
    return this.getMessage(messageId, true);
  }

  /** EXEC_V1 §04.13：预写提醒投递（speaker=system，宿主消息；幂等键防重复投递；归档 outbox 同链）。 */
  publishSystemNotice(opts: { conversationId: string; content: string; clientMessageId: string }): MessageDto {
    const nowIso = new Date().toISOString();
    const dup = this.db.prepare('SELECT id FROM messages WHERE conversation_id = ? AND client_message_id = ?').get(opts.conversationId, opts.clientMessageId) as { id: string } | undefined;
    if (dup) return this.getMessage(dup.id)!;
    return tx(this.db, () => this.insertPublicationInTx({
      ...opts, now: nowIso, turnId: null, speaker: 'system', kind: 'system', source: 'reminder_delivery',
    }));
  }

  private insertOutbox(operationKey: string, payload: Record<string, unknown>, nowIso: string): void {
    this.db
      .prepare(
        `INSERT INTO outbox(id, operation_key, target, payload_ref, state, created_at, updated_at)
         VALUES (?,?,?,?, 'pending', ?, ?)
         ON CONFLICT(target, operation_key) DO NOTHING`,
      )
      .run(genId('obx'), operationKey, 'mariposa.archive', JSON.stringify(payload), nowIso, nowIso);
  }

  private insertRevision(opts: {
    messageId: string;
    revision: number;
    kind: MessageKind;
    content: string;
    occurredAt: string;
    receivedAt: string;
    source: string;
    supersedes?: number | null;
    tokenEstimateJson?: string | null;
    fingerprint?: string | null;
  }): void {
    this.db
      .prepare(
        `INSERT INTO message_revisions(id, message_id, revision, kind, content, content_hash, supersedes_revision, occurred_at, received_at, source, token_estimate_json, message_fingerprint)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(genId('rev'), opts.messageId, opts.revision, opts.kind, opts.content, sha256Hex(opts.content), opts.supersedes ?? null, opts.occurredAt, opts.receivedAt, opts.source, opts.tokenEstimateJson ?? null, opts.fingerprint ?? null);
  }

  getMessage(messageId: string, includePublicationBreaks = false): MessageDto | null {
    const row = this.db
      .prepare(
        `SELECT ${MESSAGE_COLUMNS}
         FROM messages m JOIN message_revisions r ON r.message_id = m.id AND r.revision = m.current_revision
         LEFT JOIN turns t ON t.id = m.turn_id
         WHERE m.id = ?`,
      )
      .get(messageId) as MessageRow | undefined;
    return row ? rowToDto(this.db, row, includePublicationBreaks) : null;
  }

  getMessageAtRevision(conversationId: string, messageId: string, revision: number): MessageDto | null {
    const row = this.db.prepare(`
      SELECT ${MESSAGE_COLUMNS}
      FROM messages m JOIN message_revisions r ON r.message_id=m.id AND r.revision=?
      LEFT JOIN turns t ON t.id = m.turn_id
      WHERE m.id=? AND m.conversation_id=? AND m.published_at IS NOT NULL
    `).get(revision, messageId, conversationId) as MessageRow | undefined;
    return row ? rowToDto(this.db, row) : null;
  }

  /** Heartbeat display and trajectory association commit in the caller's existing writer transaction. */
  publishHeartbeatInTx(opts: { conversationId: string; turnId: string; runId: string; part: 'invite' | 'card' | 'decline' | 'ack' | `reply:${number}`; content: string; chatRevealBoundary?: true }): MessageDto {
    const clientId = `heartbeat:${opts.runId}:${opts.part}`;
    const duplicate = this.db.prepare('SELECT id FROM messages WHERE conversation_id=? AND client_message_id=?')
      .get(opts.conversationId, clientId) as { id: string } | undefined;
    if (duplicate) return this.getMessage(duplicate.id)!;
    const isReply = opts.part.startsWith('reply:');
    const assistant = isReply || opts.part === 'ack';
    const now = new Date().toISOString();
    const message = this.insertPublicationInTx({
      ...opts, now, clientMessageId: clientId,
      speaker: assistant ? 'assistant' : 'system', kind: assistant ? 'text' : 'system',
      source: isReply ? 'assistant_publish' : assistant ? 'heartbeat_ack'
        : opts.part === 'card' && opts.chatRevealBoundary ? HEARTBEAT_CHAT_REVEAL_SOURCE : 'heartbeat_host',
    });
    if (isReply) this.activity?.noteRealPublication(opts.conversationId, message.id, 1, now);
    return message;
  }

  private insertPublicationInTx(opts: {
    conversationId: string; turnId: string | null; content: string; speaker: 'assistant' | 'system';
    kind?: MessageKind; clientMessageId?: string; source: string; now: string; attachments?: MessageAttachmentInput[];
  }): MessageDto {
    const id = genId('msg');
    const kind = opts.kind ?? 'text';
    const { sequence } = this.db.prepare('SELECT COALESCE(MAX(sequence),0)+1 AS sequence FROM messages WHERE conversation_id=?')
      .get(opts.conversationId) as { sequence: number };
    this.db.prepare(`
      INSERT INTO messages(id,conversation_id,sequence,speaker,turn_id,kind,client_message_id,current_revision,published_at,created_at)
      VALUES(?,?,?,?,?,?,?,1,?,?)
    `).run(id, opts.conversationId, sequence, opts.speaker, opts.turnId, kind, opts.clientMessageId ?? null, opts.now, opts.now);
    const attachments = opts.attachments ?? [];
    this.insertRevision({ messageId: id, revision: 1, kind, content: opts.content,
      occurredAt: opts.now, receivedAt: opts.now, source: opts.source, fingerprint: messageFingerprint(opts.content, attachments) });
    const insertAttachment = this.db.prepare(`
      INSERT INTO message_attachments(message_id,revision,position,asset_id,presentation,caption,derived_text,derived_source,created_at)
      VALUES(?,?,?,?,?,?,NULL,NULL,?)
    `);
    attachments.forEach((attachment, index) =>
      insertAttachment.run(id, 1, index, attachment.asset_id, attachment.presentation, attachment.caption ?? null, opts.now));
    if (opts.source !== 'heartbeat_host' && opts.source !== HEARTBEAT_CHAT_REVEAL_SOURCE) {
      this.insertOutbox(`archive:${id}:1`, { message_id: id }, opts.now);
    }
    return this.getMessage(id)!;
  }

  listMessages(opts: { conversationId: string; afterSequence?: number; beforeSequence?: number; limit?: number; latest?: boolean }): MessageDto[] {
    const limit = Math.min(opts.limit ?? 100, 1000);
    // R20（复审 2026-10-07）：latest=最新一页（DESC 取满再翻回升序）——
    // 首屏方向与"加载更早"的 before= 向前游标对齐；此前默认最早 500 条，
    // before=最早序号永远翻 0 条（>500 条历史不可达）
    if (opts.latest) {
      const rows = this.db
        .prepare(
          `SELECT ${MESSAGE_COLUMNS}
           FROM messages m JOIN message_revisions r ON r.message_id = m.id AND r.revision = m.current_revision
           LEFT JOIN turns t ON t.id = m.turn_id
           WHERE m.conversation_id = ?
           ORDER BY m.sequence DESC LIMIT ?`,
        )
        .all(opts.conversationId, limit) as MessageRow[];
      return rows.reverse().map((row) => rowToDto(this.db, row));
    }
    // F-J-48（联合审计 2026-10-06）：beforeSequence=反向翻页（历史"加载更早"）——
    // 取 sequence < before 的最新 limit 条后翻回升序，与 after 语义对偶
    if (opts.beforeSequence !== undefined) {
      const older = this.db
        .prepare(
          `SELECT ${MESSAGE_COLUMNS}
           FROM messages m JOIN message_revisions r ON r.message_id = m.id AND r.revision = m.current_revision
           LEFT JOIN turns t ON t.id = m.turn_id
           WHERE m.conversation_id = ? AND m.sequence < ?
           ORDER BY m.sequence DESC LIMIT ?`,
        )
        .all(opts.conversationId, opts.beforeSequence, limit) as MessageRow[];
      return older.reverse().map((row) => rowToDto(this.db, row));
    }
    const rows = this.db
      .prepare(
        `SELECT ${MESSAGE_COLUMNS}
         FROM messages m JOIN message_revisions r ON r.message_id = m.id AND r.revision = m.current_revision
         LEFT JOIN turns t ON t.id = m.turn_id
         WHERE m.conversation_id = ? AND m.sequence > ?
         ORDER BY m.sequence LIMIT ?`,
      )
      .all(opts.conversationId, opts.afterSequence ?? 0, limit) as MessageRow[];
    return rows.map((row) => rowToDto(this.db, row));
  }

  /** Bounded UI history with global sequence cursors. Date lookup anchors at
   * the first message created that day, then reads the surrounding timeline.
   * The caller owns a read snapshot when pairing this with an event watermark. */
  listMessagePage(opts: {
    conversationId: string;
    beforeSequence?: number;
    afterSequence?: number;
    latest?: boolean;
    limit?: number;
    dateRange?: { date: string; startUtc: string; endUtc: string };
  }): MessagePageDto {
    const limit = Math.min(1000, Math.max(1, opts.limit ?? 100));
    const descending = !opts.dateRange && (opts.latest === true || opts.beforeSequence !== undefined);
    const conditions = ['m.conversation_id = ?'];
    const parameters: Array<string | number> = [opts.conversationId];
    const empty: MessagePageDto = {
      messages: [], has_earlier: false, has_later: false,
      before_sequence: null, after_sequence: null, has_more: false, timezone: 'Asia/Shanghai',
      ...(opts.dateRange ? { date: opts.dateRange.date, empty_date: true } : {}),
    };
    if (opts.dateRange) {
      // created_at is immutable; editing occurred_at never moves the date anchor.
      const anchor = this.db.prepare('SELECT sequence FROM messages WHERE conversation_id=? AND created_at>=? AND created_at<? ORDER BY sequence LIMIT 1')
        .get(opts.conversationId, opts.dateRange.startUtc, opts.dateRange.endUtc) as { sequence: number } | undefined;
      if (!anchor) return empty;
      conditions.push('m.sequence >= ?'); parameters.push(anchor.sequence);
    } else if (opts.beforeSequence !== undefined) {
      conditions.push('m.sequence < ?'); parameters.push(opts.beforeSequence);
    } else if (!opts.latest) {
      conditions.push('m.sequence > ?'); parameters.push(opts.afterSequence ?? 0);
    }
    const rows = this.db.prepare(`
      SELECT ${MESSAGE_COLUMNS}
      FROM messages m JOIN message_revisions r ON r.message_id=m.id AND r.revision=m.current_revision
      LEFT JOIN turns t ON t.id = m.turn_id
      WHERE ${conditions.join(' AND ')} ORDER BY m.sequence ${descending ? 'DESC' : 'ASC'} LIMIT ?
    `).all(...parameters, limit) as MessageRow[];
    if (!rows.length) return empty;
    if (descending) rows.reverse();
    const first = rows[0]!.sequence, last = rows.at(-1)!.sequence;
    const bounds = this.db.prepare(`
      SELECT EXISTS(SELECT 1 FROM messages WHERE conversation_id=? AND sequence<?) AS earlier,
        EXISTS(SELECT 1 FROM messages WHERE conversation_id=? AND sequence>?) AS later
    `).get(opts.conversationId, first, opts.conversationId, last) as { earlier: number; later: number };
    return {
      messages: rows.map(row => rowToDto(this.db, row, true)),
      has_earlier: Boolean(bounds.earlier), has_later: Boolean(bounds.later),
      before_sequence: first, after_sequence: last,
      has_more: Boolean(descending ? bounds.earlier : bounds.later), timezone: 'Asia/Shanghai',
      ...(opts.dateRange ? { date: opts.dateRange.date, empty_date: false } : {}),
    };
  }

  currentRevisionHash(messageId: string): string | null {
    const row = this.db.prepare('SELECT content_hash FROM message_revisions WHERE message_id = ? AND revision = (SELECT current_revision FROM messages WHERE id = ?)').get(messageId, messageId) as { content_hash: string } | undefined;
    return row?.content_hash ?? null;
  }
}

type MessageRow = {
  id: string;
  conversation_id: string;
  sequence: number;
  speaker: 'owner' | 'assistant' | 'system';
  turn_id: string | null;
  turn_trigger: string | null;
  client_message_id: string | null;
  kind: string;
  current_revision: number;
  published_at: string | null;
  created_at: string;
  revision: number;
  content: string;
  content_hash: string;
  rkind: string;
  occurred_at: string;
  received_at: string;
  supersedes_revision: number | null;
  token_estimate_json: string | null;
};

type AttachmentRow = { asset_id: string; presentation: string; caption: string | null; derived_text: string | null; derived_source: string | null };
function rowToDto(db: Db, r: MessageRow, includePublicationBreaks = false): MessageDto {
  // A later text revision can straddle another assistant publication (e.g. a voice
  // message). Expose only the original prefix lengths needed to place that sibling.
  const breaks = includePublicationBreaks && r.speaker === 'assistant' && r.kind === 'text' && r.revision > 1 && r.turn_id
    ? db.prepare(`SELECT sibling.id AS before_message_id,
          (SELECT length(rtrim(prior.content, char(10))) FROM message_revisions prior
           WHERE prior.message_id = ? AND prior.rowid < first.rowid ORDER BY prior.revision DESC LIMIT 1) AS end_char
        FROM message_revisions first JOIN messages sibling ON sibling.id = first.message_id
        WHERE first.rowid > (SELECT rowid FROM message_revisions WHERE message_id = ? AND revision = 1)
          AND first.rowid < (SELECT rowid FROM message_revisions WHERE message_id = ? AND revision = ?)
          AND first.revision = 1 AND sibling.turn_id = ? AND sibling.speaker = 'assistant'
        ORDER BY first.rowid`).all(r.id, r.id, r.id, r.revision, r.turn_id) as NonNullable<MessageDto['publication_breaks']>
    : [];
  const attachments = attachmentsFor(db, r.id, r.revision);
  const displayContent = r.speaker === 'assistant' && r.kind === 'text' && !r.client_message_id && r.turn_id
    ? withoutPublishedVoiceEcho(db, r.conversation_id, r.turn_id, r.content) : r.content;
  const heartbeatNotice = r.speaker === 'system' && r.turn_id
    ? /^heartbeat:([\w-]+):(invite|card|decline)$/.exec(r.client_message_id ?? '') : null;
  const heartbeat: MessageDto['heartbeat'] = heartbeatNotice
    ? heartbeatNotice[2] === 'invite' ? 'invite' : 'progress'
    : r.speaker === 'assistant' && r.turn_trigger === 'cache_keepalive' ? 'assistant' : undefined;
  return {
    ...(displayContent !== r.content ? { display_content: displayContent } : {}),
    ...(breaks.length ? { publication_breaks: breaks } : {}),
    ...(heartbeat ? { heartbeat } : {}),
    // A card revealed while chatting belongs to an ordinary turn, not to a heartbeat turn.
    ...(heartbeatNotice?.[2] === 'card' ? { heartbeat_card: { run_id: heartbeatNotice[1]!,
      ...(r.turn_trigger === 'cache_keepalive' ? {} : { origin: 'chat' as const }) } } : {}),
    id: r.id,
    conversation_id: r.conversation_id,
    sequence: r.sequence,
    speaker: r.speaker,
    turn_id: r.turn_id,
    kind: r.kind as MessageKind,
    current_revision: r.current_revision,
    published_at: r.published_at,
    created_at: r.created_at,
    revision: {
      revision: r.revision,
      content: r.content,
      content_hash: r.content_hash,
      kind: r.kind as MessageKind,
      occurred_at: r.occurred_at,
      received_at: r.received_at,
      supersedes_revision: r.supersedes_revision,
      token_estimate: r.token_estimate_json ? (JSON.parse(r.token_estimate_json) as MessageDto['revision']['token_estimate']) : null,
      attachments: attachments.map((a) => ({ asset_id: a.asset_id, presentation: a.presentation as MessageAttachmentInput['presentation'], caption: a.caption, derived_text: a.derived_text, derived_source: a.derived_source })),
    },
  };
}

/** §03.5.2：附件按该 revision 的绑定取——不以当前附件冒充旧版本。 */
function attachmentsFor(db: import('../db/connection.ts').Db, messageId: string, revision: number): AttachmentRow[] {
  return db.prepare('SELECT asset_id, presentation, caption, derived_text, derived_source FROM message_attachments WHERE message_id = ? AND revision = ? ORDER BY position').all(messageId, revision) as AttachmentRow[];
}

function messageFingerprint(content: string, attachments: Array<{ asset_id: string; presentation: string }>): string {
  // §03.4.2：规范化正文+有序附件引用的本地指纹——与 content_hash 分离（Mariposa 合同不变）
  return sha256HexOf(`${content}\u0000${attachments.map((a) => `${a.asset_id}:${a.presentation}`).join('|')}`);
}

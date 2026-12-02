// server/routes/voice-stream.ts（P07.2 第七批b）：实时语音入口（NDJSON 流）。
// 自 server/http.ts 逐字搬迁：幂等接纳/取消代际/断线收口/原声取回与 oído 组合逐字保持
// （批次1 修复后的准备阶段取消语义在此正本）。
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Db } from '../../db/connection.ts';
import { json, readJson, ClientBodyError } from '../http-leaf.ts';
import type { RequestDeps } from '../http.ts';
import { parseEnvironmentObservation, environmentNote } from '../../modules/voice/call-environment.ts';
import { sha256Hex } from '../../util/id.ts';
import { stripLegacySequenceMarker } from '../../runtime/legacy-sequence-markers.ts';
import { toSseDto } from './events.ts';
import {
  CALL_TRIGGER_FACTS,
  callTriggerDedupeKey,
  callTriggerFactKind,
  parseCallTrigger,
  type CallTrigger,
} from '../../modules/voice/call-triggers.ts';

/**
 * C04：按会话（conversation_id）在宿主幂等接纳瞬间固定顺序屏障。
 * 原声取回（fetchVoiceAssetAudio + saveBuffer）继续并行执行；
 * 仅在落库 messages（submitUserMessageWithTurn）与入模型队列前按接纳顺序串行放行，
 * 保证即便 A 取音慢于 B，用户消息 sequence 与模型输入顺序仍严格为 A → B。
 */
const voiceAdmissionChains = new WeakMap<Db, Map<string, Promise<void>>>();

function claimAdmissionOrderSlot(db: Db, conversationId: string): { prior: Promise<void>; release: () => void } {
  let byConv = voiceAdmissionChains.get(db);
  if (!byConv) {
    byConv = new Map();
    voiceAdmissionChains.set(db, byConv);
  }
  const prior = byConv.get(conversationId) ?? Promise.resolve();
  let resolveCurrent!: () => void;
  const current = new Promise<void>((resolve) => {
    resolveCurrent = resolve;
  });
  const tail = prior.then(() => current, () => current);
  byConv.set(conversationId, tail);
  let released = false;
  const release = (): void => {
    if (released) return;
    released = true;
    resolveCurrent();
    void tail.finally(() => {
      if (byConv?.get(conversationId) === tail) byConv.delete(conversationId);
    });
  };
  return { prior, release };
}

// ── R4（2026-10-23）+ 语音升级（2026-11-27，协议 v3）：voice ingress——Siren CoreBridge 的同窗电话入口（NDJSON）──
// 合同（Siren packages/core-bridge/src/http-core-bridge.ts，逐字段对齐）：
//   POST /v1/chat/stream，content-type application/x-ndjson，body=单 JSON 对象
//   {conversation_id, call_id, turn_id, modality, text, audio_ref?, playback_report?, trigger?, interrupted_turn?}
//   响应逐行 NDJSON：{"type":"admitted","est_turn_id","replayed"} → {"type":"delta","text"}* → {"type":"done"}；失败 {"type":"error","message"}
//   - 普通用户话轮：text 非空；正文走 submitUserMessageWithTurn + 语音抽头。
//   - 程序触发话轮（trigger: call_opening | proactive_opportunity）：text 允许为空串；开册 program_fact_turns +
//     登记 voice_call_opportunities（供取消接口与派发前复核），接好抽头后再 enqueue；机会取消/失效按 done 收口。
//   - playback_report：合同兼容字段，不再作为上下文提示注入模型（避免播报进度/插话位置提示影响模型说话长度）。
export async function handleVoiceChatStream(req: IncomingMessage, res: ServerResponse, d: RequestDeps): Promise<void> {
  const ndjsonError = (status: number, message: string): void => {
    try { res.writeHead(status, { 'Content-Type': 'application/x-ndjson' }); res.end(JSON.stringify({ type: 'error', message }) + '\n'); } catch { /* 已断 */ }
  };
  const token = process.env.ESTOMAGO_VOICE_INGRESS_TOKEN;
  if (!token || !token.trim()) return ndjsonError(503, 'voice ingress not configured');
  const authz = String(req.headers.authorization ?? '');
  if (authz !== `Bearer ${token}`) return ndjsonError(401, 'unauthorized');
  let input: {
    conversation_id?: unknown;
    call_id?: unknown;
    turn_id?: unknown;
    modality?: unknown;
    text?: unknown;
    interrupted_turn?: unknown;
    audio_ref?: unknown;
    audio_duration_ms?: unknown;
    environment?: unknown;
    degraded_asr?: unknown;
    degraded_asr_reason?: unknown;
    trigger?: unknown;
    playback_report?: unknown;
  };
  try {
    input = (await readJson(req, d, 256 * 1024)) as typeof input;
  } catch (err) {
    const status = err instanceof ClientBodyError ? err.status : 400;
    return ndjsonError(status, 'invalid body');
  }
  const idOk = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 128;
  if (!idOk(input.conversation_id) || !idOk(input.call_id) || !idOk(input.turn_id)) {
    return ndjsonError(422, 'conversation_id, call_id and turn_id are required (1..128 chars)');
  }
  let trigger: CallTrigger | null = null;
  if (input.trigger !== undefined && input.trigger !== null) {
    trigger = parseCallTrigger(input.trigger);
    if (!trigger) return ndjsonError(422, 'invalid trigger');
  }
  const textValue = input.text === undefined && trigger ? '' : input.text;
  if (typeof textValue !== 'string' || (!trigger && textValue.length === 0)) {
    return ndjsonError(422, 'non-empty text required');
  }
  if (input.modality !== undefined && input.modality !== 'voice' && input.modality !== 'voice_call') return ndjsonError(422, 'modality must be voice|voice_call');
  if (input.interrupted_turn !== undefined && (typeof input.interrupted_turn !== 'object' || input.interrupted_turn === null)) {
    return ndjsonError(422, 'interrupted_turn must be an object');
  }
  const conversationId: string = input.conversation_id;
  const callId: string = input.call_id;
  const turnKey: string = input.turn_id;
  const conv = d.db.prepare('SELECT id FROM conversations WHERE id = ?').get(conversationId) as { id: string } | undefined;
  if (!conv) return ndjsonError(404, 'conversation not found');
  // P3（四仓审计 20261106，V03）：已结束通话拒收新话轮——结束是权威事实（S 终态/est
  // 收口），旧回调/迟到客户端不能凭旧 call 开新轮（旧实现照常接纳并入队模型）
  const endedCall = d.db.prepare("SELECT 1 FROM voice_calls WHERE call_id=? AND state='ended'").get(callId);
  if (endedCall) return ndjsonError(410, 'call ended');

  // —— RE-03：幂等接纳（同窗提交仍走文字轮同一串行链/窗口工具/轨迹/计量）——
  const nowIso = new Date().toISOString();
  const textSha = sha256Hex(trigger ? `trigger:${trigger.kind}:${trigger.opportunityId}:${textValue}` : textValue);
  const prior = d.db.prepare('SELECT text_sha256, state, est_turn_id FROM voice_stream_turns WHERE call_id=? AND turn_key=?')
    .get(callId, turnKey) as { text_sha256: string; state: string; est_turn_id: string | null } | undefined;
  if (prior) {
    if (prior.text_sha256 !== textSha) return ndjsonError(409, 'idempotency conflict: same call/turn with different text');
    if (prior.state === 'completed' || prior.state === 'failed' || prior.state === 'cancelled') {
      // 完成重试：返回合同终态回执——不再开模型、不再订阅未来事件、不重播整段旧音频
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-cache, no-transform' });
      try {
        if (prior.est_turn_id) res.write(JSON.stringify({ type: 'admitted', est_turn_id: prior.est_turn_id, replayed: true }) + '\n');
        res.end(JSON.stringify({ type: 'done', replayed: true, prior_state: prior.state }) + '\n');
      } catch { /* 已断 */ }
      return;
    }
    return ndjsonError(409, 'same call/turn already in flight');
  }
  d.db.prepare('INSERT INTO voice_stream_turns(call_id,turn_key,conversation_id,text_sha256,state,created_at,updated_at) VALUES (?,?,?,?,?,?,?)')
    .run(callId, turnKey, conversationId, textSha, 'admitted', nowIso, nowIso);
  // C04：在幂等接纳同步边界立刻领取会话顺序位；普通用户轮先并行取原音，再按此顺序落消息库并入模型队列
  const orderSlot = trigger ? null : claimAdmissionOrderSlot(d.db, conversationId);
  // 通话登记：未显式建呼时按首个电话轮自动立册（memory_only 以此为准）
  if (!d.db.prepare('SELECT 1 FROM voice_calls WHERE call_id=?').get(callId)) {
    d.db.prepare("INSERT OR IGNORE INTO voice_calls(call_id,conversation_id,state,started_at) VALUES (?,?,'active',?)").run(callId, conversationId, nowIso);
    // P3（U05）：未显式建呼的首个话轮自动立册=接通事实——同样取消在途浮现作业
    d.surfacing?.cancelForActiveCall?.(conversationId);
  }
  // 生命周期重构（R3，20261104）：真实话轮经通话 WS 抵达=会话确已建立的本地硬证据
  d.db.prepare('UPDATE voice_calls SET connected_at=COALESCE(connected_at, ?) WHERE call_id=?').run(nowIso, callId);

  // 复审 D10 + 2026-11-28 用户裁定：不再把 playback_report（插话/播到第几段）注入模型提示，
  // 避免影响模型说话长度；仅在派发前懒求值仍有效的通话环境观察快照。
  const observation = !trigger && textValue.trim() ? parseEnvironmentObservation(input.environment) : null;
  const buildTurnNote = (): string | null => {
    if (!observation) return null;
    const liveCall = d.db.prepare('SELECT state FROM voice_calls WHERE call_id=?').get(callId) as { state: string } | undefined;
    return liveCall?.state === 'active' ? environmentNote(observation) : null;
  };

  // —— 审计修复（电话准备阶段取消失效）：幂等接纳完成后、第一次异步操作之前，
  //    建立本请求的取消处理。响应**非正常关闭**（res.close 且 !writableEnded）=客户端断开；
  //    req.close 不再监听（正常请求体读取结束也可能产生该事件，旧实现把它一律当取消）。
  const prepareAbort = new AbortController();
  let estTurnId: string | null = null; // turnId 可为空：timer/voiceTap/事件订阅在流阶段才建立
  let clientGone = false;
  let streamingCleanup: (() => void) | null = null;
  const closeAdmission = (state: 'completed' | 'failed' | 'cancelled'): void => {
    d.db.prepare("UPDATE voice_stream_turns SET state=?, updated_at=? WHERE call_id=? AND turn_key=? AND state NOT IN ('completed','failed','cancelled')")
      .run(state, new Date().toISOString(), callId, turnKey);
  };
  const onClientGone = (): void => {
    if (clientGone) return;
    clientGone = true;
    prepareAbort.abort(new Error('client disconnected'));
    // 接纳记录非终态收口为 cancelled（同键重试返回原终态）；不新建取消轮，不顺手结束 voice_calls
    closeAdmission('cancelled');
    // 已有 turn 才停止（准备阶段 turnId 可为空）；若该通电话已落权威 ended 终态，走 call_hard_hangup 定向取消
    if (estTurnId) {
      const callEnded = Boolean(d.db.prepare("SELECT 1 FROM voice_calls WHERE call_id=? AND state='ended'").get(callId));
      void d.supervisor.stop(estTurnId, callEnded ? { reason: 'call_hard_hangup' } : undefined);
    }
    // 流阶段资源（timer/voiceTap/事件订阅/响应）存在才释放；准备阶段无可释放
    if (streamingCleanup) streamingCleanup();
  };
  res.on('close', () => { if (!res.writableEnded) onClientGone(); });
  // 安装后立即检查连接是否已经销毁（极快断开的窗口）
  if (res.destroyed && !res.writableEnded) onClientGone();

  let turnId: string;
  if (trigger) {
    if (prepareAbort.signal.aborted) return;
    const dedupeKey = callTriggerDedupeKey(trigger);
    const created = d.supervisor.createProgramFactTurn(
      conversationId,
      callTriggerFactKind(trigger),
      CALL_TRIGGER_FACTS[trigger.kind],
      dedupeKey,
    );
    if ('deduplicated' in created) {
      const existing = d.db.prepare('SELECT turn_id FROM program_fact_turns WHERE dedupe_key=?').get(dedupeKey) as { turn_id: string } | undefined;
      if (existing) {
        d.db.prepare("UPDATE voice_stream_turns SET est_turn_id=?, state='completed', updated_at=? WHERE call_id=? AND turn_key=?")
          .run(existing.turn_id, new Date().toISOString(), callId, turnKey);
      } else {
        closeAdmission('completed');
      }
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-cache, no-transform' });
      try {
        if (existing) res.write(JSON.stringify({ type: 'admitted', est_turn_id: existing.turn_id, replayed: true }) + '\n');
        res.end(JSON.stringify({ type: 'done', replayed: true }) + '\n');
      } catch { /* 已断 */ }
      return;
    }
    turnId = created.turnId;
    estTurnId = turnId;
    d.db.prepare('INSERT OR REPLACE INTO voice_call_opportunities(opportunity_id, call_id, turn_id, kind, created_at) VALUES (?,?,?,?,?)')
      .run(trigger.opportunityId, callId, turnId, trigger.kind, new Date().toISOString());
    d.db.prepare("UPDATE voice_stream_turns SET est_turn_id=?, state='running', updated_at=? WHERE call_id=? AND turn_key=?")
      .run(turnId, new Date().toISOString(), callId, turnKey);
    d.supervisor.noteTurn(turnId, buildTurnNote);
  } else {
    // —— 协议②（2026-10-24）：本轮用户原声——Siren 已按 audio_ref=siren:<asset_id> 落资产，
    //    est 取回字节存本地 chat_voice 资产并绑定为该消息附件（oído 快证据/按需深听可用）。
    //    失败不阻断通话（如实降级为纯文字轮）。
    const audioRef = typeof input.audio_ref === 'string' && /^siren:[A-Za-z0-9_-]{1,128}$/.test(input.audio_ref) ? input.audio_ref.slice('siren:'.length) : null;
    const rawDegradedReason = typeof input.degraded_asr_reason === 'string' && /^[a-z0-9_:-]{1,64}$/i.test(input.degraded_asr_reason.trim())
      ? input.degraded_asr_reason.trim()
      : null;
    const derivedSource = input.degraded_asr === true
      ? (rawDegradedReason ? `siren:call:degraded:${rawDegradedReason}` : 'siren:call:degraded')
      : 'siren:call';
    let attachment: { asset_id: string; presentation: 'voice'; caption?: string | null } | null = null;
    let pendingObsAssetId: string | null = null;
    try {
      if (audioRef && d.media && d.sirenCall) {
        try {
          // R2-05（复审）：原声取回是**必要媒体保存**，不属可选观察；多轮之间允许并行取回
          const audio = await d.sirenCall.fetchVoiceAssetAudio(audioRef, { timeoutMs: 8000, signal: prepareAbort.signal });
          if (audio && !prepareAbort.signal.aborted) {
            const asset = await d.media.saveBuffer({
              bytes: audio.bytes, purpose: 'chat_voice',
              operationId: `siren-call:${callId}:${turnKey}`,
              createdBy: 'siren-bridge', origin: 'import', originService: 'siren', originRef: audioRef,
            });
            const headerDur = typeof (audio as { durationMs?: unknown }).durationMs === 'number' && Number.isFinite((audio as { durationMs: number }).durationMs)
              ? Math.round((audio as { durationMs: number }).durationMs)
              : null;
            const bodyDur = typeof input.audio_duration_ms === 'number' && Number.isFinite(input.audio_duration_ms) && input.audio_duration_ms >= 0
              ? Math.round(input.audio_duration_ms)
              : null;
            const durationMs = headerDur ?? bodyDur ?? wavDurationMs(audio.bytes);
            // 资产已存即先挂可信转写与真实原声时长（同步），取消也能以"原声+转写"保存这句话
            d.db.prepare("INSERT INTO voice_transcripts(asset_id,conversation_id,operation_key,content_sha256,state,derived_text,derived_source,duration_ms,created_at,updated_at) VALUES (?,?,?,?,'ready',?,?,?,?,?) ON CONFLICT(asset_id) DO UPDATE SET derived_text=excluded.derived_text,derived_source=excluded.derived_source,duration_ms=COALESCE(excluded.duration_ms, voice_transcripts.duration_ms),updated_at=excluded.updated_at")
              .run(asset.id, conversationId, `siren:${callId}:${turnKey}`, asset.content_sha256, textValue, derivedSource, durationMs, new Date().toISOString(), new Date().toISOString());
            d.media.validateForSend([{ asset_id: asset.id, presentation: 'voice' }]); // §5.2：附件先全量校验再入事务
            attachment = { asset_id: asset.id, presentation: 'voice' };
            const callMode = (d.db.prepare('SELECT analysis_mode FROM voice_calls WHERE call_id=?').get(callId) as { analysis_mode: string | null } | undefined)?.analysis_mode ?? 'ordinary';
            if (callMode === 'deep_listen' && d.voiceObservations && d.oido?.configured) {
              pendingObsAssetId = asset.id; // 接纳后登记持久观察任务（worker 驱动；ordinary 不登记）
            }
          }
        } catch {
          /* 原声取回/保存失败=纯文字轮（如实降级）；取消在下方统一收口，不被降级吞掉 */
        }
      }

      // C04：等待本会话内先于自己被接纳的语音轮完成消息落库与入队，保证 message.sequence 与模型输入顺序与接纳一致
      if (orderSlot) await orderSlot.prior;

      // 联合审计 A03：已接纳的 final 是已经发生的话语——准备阶段挂断只停止回复（零模型派发），
      // 不丢这句话：正式消息+归档 outbox 照常落库，turn 同事务落 failed 终态（不入队、启动恢复
      // 不再派发）；不登记观察、不触发回忆检索。同键重试仍返回 cancelled 终态回执。
      if (prepareAbort.signal.aborted) {
        const cancelled = d.messages.submitUserMessageWithTurn({
          conversationId,
          content: attachment ? '' : textValue,
          clientMessageId: `voice:${callId}:${turnKey}`,
          occurredAt: new Date().toISOString(),
          ...(attachment ? { attachments: [attachment] } : {}),
          cancelledBeforeDispatch: 'CANCELLED_BEFORE_DISPATCH',
        });
        d.db.prepare('UPDATE voice_stream_turns SET est_turn_id=?, updated_at=? WHERE call_id=? AND turn_key=?')
          .run(cancelled.turnId, new Date().toISOString(), callId, turnKey);
        const vmsg = d.messages.getMessage(cancelled.message.id);
        if (vmsg && !cancelled.duplicate) d.events.publish('message.persisted', { conversationId, turnId: cancelled.turnId, entityRef: vmsg.id, entityRevision: vmsg.sequence, payload: { message: vmsg } });
        orderSlot?.release();
        return;
      }

      const sub = d.messages.submitUserMessageWithTurn({
        conversationId: conversationId,
        content: attachment ? '' : textValue,
        clientMessageId: `voice:${callId}:${turnKey}`,
        occurredAt: new Date().toISOString(),
        ...(attachment ? { attachments: [attachment] } : {}),
      });
      if (!sub.duplicate) d.scheduler?.notePendingUserChat();
      {
        const vmsg = d.messages.getMessage(sub.message.id);
        if (vmsg && (d.db.prepare('SELECT COUNT(*) n FROM runtime_stream_events WHERE kind = ? AND turn_id = ?').get('message.persisted', sub.turnId) as { n: number }).n === 0) {
          d.events.publish('message.persisted', { conversationId, turnId: sub.turnId, entityRef: vmsg.id, entityRevision: vmsg.sequence, payload: { message: vmsg } });
        }
        if ((d.db.prepare('SELECT COUNT(*) n FROM runtime_stream_events WHERE kind = ? AND turn_id = ?').get('turn.started', sub.turnId) as { n: number }).n === 0) {
          d.events.publish('turn.started', { conversationId, turnId: sub.turnId, attemptId: sub.attemptId, payload: {} });
        }
      }
      turnId = sub.turnId;
      estTurnId = turnId;
      // A06：接纳即登记持久观察任务（worker 单一驱动，不带视图注入派发）；ordinary 不登记。
      if (pendingObsAssetId && attachment && d.voiceObservations && pendingObsAssetId === attachment.asset_id) {
        d.voiceObservations.recordCallTurnObservation(sub.message.id, 1, attachment.asset_id, null);
      }
      d.db.prepare("UPDATE voice_stream_turns SET est_turn_id=?, state='running', updated_at=? WHERE call_id=? AND turn_key=?")
        .run(turnId, new Date().toISOString(), callId, turnKey);
      d.supervisor.noteTurn(turnId, buildTurnNote);
    } catch (err) {
      orderSlot?.release();
      throw err;
    }
  }

  if (clientGone) {
    orderSlot?.release();
    const callEnded = Boolean(d.db.prepare("SELECT 1 FROM voice_calls WHERE call_id=? AND state='ended'").get(callId));
    void d.supervisor.stop(turnId, callEnded ? { reason: 'call_hard_hangup' } : undefined);
    return;
  }

  res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-cache, no-transform' });
  const send = (obj: Record<string, unknown>): boolean => { try { return res.write(JSON.stringify(obj) + '\n'); } catch { return false; } };
  send({ type: 'admitted', est_turn_id: turnId, replayed: false });

  // —— RE-02：同一生成流的语音正文通道 ——
  // 行首学舌标记剥离与聊天发布层同规则；句级成帧（含无换行短句：完整句尾即发）；
  // 末尾残余在终态前冲刷。拼接==聊天正本（正常内容逐字一致）。
  let pending = '';
  let atLineStart = true;
  const SENTENCE_END = new Set(['。', '！', '？', '!', '?', '…']);
  let legacySequenceMarkers = false;
  const stripMarker = (text: string): string => legacySequenceMarkers ? stripLegacySequenceMarker(text) : text;
  const emitSentences = (flush: boolean): void => {
    for (;;) {
      const chars = [...pending];
      let cut = -1;
      for (let i = 0; i < chars.length; i++) {
        if (SENTENCE_END.has(chars[i]!)) cut = i + 1;
      }
      if (cut <= 0) break;
      let chunk = chars.slice(0, cut).join('');
      pending = chars.slice(cut).join('');
      chunk = stripMarker(chunk);
      atLineStart = chunk.endsWith('\n');
      if (chunk.length > 0) send({ type: 'delta', text: chunk });
    }
    if (flush && pending.length > 0) {
      let chunk = pending;
      pending = '';
      chunk = stripMarker(chunk);
      atLineStart = chunk.endsWith('\n');
      if (chunk.length > 0) send({ type: 'delta', text: chunk });
    }
  };
  const detachTap = d.supervisor.registerVoiceTap(turnId, (tail, fromLegacyWindow) => {
    legacySequenceMarkers = fromLegacyWindow;
    const lines = tail.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (i > 0) { pending += '\n'; atLineStart = true; }
      const piece = lines[i]!;
      pending += atLineStart ? stripMarker(piece) : piece;
      if (piece.length > 0) atLineStart = false;
    }
    emitSentences(false);
  });

  const subEvents = d.events.subscribe(conversationId);
  let closed = false;
  const admissionClose = closeAdmission;
  const cleanup = (): void => {
    if (closed) return;
    closed = true;
    clearInterval(pump);
    detachTap();
    d.events.unsubscribe(subEvents);
    try { res.end(); } catch { /* 已断 */ }
  };
  streamingCleanup = () => cleanup();
  const pump = setInterval(() => {
    if (closed) return;
    for (const queued of subEvents.queue.splice(0)) {
      const row = toSseDto(queued.eventRow);
      if (row.turn_id !== turnId) continue;
      if (row.kind === 'turn.completed') {
        emitSentences(true);
        send({ type: 'done' });
        admissionClose('completed');
        d.callReplyLinks?.wake();
        cleanup();
        return;
      } else if (row.kind === 'turn.interrupted') {
        emitSentences(true);
        send({ type: 'done', interrupted: true });
        admissionClose('completed');
        d.callReplyLinks?.wake();
        cleanup();
        return;
      } else if (row.kind === 'turn.status') {
        const state = row['state'] as string | undefined;
        const reason = row['reason'] as string | undefined;
        if (state === 'failed' || state === 'blocked') {
          if (trigger && state === 'failed' && typeof reason === 'string' && (reason.startsWith('CANCELLED_BEFORE_DISPATCH') || reason.startsWith('CALL_OPPORTUNITY_SUPERSEDED') || reason.startsWith('CALL_HARD_HANGUP'))) {
            // 机会话轮在派发前被取消或因通话已结束失效：按正常结束收口，不向 Siren 报错误帧
            send({ type: 'done', cancelled: true });
            admissionClose('cancelled');
            cleanup();
            return;
          }
          send({ type: 'error', message: reason ?? (state === 'blocked' ? '模型能力暂不可用（blocked）' : 'turn failed') });
          admissionClose('failed');
          cleanup();
          return;
        }
      }
    }
  }, 25);
  d.supervisor.enqueue(turnId);
  orderSlot?.release();
}

/**
 * 复审 D04：权威通话硬挂断取消入口（Siren HttpCoreBridge.cancel 经专用语音凭据调用）。
 * 仅按 (call_id, turn_id) 定向停止该通话未终态轮（含已派发的运行中模型与可取消工具），
 * 不动普通文字聊天、不动其他通话、不使用全局 stopAll。
 */
export async function handleVoiceChatStreamCancel(req: IncomingMessage, res: ServerResponse, d: RequestDeps): Promise<void> {
  const token = process.env.ESTOMAGO_VOICE_INGRESS_TOKEN;
  if (!token || !token.trim()) return json(res, 503, { error: { code: 'voice_ingress_not_configured', message: 'voice ingress not configured' } });
  if (String(req.headers.authorization ?? '') !== `Bearer ${token}`) return json(res, 401, { error: { code: 'unauthorized', message: 'unauthorized' } });
  let body: { call_id?: unknown; turn_id?: unknown; reason?: unknown };
  try {
    body = (await readJson(req, d, 16 * 1024)) as typeof body;
  } catch (err) {
    const status = err instanceof ClientBodyError ? err.status : 400;
    return json(res, status, { error: { code: 'invalid_body', message: 'invalid body' } });
  }
  const callId = typeof body.call_id === 'string' ? body.call_id.trim() : '';
  const turnKey = typeof body.turn_id === 'string' ? body.turn_id.trim() : '';
  if (!callId || callId.length > 128) {
    return json(res, 422, { error: { code: 'invalid_call_id', message: 'call_id is required' } });
  }
  const nowIso = new Date().toISOString();
  const cancelledTurnIds: string[] = [];
  if (turnKey) {
    const row = d.db.prepare('SELECT est_turn_id FROM voice_stream_turns WHERE call_id=? AND turn_key=?')
      .get(callId, turnKey) as { est_turn_id: string | null } | undefined;
    d.db.prepare("UPDATE voice_stream_turns SET state='cancelled', updated_at=? WHERE call_id=? AND turn_key=? AND state NOT IN ('completed','failed','cancelled')")
      .run(nowIso, callId, turnKey);
    if (row?.est_turn_id) {
      const stopped = d.supervisor.stop(row.est_turn_id, { reason: 'call_hard_hangup' });
      if (stopped.stopped) cancelledTurnIds.push(row.est_turn_id);
    }
  } else {
    d.db.prepare("UPDATE voice_stream_turns SET state='cancelled', updated_at=? WHERE call_id=? AND state NOT IN ('completed','failed','cancelled')")
      .run(nowIso, callId);
    const out = d.supervisor.cancelCallTurns(callId);
    cancelledTurnIds.push(...out.cancelledTurnIds);
  }
  return json(res, 200, { call_id: callId, cancelled: cancelledTurnIds.length > 0, cancelled_turn_ids: cancelledTurnIds });
}

/** 从标准 RIFF/WAVE 头解析精确时长（ms），供未携带 x-siren-duration-ms 头的原声导入兜底 */
export function wavDurationMs(bytes: Uint8Array): number | null {
  if (bytes.byteLength < 44) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // "RIFF" & "WAVE"
  if (view.getUint32(0, false) !== 0x52494646 || view.getUint32(8, false) !== 0x57415645) return null;
  let offset = 12;
  let byteRate = 0;
  let dataBytes = 0;
  while (offset + 8 <= bytes.byteLength) {
    const id = view.getUint32(offset, false);
    const size = view.getUint32(offset + 4, true);
    const bodyStart = offset + 8;
    if (id === 0x666d7420 && bodyStart + 12 <= bytes.byteLength) {
      // "fmt "
      byteRate = view.getUint32(bodyStart + 8, true);
    } else if (id === 0x64617461) {
      // "data"
      dataBytes = Math.min(size, Math.max(0, bytes.byteLength - bodyStart));
      break;
    }
    offset = bodyStart + size + (size % 2);
  }
  if (!(byteRate > 0) || !(dataBytes > 0)) return null;
  return Math.round((dataBytes / byteRate) * 1000);
}

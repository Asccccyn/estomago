// Verified against Siren 1.1.1 apps/server/src/routes/voice-message.ts.
// Only server-observed ASR is trusted. A transcript is copied into a new
// message revision at send time; completed/old revisions are never rewritten.
import type { Db } from '../db/connection.ts';
import type { Config } from '../config/schema.ts';
import { MediaError, type MediaService } from './assets.ts';
import { SirenAdapter, SirenTranscriptionError } from '../integrations/siren/adapter.ts';

type TranscriptRow = {
  asset_id: string; conversation_id: string; operation_key: string; state: string;
  content_sha256: string; derived_text: string | null; derived_source: string;
  duration_ms: number | null; language: string | null; error_code: string | null;
};

export class VoiceService {
  private db: Db;
  private media: MediaService;
  private config: Config;
  private transport: typeof fetch;
  /** asset_id → 在途 ASR 请求的取消柄。认领行保证同一资产至多一条在途。 */
  private readonly inflight = new Map<string, AbortController>();
  constructor(db: Db, media: MediaService, config: Config, transport: typeof fetch = fetch) {
    if (transport !== fetch && process.env.ESTOMAGO_TEST_MODE !== '1') throw new Error('TEST_TRANSPORT_FORBIDDEN');
    this.db = db; this.media = media; this.config = config; this.transport = transport;
  }

  /** 中止这份语音正在等待的 ASR：草稿已被放弃。 */
  cancelTranscription(assetId: string): void { this.inflight.get(assetId)?.abort(); }

  status(): { available: boolean; reason: string | null; verification: 'configured' | 'blocked' } {
    const c = this.config.integrations.siren;
    let reason: string | null = null;
    if (!c.base_url) reason = 'siren_not_configured';
    else {
      try {
        const u = new URL(c.base_url);
        const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
        if ((u.protocol !== 'https:' && !(u.protocol === 'http:' && loopback)) || u.username || u.password || u.search || u.hash) reason = 'siren_url_invalid';
      } catch { reason = 'siren_url_invalid'; }
      // Empty means the verified REST v1 default; an explicit other version is not silently accepted.
      // 1.2.0 = 协议 v3（通话）批次：这里用到的 REST v1 语音端点（转写/合成/资产音频）与 1.1.1 相同。
      if (!reason && c.contract_version && !['1.1.1', '1.2.0'].includes(c.contract_version)) reason = 'siren_contract_unverified';
      if (!reason && (!c.credential_ref || !process.env[c.credential_ref]?.trim())) reason = 'siren_credential_missing';
    }
    return { available: reason === null, reason, verification: reason === null ? 'configured' : 'blocked' };
  }

  /** signal 来自发起请求的客户端连接：客户端断开即取消，结果按“远端未知”收口，绝不自动重放。 */
  async transcribe(assetId: string, conversationId: string, operationKey: string, signal?: AbortSignal) {
    const asset = this.media.getAsset(assetId);
    if (asset.ingest_purpose !== 'chat_voice' || asset.created_by !== 'qiaosheng' || asset.origin !== 'upload') throw new MediaError('VOICE_ASSET_NOT_ALLOWED', 422, '只能转写自己上传的语音资产');
    this.media.validateForSend([{ asset_id: assetId, presentation: 'voice' }]);
    if (!this.db.prepare('SELECT 1 FROM conversations WHERE id = ?').get(conversationId)) throw new MediaError('CONVERSATION_NOT_FOUND', 404, '会话不存在');
    const keyRow = this.db.prepare('SELECT asset_id FROM voice_transcripts WHERE operation_key = ?').get(operationKey) as { asset_id: string } | undefined;
    if (keyRow && keyRow.asset_id !== assetId) throw new MediaError('IDEMPOTENCY_CONFLICT', 409, '该操作键已用于另一语音');
    const row = this.db.prepare('SELECT * FROM voice_transcripts WHERE asset_id = ?').get(assetId) as TranscriptRow | undefined;
    if (row) {
      if (row.conversation_id !== conversationId || row.content_sha256 !== asset.content_sha256) throw new MediaError('VOICE_TRANSCRIPT_CONFLICT', 409, '语音会话或内容不匹配');
      if (row.state === 'ready') return this.dto(row, true);
      if (row.state === 'processing' || row.state === 'unknown') throw new MediaError('VOICE_TRANSCRIPTION_UNCONFIRMED', 409, '上次转写正在处理或结果未确认，未重复请求');
      if (row.operation_key === operationKey) throw new MediaError(row.error_code ?? 'VOICE_TRANSCRIBE_FAILED', 502, '上次语音转写失败，可重新点击重试');
    }
    const status = this.status();
    if (!status.available) throw new MediaError(status.reason!.toUpperCase(), 503, '语音转写暂不可用，请检查语音服务配置');
    // 宿主用户 2026-11-08 裁定（语音走 M 正本）：字节改异步回源（readContentResolvingMaster，
    // 本地缓存缺失时从 M 取回）。取字节移到**认领之后**——先落 processing 行保住
    // 单飞语义（并发的第二请求立即 UNCONFIRMED，不会因回源耗时双开转写），格式
    // 不支持按原语义把该行落失败态（可换键重试）。
    const now = new Date().toISOString();
    this.db.prepare(`INSERT INTO voice_transcripts(asset_id,conversation_id,operation_key,state,content_sha256,created_at,updated_at)
      VALUES (?,?,?,'processing',?,?,?) ON CONFLICT(asset_id) DO UPDATE SET operation_key=excluded.operation_key,state='processing',error_code=NULL,updated_at=excluded.updated_at`)
      .run(assetId, conversationId, operationKey, asset.content_sha256, now, now);
    const abort = new AbortController();
    this.inflight.set(assetId, abort);
    const asrSignal = signal ? AbortSignal.any([abort.signal, signal]) : abort.signal;
    try {
    // R3（复审 2026-11-08）：字节回源失败发生在 ASR 调用**之前**——不存在真实结果
    // 未知，收口为可换键重试的 failed（原实现直接抛出，行卡死 processing，M 恢复后
    // 仍被单飞门拒绝，ASR 零调用）。
    let audio: { bytes: Buffer; mime: string };
    try {
      audio = await this.media.readContentResolvingMaster(assetId);
    } catch (err) {
      this.db.prepare("UPDATE voice_transcripts SET state='failed', error_code='VOICE_MASTER_UNREACHABLE', updated_at=? WHERE asset_id=? AND state='processing'").run(new Date().toISOString(), assetId);
      throw new MediaError('VOICE_MASTER_UNREACHABLE', 503, `语音字节回源失败（M 正本暂不可读）：${String((err as Error).message).slice(0, 80)}——稍后可重试`);
    }
    const format = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a' }[audio.mime];
    if (!format) {
      this.db.prepare("UPDATE voice_transcripts SET state='failed', error_code='VOICE_FORMAT_UNSUPPORTED', updated_at=? WHERE asset_id=? AND state='processing'").run(new Date().toISOString(), assetId);
      throw new MediaError('VOICE_FORMAT_UNSUPPORTED', 422, '语音格式不支持');
    }
    if (asrSignal.aborted) {
      // 取消发生在派发之前：没有真实结果未知，行落成可换键重试的 failed。
      this.db.prepare("UPDATE voice_transcripts SET state='failed', error_code='VOICE_TRANSCRIPTION_CANCELLED', updated_at=? WHERE asset_id=? AND state='processing'").run(new Date().toISOString(), assetId);
      throw new MediaError('VOICE_TRANSCRIPTION_CANCELLED', 409, '语音草稿已移除或请求方已断开，转写未发出');
    }
      const c = this.config.integrations.siren;
      const adapter = new SirenAdapter(c.base_url, process.env[c.credential_ref!]!, this.transport);
      const result = await adapter.transcribe(audio.bytes, { format, mimeType: audio.mime, conversationId, signal: asrSignal });
      if (!result) throw new SirenTranscriptionError('SIREN_NOT_CONFIGURED');
      const completed = this.db.prepare("UPDATE voice_transcripts SET state='ready',derived_text=?,language=?,duration_ms=?,updated_at=? WHERE asset_id=? RETURNING *")
        .get(result.text, result.language, result.durationMs, new Date().toISOString(), assetId) as TranscriptRow | undefined;
      if (!completed) throw new MediaError('ASSET_NOT_FOUND', 404, '语音草稿已移除');
      return this.dto(completed, false);
    } catch (error) {
      // RR1（复审 2026-11-09）：错误分类只对**已派发 ASR** 的结果负责。预派发失败
      // （回源不可达/格式不支持）在上面各自的处理点已把行落成可重试的 failed 并抛
      // MediaError——此处再按"远端结果未知"改写会把它们覆盖成 unknown（单飞门永久
      // 拒绝重试、ASR 零调用）。MediaError 直通，保留各自已写入的终态。
      if (error instanceof MediaError) throw error;
      const known = error instanceof SirenTranscriptionError;
      const code = known ? error.code : 'SIREN_OUTCOME_UNKNOWN';
      this.db.prepare('UPDATE voice_transcripts SET state=?,error_code=?,updated_at=? WHERE asset_id=?')
        .run(!known || error.uncertain ? 'unknown' : 'failed', code, new Date().toISOString(), assetId);
      if (code === 'SIREN_ASR_UNAVAILABLE') throw new MediaError(code, 503, '语音识别已暂停，原音频已保留。');
      throw new MediaError(code, 502, '语音转写未完成，原音频已保留');
    } finally { this.inflight.delete(assetId); }
  }

  private dto(row: TranscriptRow, cached: boolean) {
    return { asset_id: row.asset_id, state: 'ready', derived_text: row.derived_text, derived_source: row.derived_source, duration_ms: row.duration_ms, language: row.language, cached };
  }
}

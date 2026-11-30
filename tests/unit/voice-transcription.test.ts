import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../../apps/host/src/db/connection.ts';
import { migrate } from '../../apps/host/src/db/migrations.ts';
import { sha256Hex } from '../../apps/host/src/util/id.ts';
import { buildConfig } from '../../apps/host/src/config/schema.ts';
import { MediaService, MediaError, STAGED_UPLOAD_MAX_AGE_MS } from '../../apps/host/src/media/assets.ts';
import { VoiceService } from '../../apps/host/src/media/voice.ts';
import { MessageService } from '../../apps/host/src/messages/service.ts';
import { projectRevisionBlocks } from '../../apps/host/src/media/model-input.ts';

const credentialRef = 'ESTOMAGO_TEST_VOICE_CREDENTIAL';
let previousCredential: string | undefined;
before(() => {
  assert.equal(process.env.ESTOMAGO_TEST_MODE, '1', 'only isolated test mode');
  previousCredential = process.env[credentialRef];
  process.env[credentialRef] = 'unit-only-synthetic-voice-token';
});
after(() => {
  if (previousCredential === undefined) delete process.env[credentialRef];
  else process.env[credentialRef] = previousCredential;
});

function fixture(transport: typeof fetch) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'est-voice-test-'));
  const db = openDatabase(root);
  migrate(db, sha256Hex);
  const config = buildConfig({ integrations: { siren: { base_url: 'https://voice.example.invalid', credential_ref: credentialRef, contract_version: '1.1.1' } } });
  const media = new MediaService(db, path.join(root, 'media'), config);
  const messages = new MessageService(db);
  messages.ensureConversation('primary');
  messages.ensureConversation('other');
  const voice = new VoiceService(db, media, config, transport);
  const upload = (suffix = 0, createdBy = 'qiaosheng', staged = false) => media.saveBuffer({ bytes: Uint8Array.from([0x1a,0x45,0xdf,0xa3,0x01,suffix]), purpose: 'chat_voice', operationId: `voice-upload-${suffix}`, createdBy, origin: 'upload', staged });
  return { root, db, config, media, messages, voice, upload, close() { db.close(); fs.rmSync(root, { recursive: true, force: true }); } };
}

test('real ASR request shape; cached trusted transcript survives restart and is copied into send revision', async () => {
  let calls = 0;
  const f = fixture(async (url, opts) => {
    calls++;
    assert.equal(String(url), 'https://voice.example.invalid/v1/voice/transcribe');
    assert.equal(opts?.method, 'POST');
    assert.equal(opts?.redirect, 'error');
    assert.equal(new Headers(opts?.headers).get('Authorization'), 'Bearer unit-only-synthetic-voice-token');
    const form = opts?.body as FormData;
    assert.equal(form.get('store'), 'false');
    assert.equal(form.get('conversation_id'), 'primary');
    assert.equal(form.get('format'), 'webm');
    assert.equal((form.get('audio') as Blob).type, 'audio/webm');
    return Response.json({ text: '可信语音转写', language: 'zh', duration_ms: 1200 });
  });
  try {
    const asset = await f.upload();
    const result = await f.voice.transcribe(asset.id, 'primary', 'asr-1');
    assert.equal(result.state, 'ready');
    assert.equal(result.derived_text, '可信语音转写');
    assert.equal(result.duration_ms, 1200);
    const again = await new VoiceService(f.db, f.media, f.config, async () => { throw new Error('must use persisted result'); }).transcribe(asset.id, 'primary', 'asr-retry');
    assert.equal(again.cached, true);
    assert.equal(calls, 1);
    const attachments = [{ asset_id: asset.id, presentation: 'voice' as const, derived_text: '客户端伪造文字' }];
    const sent = f.messages.submitUserMessageWithTurn({ conversationId: 'primary', content: '', clientMessageId: 'send-1', attachments });
    const dto = sent.message;
    assert.equal(dto.kind, 'voice');
    assert.equal(dto.revision.content, '');
    assert.equal(dto.revision.attachments[0]?.derived_text, '可信语音转写');
    assert.equal(dto.revision.attachments[0]?.derived_source, 'siren:transcribe');
    assert.equal(projectRevisionBlocks('', dto.revision.attachments, { isCurrentInput: true }).hasVoiceWithoutTranscript, false);
    const edit = f.messages.editUserMessage(dto.id, '新增文字说明');
    assert.equal(edit.revision.attachments[0]?.derived_text, '可信语音转写');
    assert.equal((f.db.prepare('SELECT derived_text FROM message_attachments WHERE message_id=? AND revision=1').get(dto.id) as { derived_text:string }).derived_text, '可信语音转写');
    assert.equal(f.messages.submitUserMessageWithTurn({ conversationId: 'primary', content: '新增文字说明', clientMessageId: 'send-1', attachments }).duplicate, true);
  } finally { f.close(); }
});

test('expired unsent audio is pruned together with its completed transcript', async () => {
  const f = fixture(async () => Response.json({ text: '未发送草稿的转写' }));
  try {
    const draft = await f.upload(0, 'qiaosheng', true);
    assert.equal((await f.voice.transcribe(draft.id, 'primary', 'asr-draft')).state, 'ready');
    const expired = Date.parse(draft.created_at) + STAGED_UPLOAD_MAX_AGE_MS + 1;
    assert.equal(f.media.pruneStagedUploads(expired), 1);
    assert.equal(f.db.prepare('SELECT 1 FROM voice_transcripts WHERE asset_id = ?').get(draft.id), undefined);
    assert.throws(() => f.media.getAsset(draft.id), (e: MediaError) => e.code === 'ASSET_NOT_FOUND');
    assert.equal(f.media.pruneStagedUploads(expired), 0);
  } finally { f.close(); }
});

test('discarding a voice draft while the ASR request is running drops the late result', async () => {
  let reportStarted!: () => void;
  let finish!: () => void;
  const started = new Promise<void>((resolve) => { reportStarted = resolve; });
  const gate = new Promise<void>((resolve) => { finish = resolve; });
  const f = fixture(async () => {
    reportStarted();
    await gate;
    return Response.json({ text: '已移除草稿的迟到转写' });
  });
  try {
    const draft = await f.upload(0, 'qiaosheng', true);
    const pending = f.voice.transcribe(draft.id, 'primary', 'asr-draft');
    const rejected = assert.rejects(pending, (e: MediaError) => e.code === 'ASSET_NOT_FOUND');
    try {
      await Promise.race([started, rejected]);
      assert.equal(f.media.discardStagedAssets([draft.id]), 1);
    } finally {
      finish();
      await rejected;
    }
    assert.equal(f.db.prepare('SELECT 1 FROM voice_transcripts WHERE asset_id = ?').get(draft.id), undefined);
  } finally { f.close(); }
});

// 生命周期审计（2026-11-30）：取消要传到 ASR 请求边界，不再等 Provider 返回；结果写回检查保留。
function hangingAsr() {
  let reportStarted!: () => void;
  const started = new Promise<void>((resolve) => { reportStarted = resolve; });
  let hanging = true;
  let calls = 0;
  let aborted = 0;
  const transport: typeof fetch = async (_url, opts) => {
    calls++;
    reportStarted();
    if (!hanging) return Response.json({ text: '重试后的转写' });
    return await new Promise<Response>((_resolve, reject) => {
      opts!.signal!.addEventListener('abort', () => { aborted++; reject(new DOMException('aborted', 'AbortError')); });
    });
  };
  return { transport, started, calls: () => calls, aborted: () => aborted, hanging: (value: boolean) => { hanging = value; } };
}

test('discarding the draft aborts its running ASR request instead of waiting for the provider', async () => {
  const asr = hangingAsr();
  const f = fixture(asr.transport);
  try {
    const draft = await f.upload(0, 'qiaosheng', true);
    const outcome = f.voice.transcribe(draft.id, 'primary', 'asr-draft').then(() => 'resolved', (e: MediaError) => e.code);
    await asr.started;
    assert.equal(f.media.discardStagedAssets([draft.id]), 1);
    f.voice.cancelTranscription(draft.id);
    assert.equal(await outcome, 'SIREN_OUTCOME_UNKNOWN', '已派发的 ASR 被取消：远端结果按未知收口');
    assert.equal(asr.aborted(), 1, 'ASR 请求在 Provider 返回之前就被取消');
    assert.equal(f.db.prepare('SELECT 1 FROM voice_transcripts WHERE asset_id = ?').get(draft.id), undefined, '放弃时转写行已删除，没有东西被恢复');
  } finally { f.close(); }
});

test('a caller that is already gone never dispatches ASR and stays retryable; one that leaves mid-flight ends as unknown', async () => {
  const asr = hangingAsr();
  const f = fixture(asr.transport);
  try {
    const early = await f.upload(1);
    const gone = new AbortController();
    gone.abort();
    await assert.rejects(f.voice.transcribe(early.id, 'primary', 'asr-gone', gone.signal), (e: MediaError) => e.code === 'VOICE_TRANSCRIPTION_CANCELLED');
    assert.equal(asr.calls(), 0, '请求方已断开：没有派发 ASR');
    assert.deepEqual({ ...f.db.prepare('SELECT state, error_code FROM voice_transcripts WHERE asset_id = ?').get(early.id) },
      { state: 'failed', error_code: 'VOICE_TRANSCRIPTION_CANCELLED' }, '派发前取消不是“结果未知”，可换键重试');
    asr.hanging(false);
    assert.equal((await f.voice.transcribe(early.id, 'primary', 'asr-retry')).derived_text, '重试后的转写');

    const midflight = await f.upload(2);
    const leaving = new AbortController();
    asr.hanging(true);
    const outcome = f.voice.transcribe(midflight.id, 'primary', 'asr-mid', leaving.signal).then(() => 'resolved', (e: MediaError) => e.code);
    await asr.started;
    leaving.abort();
    assert.equal(await outcome, 'SIREN_OUTCOME_UNKNOWN');
    assert.equal(asr.aborted(), 1);
    assert.deepEqual({ ...f.db.prepare('SELECT state, error_code FROM voice_transcripts WHERE asset_id = ?').get(midflight.id) },
      { state: 'unknown', error_code: 'SIREN_OUTCOME_UNKNOWN' });
    await assert.rejects(f.voice.transcribe(midflight.id, 'primary', 'asr-mid-2'), (e: MediaError) => e.code === 'VOICE_TRANSCRIPTION_UNCONFIRMED');
    assert.equal(asr.calls(), 2, '未知的远端结果绝不自动重放');
  } finally { f.close(); }
});

test('browser transcript cannot create a trusted voice projection; unrelated conversation stays isolated', async () => {
  const f = fixture(async () => Response.json({ text: '真实结果' }));
  try {
    const asset = await f.upload();
    const initial = f.messages.submitUserMessageWithTurn({ conversationId: 'primary', content: '', clientMessageId: 'before-transcribe', attachments: [{ asset_id: asset.id, presentation: 'voice', ...{ derived_text: 'forged' } }] });
    assert.equal(initial.message.revision.attachments[0]?.derived_text, null);
    assert.equal(projectRevisionBlocks('', initial.message.revision.attachments, { isCurrentInput: true }).hasVoiceWithoutTranscript, true);
    await f.voice.transcribe(asset.id, 'primary', 'asr-1');
    // Later ASR does not mutate a previously saved revision.
    assert.equal(f.messages.getMessage(initial.message.id)?.revision.attachments[0]?.derived_text, null);
    await assert.rejects(() => f.voice.transcribe(asset.id, 'other', 'asr-other'), (e: MediaError) => e.code === 'VOICE_TRANSCRIPT_CONFLICT');
    const other = f.messages.submitUserMessageWithTurn({ conversationId: 'other', content: '', clientMessageId: 'other-message', attachments: [{ asset_id: asset.id, presentation: 'voice' }] });
    assert.equal(other.message.revision.attachments[0]?.derived_text, null);
    const another = await f.upload(1);
    await assert.rejects(() => f.voice.transcribe(another.id, 'primary', 'asr-1'), (e: MediaError) => e.code === 'IDEMPOTENCY_CONFLICT');
  } finally { f.close(); }
});

test('concurrent same-asset calls and uncertain outcomes never replay the external request', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let calls = 0;
  const f = fixture(async () => { calls++; await gate; throw new Error('private upstream diagnostics must not escape'); });
  try {
    const asset = await f.upload();
    const pending = f.voice.transcribe(asset.id, 'primary', 'asr-1');
    await assert.rejects(() => f.voice.transcribe(asset.id, 'primary', 'asr-2'), (e: MediaError) => e.code === 'VOICE_TRANSCRIPTION_UNCONFIRMED');
    release();
    await assert.rejects(() => pending, (e: MediaError) => e.code === 'SIREN_OUTCOME_UNKNOWN' && !e.message.includes('private upstream'));
    await assert.rejects(() => f.voice.transcribe(asset.id, 'primary', 'asr-3'), (e: MediaError) => e.code === 'VOICE_TRANSCRIPTION_UNCONFIRMED');
    assert.equal(calls, 1);
    assert.equal((f.db.prepare('SELECT state FROM voice_transcripts WHERE asset_id=?').get(asset.id) as { state:string }).state, 'unknown');
  } finally { release(); f.close(); }
});

test('confirmed rejection and empty transcripts stay failed; explicit new operation can retry', async () => {
  let calls = 0;
  const f = fixture(async () => {
    calls++;
    if (calls === 1) return new Response('upstream private diagnostic', { status: 401 });
    if (calls === 2) return Response.json({ text: '   ' });
    return Response.json({ text: '最终结果' });
  });
  try {
    const asset = await f.upload();
    await assert.rejects(() => f.voice.transcribe(asset.id, 'primary', 'asr-1'), (e: MediaError) => e.code === 'SIREN_AUTH_REJECTED');
    await assert.rejects(() => f.voice.transcribe(asset.id, 'primary', 'asr-1'), (e: MediaError) => e.code === 'SIREN_AUTH_REJECTED');
    assert.equal(calls, 1);
    await assert.rejects(() => f.voice.transcribe(asset.id, 'primary', 'asr-2'), (e: MediaError) => e.code === 'SIREN_TRANSCRIPT_EMPTY');
    assert.equal((await f.voice.transcribe(asset.id, 'primary', 'asr-3')).derived_text, '最终结果');
  } finally { f.close(); }
});

test('unconfigured, unsupported contract, missing credential and unsafe URL are explicit blocked states', async () => {
  const f = fixture(async () => { throw new Error('external transport must not run'); });
  try {
    const asset = await f.upload();
    for (const [patch, reason] of [
      [{ base_url:null }, 'siren_not_configured'],
      [{ contract_version:'unverified' }, 'siren_contract_unverified'],
      [{ credential_ref:'ESTOMAGO_TEST_VOICE_MISSING' }, 'siren_credential_missing'],
      [{ base_url:'http://voice.example.invalid' }, 'siren_url_invalid'],
    ] as const) {
      const config = buildConfig({ integrations: { siren: { ...f.config.integrations.siren, ...patch } } });
      const voice = new VoiceService(f.db, f.media, config, async () => { throw new Error('must not call'); });
      assert.deepEqual(voice.status(), { available:false, reason, verification:'blocked' });
      await assert.rejects(() => voice.transcribe(asset.id, 'primary', 'asr-blocked'), (e: MediaError) => e.httpStatus === 503);
    }
    assert.equal((f.db.prepare('SELECT COUNT(*) n FROM voice_transcripts').get() as { n:number }).n, 0);
    const foreign = await f.upload(9, 'jiaming');
    await assert.rejects(() => f.voice.transcribe(foreign.id, 'primary', 'foreign'), (e: MediaError) => e.code === 'VOICE_ASSET_NOT_ALLOWED');
  } finally { f.close(); }
});

// RR1（复审 2026-11-09）：预派发失败（回源不可达）不再被外层 catch 改写 unknown——
// 行落 failed/VOICE_MASTER_UNREACHABLE（可换键重试），M 恢复后新操作键真实走 ASR。
test('RR1: M 回源失败=failed 可重试（非 unknown）；M 恢复后新键重试真实调 ASR 一次', async () => {
  const uploaded = new Map<string, Uint8Array>();
  let mDown = true;
  const fakeStore = {
    async uploadBytes(bytes: Uint8Array) { const hash = sha256Hex(Buffer.from(bytes)); uploaded.set(hash, bytes); return { content_hash: hash, mime: 'audio/webm', deduplicated: false }; },
    async fetchBytes(hash: string) { if (mDown) throw new Error('M_UNREACHABLE'); const bytes = uploaded.get(hash); if (!bytes) throw new Error('NOT_FOUND'); return { bytes: Buffer.from(bytes), mime: 'audio/webm' }; },
  } as never;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'est-voice-rr1-'));
  const db = openDatabase(root);
  migrate(db, sha256Hex);
  const config = buildConfig({ integrations: { siren: { base_url: 'https://voice.example.invalid', credential_ref: credentialRef, contract_version: '1.1.1' } } });
  const media = new MediaService(db, path.join(root, 'media'), config, fakeStore);
  const messages = new MessageService(db);
  messages.ensureConversation('primary');
  let asrCalls = 0;
  const voice = new VoiceService(db, media, config, async () => { asrCalls += 1; return Response.json({ text: '恢复后的转写', language: 'zh', duration_ms: 900 }); });
  try {
    const asset = await media.saveBuffer({ bytes: Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x09]), purpose: 'chat_voice', operationId: 'rr1-upload', createdBy: 'qiaosheng', origin: 'upload' });
    assert.equal(media.getAsset(asset.id).m_sync_state, 'synced', '前置：M 已落正');
    // 逐出本地缓存（模拟 LRU）：读取必须回源
    const row = db.prepare('SELECT storage_key FROM media_assets WHERE id = ?').get(asset.id) as { storage_key: string };
    fs.rmSync(path.join(root, 'media', row.storage_key));
    // 第一次：M 回源失败 → failed/VOICE_MASTER_UNREACHABLE（旧实现被改写 unknown 禁止重试）
    const first = await voice.transcribe(asset.id, 'primary', 'op-rr1-a').catch((e: MediaError) => e);
    assert.ok(first instanceof MediaError);
    assert.equal(first.code, 'VOICE_MASTER_UNREACHABLE');
    assert.equal(asrCalls, 0, 'ASR 从未派发');
    const row1 = db.prepare('SELECT state, error_code FROM voice_transcripts WHERE asset_id = ?').get(asset.id) as { state: string; error_code: string };
    assert.equal(row1.state, 'failed');
    assert.equal(row1.error_code, 'VOICE_MASTER_UNREACHABLE');
    // 同键重试：单飞门按 failed+同键 → 引导重开（502 failed 可重试语义），仍不派发
    // M 恢复 + 新操作键：真实回源 + ASR 一次 → ready
    mDown = false;
    const second = await voice.transcribe(asset.id, 'primary', 'op-rr1-b');
    assert.equal(second.state, 'ready');
    assert.equal(second.derived_text, '恢复后的转写');
    assert.equal(asrCalls, 1, '恢复后恰好一次真实 ASR');
  } finally { db.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

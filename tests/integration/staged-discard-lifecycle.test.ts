// 生命周期审计（2026-11-30）：草稿放弃与转写取消走真实 Host 的 HTTP 入口和后台维护循环。
// 只有 Siren 是假的：它收到转写请求后不返回，除非请求被取消——以此证明取消传到了 ASR 请求边界。
// “字节删不掉”用真实的目录权限制造。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { request } from 'node:http';
import path from 'node:path';
import { Host } from '../../apps/host/src/app-context.ts';
import { buildConfig } from '../../apps/host/src/config/schema.ts';
import { sha256Hex } from '../../apps/host/src/util/id.ts';
import { tempRoot, writeApprovedIdentity, readyRuntimePatch } from '../helpers.ts';

const SIREN = 'http://127.0.0.1:47901';
const AUDIO = Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0x01]);

const realFetch = globalThis.fetch;
let asrSignal: AbortSignal | null | undefined;
let asrCalls = 0;
let asrStarted: (() => void) | null = null;
let asrAborted: (() => void) | null = null;
const nextStarted = () => new Promise<void>((resolve) => { asrStarted = resolve; });
const nextAborted = () => new Promise<void>((resolve) => { asrAborted = resolve; });
const unexpected: string[] = [];
globalThis.fetch = (async (input: any, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url === `${SIREN}/v1/voice/transcribe`) {
    asrCalls++; asrSignal = init?.signal ?? null; asrStarted?.();
    return await new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => { asrAborted?.(); reject(new DOMException('aborted', 'AbortError')); });
    });
  }
  unexpected.push(url);
  throw new Error('UNEXPECTED_EXTERNAL_TRANSPORT:' + url);
}) as typeof fetch;

const root = tempRoot('discard-lifecycle-');
writeApprovedIdentity(root);
process.env.AUDIT_SIREN_TOKEN = 'synthetic-only';
const config = buildConfig({ ...readyRuntimePatch(), deployment: { port: 0 },
  runtime: { ...readyRuntimePatch().runtime, provider: 'mock' },
  integrations: { siren: { base_url: SIREN, credential_ref: 'AUDIT_SIREN_TOKEN' } } });

let host: Host;
let token = '';
const media = () => (host as any).mediaServiceRef as { mediaDir: string; pruneStagedUploads: () => number };
const queue = () => host.db.prepare('SELECT attempts, last_error FROM media_discard_queue ORDER BY content_sha256').all() as Array<{ attempts: number; last_error: string | null }>;
const dueNow = () => host.db.prepare('UPDATE media_discard_queue SET next_attempt_at = NULL').run();

function call(method: string, path: string, body?: Uint8Array | string, headers: Record<string, string> = {}): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const r = request(`http://127.0.0.1:${host.port}${path}`, { method, headers: { authorization: 'Bearer ' + token, origin: `http://127.0.0.1:${host.port}`, ...headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); resolve({ status: res.statusCode ?? 0, body: text ? JSON.parse(text) : null }); });
    });
    r.on('error', reject);
    r.end(body);
  });
}
const json = (key: string) => ({ 'content-type': 'application/json', 'idempotency-key': key });
async function stagedVoice(key: string, bytes: Uint8Array = AUDIO): Promise<string> {
  const up = await call('POST', '/api/v1/assets?purpose=chat_voice&staged=1', bytes, { 'content-type': 'application/octet-stream', 'idempotency-key': key });
  assert.equal(up.status, 201);
  return up.body.asset_id as string;
}

before(async () => {
  host = await Host.create({ stateRoot: root, config, logDir: null, bind: '127.0.0.1', port: 0 });
  await host.start();
  token = fs.readFileSync(host.auth.tokenFilePath(), 'utf8').trim();
});
after(async () => {
  await host.stop();
  globalThis.fetch = realFetch;
  assert.deepEqual(unexpected, [], '除假 Siren 外没有访问任何外部地址');
});

test('HTTP：放弃正在转写的语音草稿——DELETE 被接收即成立，在途 ASR 请求随即取消，迟到结果不恢复记录', async () => {
  const asset = await stagedVoice('voice-discard-1');
  const started = nextStarted();
  const transcribing = call('POST', `/api/v1/assets/${asset}/transcribe`, JSON.stringify({ conversation_id: 'primary' }), json('asr-discard-1'));
  await started;
  assert.equal(asrSignal?.aborted, false);
  const discarded = await call('DELETE', `/api/v1/assets/${asset}?staged=1`);
  assert.equal(discarded.status, 200);
  assert.equal(discarded.body.state, 'discarded');
  assert.equal(asrSignal?.aborted, true, 'ASR 请求在 Provider 返回之前就被取消');
  const late = await transcribing;
  assert.equal(late.status, 502);
  assert.equal(late.body.error.code, 'siren_outcome_unknown');
  assert.equal(host.db.prepare('SELECT 1 FROM voice_transcripts WHERE asset_id = ?').get(asset), undefined, '没有东西被恢复');
  assert.equal((await call('GET', `/api/v1/assets/${asset}`)).status, 404);
});

test('HTTP：发起转写的客户端断开——在途 ASR 请求被取消，结果按远端未知收口且不自动重放', async () => {
  const asset = await stagedVoice('voice-gone-1');
  const started = nextStarted();
  const req = request(`http://127.0.0.1:${host.port}/api/v1/assets/${asset}/transcribe`, { method: 'POST',
    headers: { authorization: 'Bearer ' + token, origin: `http://127.0.0.1:${host.port}`, ...json('asr-gone-1') } }, (res) => { res.resume(); });
  req.on('error', () => {});
  req.end(JSON.stringify({ conversation_id: 'primary' }));
  await started;
  // 真实套接字断开；不替换请求处理。
  const aborted = nextAborted();
  req.destroy();
  await aborted;
  assert.equal(asrSignal?.aborted, true);
  let row: { state: string; error_code: string } | undefined;
  for (const deadline = Date.now() + 3000; Date.now() < deadline; row = host.db.prepare('SELECT state, error_code FROM voice_transcripts WHERE asset_id = ?').get(asset)) {
    row = host.db.prepare('SELECT state, error_code FROM voice_transcripts WHERE asset_id = ?').get(asset) as { state: string; error_code: string } | undefined;
    if (row && row.state !== 'processing') break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.deepEqual({ ...row }, { state: 'unknown', error_code: 'SIREN_OUTCOME_UNKNOWN' });
  const replay = await call('POST', `/api/v1/assets/${asset}/transcribe`, JSON.stringify({ conversation_id: 'primary' }), json('asr-gone-2'));
  assert.equal(replay.status, 409);
  assert.equal(replay.body.error.code, 'voice_transcription_unconfirmed');
  assert.equal(asrCalls, 2, '两次真实请求各派发一次 ASR，重放没有再派发');
});

test('HTTP：字节删不掉时放弃仍返回成功并登记待清理；过期清理这一步抛错不影响丢弃队列；重启后继续清理', async () => {
  // 前两个用例留下的暂存资产仍共用同一段字节；这里用独一份的字节，文件的去留只取决于本用例。
  const bytes = Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0x03, 0x33]);
  const asset = await stagedVoice('voice-queue-1', bytes);
  const sha = sha256Hex(bytes);
  const dir = path.join(media().mediaDir, sha.slice(0, 2));
  const file = path.join(dir, `${sha}.webm`);
  assert.ok(fs.existsSync(file));
  fs.chmodSync(dir, 0o500);
  let discarded: { status: number; body: any };
  try { discarded = await call('DELETE', `/api/v1/assets/${asset}?staged=1`); } finally { fs.chmodSync(dir, 0o700); }
  assert.equal(discarded.status, 200, '放弃被接收即成功，不因字节删不掉而报错');
  assert.equal(discarded.body.state, 'discarded');
  assert.equal((await call('GET', `/api/v1/assets/${asset}`)).status, 404, '资产行已不在');
  assert.ok(fs.existsSync(file), '删不掉的字节留着');
  assert.deepEqual(queue().map((e) => [e.attempts, e.last_error]), [[1, 'EACCES unlink']]);

  // 后台维护循环：过期清理这一步抛错时，丢弃队列这一步照常执行。
  dueNow();
  fs.chmodSync(dir, 0o500);
  const realPrune = media().pruneStagedUploads;
  (media() as any).pruneStagedUploads = () => { throw new Error('prune failed'); };
  try { await (host as any).mediaMSyncTick(); } finally { (media() as any).pruneStagedUploads = realPrune; fs.chmodSync(dir, 0o700); }
  assert.equal(queue()[0]!.attempts, 2, '前一步抛错没有挡住丢弃队列的重试');

  // 重启：新的 Host 进程实例接手同一份数据；退避期内不动，到点后障碍已消除则删掉。
  await host.stop();
  host = await Host.create({ stateRoot: root, config, logDir: null, bind: '127.0.0.1', port: 0 });
  await host.start();
  assert.deepEqual(queue().map((e) => e.attempts), [2], '待办跨重启保留');
  await (host as any).mediaMSyncTick();
  assert.deepEqual(queue().map((e) => e.attempts), [2], '退避期内不重复尝试');
  dueNow();
  await (host as any).mediaMSyncTick();
  assert.deepEqual(queue(), []);
  assert.equal(fs.existsSync(file), false, '重启后的第一跳删掉了字节');
});

test('HTTP：到期回收同样取消正在转写的草稿，并移除结果的写入资格', async () => {
  const asset = await stagedVoice('voice-expiry-1', Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0xfa]));
  host.db.prepare('UPDATE media_assets SET created_at = ? WHERE id = ?')
    .run(new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(), asset);
  const started = nextStarted();
  const transcription = call('POST', `/api/v1/assets/${asset}/transcribe`,
    JSON.stringify({ conversation_id: 'primary' }), json('asr-expiry-1'));
  await started;
  assert.equal(asrSignal?.aborted, false);

  await (host as any).mediaMSyncTick();

  assert.equal(asrSignal?.aborted, true);
  assert.equal((await transcription).status, 502);
  assert.equal((await call('GET', `/api/v1/assets/${asset}`)).status, 404);
  assert.equal(host.db.prepare('SELECT 1 FROM voice_transcripts WHERE asset_id = ?').get(asset), undefined);
});

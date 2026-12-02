import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { ContentServer } from '../../apps/content/src/service.ts';
import { Host } from '../../apps/host/src/app-context.ts';
import { buildConfig } from '../../apps/host/src/config/schema.ts';
import type { HeartbeatRuntime } from '../../apps/host/src/modules/heartbeat/runtime.ts';
import { OpenRouterRunner } from '../../apps/host/src/runtime/runner-openrouter.ts';
import { pollUntil, readyRuntimePatch, tempRoot, writeApprovedIdentity } from '../helpers.ts';

test('a real window change freezes deduplicated album membership after all three carry exclusions', { timeout: 25_000 }, async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-02T01:00:00Z') });
  const advance = () => t.mock.timers.setTime(Date.now() + 1000);
  const root = tempRoot('heartbeat-window-album-');
  const content = new ContentServer({ stateRoot: path.join(root, 'content'), port: 0 });
  let host: Host | undefined;
  t.after(async () => { await host?.stop(); await content.stop(); fs.rmSync(root, { recursive: true, force: true }); });
  await content.start();
  writeApprovedIdentity(root);
  const ready = readyRuntimePatch();
  const config = buildConfig({ ...ready, runtime: { ...ready.runtime as object, provider: 'mock', tool_schema_mode: 'direct' },
    openrouter: { model: 'anthropic/claude-fixture', vision_supported_models: ['anthropic/claude-fixture'] },
    content: { enabled: true, port: content.port } });
  let wire = 0;
  const runner = new OpenRouterRunner({ providerOnly: ['anthropic'], allowFallbacks: false, requireParameters: true, retryMax: 0 }, async () => ({
    status: 200, headers: new Headers(), body: Readable.from([
      'data: ' + JSON.stringify({ id: `album-${++wire}`, choices: [{ delta: { content: '合成回复' } }] }) + '\n\n',
      'data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 1000, completion_tokens: 4 } }) + '\n\n',
      'data: [DONE]\n\n',
    ]),
  }));
  const start = async () => {
    host = await Host.create({ stateRoot: root, config, logDir: null, bind: '127.0.0.1', port: 0, runnerOverride: runner });
    const runtime = (host as unknown as { heartbeat: HeartbeatRuntime }).heartbeat;
    (runtime as unknown as { media: { mStore: unknown } }).media.mStore = {
      uploadBytes: async (bytes: Buffer) => ({ content_hash: createHash('sha256').update(bytes).digest('hex') }),
    };
    await host.start();
  };
  await start();
  const token = fs.readFileSync(path.join(root, 'config/auth.token'), 'utf8').trim();
  const base = () => `http://127.0.0.1:${host!.port}`;
  async function write(route: string, body: Buffer | object, key: string, expectStatus = 201) {
    const bytes = Buffer.isBuffer(body);
    const result = await fetch(`${base()}/api/v1${route}`, { method: 'POST', headers: {
      Authorization: `Bearer ${token}`, Origin: base(), 'Content-Type': bytes ? 'application/octet-stream' : 'application/json', 'Idempotency-Key': key,
    }, body: bytes ? body : JSON.stringify(body) });
    const data = await result.json();
    assert.equal(result.status, expectStatus, JSON.stringify(data));
    return data;
  }
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jBz0AAAAASUVORK5CYII=', 'base64');
  const upload = (id: number, key: string) => write('/assets?purpose=chat_image', Buffer.concat([png, Buffer.from([id])]), key);
  const save = (asset_id: string, key: string, carry_mode = 'none', album = 'important_photos') =>
    write(`/content/albums/${album}/entries`, { asset_id, carry_mode }, key);
  const say = async (key: string, extra: object = {}) => {
    advance();
    const data = await write('/conversations/primary/messages', { client_message_id: key, content: '合成聊天', ...extra }, key);
    await host!.supervisor.waitIdle();
    assert.equal(host!.db.prepare('SELECT state FROM turns WHERE id=?').get(data.turn_id)?.state, 'completed');
    return data;
  };
  const window = () => host!.windows.activeWindow('primary')!.id;
  const snapshot = (id = window()) => {
    const row = host!.db.prepare('SELECT sources_json FROM heartbeat_window_albums WHERE window_id=?').get(id);
    assert.equal(typeof row?.sources_json, 'string');
    return JSON.parse(String(row!.sources_json)) as Record<string, string>;
  };
  const older = await save((await upload(1, 'historic-image')).asset_id, 'historic-album');
  await say('open-a');
  const a = window();
  assert.deepEqual(Object.keys(snapshot(a)), [older.id]);

  advance();
  const fresh = await save((await upload(2, 'fresh-image')).asset_id, 'new-in-a');
  const duplicate = await save((await upload(2, 'fresh-alias-image')).asset_id, 'new-alias-in-a', 'none', 'chat_screenshots');
  const always = await save((await upload(3, 'always-image')).asset_id, 'always-carry', 'always');
  const once = await save((await upload(4, 'once-image')).asset_id, 'once-carry', 'next_once');
  const selected = await upload(5, 'selected-image');
  const selectedAlias = await save((await upload(5, 'selected-alias-image')).asset_id, 'selected-in-a');
  const textWithImage = await say('photo-in-a', { attachments: [{ asset_id: selected.asset_id, presentation: 'image' }] });
  assert.deepEqual(Object.keys(snapshot(a)), [older.id]);

  await host!.supervisor.manualRotate('primary');
  advance();
  const confirmation = await host!.supervisor.selectionConfirm({ conversationId: 'primary', windowId: a,
    items: [{ message_id: textWithImage.message.id }], explicitEmpty: false, idempotencyKey: 'album-window-b' });
  assert.ok(confirmation.ok && confirmation.rotated, JSON.stringify(confirmation));
  const b = window();
  assert.notEqual(a, b);
  const inB = snapshot(b);
  assert.deepEqual(new Set(Object.keys(inB)), new Set([older.id, fresh.id, duplicate.id]));
  assert.equal(inB[fresh.id], inB[duplicate.id]);
  assert.equal(new Set(Object.values(inB)).size, 2);
  await say('first-in-b');
  await pollUntil(() => content.db.prepare('SELECT carry_mode FROM album_entries WHERE id=?').get(once.id)?.carry_mode === 'none');
  assert.deepEqual(snapshot(b), inB, 'consuming next_once leaves the snapshot intact');
  assert.ok(![always.id, once.id, selectedAlias.id].some(id => id in inB));
  advance();
  const inNextWindow = await save((await upload(6, 'late-in-b-image')).asset_id, 'late-in-b');
  await host!.stop(); host = undefined;
  await start();
  await say('continued-in-b');
  assert.equal(window(), b);
  assert.deepEqual(snapshot(b), inB);
  assert.ok(!(inNextWindow.id in snapshot(b)));
  await host!.supervisor.manualRotate('primary');
  advance();
  const third = await host!.supervisor.selectionConfirm({ conversationId: 'primary', windowId: b,
    items: [], explicitEmpty: true, idempotencyKey: 'album-window-c' });
  assert.ok(third.ok && third.rotated, JSON.stringify(third));
  assert.equal(snapshot()[inNextWindow.id] !== undefined, true);
  assert.equal(snapshot()[once.id] !== undefined, true);
  assert.equal(snapshot()[always.id], undefined);
});

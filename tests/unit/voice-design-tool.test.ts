// 裁定 2：char voice_design 工具（list / design / preview / rebuild → 试听语音发进聊天）与 owner 代理路由测试
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { openDatabase } from '../../apps/host/src/db/connection.ts';
import { migrate } from '../../apps/host/src/db/migrations.ts';
import { sha256Hex } from '../../apps/host/src/util/id.ts';
import { SirenAdapter } from '../../apps/host/src/integrations/siren/adapter.ts';
import { MessageService } from '../../apps/host/src/messages/service.ts';
import { VoiceDesignToolService } from '../../apps/host/src/modules/voice/voice-design.ts';
import { tempRoot } from '../helpers.ts';

test('裁定 2：char通过 voice_design 设计音色并把试听发到聊天，支持 list / preview / rebuild 与幂等重放', async (t) => {
  const root = tempRoot('voice-design-tool-');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const db = openDatabase(root);
  t.after(() => db.close());
  migrate(db, sha256Hex);
  new MessageService(db, null).ensureConversation('primary');

  process.env.ESTOMAGO_TEST_MODE = '1';
  const calls: Array<{ method: string; url: string; body?: unknown }> = [];
  const fakeWav = Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt ', 'binary');
  const siren = new SirenAdapter('http://127.0.0.1:8790', 'siren-secret', async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ method, url, body });
      if (url.endsWith('/v1/voice-profiles') && method === 'GET') {
        return new Response(JSON.stringify({
          active_tts: 'local', default_profile_id: 'zjm_v1',
          capabilities: { voiceDesign: true, direction: true },
          profiles: [{ id: 'zjm_v1', display_name: 'charv1', provider: 'local', version: 1 }]
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (url.endsWith('/v1/voice-profiles/zjm_v2/default') && method === 'POST') {
        return Response.json({ default_profile_id:'zjm_v2', version:1 });
      }
      if (url.endsWith('/v1/voice-profiles/design') && method === 'POST') {
        return new Response(JSON.stringify({
          profile: { id: body.profile_id, display_name: body.display_name, provider: 'local', version: 1 },
          reference_asset_id: 'vref_1',
          duration_ms: 4200
        }), { status: 201, headers: { 'content-type': 'application/json' } });
      }
      if (url.endsWith('/v1/voice-profiles/zjm_v1/preview') && method === 'POST') {
        return new Response(fakeWav, {
          status: 200,
          headers: { 'content-type': 'audio/wav', 'x-siren-duration-ms': '2800', 'x-siren-completeness': 'complete' }
        });
      }
      if (url.endsWith('/v1/voice-profiles/zjm_v1/rebuild') && method === 'POST') {
        return new Response(JSON.stringify({ profile_id: 'zjm_v1', version: 2, rebuilt: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        });
      }
      return new Response('not found', { status: 404 });
    });

  const savedAssets: Array<{ id: string; originRef?: string }> = [];
  const publishedMessages: Array<{ id: string; content: string; assetId: string; clientMessageId: string }> = [];
  const svc = new VoiceDesignToolService({
    db,
    sirenCall: siren,
    media: {
      async saveBuffer(b) {
        const id = `asset_${savedAssets.length + 1}`;
        savedAssets.push({ id, originRef: b.originRef });
        return { id, content_sha256: sha256Hex(b.bytes) };
      },
      validateForSend: () => undefined,
    },
    publish(opts) {
      const id = `msg_${publishedMessages.length + 1}`;
      const assetId = opts.attachments[0]!.asset_id;
      publishedMessages.push({ id, content: opts.content, assetId, clientMessageId: opts.clientMessageId });
      db.prepare("INSERT INTO messages(id,conversation_id,speaker,kind,sequence,current_revision,client_message_id,created_at) VALUES (?,'primary','assistant','voice',?,1,?,?)")
        .run(id, publishedMessages.length, opts.clientMessageId, new Date().toISOString());
      db.prepare("INSERT INTO message_attachments(message_id,revision,position,asset_id,presentation,created_at) VALUES (?,1,0,?,'voice',?)")
        .run(id, assetId, new Date().toISOString());
      return { id, sequence: publishedMessages.length, current_revision: 1 };
    },
  });

  const ctx = { roomId: 'primary', turnId: 'turn_1', requestId: 'req_1', toolCallId: 'tc_1', purpose:'chat', sourceMessageId:'msg_owner_1' } as never;

  // 1) list
  const listed = await svc.run({ action: 'list' }, ctx);
  assert.equal(listed.ok, true);
  assert.equal((listed as { ok: true; value: Record<string, unknown> }).value.active_tts, 'local');

  // 2) design → 自动落 Siren 档案并把试音发到聊天
  const designed = await svc.run({
    action: 'design',
    profile_id: 'zjm_v1',
    display_name: 'charv1',
    description: '低沉温和的年轻男声，语速从容，略带笑意',
    sample_text: '我刚调了一下声音，你听听这个像不像平时跟你说话的样子。',
    default_direction: '温和放松，放慢一点',
  }, ctx);
  assert.equal(designed.ok, true);
  assert.equal(publishedMessages.length, 1);
  assert.equal(savedAssets[0]!.originRef, 'voice-profile:zjm_v1');

  // 3) preview + 同 toolCallId 幂等重放
  const previewCtx = { roomId: 'primary', turnId: 'turn_1', requestId: 'req_1', toolCallId: 'tc_2' } as never;
  const preview1 = await svc.run({ action: 'preview', profile_id: 'zjm_v1', text: '晚安，早点睡。', direction: '轻声耳语' }, previewCtx);
  assert.equal(preview1.ok, true);
  assert.equal(publishedMessages.length, 2);
  const preview2 = await svc.run({ action: 'preview', profile_id: 'zjm_v1', text: '晚安，早点睡。', direction: '轻声耳语' }, previewCtx);
  assert.equal(preview2.ok, true);
  assert.equal((preview2 as { ok: true; value: Record<string, unknown> }).value.replayed, true);
  assert.equal(publishedMessages.length, 2); // 幂等：没有重复发两条

  const selected = await svc.run({action:'set_default',profile_id:'zjm_v2'},ctx);
  assert.deepEqual(selected,{ok:true,value:{state:'default_selected',default_profile_id:'zjm_v2',version:1}});
  assert.equal(publishedMessages.length,2);
  const background = await svc.run({action:'set_default',profile_id:'zjm_v2'}, {purpose:'cache_keepalive'} as never);
  assert.equal(background.ok,false);
  assert.equal(calls.filter(c=>c.url.endsWith('/zjm_v2/default')).length,1);
  // 4) rebuild
  const rebuilt = await svc.run({ action: 'rebuild', profile_id: 'zjm_v1' }, ctx);
  assert.equal(rebuilt.ok, true);
  assert.equal((rebuilt as { ok: true; value: Record<string, unknown> }).value.rebuilt, true);
});

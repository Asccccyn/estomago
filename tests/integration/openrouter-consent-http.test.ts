import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { Host } from '../../apps/host/src/app-context.ts';
import { buildConfig } from '../../apps/host/src/config/schema.ts';
import { OpenRouterRunner } from '../../apps/host/src/runtime/runner-openrouter.ts';
import { SubscriptionAccessRunner } from '../../apps/host/src/runtime/subscription-access.ts';
import { RuntimeSettingsService } from '../../apps/host/src/runtime/runtime-settings.ts';
import { tempRoot, readyRuntimePatch, writeApprovedIdentity } from '../helpers.ts';

test('restored quota blocks transport until the owner answers the live prompt for that reply', {timeout:15000}, async t => {
  const root = tempRoot('or-consent-');
  writeApprovedIdentity(root);
  const config = buildConfig({ ...readyRuntimePatch(), deployment:{port:0},
    runtime:{ ...readyRuntimePatch().runtime, provider:'openrouter', access_policy:'subscription-first', model:'claude-sonnet-4-6', subscription_proxy_url:'http://127.0.0.1:1' },
    openrouter:{model:'anthropic/claude-sonnet-4.6'} });
  const host = await Host.create({stateRoot:root,config,logDir:null,bind:'127.0.0.1',port:0});
  t.after(async () => { await host.stop(); fs.rmSync(root,{recursive:true,force:true}); });
  const settings = new RuntimeSettingsService(host.db);
  settings.set('sdk_subscription_limit', JSON.stringify({status:'rejected', rateLimitType:'five_hour', resetsAt:Math.floor(Date.now()/1000)+300}));
  let sent = 0;
  const runner = new SubscriptionAccessRunner(config, settings, async cfg => {
    assert.equal(cfg.runtime.provider, 'openrouter');
    return {status:'ok', runner:new OpenRouterRunner({providerOnly:[], allowFallbacks:false, requireParameters:true, retryMax:0}, async () => {
      sent++;
      return {status:200,headers:new Headers(),body:Readable.from([
        Buffer.from('data: {"id":"fixture","choices":[{"delta":{"content":"synthetic reply"}}]}\n\ndata: {"id":"fixture","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":20,"completion_tokens":3}}\n\ndata: [DONE]\n\n')
      ])};
    })};
  });
  assert.equal(host.runnerSelection.status,'ok');
  if (host.runnerSelection.status === 'ok') host.runnerSelection.runner = runner;
  await host.start();
  const base = 'http://127.0.0.1:' + host.port, endpoint = base+'/api/v1/openrouter-consent';
  assert.equal((await fetch(endpoint)).status,401);
  const token = fs.readFileSync(path.join(root,'config/auth.token'),'utf8').trim();
  const login = await fetch(base+'/api/v1/auth/login',{method:'POST',headers:{'content-type':'application/json',origin:base},body:JSON.stringify({token})});
  const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
  const headers = {cookie, origin:base,'content-type':'application/json'};
  async function submit(content:string) {
    const response = await fetch(base+'/api/v1/conversations/primary/messages',{
      method:'POST',headers,body:JSON.stringify({content,client_message_id:randomUUID()})});
    assert.equal(response.status,201);
    const deadline = Date.now()+3000;
    while (!runner.consent.current && Date.now()<deadline) await delay(10);
    assert.ok(runner.consent.current);
  }
  async function snapshot() {
    const response = await fetch(endpoint,{headers:{cookie},signal:AbortSignal.timeout(3000)});
    const reader = response.body!.getReader();
    try {
      let text = '';
      while (!text.includes('\n\n')) {
        const packet = await reader.read(); assert.equal(packet.done,false);
        text += new TextDecoder().decode(packet.value);
      }
      return JSON.parse(text.split('\n')[0]!.slice('data: '.length));
    } finally { await reader.cancel(); }
  }
  const decide = (id:string,choice:string,origin=base) => fetch(endpoint,{
    method:'POST',headers:{...headers,origin},body:JSON.stringify({id,choice})});
  await submit('first');
  const first = await snapshot();
  assert.equal(first.reply_to,'first');
  assert.equal((await snapshot()).id,first.id);
  assert.equal((await decide(first.id,'edit')).status,400);
  assert.equal((await decide(first.id,'allow','https://invalid.example')).status,403);
  assert.equal(sent,0);
  assert.equal((await decide(first.id,'decline')).status,200);
  await host.supervisor.waitIdle(); assert.equal(sent,0);
  await submit('second');
  const second = await snapshot();
  assert.notEqual(second.id,first.id);
  assert.equal((await decide(first.id,'allow')).status,409);
  assert.equal((await decide(second.id,'allow')).status,200);
  await host.supervisor.waitIdle(); assert.equal(sent,1);
  assert.equal(host.db.prepare('SELECT state FROM turns WHERE id=?').get(second.turn_id)?.state,'completed');
  assert.equal((await decide(second.id,'allow')).status,409);
  assert.equal(await snapshot(),null);
});

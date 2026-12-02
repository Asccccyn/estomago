import { scriptedSdkInput } from '../helpers/sdk-query-input.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Host } from '../../apps/host/src/app-context.ts';
import { buildConfig } from '../../apps/host/src/config/schema.ts';
import { ClaudeSdkRunner } from '../../apps/host/src/runtime/runner-claude-sdk.ts';
import { SubscriptionAccessRunner } from '../../apps/host/src/runtime/subscription-access.ts';
import { RuntimeSettingsService, setModelMetaForTests, clearModelMetaCache } from '../../apps/host/src/runtime/runtime-settings.ts';
import { BackgroundSettingsService } from '../../apps/host/src/runtime/background-settings.ts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { tempRoot, writeApprovedIdentity, readyRuntimePatch } from '../helpers.ts';

// Full Host/HTTP/auth/persistence. Only the SDK query/control boundary is scripted;
// the callback uses the real MCP protocol and existing host business executor.
test('authenticated SDK chat survives host restart, preserves roles/corrections/tool receipt and honors manual selection', async () => {
  const root = tempRoot('sdk-host-continuity-');
  const previousHome = process.env.ESTOMAGO_HOME; process.env.ESTOMAGO_HOME = root;
  writeApprovedIdentity(root);
  const config = buildConfig({ ...readyRuntimePatch(), runtime: { ...readyRuntimePatch().runtime, provider:'claude-agent-sdk', model:'claude-sonnet-4-6', subscription_proxy_url:'http://127.0.0.1:1' }, deployment:{port:0} });
  const captures: any[] = []; let queryCount=0;
  let host: Host | undefined;
  let base='',cookie='';
  const query = (input: any) => {
    const n=++queryCount; const session=input.options.resume ?? randomUUID();
    const iterator=(async function*(){
      if (!(yield* scriptedSdkInput(input, session, (message, history) => captures.push({options:input.options,message,history})))) return;
      if(n===2){
        const args={operation:'schedule',operation_id:'continuity-once',delay_seconds:3600,note:'SYNTHETIC_COMPLETED_TASK'};
        yield {type:'stream_event',session_id:session,event:{type:'message_start',message:{id:'tool-message',model:input.options.model,usage:{input_tokens:10,output_tokens:0,cache_read_input_tokens:0,cache_creation_input_tokens:0}}}};
        yield {type:'assistant',session_id:session,message:{id:'tool-message',content:[{type:'tool_use',id:'continuity-tool',name:'mcp__est__wake_manage',input:args}]}};
        yield {type:'stream_event',event:{type:'message_stop'}};
        await input.options.hooks.PreToolUse[0].hooks[0]({hook_event_name:'PreToolUse',tool_name:'mcp__est__wake_manage',tool_input:args,tool_use_id:'continuity-tool'});
        const [a,b]=InMemoryTransport.createLinkedPair();const client=new Client({name:'synthetic-sdk',version:'1.0.0'});
        await input.options.mcpServers.est.instance.connect(b);await client.connect(a);
        const result=await client.callTool({name:'wake_manage',arguments:args});await client.close();assert.equal(result.isError,false);
        await input.options.hooks.PostToolBatch[0].hooks[0]({hook_event_name:'PostToolBatch'});
      }
      const text=n===1?'ASSISTANT_ORIGINAL':n===2?'ASSISTANT_ACK_CORRECTION':'ASSISTANT_FOLLOWUP';
      const id=randomUUID();
      yield {type:'stream_event',session_id:session,event:{type:'message_start',message:{id,model:input.options.model,usage:{input_tokens:10,output_tokens:0,cache_read_input_tokens:100,cache_creation_input_tokens:0}}}};
      yield {type:'assistant',session_id:session,message:{id,content:[{type:'text',text}]}};
      yield {type:'stream_event',event:{type:'message_delta',delta:{stop_reason:null},usage:{output_tokens:4}}};
      yield {type:'stream_event',event:{type:'message_stop'}};
      yield {type:'result',subtype:'success',session_id:session};
    })();
    return Object.assign(iterator,{close(){},accountInfo:async()=>({apiProvider:'firstParty'}),usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET:async()=>({rate_limits_available:true,rate_limits:{extra_usage:{is_enabled:false}}})});
  };
  const start=async()=>{
    host=await Host.create({stateRoot:root,config,logDir:null,bind:'127.0.0.1',port:0});
    assert.equal(host.runnerSelection.status,'ok');
    if(host.runnerSelection.status==='ok'){
      const sdk=new ClaudeSdkRunner(query as any);
      host.runnerSelection.runner=new SubscriptionAccessRunner(config,new RuntimeSettingsService(host.db),async cfg=>{
        assert.equal(cfg.runtime.provider,'claude-agent-sdk');return {status:'ok',runner:sdk};
      });
    }
    await host.start();base=`http://127.0.0.1:${host.port}`;
    assert.equal((await fetch(base+'/api/v1/auth/session')).status,401);
    const token=fs.readFileSync(path.join(root,'config/auth.token'),'utf8').trim();
    const login=await fetch(base+'/api/v1/auth/login',{method:'POST',headers:{'content-type':'application/json',origin:base},body:JSON.stringify({token})});
    assert.equal(login.status,200);assert.ok(login.headers.get('set-cookie'));cookie=login.headers.get('set-cookie')!.split(';')[0]!;
  };
  const send=async(content:string)=>{
    const r=await fetch(base+'/api/v1/conversations/primary/messages',{method:'POST',headers:{'content-type':'application/json',origin:base,cookie},body:JSON.stringify({content,client_message_id:randomUUID()})});
    assert.equal(r.status,201);const body:any=await r.json();await host!.supervisor.waitIdle();
    assert.equal(host!.db.prepare('SELECT state FROM turns WHERE id=?').get(body.turn_id)?.state,'completed');
    assert.equal(host!.db.prepare("SELECT count(*) n FROM messages WHERE turn_id=? AND speaker='assistant'").get(body.turn_id)?.n,1,'history replay must not republish prior assistant messages');return body;
  };
  try{
    await start();
    const bg=new BackgroundSettingsService(host!.db,config);bg.applyUpdate({expectedRevision:bg.revision(),patch:{autonomous_enabled:true,autonomous_daily_cost_cap_usd:1}});
    await send('OWNER_ORIGINAL: meeting at OLD_LOCATION');
    const corrected=await send('OWNER_CORRECTION: meeting now at NEW_LOCATION; supersedes OLD_LOCATION');
    const window=host!.windows.activeWindow('primary')!.id;
    await host!.stop();host=undefined;
    await start();await send('AFTER_COLD_REBUILD');
    assert.equal(host!.windows.activeWindow('primary')!.id,window);assert.equal(captures[2].options.resume,undefined);
    const history=captures[2].history.map((frame:any)=>frame.message);
    const text=(m:any)=>typeof m.content==='string'?m.content:JSON.stringify(m.content);
    assert.ok(history.some((m:any)=>m.role==='user'&&text(m).includes('OWNER_ORIGINAL')));
    assert.ok(history.some((m:any)=>m.role==='assistant'&&text(m).includes('ASSISTANT_ORIGINAL')));
    assert.ok(history.some((m:any)=>m.role==='user'&&text(m).includes('OWNER_CORRECTION')));
    assert.ok(history.some((m:any)=>m.role==='user'&&m.content.some((b:any)=>b.type==='tool_result'&&b.tool_use_id==='continuity-tool'&&JSON.stringify(b.content).includes('task_id'))));
    assert.equal(host!.db.prepare("SELECT COUNT(*) n FROM background_tasks WHERE origin='self_schedule'").get()?.n,1);
    new RuntimeSettingsService(host!.db).setMany([['sdk_model', 'claude-opus-5-5'], ['reasoning_effort', 'high']]);
    await send('AFTER_MODEL_SWITCH');
    assert.equal(host!.windows.activeWindow('primary')!.id, window);
    assert.equal(captures[3].options.resume, undefined);
    assert.equal(captures[3].options.model, 'claude-opus-5-5');
    const switchedHistory=JSON.stringify(captures[3].history);
    assert.ok(switchedHistory.includes('OWNER_ORIGINAL') && switchedHistory.includes('OWNER_CORRECTION') && switchedHistory.includes('continuity-tool'));
    assert.equal(host!.db.prepare('SELECT count(*) n FROM context_selections').get()?.n, 0);
    await host!.supervisor.manualRotate('primary');
    const selection=await host!.supervisor.selectionConfirm({conversationId:'primary',windowId:window,items:[{message_id:corrected.message.id}],explicitEmpty:false,idempotencyKey:'continuity-selection'});
    assert.equal(selection.ok,true,JSON.stringify(selection));
    await send('AFTER_SELECTION');
    assert.equal(captures[4].options.model, 'claude-opus-5-5');
    assert.equal(captures[4].options.effort, 'high');
    const selected=JSON.stringify(captures[4].history);
    assert.equal(captures[4].options.resume,undefined);assert.ok(selected.includes('OWNER_CORRECTION'));
    assert.ok(!selected.includes('OWNER_ORIGINAL'));assert.ok(!selected.includes('ASSISTANT_ORIGINAL'));
    assert.equal(host!.db.prepare("SELECT COUNT(*) n FROM background_tasks WHERE origin='self_schedule'").get()?.n,1);

    // The last good message and the next blocked one use the same active SDK window.
    host!.db.prepare("UPDATE capability_probes SET observed_at='2020-01-01T00:00:00.000Z'").run();
    const url = base + '/api/v1/conversations/primary/messages';
    const blocked = await fetch(url, { method: 'POST', headers: { 'content-type':'application/json', origin:base, cookie },
      body: JSON.stringify({ content:'AFTER_PROBE_EXPIRY', client_message_id: randomUUID() }) });
    assert.equal(blocked.status, 201);
    const { message, turn_id } = await blocked.json();
    await host!.supervisor.waitIdle();
    const stored = await (await fetch(url + '/' + message.id, { headers:{cookie} })).json();
    assert.equal(stored.message.reply_status.failure_code, 'SDK_PROBE_EVIDENCE_EXPIRED');
    assert.equal(stored.message.reply_status.can_retry, true);
    assert.equal(host!.db.prepare('SELECT count(*) n FROM provider_requests WHERE turn_id=?').get(turn_id)?.n, 0);
    assert.equal(captures.length, 5);
  } finally { await host?.stop(); if(previousHome===undefined)delete process.env.ESTOMAGO_HOME;else process.env.ESTOMAGO_HOME=previousHome;fs.rmSync(root,{recursive:true,force:true}); }
});

test('owner access page switches SDK and API through authenticated HTTP and preserves the choice after restart without inference', async () => {
  const root = tempRoot('sdk-access-page-');
  const previousHome = process.env.ESTOMAGO_HOME; process.env.ESTOMAGO_HOME = root;
  writeApprovedIdentity(root);
  const config = buildConfig({ ...readyRuntimePatch(),
    runtime: { ...readyRuntimePatch().runtime, provider: 'openrouter', access_policy: 'subscription-first', model: 'claude-sonnet-5' },
    openrouter: { model: 'anthropic/claude-opus-4.6' }, deployment: { port: 0 },
  });
  setModelMetaForTests(config.openrouter.model!, null);
  setModelMetaForTests('anthropic/claude-opus-5.5', null);
  let host: Host | undefined;
  let base = '', cookie = '';
  const start = async () => {
    host = await Host.create({ stateRoot: root, config, logDir: null, bind: '127.0.0.1', port: 0 });
    await host.start(); base = `http://127.0.0.1:${host.port}`;
  };
  const get = async () => (await fetch(base + '/api/v1/runtime-settings', { headers: { cookie } })).json();
  const change = async (policy: string) => {
    const response = await fetch(base + '/api/v1/runtime-settings', {
      method: 'PUT', headers: { 'content-type': 'application/json', origin: base, cookie },
      body: JSON.stringify({ access_policy: policy }),
    });
    assert.equal(response.status, 200);
  };
  try {
    await start();
    const denied = await fetch(base + '/settings/model-access', { redirect: 'manual' });
    assert.equal(denied.status, 302); assert.equal(denied.headers.get('location'), '/login');
    const token = fs.readFileSync(path.join(root, 'config/auth.token'), 'utf8').trim();
    const login = await fetch(base + '/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ token }) });
    assert.equal(login.status, 200); cookie = login.headers.get('set-cookie')!.split(';')[0]!;
    const page = await fetch(base + '/settings/model-access', { headers: { cookie } });
    assert.equal(page.status, 200); assert.match(await page.text(), /chat-app\.js/);
    assert.equal((await get()).access.next_entry, 'claude-agent-sdk');
    const selectSdk = await fetch(base + '/api/v1/runtime-settings', { method: 'PUT', headers: { 'content-type': 'application/json', origin: base, cookie }, body: JSON.stringify({ sdk_model: 'claude-opus-4-6' }) });
    assert.equal(selectSdk.status, 200);
    // 43cea97 把 Fable 5.1/5.2 加入 SDK 型号集后，原用例拿 fable-5-1 当"未接入型号"
    // 已不成立——换真正不存在的 id 保持"未知型号 422 拒绝"的断言意图。
    const rejected = await fetch(base + '/api/v1/runtime-settings', { method: 'PUT', headers: { 'content-type': 'application/json', origin: base, cookie }, body: JSON.stringify({ sdk_model: 'claude-not-a-model' }) });
    assert.equal(rejected.status, 422);
    assert.equal((await get()).sdk_model, 'claude-opus-4-6');
    await change('configured');
    assert.equal((await get()).access.next_entry, 'openrouter');
    await host!.stop(); host = undefined;
    await start();
    const restored = await get();
    assert.equal(restored.access.policy, 'configured'); assert.equal(restored.driver, 'openrouter');
    await change('subscription-first');
    const sdk = await get();
    assert.equal(sdk.driver, 'claude-agent-sdk'); assert.equal(sdk.sdk_model, 'claude-opus-4-6');
    assert.deepEqual(sdk.sdk_model_options, ['claude-opus-4-6', 'claude-opus-5-5', 'claude-fable-5-1', 'claude-fable-5-2']);
    assert.deepEqual(sdk.effort_options, ['default', 'low', 'medium', 'high', 'max']);
    const effort = await fetch(base + '/api/v1/runtime-settings', {method:'PUT',headers:{'content-type':'application/json',origin:base,cookie},body:JSON.stringify({reasoning_effort:'xhigh'})});
    assert.equal(effort.status,422);
    const combined = await fetch(base + '/api/v1/runtime-settings', {method:'PUT',headers:{'content-type':'application/json',origin:base,cookie},body:JSON.stringify({sdk_model:'claude-opus-5-5',reasoning_effort:'xhigh'})});
    assert.equal(combined.status,200);
    const record = await (await fetch(base + '/api/v1/conversations/primary/context-records', {headers:{cookie}})).json();
    assert.equal(record.exactModel, 'claude-opus-5-5');
    assert.deepEqual((await get()).effort_options,['default','low','medium','high','xhigh','max']);
    await change('configured');
    assert.equal((await get()).or_model.effective, 'anthropic/claude-opus-5.5');
    await change('subscription-first');
    assert.equal((await get()).sdk_model, 'claude-opus-5-5');
    assert.equal(host!.db.prepare('SELECT count(*) n FROM provider_requests').get()?.n, 0);
    assert.equal(host!.db.prepare('SELECT count(*) n FROM messages').get()?.n, 0);
  } finally {
    await host?.stop(); clearModelMetaCache();
    if (previousHome === undefined) delete process.env.ESTOMAGO_HOME; else process.env.ESTOMAGO_HOME = previousHome;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

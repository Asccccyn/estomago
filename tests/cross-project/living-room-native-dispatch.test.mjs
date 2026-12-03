import assert from 'node:assert/strict';
import http from 'node:http';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Host } from '../../apps/host/src/app-context.ts';
import { buildConfig } from '../../apps/host/src/config/schema.ts';
import { runSdkHostQuery } from '../../apps/host/src/runtime/sdk-host-query.ts';
import { proxyOnlySdkSpawn } from '../../apps/host/src/runtime/sdk-network.ts';
import { makeFixtureToolsResident, readyRuntimePatch, tempRoot, writeApprovedIdentity } from '../helpers.ts';

test('native source permission orders the actual settings write, then the next request uses the receipt', {timeout:25000}, async()=>{
  const repo=path.resolve(import.meta.dirname,'../../../Zashidele');
  const [{AppService},{Catalog},{Sessions},{startProductionRuntime}]=await Promise.all(['app-service','catalog','sessions','runtime'].map(name=>import(pathToFileURL(path.join(repo,'src',name+'.js')))));
  const root=tempRoot('native-room-source-');const feed=path.join(root,'feed');const est=path.join(root,'est');const priv=path.join(root,'sdk');
  for(const p of [feed,est,priv])fs.mkdirSync(p);
  const oldHome=process.env.ESTOMAGO_HOME,oldConfig=process.env.CLAUDE_CONFIG_DIR;
  process.env.ESTOMAGO_HOME=est;process.env.CLAUDE_CONFIG_DIR=priv;
  const catalog=path.join(feed,'catalog.json');const seed=new AppService({catalog:new Catalog(catalog),sessions:new Sessions()});
  const owner=seed.bootstrap({email:'native-owner@example.test',displayName:'合成主人',password:'test fixture password'});
  const reader=seed.createAi(owner,{productFamily:'GPT',displayName:'合成读者'});const token=randomBytes(32).toString('base64url');
  process.env.EST_ROOM_DISPATCH_SERVICE=token;process.env.EST_ROOM_DISPATCH_AI=reader.token;
  const source=await startProductionRuntime({config:{host:'127.0.0.1',port:0,archiveDir:path.join(feed,'archives'),catalogFile:catalog,
    feedFile:path.join(feed,'feed.json'),estomagoFeed:{readerId:owner.id,tokenDigest:createHash('sha256').update(token).digest('hex')}},installSignalHandlers:false,log(){}});
  let host,serverError,firstDisable=null,retryCommitted=false,marker='合成客厅原文',rawRequests=[],serverDone;
  const draw='toolu_room';const finished=new Promise(resolve=>{serverDone=resolve;});
  const event=(res,type,fields={})=>res.write(`event: ${type}\ndata: ${JSON.stringify({type,...fields})}\n\n`);
  const start=(res,model)=>{res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});
    event(res,'message_start',{message:{id:'msg_'+randomUUID(),type:'message',role:'assistant',model,content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:100,output_tokens:0}}});};
  const finish=(res,block)=>{event(res,'content_block_start',{index:0,content_block:block.type==='text'?{type:'text',text:''}:{...block,input:{}}});
    event(res,'content_block_delta',{index:0,delta:block.type==='text'?{type:'text_delta',text:block.text}:{type:'input_json_delta',partial_json:JSON.stringify(block.input)}});
    event(res,'content_block_stop',{index:0});event(res,'message_delta',{delta:{stop_reason:block.type==='tool_use'?'tool_use':'end_turn',stop_sequence:null},usage:{output_tokens:10}});event(res,'message_stop');res.end();};
  const hostWrite=async()=>{const base='http://127.0.0.1:'+host.port;const auth=fs.readFileSync(path.join(est,'config/auth.token'),'utf8').trim();
    return fetch(base+'/api/v1/background/settings',{method:'PUT',headers:{Authorization:'Bearer '+auth,Origin:base,'Content-Type':'application/json','Idempotency-Key':'native-room-off','If-Match':'"1"'},
      body:JSON.stringify({keepwarm:{include_living_room:false}})});};
  const model=http.createServer(async(req,res)=>{
    try {
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const route=new URL(req.url,'http://127.0.0.1').pathname;
      if(route!=='/v1/messages'){res.writeHead(200,{'Content-Type':'application/json'}).end(route.endsWith('/count_tokens')?'{"input_tokens":100}':'{}');return;}
      const body=JSON.parse(Buffer.concat(chunks).toString());
      const card=body.messages.flatMap(m=>Array.isArray(m.content)?m.content:[]).find(b=>b.type==='tool_result'&&b.tool_use_id===draw);
      const text=JSON.stringify(card?.content??'');rawRequests.push({after:retryCommitted,card:text});start(res,body.model);
      if(!card&&rawRequests.length===1)finish(res,{type:'tool_use',id:draw,name:'mcp__est__heartbeat_draw',input:{card_number:1}});
      else if(card&&text.includes(marker)&&firstDisable===null) {
        // message_start proves the provider got the card before we request the
        // local source change. It remains in the native transcript until close.
        for(let i=0;i<150&&host.db.prepare('SELECT state FROM heartbeat_draw_operations WHERE operation_id=?').get(draw)?.state!=='delivered';i++)await delay(15);
        assert.equal(host.db.prepare('SELECT state FROM heartbeat_draw_operations WHERE operation_id=?').get(draw)?.state,'delivered');
        const response=await hostWrite();firstDisable={status:response.status,body:await response.json()};
        if(!res.destroyed)finish(res,{type:'text',text:'合成回复'});serverDone();
      }else finish(res,{type:'text',text:'合成普通回复'});
    } catch(error){serverError=error;if(!res.headersSent)res.writeHead(500);res.end();serverDone();}
  });
  try {
    const base='http://127.0.0.1:'+source.server.address().port;
    const sess=source.appService.sessions.create(owner.id);
    for(let i=0;i<10;i++){const r=await fetch(base+'/api/feed',{method:'POST',headers:{'Content-Type':'application/json',cookie:'zashidele_session='+sess.raw,'x-zashidele-csrf':sess.csrf},body:JSON.stringify({text:marker+' '+i,scope:'everyone'})});assert.ok(r.ok);}
    model.listen(0,'127.0.0.1');await once(model,'listening');const endpoint='http://127.0.0.1:'+model.address().port;
    const {query}=await import('@anthropic-ai/claude-agent-sdk');const spawn=proxyOnlySdkSpawn(endpoint);
    const nativeQuery=input=>query({...input,options:{...input.options,settingSources:[],plugins:[],persistSession:false,
      env:{PATH:process.env.PATH,LANG:'en_US.UTF-8',TMPDIR:root,CLAUDE_CONFIG_DIR:priv,ANTHROPIC_BASE_URL:endpoint,
        ANTHROPIC_API_KEY:'synthetic-loopback-key',CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1',DISABLE_TELEMETRY:'1',DISABLE_ERROR_REPORTING:'1',NO_PROXY:'127.0.0.1,localhost',HTTP_PROXY:'',HTTPS_PROXY:'',ALL_PROXY:''},spawnClaudeCodeProcess:spawn}});
    const runner={kind:'claude-agent-sdk',interruptSupport:'unknown',async run(request){return runSdkHostQuery(nativeQuery,{...request,host:request.host},new Map(),async()=>null,spawn);}};
    writeApprovedIdentity(est);const ready=readyRuntimePatch();host=await Host.create({stateRoot:est,bind:'127.0.0.1',port:0,logDir:null,runnerOverride:runner,
      config:buildConfig({...ready,runtime:{...ready.runtime,provider:'mock',model:'claude-sonnet-4-6',tool_schema_mode:'direct',subscription_proxy_url:endpoint},
        integrations:{zashidele:{base_url:base,credential_ref:'EST_ROOM_DISPATCH_SERVICE',ai_id:reader.ai.id,ai_credential_ref:'EST_ROOM_DISPATCH_AI'}}})});
    makeFixtureToolsResident(host.db,['heartbeat_draw']);await host.start();
    const hostBase='http://127.0.0.1:'+host.port,auth=fs.readFileSync(path.join(est,'config/auth.token'),'utf8').trim();
    const settings=await fetch(hostBase+'/api/v1/background/settings',{method:'PUT',headers:{Authorization:'Bearer '+auth,Origin:hostBase,'Content-Type':'application/json','Idempotency-Key':'native-room-on','If-Match':'"0"'},body:JSON.stringify({keepwarm:{include_living_room:true}})});
    assert.equal(settings.status,200);
    const first=host.messages.submitUserMessageWithTurn({conversationId:'primary',content:'合成抽卡',clientMessageId:'native-room-draw'});host.supervisor.enqueue(first.turnId);
    await Promise.race([finished,delay(14_000,undefined,{ref:false}).then(()=>{throw new Error('native source scenario did not reach the card request');})]);assert.ifError(serverError);await host.supervisor.waitIdle();
    assert.equal(firstDisable?.status,409);assert.equal(firstDisable.body.error.code,'heartbeat_source_dispatch_pending');
    const retry=await hostWrite();assert.equal(retry.status,200);retryCommitted=true;
    const next=host.messages.submitUserMessageWithTurn({conversationId:'primary',content:'合成下一句',clientMessageId:'native-room-next'});host.supervisor.enqueue(next.turnId);await host.supervisor.waitIdle();
    assert.ifError(serverError);assert.equal(host.db.prepare('SELECT state FROM heartbeat_draw_operations WHERE operation_id=?').get(draw)?.state,'delivered');
    const later=rawRequests.filter(p=>p.after);assert.ok(later.length);assert.ok(later.every(p=>!p.card.includes(marker)));assert.ok(later.some(p=>p.card.includes('heartbeat_card_reference')));
    console.log('REVIEW native-room-disable',JSON.stringify({firstStatus:firstDisable.status,retryStatus:retry.status,afterRequests:later.length,oldAfter:0,retainedReceipt:true}));
  } finally {
    await host?.stop();await source.shutdown();model.closeAllConnections();if(model.listening)await new Promise(resolve=>model.close(resolve));
    if(oldHome===undefined)delete process.env.ESTOMAGO_HOME;else process.env.ESTOMAGO_HOME=oldHome;
    if(oldConfig===undefined)delete process.env.CLAUDE_CONFIG_DIR;else process.env.CLAUDE_CONFIG_DIR=oldConfig;
    delete process.env.EST_ROOM_DISPATCH_SERVICE;delete process.env.EST_ROOM_DISPATCH_AI;fs.rmSync(root,{recursive:true,force:true});
  }
});

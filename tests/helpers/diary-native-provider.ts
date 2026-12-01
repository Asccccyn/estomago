import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { Host } from '../../apps/host/src/app-context.ts';
import { buildConfig } from '../../apps/host/src/config/schema.ts';
import { HeartbeatCards, heartbeatBusinessDate, type HeartbeatSource } from '../../apps/host/src/modules/heartbeat/service.ts';
import type { AgentRunner } from '../../apps/host/src/runtime/runner.ts';
import { runSdkHostQuery, type SdkQueryFactory } from '../../apps/host/src/runtime/sdk-host-query.ts';
import { proxyOnlySdkSpawn } from '../../apps/host/src/runtime/sdk-network.ts';
import { makeFixtureToolsResident, readyRuntimePatch, tempRoot, writeApprovedIdentity } from '../helpers.ts';

type ResultBlock = {type:string; tool_use_id?:string; content?:unknown};
type Text = {type:'text';text:string};
type Call = {type:'tool_use';id:string;name:string;input:Record<string,unknown>};
type Request = {model:string; tools?:Array<{name:string}>; messages:Array<{content:string|ResultBlock[]}>};

function respond(res: http.ServerResponse, model: string, blocks: Array<Text|Call>): void {
  res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});
  const event = (type:string, fields:Record<string,unknown> = {}) => res.write(`event: ${type}\ndata: ${JSON.stringify({type,...fields})}\n\n`);
  event('message_start',{message:{id:'msg_'+randomUUID(),type:'message',role:'assistant',model,content:[],
    stop_reason:null,stop_sequence:null,usage:{input_tokens:100,output_tokens:0}}});
  for (const [index,block] of blocks.entries()) {
    event('content_block_start',{index,content_block:block.type === 'text' ? {type:'text',text:''} : {...block,input:{}}});
    event('content_block_delta',{index,delta:block.type === 'text' ? {type:'text_delta',text:block.text}
      : {type:'input_json_delta',partial_json:JSON.stringify(block.input)}});
    event('content_block_stop',{index});
  }
  event('message_delta',{delta:{stop_reason:blocks[0]?.type==='tool_use'?'tool_use':'end_turn',stop_sequence:null},usage:{output_tokens:10}});
  event('message_stop'); res.end();
}

/** Real native binary and Host. Only the Anthropic endpoint and subscription check are synthetic. */
export async function verifyNativeDiaryBatch(mariBase: string, sources: HeartbeatSource[], sameDiary: boolean,
  targetBody: string, otherBody: string): Promise<void> {
  const root=tempRoot('est-diary-native-');
  const originalHome=process.env.ESTOMAGO_HOME, originalConfig=process.env.CLAUDE_CONFIG_DIR;
  const privateConfig=path.join(root,'sdk-config');
  fs.mkdirSync(privateConfig,{recursive:true});
  process.env.ESTOMAGO_HOME=root; process.env.CLAUDE_CONFIG_DIR=privateConfig;
  writeApprovedIdentity(root);
  let host:Host|undefined;
  const batches:ResultBlock[][]=[];
  let serverError:unknown;
  const server=http.createServer(async(req,res)=>{
    try {
      const chunks:Buffer[]=[];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const route=new URL(req.url!,'http://127.0.0.1').pathname;
      if (route!=='/v1/messages') {
        res.writeHead(200,{'Content-Type':'application/json'}).end(route.endsWith('/count_tokens')?'{"input_tokens":100}':'{}');
        return;
      }
      const body:Request=JSON.parse(Buffer.concat(chunks).toString());
      const names=body.tools?.map(tool=>tool.name) ?? [];
      if (!names.includes('mcp__est__heartbeat_draw') || !names.includes('mcp__est__diary_read')) {
        respond(res,body.model,[{type:'text',text:'合成回复'}]); return;
      }
      batches.push(body.messages.flatMap(message=>Array.isArray(message.content)?message.content.filter(b=>b.type==='tool_result'):[]));
      if (batches.length===1) {
        const turn=host!.db.prepare("SELECT id FROM turns WHERE state='running' ORDER BY rowid DESC LIMIT 1").get();
        const deck=new HeartbeatCards(host!.db).beginChat({turnId:String(turn!.id),conversationId:'primary',businessDate:heartbeatBusinessDate(),candidates:sources});
        assert.equal(deck?.mode,'draw');
        respond(res,body.model,[
          {type:'tool_use',id:'toolu_draw',name:'mcp__est__heartbeat_draw',input:{card_number:1}},
          {type:'tool_use',id:'toolu_read',name:'mcp__est__diary_read',input:{action:'get',memory_id:sources[sameDiary?0:1]!.id}},
        ]);
      } else respond(res,body.model,[{type:'text',text:'合成续答'}]);
    } catch(error) { serverError=error; if(!res.headersSent) res.writeHead(500); res.end(); }
  });
  try {
    server.listen(0,'127.0.0.1'); await once(server,'listening');
    const endpoint='http://127.0.0.1:'+(server.address() as AddressInfo).port;
    const spawn=proxyOnlySdkSpawn(endpoint);
    const {query}=await import('@anthropic-ai/claude-agent-sdk');
    const nativeQuery:SdkQueryFactory=(input)=>query({...input,options:{...input.options,settingSources:[],plugins:[],persistSession:false,
      env:{PATH:process.env.PATH,LANG:'en_US.UTF-8',TMPDIR:root,CLAUDE_CONFIG_DIR:privateConfig,ANTHROPIC_BASE_URL:endpoint,
        ANTHROPIC_API_KEY:'loopback-synthetic-key',CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1',DISABLE_TELEMETRY:'1',DISABLE_ERROR_REPORTING:'1',
        NO_PROXY:'127.0.0.1,localhost',HTTP_PROXY:'',HTTPS_PROXY:'',ALL_PROXY:''},spawnClaudeCodeProcess:spawn}});
    const runner:AgentRunner={kind:'claude-agent-sdk',interruptSupport:'unknown',async run(request){
      if (!('host' in request) || !request.host) throw Error('Missing SDK host');
      return runSdkHostQuery(nativeQuery,{...request,host:request.host},new Map(),async()=>null,spawn);
    }};
    const ready=readyRuntimePatch();
    host=await Host.create({stateRoot:root,logDir:null,bind:'127.0.0.1',port:0,runnerOverride:runner,config:buildConfig({
      ...ready,runtime:{...(ready.runtime as object),provider:'mock',model:'claude-sonnet-4-6',tool_schema_mode:'direct',subscription_proxy_url:endpoint},
      integrations:{mariposa:{base_url:mariBase,credential_ref:'CROSS_M_TOKEN',archive_credential_ref:null,contract_version:null}}
    })});
    makeFixtureToolsResident(host.db,['diary_read','heartbeat_draw']);
    const turn=host.messages.submitUserMessageWithTurn({conversationId:'primary',clientMessageId:randomUUID(),content:'合成日记回合'});
    host.supervisor.enqueue(turn.turnId);await host.supervisor.waitIdle();
    assert.ifError(serverError);
    assert.equal(host.db.prepare('SELECT state FROM turns WHERE id=?').get(turn.turnId)?.state,'completed');
    assert.equal(batches.length,2);
    const bodyFor=(id:string)=>JSON.stringify(batches[1]!.find(b=>b.tool_use_id===id)?.content);
    assert.ok(bodyFor('toolu_read')?.includes(sameDiary?targetBody:otherBody));
    assert.equal(bodyFor('toolu_draw')?.includes(targetBody),!sameDiary);
    assert.equal(bodyFor('toolu_draw')?.includes('heartbeat_card'),!sameDiary);
    const draw=host.db.prepare("SELECT state,delivered_at FROM heartbeat_draw_operations WHERE operation_id='toolu_draw'").get();
    assert.equal(draw?.state,sameDiary?'not_dispatched':'delivered');
    assert.equal(Boolean(draw?.delivered_at),!sameDiary);
  } finally {
    await host?.stop();
    server.closeAllConnections(); await new Promise<void>(resolve=>server.close(()=>resolve()));
    if(originalHome===undefined) delete process.env.ESTOMAGO_HOME; else process.env.ESTOMAGO_HOME=originalHome;
    if(originalConfig===undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR=originalConfig;
    fs.rmSync(root,{recursive:true,force:true});
  }
}

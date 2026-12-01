import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {Readable} from 'node:stream';
import {Host} from '../../apps/host/src/app-context.ts';
import {buildConfig} from '../../apps/host/src/config/schema.ts';
import {ContentServer} from '../../apps/content/src/service.ts';
import {contentForward} from '../../apps/host/src/integrations/content/client.ts';
import {OpenRouterRunner} from '../../apps/host/src/runtime/runner-openrouter.ts';
import {readyRuntimePatch,tempRoot,writeApprovedIdentity} from '../helpers.ts';

test('双方从原保存入口写入，网页展示与模型的首次实际投递各自确认，旧回执不消耗新修改',async t => {
  const root=tempRoot('partner-activity-');
  writeApprovedIdentity(root);
  const content=new ContentServer({stateRoot:path.join(root,'content'),port:0});
  await content.start();
  const ready=readyRuntimePatch();
  const sent: unknown[]=[];
  const runner=new OpenRouterRunner({providerOnly:['anthropic'],allowFallbacks:false,requireParameters:true,retryMax:0},async payload=>{
    sent.push(payload.messages);
    return {status:200,headers:new Headers(),body:Readable.from([
      'data: '+JSON.stringify({id:'synthetic-activity-response',choices:[{delta:{content:'合成回执'}}]})+'\n\n',
      'data: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}],usage:{prompt_tokens:20,completion_tokens:3,total_tokens:23}})+'\n\n',
      'data: [DONE]\n\n'])};
  });
  const host=await Host.create({stateRoot:root,runnerOverride:runner, logDir:null, bind:'127.0.0.1',port:0,
    config:buildConfig({...ready,runtime:{...ready.runtime,provider:'mock'},openrouter:{model:'anthropic/claude-activity-fixture'},content:{enabled:true,port:content.port}})});
  t.after(async()=>{await host.stop();await content.stop();fs.rmSync(root,{recursive:true,force:true});});
  await host.start();
  const base='http://127.0.0.1:'+host.port;
  const token=fs.readFileSync(path.join(root,'config/auth.token'),'utf8').trim();
  const headers={Authorization:'Bearer '+token, Origin:base, 'Content-Type':'application/json'};
  async function web(url:string,method='GET',body?:unknown) {
    const response=await fetch(base+url,{method,headers:{...headers,'Idempotency-Key':'activity-owner-post'},
      ...(body?{body:JSON.stringify(body)}:{})});
    assert.ok(response.ok,String(response.status)); return response.json() as Promise<any>;
  }
  const hostPost='/api/v1/content/posts', feed='/api/v1/partner-activity';
  const own=await web(hostPost,'POST',{body:'OWNER_PRIVATE_TEST_BODY'});
  assert.equal((await web(hostPost,'POST',{body:'OWNER_PRIVATE_TEST_BODY'})).id,own.id);
  const client={baseUrl:'http://127.0.0.1:'+content.port,token:content.token};
  const posted=await contentForward(client,{actor:'jiaming',method:'POST',path:hostPost,body:{body:'JIAMING_SYNTHETIC_BODY'},
    headers:{'Idempotency-Key':'activity-model-post'}});
  assert.equal(posted.status,201);
  assert.equal((await fetch(base+feed)).status,401);
  const list=await web(feed);
  assert.equal(list.pending.length,1);
  assert.match(list.pending[0].href,/post=/);
  assert.doesNotMatch(JSON.stringify(list),/SYNTHETIC_BODY|PRIVATE_TEST_BODY/);
  assert.equal((await web(feed)).pending[0].receipt,list.pending[0].receipt);
  const post=posted.body as {id:string;revision:number};
  const changed=await contentForward(client,{actor:'jiaming',method:'PUT',path:hostPost+'/'+post.id,body:{body:'REVISED_TEST_BODY'},
    headers:{'Idempotency-Key':'activity-model-edit','If-Match':String(post.revision)}});
  assert.equal(changed.status,200);
  await web(feed+'/received','POST',{receipts:[list.pending[0].receipt]});
  const updated=await web(feed);
  assert.equal(updated.pending.length,1);
  assert.notEqual(updated.pending[0].receipt,list.pending[0].receipt);
  await web(feed+'/received','POST',{receipts:[updated.pending[0].receipt]});
  const finished=await web(feed);
  assert.equal(finished.pending.length,0);
  assert.equal(finished.items.length,1);
  assert.equal(sent.length,0,'写入或轮询不能自行唤醒模型');
  async function chat(key:string) {
    const turn=host.messages.submitUserMessageWithTurn({conversationId:'primary',content:'合成普通消息',clientMessageId:key});
    host.supervisor.enqueue(turn.turnId); await host.supervisor.waitIdle();
    assert.equal(host.db.prepare('SELECT state FROM turns WHERE id=?').get(turn.turnId)?.state,'completed');
  }
  await chat('activity-first');
  assert.match(JSON.stringify(sent[0]),/\[新动态\]/);
  assert.match(JSON.stringify(sent[0]),new RegExp(own.id));
  assert.doesNotMatch(JSON.stringify(sent[0]),/OWNER_PRIVATE_TEST_BODY/);
  assert.equal(host.db.prepare("SELECT delivered FROM partner_activity_delivery WHERE viewer='jiaming' AND item_key=?")
    .get('content:'+own.id)?.delivered,1);
  await chat('activity-second');
  assert.equal((JSON.stringify(sent.at(-1)).match(/\[新动态\]/g)||[]).length,1,'已提示项只在历史中保留一次');
});

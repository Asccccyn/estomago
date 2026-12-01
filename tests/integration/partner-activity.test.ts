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
import {openDatabase} from '../../apps/host/src/db/connection.ts';
import {migrate} from '../../apps/host/src/db/migrations.ts';
import {sha256Hex} from '../../apps/host/src/util/id.ts';
import {PartnerActivity} from '../../apps/host/src/modules/partner-activity/service.ts';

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
  assert.equal(list.pending_count,1);
  assert.match(list.items[0].href,/post=/);
  assert.equal(list.hints[0].receipt,list.items[0].receipt);
  assert.doesNotMatch(JSON.stringify(list),/SYNTHETIC_BODY|PRIVATE_TEST_BODY/);
  assert.equal((await web(feed)).hints[0].receipt,list.hints[0].receipt);
  const post=posted.body as {id:string;revision:number};
  const changed=await contentForward(client,{actor:'jiaming',method:'PUT',path:hostPost+'/'+post.id,body:{body:'REVISED_TEST_BODY'},
    headers:{'Idempotency-Key':'activity-model-edit','If-Match':String(post.revision)}});
  assert.equal(changed.status,200);
  await web(feed+'/received','POST',{receipts:[list.hints[0].receipt]});
  const updated=await web(feed);
  assert.equal(updated.pending_count,1);
  assert.notEqual(updated.hints[0].receipt,list.hints[0].receipt);
  await web(feed+'/received','POST',{receipts:[updated.hints[0].receipt]});
  const finished=await web(feed);
  assert.equal(finished.hints.length,0);
  assert.equal(finished.pending_count,1, '提示送达仍待打开');
  assert.equal(finished.items.length,1);
  assert.match((await web(feed+'/open','POST',{receipt:finished.items[0].receipt})).href,/post=/);
  assert.equal((await web(feed)).pending_count,0);
  assert.equal(sent.length,0,'写入或轮询不能自行唤醒模型');
  async function chat(key:string) {
    const turn=host.messages.submitUserMessageWithTurn({conversationId:'primary',content:'合成普通消息',clientMessageId:key});
    host.supervisor.enqueue(turn.turnId); await host.supervisor.waitIdle();
    assert.equal(host.db.prepare('SELECT state FROM turns WHERE id=?').get(turn.turnId)?.state,'completed');
  }
  await chat('activity-first');
  assert.match(JSON.stringify(sent[0]),/\[新动态\]/);
  assert.match(JSON.stringify(sent[0]),/partner_activity_list/);
  assert.doesNotMatch(JSON.stringify(sent[0]),/OWNER_PRIVATE_TEST_BODY/);
  assert.equal(host.db.prepare("SELECT delivered FROM partner_activity_delivery WHERE viewer='jiaming' AND item_key=?")
    .get('content:'+own.id)?.delivered,1);
  assert.equal(host.db.prepare("SELECT opened FROM partner_activity_delivery WHERE viewer='jiaming' AND item_key=?")
    .get('content:'+own.id)?.opened,0);
  await chat('activity-second');
  assert.equal((JSON.stringify(sent.at(-1)).match(/\[新动态\]/g)||[]).length,1,'已提示项只在历史中保留一次');
});

test('v97 提醒回执和扫描水位随升级保留，超过提示上限的提醒继续待投递',async t => {
  const root=tempRoot('partner-activity-v97-');
  const db=openDatabase(root);
  t.after(()=>{db.close();fs.rmSync(root,{recursive:true,force:true});});
  migrate(db,sha256Hex,97);
  db.prepare('UPDATE partner_activity_start SET started_at=?').run('2026-12-01T03:00:00Z');
  const seed=db.prepare('INSERT INTO partner_activity_delivery(viewer,item_key,revision,receipt,delivered) VALUES(?,?,?,?,?)');
  seed.run('jiaming','diary:seen','3','seen-receipt',1);
  seed.run('jiaming','diary:pending','2','pending-receipt',0);
  migrate(db,sha256Hex);
  const keys=['seen','pending','historic','new-1','new-2','new-3','new-4','new-5'];
  const store=new PartnerActivity(db,[{name:'diary',async list() {
    return keys.map(key=>({key:'diary:'+key,revision:'created',label:key,href:'/',
      at:key==='historic'?'2026-11-30T00:00:00Z':'2026-12-01T04:00:00Z',
      open:{name:'diary_read',arguments:{action:'get',memory_id:key}}}));
  }}]);
  const first=await store.read('jiaming');
  assert.equal(first.rows.find(row=>row.key==='diary:seen')?.receipt,'seen-receipt');
  assert.equal(first.rows.find(row=>row.key==='diary:seen')?.pending,false);
  assert.equal(first.rows.find(row=>row.key==='diary:pending')?.receipt,'pending-receipt');
  assert.equal(first.rows.find(row=>row.key==='diary:historic')?.hintPending,false);
  const shown=await store.forModel();
  assert.equal(shown.receipts.length,4);
  store.confirmHints('jiaming',shown.receipts);
  assert.equal((await store.forModel()).receipts.length,2);
  assert.equal((await store.read('jiaming')).rows.filter(row=>row.pending).length,6);
  assert.equal(await store.open('qiaosheng','pending-receipt'),null);
  assert.equal((await store.open('jiaming','pending-receipt'))?.pending,false);
  assert.equal((await store.read('jiaming')).rows.filter(row=>row.pending).length,5);
});

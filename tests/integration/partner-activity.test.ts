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
import {ActivitySourceUnavailable,PartnerActivity} from '../../apps/host/src/modules/partner-activity/service.ts';

test('legacy second-only star actions wait out the full uncertainty and preserve historical policy',async t=>{
  const root=tempRoot('activity-legacy-clock-');const db=openDatabase(root);migrate(db,sha256Hex);
  t.after(()=>{db.close();fs.rmSync(root,{recursive:true,force:true});});
  db.prepare('UPDATE partner_activity_start SET started_at=?').run('2001-01-01T00:00:00.250Z');
  const action=(key:string,at:string)=>({key:'star:'+key,revision:'created',label:key,href:'/',open:null,
    at,checksBeforeDelivery:true,legacySecondPrecision:true});
  const before=action('ambiguous','2001-01-01T00:00:00Z'),after=action('after','2001-01-01T00:00:01Z');
  const store=new PartnerActivity(db,[{name:'stars',namespaces:['star'],async list(){return [before,after]}}]);
  t.mock.timers.enable({apis:['Date'],now:Date.parse(after.at)+300000});
  const early=(await store.read('jiaming')).rows;
  assert.equal(early.some(r=>r.key===after.key),false);
  assert.equal(early.find(r=>r.key===before.key)?.hintPending,false);
  t.mock.timers.setTime(Date.parse(after.at)+301000);
  assert.equal((await store.read('jiaming')).rows.find(r=>r.key===after.key)?.hintPending,true);
  assert.equal(db.prepare('SELECT notice_policy FROM partner_activity_delivery WHERE viewer=? AND item_key=?').get('jiaming',before.key)?.notice_policy,'historical');
});

test('star pending reminders reconcile by source order even when an older page arrives late',async t=>{
  const root=tempRoot('activity-source-order-'); const db=openDatabase(root); migrate(db,sha256Hex);
  t.after(()=>{db.close();fs.rmSync(root,{recursive:true,force:true});});
  db.prepare('UPDATE partner_activity_start SET started_at=?').run('2000-01-01');
  const at='2001-01-01T00:00:00Z';
  const action=(key:string,sourceOrder:number,remindAgain:boolean)=>({key:'star:'+key,revision:'created',label:key,href:'/',open:null,
    at,checksBeforeDelivery:true,group:'star-source:one',sourceOrder,remindAgain});
  const first=action('z-first',1,false), again=action('a-again',2,true), later=action('b-later',3,true);
  let source=[again];
  const store=new PartnerActivity(db,[{name:'stars',namespaces:['star'],async list(){return source}}]);
  const fresh=(await store.read('jiaming')).rows[0]!;
  assert.equal(fresh.key,again.key);
  source=[first]; // old pages do not recreate an already coalesced pending action
  assert.equal((await store.read('jiaming')).rows.length,0);
  source=[first,again];
  assert.deepEqual((await store.read('jiaming')).rows.map(r=>r.receipt),[fresh.receipt]);
  store.confirmHints('jiaming',[fresh.receipt]);
  const opened=await store.open('jiaming',fresh.receipt);
  assert.ok(opened); store.confirmOpen('jiaming',fresh.receipt,opened.detailReceipt);
  source=[later,first,again];
  const final=(await store.read('jiaming')).rows;
  assert.equal(final.find(r=>r.key===again.key)?.receipt,fresh.receipt);
  assert.equal(final.find(r=>r.key===again.key)?.pending,false);
  assert.deepEqual(final.filter(r=>r.hintPending).map(r=>r.key),[later.key]);
});

test('双方原保存入口遵循五分钟等待，普通修订保留提醒回执，网页与模型分别确认',async t => {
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
  assert.equal((await web(feed)).pending_count,0);
  t.mock.timers.enable({apis:['Date'],now:Date.now()+301_000});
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
  assert.equal(updated.items[0].receipt,list.items[0].receipt);
  assert.equal(updated.hints.length,0);
  const finished=await web(feed);
  assert.equal(finished.hints.length,0);
  assert.equal(finished.pending_count,1, '提示送达仍待打开');
  assert.equal(finished.items.length,1);
  const opened = await web(feed+'/open','POST',{receipt:finished.items[0].receipt});
  assert.match(opened.href,/post=/);
  assert.equal((await web(feed)).pending_count,1);
  await web(feed+'/opened','POST',{receipt:opened.receipt,detail_receipt:opened.detail_receipt});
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
  db.prepare('UPDATE partner_activity_start SET started_at=?').run('2000-12-01T03:00:00Z');
  const seed=db.prepare('INSERT INTO partner_activity_delivery(viewer,item_key,revision,receipt,delivered) VALUES(?,?,?,?,?)');
  seed.run('jiaming','diary:scanned','1','baseline-receipt',1);
  seed.run('jiaming','diary:seen','3','seen-receipt',1);
  seed.run('jiaming','diary:pending','1','pending-receipt',0);
  seed.run('jiaming','diary:early-edit','2','early-edit-receipt',0);
  seed.run('jiaming','diary:late-edit','3','late-edit-receipt',0);
  seed.run('jiaming','diary:shown-before-edit','2','edited-receipt',0);
  db.exec("INSERT INTO conversations(id,created_at) VALUES('primary','2000-12-01T03:00:00Z')");
  db.exec("INSERT INTO windows(id,conversation_id,status,created_at,updated_at) VALUES('w','primary','ACTIVE','2000-12-01T03:00:00Z','2000-12-01T03:00:00Z')");
  const shownCreation={动态:'乔乔写了一篇日记',打开:{name:'diary_read',arguments:{action:'get',memory_id:'shown-before-edit'}}};
  const hint='[新动态] 宿主送达的动态线索：'+JSON.stringify([shownCreation])+'。你可以现在打开，也可以继续聊天。以后可用 partner_activity_list 查看。按需工具用 tool_define 按名启用。';
  const packet={messages:[{role:'user',content:[{type:'text',text:hint}]},{role:'user',content:'正常聊天'}]};
  db.prepare(`INSERT INTO provider_requests(id,window_id,purpose,payload_json,seen_manifest_json,context_fingerprint_json,created_at,sent_at)
    VALUES('pr','w','chat',?,'[]','{"round_no":0}','2000-12-01T04:00:00Z','2000-12-01T04:00:00Z')`).run(JSON.stringify(packet));
  migrate(db,sha256Hex);
  const keys=['scanned','shown-before-edit','seen','pending','historic','early-edit','late-edit','new-1','new-2','new-3','new-4','new-5'];
  const store=new PartnerActivity(db,[{name:'diary',namespaces:['diary'],async list() {
    return keys.map(key=>({key:'diary:'+key,revision:'created',label:key,href:'/',
      at:['scanned','historic','early-edit'].includes(key)?'2000-11-30T00:00:00Z':'2000-12-01T04:00:00Z',
      open:{name:'diary_read',arguments:{action:'get',memory_id:key}}}));
  }}]);
  const first=await store.read('jiaming');
  assert.deepEqual({...db.prepare("SELECT notice_policy,delivered,opened FROM partner_activity_delivery WHERE receipt='baseline-receipt'").get()},
    {notice_policy:'historical',delivered:0,opened:0});
  assert.equal(first.rows.find(row=>row.key==='diary:seen')?.receipt,'seen-receipt');
  assert.equal(first.rows.find(row=>row.key==='diary:seen')?.pending,false);
  assert.equal(first.rows.find(row=>row.key==='diary:pending')?.receipt,'pending-receipt');
  assert.equal(first.rows.find(row=>row.key==='diary:historic')?.hintPending,false);
  assert.equal(first.rows.find(row=>row.key==='diary:shown-before-edit')?.pending,false);
  assert.equal(first.rows.find(row=>row.key==='diary:early-edit')?.pending,false);
  const late=first.rows.find(row=>row.key==='diary:late-edit')!;
  assert.equal(late.receipt,'late-edit-receipt');assert.ok(late.pending && !late.hintPending);
  const shown=await store.forModel();
  assert.equal(shown.receipts.length,4);
  store.confirmHints('jiaming',shown.receipts);
  assert.equal((await store.forModel()).receipts.length,2);
  assert.equal((await store.read('jiaming')).rows.filter(row=>row.pending).length,7);
  assert.equal(await store.open('qiaosheng','pending-receipt'),null);
  const opened = await store.open('jiaming','pending-receipt');
  assert.ok(opened?.pending);
  assert.equal(store.confirmOpen('qiaosheng','pending-receipt',opened.detailReceipt),false);
  assert.ok(store.confirmOpen('jiaming','pending-receipt',opened.detailReceipt));
  assert.equal((await store.read('jiaming')).rows.filter(row=>row.pending).length,6);
});

test('已安装 v98 的库保留其新建回执，只对无法还原旧修订的遗留回执静默', async t => {
  const root=tempRoot('activity-installed-v98-');
  const db=openDatabase(root);
  t.after(()=>{db.close();fs.rmSync(root,{recursive:true,force:true});});
  migrate(db,sha256Hex,98);
  db.prepare('UPDATE partner_activity_start SET started_at=?').run('2000-01-01T00:00:00Z');
  db.prepare('UPDATE schema_migrations SET applied_at=? WHERE version=98').run('2000-01-03T00:00:00Z');
  const insert=db.prepare("INSERT INTO partner_activity_delivery(viewer,item_key,revision,receipt,delivered,opened) VALUES('jiaming',?,'created',?,0,0)");
  const keys=['legacy','fresh'];
  for (const [index,key] of keys.entries()) {
    const issued=Date.parse(index===0?'2000-01-02T00:00:00Z':'2000-01-04T00:00:00Z');
    insert.run('diary:'+key,'activity_'+issued.toString(36)+'a'.repeat(16));
  }
  migrate(db,sha256Hex);
  const feed=new PartnerActivity(db,[{name:'日记',namespaces:['diary'],async list() {
    return keys.map(key=>({key:'diary:'+key,revision:'created',at:'2000-01-02T00:00:00Z',label:key,href:'/',open:{name:'diary_read',arguments:{}}}));
  }}]);
  const {rows}=await feed.read('jiaming');
  assert.deepEqual(rows.map(r=>[r.key,r.pending,r.hintPending]).sort(),[['diary:fresh',true,true],['diary:legacy',true,false]]);
  assert.equal(db.prepare('SELECT SUM(delivered+opened) n FROM partner_activity_delivery').get()?.n,0);
});

test('已安装 v99 的历史完成位只保留可证实的显示，旧页面确认可跨升级抵达', async t => {
  const root=tempRoot('activity-v100-');
  const db=openDatabase(root);
  t.after(()=>{db.close();fs.rmSync(root,{recursive:true,force:true});});
  migrate(db,sha256Hex,99);
  db.prepare("UPDATE partner_activity_start SET started_at='2001-01-01T00:00:00Z'").run();
  const keys=['silent','shown','restored'];
  const insert=db.prepare(`INSERT INTO partner_activity_delivery(viewer,item_key,revision,receipt,delivered,opened,detail_receipt)
    VALUES('jiaming',?,'created',?,1,1,?)`);
  for(const key of keys) insert.run('diary:'+key,key,key+'-detail');
  db.exec("INSERT INTO conversations(id,created_at) VALUES('primary','2001-01-01'); INSERT INTO windows(id,conversation_id,status,created_at,updated_at) VALUES('w','primary','ACTIVE','2001-01-01','2001-01-01')");
  const packet={messages:[{role:'assistant',tool_calls:[{id:'call',function:{name:'partner_activity_list',arguments:'{\"receipt\":\"shown\"}'}}]},
    {role:'tool',tool_call_id:'call',content:JSON.stringify({label:'日记',detail_receipt:'shown-detail',related_content:{name:'diary_read',arguments:{action:'get',memory_id:'shown'}}})}]};
  db.prepare(`INSERT INTO provider_requests(id,window_id,purpose,payload_json,seen_manifest_json,created_at,sent_at)
    VALUES('pr','w','chat',?,'[]','2001-01-02','2001-01-02')`).run(JSON.stringify(packet));
  migrate(db,sha256Hex);
  const store=new PartnerActivity(db,[{name:'日记',namespaces:['diary'],async list(){
    return keys.map(key=>({key:'diary:'+key,revision:'created',at:'2000-01-01',label:key,href:'/',open:{name:'diary_read',arguments:{}}}));
  }}]);
  assert.ok(store.confirmOpen('jiaming','restored','restored-detail'));
  await store.read('jiaming'); migrate(db,sha256Hex);
  const values=db.prepare('SELECT receipt,notice_policy,delivered,opened FROM partner_activity_delivery ORDER BY receipt').all();
  assert.deepEqual(values.map(r=>[r.receipt,r.notice_policy,r.delivered,r.opened]),[
    ['restored','historical',0,1],['shown','historical',0,1],['silent','historical',0,0],
  ]);
});

test('已签发的提醒归来源解析，来源暂时失败不等于记录消失', async t => {
  const root=tempRoot('activity-source-');
  const db=openDatabase(root); t.after(()=>{db.close();fs.rmSync(root,{recursive:true,force:true});});
  migrate(db,sha256Hex);
  let online=true;
  const store=new PartnerActivity(db,[{name:'日记',namespaces:['diary'],async list(){
    if (!online) throw Error('TEMPORARY');
    return [{key:'diary:d',revision:'created',at:null,label:'日记',href:'/',open:{name:'diary_read',arguments:{}}}];
  }}]);
  const item=(await store.read('qiaosheng')).rows[0]!;
  online=false;
  await assert.rejects(store.open('qiaosheng',item.receipt),ActivitySourceUnavailable);
  assert.equal(await store.open('jiaming',item.receipt),null);
  online=true;
  assert.equal((await store.open('qiaosheng',item.receipt))?.receipt,item.receipt);
});

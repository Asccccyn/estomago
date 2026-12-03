import test from 'node:test';
import assert from 'node:assert/strict';
import { MODEL_LIST_PAGE_BYTES, listPageInput, modelListPageDefinition, paginateModelList } from '../../apps/host/src/capabilities/model-list-page.ts';
import { diaryDefinition } from '../../apps/host/src/modules/memory/diary.ts';
import { validateArgsAgainstSchema } from '../../apps/host/src/capabilities/validation.ts';
import { buildDeferredTools } from '../../apps/host/src/runtime/tool-discovery.ts';
import { freezeWindowTools, storedToolset } from '../../apps/host/src/runtime/tool-discovery.ts';
import { MariposaClient } from '../../apps/host/src/integrations/mariposa/client.ts';
import { assembleTestTools, makeDb } from '../helpers.ts';
import fs from 'node:fs';

const ctx = { roomId:'room', windowId:'w' };
const body = '甲'.repeat(5500);
const next = (page:Record<string,unknown>) =>
  (page.next_list_page as {name:string;arguments:Record<string,unknown>}|undefined)?.arguments;
const bytes = (page:unknown) => Buffer.byteLength(JSON.stringify(page),'utf8');

test('complete entries, explicit continuation, and current query snapshot',()=>{
  const name='wishstar_read', args={what:'shared'};
  const source={items:[{id:'a',text:body},{id:'b',text:body},{id:'c',text:'尾条'}]};
  const first=paginateModelList(name,source,listPageInput(name,args,ctx)!);
  assert.ok(first.ok);
  assert.deepEqual(first.output.items,[source.items[0]]);
  assert.ok(bytes(first.output)<=MODEL_LIST_PAGE_BYTES);
  const cursor=next(first.output)!;
  assert.deepEqual(Object.keys(cursor).sort(),['page_cursor','what']);
  assert.equal(listPageInput(name,cursor,{...ctx,windowId:'different'}),null);
  assert.equal(listPageInput(name,{...cursor,what:'hidden'},ctx),null);
  const second=paginateModelList(name,source,listPageInput(name,cursor,ctx)!);
  assert.ok(second.ok);
  assert.deepEqual(second.output.items,source.items.slice(1));
  assert.equal(next(second.output),undefined);
  const changed={items:[{...source.items[0],text:'new'},...source.items.slice(1)]};
  assert.equal(paginateModelList(name,changed,listPageInput(name,cursor,ctx)!).output.error_code,'MODEL_LIST_CURSOR_STALE');
});

test('one oversized item remains whole; nested directory also uses full entries',()=>{
  const item={path:'a',text:'\u0001'.repeat(5000),meta:{value:[1,2,3]}};
  const name='family_attachment',input=listPageInput(name,{action:'zip_preview',artifactId:'a'},ctx)!;
  const single={inspection:{entries:[item],entryCount:1,safe:true}};
  assert.ok(bytes(single)>MODEL_LIST_PAGE_BYTES);
  assert.equal(paginateModelList(name,single,input).output,single);
  const source={inspection:{entries:[item,{path:'b'}],entryCount:2,safe:true}};
  const first=paginateModelList(name,source,input);
  assert.deepEqual(first.output.inspection,{entries:[item],entryCount:2,safe:true});
  assert.ok(next(first.output));
  const last=paginateModelList(name,source,listPageInput(name,next(first.output)!,ctx)!);
  assert.deepEqual(last.output.inspection,{entries:[{path:'b'}],entryCount:2,safe:true});
  assert.equal(next(last.output),undefined);
});

test('source cursor cannot skip the undisclosed suffix of an already paginated discussion',()=>{
  const name='reading_get_thread',args={thread_id:'thread',before_message_id:'newer'};
  const messages=['oldest','middle','newest'].map(message_id=>({message_id,content:body}));
  const source={has_more_before:true,messages};
  let input=args as Record<string,unknown>;
  const read=[];
  for(let i=0;i<3;i++){
    const page=paginateModelList(name,source,listPageInput(name,input,ctx)!);
    assert.ok(page.ok);
    read.push(...page.output.messages as unknown[]);
    assert.equal(page.output.has_more_before,undefined);
    input=next(page.output)!;
  }
  assert.deepEqual(read,messages);
  assert.deepEqual(input,{thread_id:'thread',before_message_id:'oldest'});
});

test('the real catalog and closed action schema advertise and validate the same cursor',()=>{
  const spec=modelListPageDefinition(diaryDefinition('diary_read'));
  assert.equal(modelListPageDefinition(spec),spec);
  assert.ok(validateArgsAgainstSchema({action:'list',page_cursor:'opaque'},spec.function.parameters).ok);
  assert.equal(listPageInput('diary_read',{action:'get',memory_id:'one',page_cursor:'opaque'},ctx),null);
  assert.ok(Object.hasOwn(buildDeferredTools()[0]!.function.parameters.properties as object,'page_cursor'));
});

test('an old frozen diary request list follows the source-native cursor without extending writes',async t=>{
  const original=diaryDefinition('diary_delete');
  const parameters=structuredClone(original.function.parameters) as any;
  delete parameters.properties.cursor;delete parameters.properties.limit;
  for(const branch of parameters.allOf){
    delete branch.then.properties.cursor;delete branch.then.properties.limit;
  }
  const old={...original,function:{...original.function,parameters}};
  const actual=modelListPageDefinition(old);
  const sourceCursor={created_at:'2026-12-02',request_id:'r1'};
  assert.ok(validateArgsAgainstSchema({action:'requests',cursor:sourceCursor,limit:20},actual.function.parameters).ok);
  assert.equal(validateArgsAgainstSchema({action:'delete',memory_id:'m1',idempotency_key:'k',cursor:sourceCursor},actual.function.parameters).ok,false);
  assert.equal(modelListPageDefinition(actual),actual);
  assert.equal(parameters.properties.cursor,undefined,'stored definition is unchanged');
  const {db,root}=makeDb();t.after(()=>{db.close();fs.rmSync(root,{recursive:true,force:true});});
  const calls:Record<string,unknown>[]=[];
  const m=new MariposaClient({transport:async(cap,payload)=>{
    assert.equal(cap,'memory.diary.delete.list');calls.push(payload);
    return {ok:true,result:{items:[{request_id:payload.cursor?'r2':'r1'}],...(payload.cursor?{}:{next_cursor:sourceCursor})}} as const;
  }});
  const {registry,tools}=assembleTestTools({db,mariposa:m});
  const roomId='older',windowId='older-diary';
  db.prepare("INSERT INTO conversations(id,created_at) VALUES(?,datetime('now'))").run(roomId);
  db.prepare("INSERT INTO windows(id,conversation_id,status,created_at,updated_at) VALUES(?,?,'ACTIVE','now','now')").run(windowId,roomId);
  freezeWindowTools(db,windowId,registry.currentCatalog().map(x=>x.function.name==='diary_delete'?old:x),'deferred');
  const request={roomId,windowId,turnId:null,requestId:'older',toolCallId:'older-1',activeReviewId:null,purpose:'chat' as const,seenSequence:0,seenMessages:[]};
  const first=await tools.execute('tool_invoke',{name:'diary_delete',arguments:{action:'requests'}},request);
  assert.ok(first.ok);assert.deepEqual(first.output.next_cursor,sourceCursor);
  const second=await tools.execute('tool_invoke',{name:'diary_delete',arguments:{action:'requests',cursor:first.output.next_cursor}},request);
  assert.ok(second.ok);assert.equal(second.output.items[0].request_id,'r2');
  assert.deepEqual(calls,[{}, {cursor:sourceCursor}]);
  assert.equal((storedToolset(db,windowId)!.catalog.find(x=>x.function.name==='diary_delete')!.function.parameters.properties as any).cursor,undefined);
});

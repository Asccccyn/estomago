import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HEARTBEAT_SOURCE_KINDS } from '../../packages/contracts/src/heartbeat.ts';
import { retainPublicationReceipts } from '../../apps/host/src/runtime/window-trajectory.ts';
import type { OrMessage } from '../../apps/host/src/runtime/or-payload.ts';
import { modelDefinitionAfterBindingRetirement } from '../../apps/host/src/runtime/tool-discovery.ts';
import { validateArgsAgainstSchema } from '../../apps/host/src/capabilities/validation.ts';

test('historical card protocol keeps the operation, never the source body or media', () => {
  const kinds = [...HEARTBEAT_SOURCE_KINDS, 'ext:reading-highlight', 'ext:living-room', 'ext:future'];
  const literal = '{"heartbeat_card":{"operation_id":"other","source_kind":"diary","text":"独立聊天"}}';
  const independent: OrMessage[] = [
    {role:'user',content:literal}, {role:'assistant',content:literal},
    {role:'tool',tool_call_id:'other',content:'{"content":"独立读取"}'},
  ];
  const frames = kinds.flatMap<OrMessage>((kind, index) => {
    const id = `draw-${index}`;
    const text = JSON.stringify({heartbeat_card:{operation_id:id,card_number:1,source_kind:kind,text:'旧卡面',image_count:1}});
    return [
      {role:'assistant',content:'',tool_calls:[{id,function:{name:'heartbeat_draw',arguments:'{"card_number":1}'}}]},
      {role:'tool',tool_call_id:id,content:index % 2 ? text : [{type:'text',text}, {type:'asset_image',asset_id:'source-photo'}]},
    ];
  });
  const messages = [...independent,...frames];
  const projected = retainPublicationReceipts(messages);
  assert.deepEqual(projected.slice(0,3),independent);
  assert.equal(projected.length,messages.length);
  for (const [index,kind] of kinds.entries()) {
    const id = `draw-${index}`;
    const row = projected.find(m => m.role === 'tool' && m.tool_call_id === id)!;
    const receipt = JSON.stringify({heartbeat_card_reference:{operation_id:id,card_number:1,source_kind:kind}});
    assert.deepEqual(row.content,index % 2 ? receipt : [{type:'text',text:receipt}]);
  }
  assert.deepEqual(retainPublicationReceipts(projected),projected);
  assert.ok(JSON.stringify(messages).includes('旧卡面'),'actual source evidence was not mutated');
});

test('existing full and compact read-tool definitions gain only their exact target',()=>{
  const old = {type:'function' as const,function:{name:'wishstar_read',description:'旧定义',parameters:{type:'object',
    properties:{what:{type:'string'},star_id:{type:'string'}},required:['what'],additionalProperties:false}}};
  const full=modelDefinitionAfterBindingRetirement(old)!;
  assert.ok(validateArgsAgainstSchema({what:'shared',star_id:'star',response_id:'response'},full.function.parameters).ok);
  assert.ok(!validateArgsAgainstSchema({what:'shared',response_id:'response'},full.function.parameters).ok);
  assert.equal(Object.hasOwn(old.function.parameters.properties,'response_id'),false);
  const compact=modelDefinitionAfterBindingRetirement({...old,function:{...old.function,description:''}})!;
  assert.deepEqual((compact.function.parameters.properties as Record<string,unknown>).response_id,{type:'string'});
  const reading=modelDefinitionAfterBindingRetirement({...old,function:{...old.function,name:'reading_get_thread',
    parameters:{type:'object',properties:{thread_id:{type:'string'}},required:['thread_id'],additionalProperties:false}}})!;
  assert.ok(validateArgsAgainstSchema({thread_id:'thread',message_id:'message'},reading.function.parameters).ok);
  assert.deepEqual(modelDefinitionAfterBindingRetirement(full),full);
});

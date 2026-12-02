import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EstomagoClient } from '../../apps/web/react/src/chat-client.ts'
const dto=(id:string,text:string,revision=1)=>({id,sequence:1,speaker:'owner',turn_id:'turn-fixture',current_revision:revision,mutation_status:{can_edit:true,can_withdraw:true,reason:null},revision:{revision,content:text,content_hash:'fixture-hash-'+revision,occurred_at:'2026-10-13T12:00:00Z',attachments:[]}})
test('tool activity merges start/result and restores concrete names and errors after refresh',async()=>{
  const event={kind:'turn.tool',turn_id:'turn-fixture',attempt_id:'a1',request_id:'r1',tool_call_id:'call-1',tool:'tool_invoke',effective_tool:'memory_recall',label:'检索记忆'}
  const h=await setup(url=>url.includes('/messages?')?Response.json({messages:[dto('m-tool','synthetic')]}):url.endsWith('/reasoning')?Response.json({blocks:[],tools:[{...event,sequence:2,phase:'result',ok:false,error_code:'TOOL_ARG_TYPE'}]}):undefined)
  try{
    h.client.handleEvent({...event,sequence:1,phase:'start'})
    h.client.handleEvent({...event,sequence:2,phase:'result',ok:false,error_code:'TOOL_ARG_TYPE'})
    let steps=h.client.snapshot.messages.find(m=>m.id==='m-tool')!.steps!
    assert.equal(steps.length,1);assert.match(steps[0].text,/检索记忆 · memory_recall · 失败：参数格式错误/)
    await h.client.loadTurnDetails('turn-fixture')
    steps=h.client.snapshot.messages.find(m=>m.id==='m-tool')!.steps!
    assert.equal(steps.length,1);assert.equal(steps[0].state,'failed')
    h.client.handleEvent({...event,sequence:3,tool_call_id:'call-2',phase:'start'})
    h.client.handleEvent({...event,sequence:4,tool_call_id:'call-2',phase:'result',ok:true})
    steps=h.client.snapshot.messages.find(m=>m.id==='m-tool')!.steps!
    assert.equal(steps.length,2);assert.equal(steps[1].state,'completed')
  }finally{h.client.stop()}
})
test('推理默认是未选择状态，取消选择清除覆盖值，不添加第五档',async()=>{
  let effort:string|null=null
  const h=await setup((url,init)=>{
    if(!url.endsWith('/runtime-settings'))return
    if(init?.method==='PUT'){
      const next=JSON.parse(String(init.body)).reasoning_effort
      effort=next==='default'?null:next
    }
    return Response.json({driver:'openrouter',or_model:{effective:'fixture'},effort_options:['default','low','medium','high','max'],reasoning_effort:{override:effort,effective:effort??'default'}})
  })
  try{
    assert.deepEqual(h.client.snapshot.efforts,['low','medium','high','max'])
    assert.equal(h.client.snapshot.effort,-1)
    await h.client.setEffort(1)
    assert.equal(effort,'medium')
    assert.equal(h.client.snapshot.effort,1)
    await h.client.setEffort(-1)
    assert.equal(effort,null)
    assert.equal(h.client.snapshot.effort,-1)
  }finally{h.client.stop()}
})
async function setup(handler:(url:string,init?:RequestInit)=>Promise<Response>|Response|undefined=()=>undefined){
  const calls:Array<{url:string;init?:RequestInit}>=[]
  const client=new EstomagoClient({fetch:async(u,init)=>{
    const url=String(u);calls.push({url,init});const response=handler(url,init);if(response)return await response
    if(url.includes('/messages?'))return Response.json({messages:[]})
    if(url.endsWith('/runtime-settings'))return Response.json({driver:'openrouter',or_model:{effective:'fixture'},model_options:['fixture'],effort_options:['high'],reasoning_effort:{effective:'high'}})
    if(url.endsWith('/context-records'))return Response.json({context:{hardCapacity:null}})
    return Response.json({})
  },eventSource:()=>({close(){},onmessage:null,onerror:null}) as any,redirect:()=>{}})
  await client.start();return {client,calls}
}
test('IME合成期不发送；多行、前后空白原样作为一条消息保存',async()=>{
  let sent:any
  const h=await setup((url,init)=>url.endsWith('/messages')&&init?.method==='POST'?(sent=JSON.parse(String(init.body)),Response.json({message:dto('m1',sent.content)})):undefined)
  try{h.client.setDraft('  第一行\r\n第二行\n ');h.client.setComposing(true);await h.client.send();assert.equal(sent,undefined)
    h.client.setComposing(false);await h.client.send();assert.equal(sent.content,'  第一行\n第二行\n ');assert.equal(h.client.snapshot.draft,'')
  }finally{h.client.stop()}
})
test('晚到回执不清空新草稿；发送过程中不重复提交',async()=>{
  let resolve!:(r:Response)=>void
  const h=await setup((url,init)=>url.endsWith('/messages')&&init?.method==='POST'?new Promise(r=>resolve=r):undefined)
  try{h.client.setDraft('原草稿');const pending=h.client.send();await h.client.send();h.client.setDraft('新草稿')
    assert.equal(h.calls.filter(c=>c.url.endsWith('/messages')&&c.init?.method==='POST').length,1)
    resolve(Response.json({message:dto('m1','原草稿')}));await pending;assert.equal(h.client.snapshot.draft,'新草稿')
  }finally{h.client.stop()}
})
test('附件消息回执丢失时保留原发送键和附件，新草稿留在输入框',async()=>{
  let uploads=0,posts=0;const bodies:any[]=[]
  const h=await setup((url,init)=>{
    if(url.startsWith('/api/v1/assets?'))return Response.json({asset_id:'asset-'+(++uploads)})
    if(url.endsWith('/messages')&&init?.method==='POST'){bodies.push({body:JSON.parse(String(init.body)),key:(init.headers as any)['Idempotency-Key']});return ++posts===1?Promise.reject(new Error('lost response')):Response.json({message:dto('m1','')})}
  })
  try{await h.client.queue(new Blob(['a']),'a.png');assert.equal(h.client.canSend,true);await h.client.send()
    const original=h.client.snapshot.attachments[0]!
    assert.equal(h.client.isAttachmentLocked(original.id),true)
    h.client.removeAttachment(original.id)
    assert.equal(h.calls.some(c=>c.init?.method==='DELETE'),false)
    await h.client.queue(new Blob(['b']),'b.png');h.client.setDraft('给下一条消息')
    await h.client.send();assert.deepEqual(bodies[0],bodies[1]);assert.equal(bodies[1].body.kind,undefined)
    assert.equal(h.client.snapshot.draft,'给下一条消息')
    assert.equal(h.client.snapshot.attachments.length,1);assert.equal(h.client.snapshot.attachments[0].assetId,'asset-2')
  }finally{h.client.stop()}
})
for (const [code,status] of [['asset_master_commit_failed',503],['too_many_attachments',422]] as const) {
test(`发送中的附件受保护，明确未发出后可重选；仅载荷改变才使用新发送键（${code}）`,async()=>{
  let uploads=0
  let finishFirst!:(r:Response)=>void
  const sends:Array<{ key:string|null; body:Record<string,unknown> }>=[]
  const rejected=()=>Response.json({error:{code,message:'本次未发出。'}},{status})
  const h=await setup((url,init)=>{
    if(url.startsWith('/api/v1/assets?'))return Response.json({asset_id:'asset-'+(++uploads)})
    if(url.endsWith('/messages')&&init?.method==='POST'){
      sends.push({ key:new Headers(init.headers).get('idempotency-key'),body:JSON.parse(String(init.body)) })
      if(sends.length===1)return new Promise(resolve=>{finishFirst=resolve})
      return sends.length===2?rejected():Response.json({message:dto('m1','')})
    }
  })
  try{
    await h.client.queue(new Blob(['a']),'a.png')
    await h.client.queue(new Blob(['b']),'b.png')
    const [first,second]=h.client.snapshot.attachments
    const inFlight=h.client.send()
    assert.equal(h.client.isAttachmentLocked(first!.id),true)
    assert.equal(h.client.isAttachmentLocked(second!.id),true)
    h.client.removeAttachment(second!.id)
    assert.equal(h.calls.some(c=>c.init?.method==='DELETE'),false)
    finishFirst(rejected());await inFlight
    assert.equal(h.client.isAttachmentLocked(second!.id),false)

    await h.client.send()
    assert.deepEqual(sends[0],sends[1])
    h.client.removeAttachment(second!.id)
    assert.ok(h.calls.some(c=>c.url==='/api/v1/assets/asset-2?staged=1'&&c.init?.method==='DELETE'))
    await h.client.queue(new Blob(['b']),'b.png')
    await h.client.send()
    assert.notEqual(sends[1]!.key,sends[2]!.key)
    assert.equal(sends[2]!.body.client_message_id,sends[2]!.key)
    assert.deepEqual(sends[2]!.body.attachments,[
      {asset_id:'asset-1',presentation:'image'},
      {asset_id:'asset-3',presentation:'image'},
    ])
  }finally{h.client.stop()}
})
}
test('选图的上传回执丢失时按同一资产键重试，直到点击发送才提交消息',async()=>{
  const uploadKeys:Array<string|null>=[]
  const file=new Blob(['selected bytes'])
  const h=await setup((url,init)=>{
    if(url==='/api/v1/assets?purpose=chat_image&staged=1'){
      assert.equal(init?.body,file)
      uploadKeys.push(new Headers(init?.headers).get('idempotency-key'))
      return uploadKeys.length===1?Promise.reject(new Error('lost upload response')):Response.json({asset_id:'confirmed-asset'})
    }
    if(url.endsWith('/messages')&&init?.method==='POST')return Response.json({message:dto('m1','')})
  })
  try{
    await h.client.queue(file,'a.png')
    const attachment=h.client.snapshot.attachments[0]!
    assert.equal(attachment.status,'failed')
    await h.client.retryAttachment(attachment.id)
    assert.ok(uploadKeys[0])
    assert.deepEqual(uploadKeys,[uploadKeys[0],uploadKeys[0]])
    assert.equal(attachment.assetId,'confirmed-asset')
    assert.equal(h.calls.some(c=>c.url.endsWith('/messages')&&c.init?.method==='POST'),false)
    await h.client.send()
    const sent=h.calls.find(c=>c.url.endsWith('/messages')&&c.init?.method==='POST')!
    assert.deepEqual(JSON.parse(String(sent.init?.body)).attachments,[{asset_id:'confirmed-asset',presentation:'image'}])
  }finally{h.client.stop()}
})
test('语音必须完成可信转写才可发送，正文请求不携带客户端派生文字',async()=>{
  let resolve!:(r:Response)=>void;let body:any
  let reached!:()=>void;const transcribing=new Promise<void>(r=>reached=r)
  const h=await setup((url,init)=>{
    if(url.startsWith('/api/v1/assets?'))return Response.json({asset_id:'voice-fixture'})
    if(url.endsWith('/transcribe'))return new Promise(r=>{resolve=r;reached()})
    if(url.endsWith('/messages')&&init?.method==='POST'){body=JSON.parse(String(init.body));return Response.json({message:dto('mvoice','')})}
  })
  try{const upload=h.client.queue(new Blob(['voice']),'语音','voice');await transcribing
    assert.equal(h.client.canSend,false);resolve(Response.json({state:'ready',derived_text:'服务端转写'}));await upload;assert.equal(h.client.canSend,true)
    await h.client.send();assert.deepEqual(body.attachments,[{asset_id:'voice-fixture',presentation:'voice'}]);assert.equal(body.derived_text,undefined)
  }finally{h.client.stop()}
})
const settled=()=>new Promise<void>(r=>setImmediate(r))
test('移除附件以服务端确认为准：确认之前标签留在输入框且不发送，确认之后才消失',async()=>{
  let uploads=0,finish!:(r:Response)=>void
  const h=await setup((url,init)=>{
    if(url.startsWith('/api/v1/assets?'))return Response.json({asset_id:'asset-'+(++uploads)})
    if(url==='/api/v1/assets/asset-1?staged=1'&&init?.method==='DELETE')return new Promise(r=>{finish=r})
  })
  try{
    await h.client.queue(new Blob(['a']),'a.png');assert.equal(h.client.canSend,true)
    h.client.removeAttachment(h.client.snapshot.attachments[0]!.id)
    assert.equal(h.client.snapshot.attachments[0]!.removal,'pending','服务器确认之前标签还在')
    assert.equal(h.client.canSend,false,'移除中的附件不发送')
    h.client.removeAttachment(h.client.snapshot.attachments[0]!.id)
    assert.equal(h.calls.filter(c=>c.init?.method==='DELETE').length,1,'确认之前不重复发 DELETE')
    finish(Response.json({asset_id:'asset-1',state:'discarded'}));await settled()
    assert.equal(h.client.snapshot.attachments.length,0,'服务器确认之后才消失')
  }finally{h.client.stop()}
})
test('移除请求未被服务器接收时保留可重试状态，不随消息发出；重试被接收后才消失',async()=>{
  let uploads=0,deletes=0;const bodies:any[]=[]
  const h=await setup((url,init)=>{
    if(url.startsWith('/api/v1/assets?'))return Response.json({asset_id:'asset-'+(++uploads)})
    if(url.endsWith('?staged=1')&&init?.method==='DELETE')return ++deletes===1?Promise.reject(new Error('lost')):Response.json({state:'discarded'})
    if(url.endsWith('/messages')&&init?.method==='POST'){bodies.push(JSON.parse(String(init.body)));return Response.json({message:dto('m1','')})}
  })
  try{
    await h.client.queue(new Blob(['a']),'a.png')
    h.client.removeAttachment(h.client.snapshot.attachments[0]!.id);await settled()
    assert.equal(h.client.snapshot.attachments[0]!.removal,'unconfirmed','请求没被接收：标签留着，可重试')
    assert.match(h.client.snapshot.notice,/还没有从服务器移除/)
    h.client.setDraft('正文');await h.client.send()
    assert.equal(bodies[0].attachments,undefined,'移除未确认的附件不随消息发出')
    assert.equal(h.client.snapshot.attachments.length,1,'发送之后标签仍在，等待重试移除')
    h.client.removeAttachment(h.client.snapshot.attachments[0]!.id);await settled()
    assert.equal(deletes,2);assert.equal(h.client.snapshot.attachments.length,0,'重试被接收后才消失')
  }finally{h.client.stop()}
})
for(const [status,code] of [[404,null],[409,'asset_not_staged']] as const){
test(`服务器答复附件已不在或已离开暂存（${status}）时视为已移除`,async()=>{
  let uploads=0
  const h=await setup((url,init)=>url.endsWith('?staged=1')&&init?.method==='DELETE'
    ?Response.json(code?{error:{code,message:'已离开暂存'}}:{error:{code:'asset_not_found',message:'资产不存在'}},{status})
    :url.startsWith('/api/v1/assets?')?Response.json({asset_id:'asset-'+(++uploads)}):undefined)
  try{
    await h.client.queue(new Blob(['a']),'a.png')
    h.client.removeAttachment(h.client.snapshot.attachments[0]!.id);await settled()
    assert.equal(h.client.snapshot.attachments.length,0)
    assert.equal(h.client.snapshot.notice,'')
  }finally{h.client.stop()}
})
}
test('明确拒绝且没有创建资产的上传可以移除，无需再上传',async()=>{
  const h=await setup(url=>url.startsWith('/api/v1/assets?')
    ?Response.json({error:{code:'asset_type_unsupported',message:'无法识别图片'}},{status:422})
    :undefined)
  try{
    await h.client.queue(new Blob(['broken']),'broken.png')
    assert.equal(h.client.snapshot.attachments[0]?.status,'failed')
    h.client.removeAttachment(h.client.snapshot.attachments[0]!.id)
    assert.equal(h.client.snapshot.attachments.length,0)
    assert.equal(h.calls.filter(c=>c.url.startsWith('/api/v1/assets?')).length,1)
    assert.equal(h.calls.some(c=>c.init?.method==='DELETE'),false)
  }finally{h.client.stop()}
})
test('上传还在进行时点移除：回执到达后立刻放弃这份上传，不开始转写',async()=>{
  let finishUpload!:(r:Response)=>void
  const h=await setup((url,init)=>{
    if(url.startsWith('/api/v1/assets?'))return new Promise(r=>{finishUpload=r})
    if(url==='/api/v1/assets/asset-late?staged=1'&&init?.method==='DELETE')return Response.json({state:'discarded'})
  })
  try{
    const queued=h.client.queue(new Blob(['voice']),'语音','voice')
    h.client.removeAttachment(h.client.snapshot.attachments[0]!.id)
    assert.equal(h.client.snapshot.attachments[0]!.removal,'pending')
    finishUpload(Response.json({asset_id:'asset-late'}));await queued
    assert.ok(h.calls.some(c=>c.url==='/api/v1/assets/asset-late?staged=1'&&c.init?.method==='DELETE'),'迟到回执一到就放弃')
    assert.equal(h.calls.some(c=>c.url.endsWith('/transcribe')),false,'迟到的上传回执不触发付费转写')
    assert.equal(h.client.snapshot.attachments.length,0)
  }finally{h.client.stop()}
})
test('SSE按sequence去重，较旧修订不覆盖新内容',async()=>{
  const h=await setup()
  try{h.client.handleEvent({kind:'message.persisted',sequence:10,message:dto('m1','旧内容')})
    h.client.handleEvent({kind:'message.edited',sequence:12,message:dto('m1','新内容',2)})
    h.client.handleEvent({kind:'message.edited',sequence:11,message:dto('m1','旧事件',1)})
    h.client.handleEvent({kind:'message.edited',sequence:13,message:dto('m1','旧修订',1)})
    assert.equal(h.client.snapshot.messages.length,1);assert.equal(h.client.snapshot.messages[0].text,'新内容')
  }finally{h.client.stop()}
})
test('路由重新编辑更新原消息，携带If-Match的普通编辑也保留修订链',async()=>{
  const h=await setup((url,init)=>{
    if(url.includes('/route-decisions/'))return Response.json({message:dto('m1',JSON.parse(String(init?.body)).content,2)})
    if(url.endsWith('/messages/m1')&&init?.method==='PUT')return Response.json({message:dto('m1','再次编辑',3)})
  })
  try{h.client.handleEvent({kind:'message.persisted',sequence:1,message:dto('m1','原文')})
    h.client.handleEvent({kind:'route.pending',sequence:2,decision_id:'route-fixture',turn_id:'turn-fixture'})
    await h.client.resolveRoute('edit');h.client.setDraft('修订内容');await h.client.send()
    assert.equal(h.client.snapshot.messages[0].text,'修订内容');assert.equal(h.calls.filter(c=>c.url.endsWith('/messages')&&c.init?.method==='POST').length,0)
    await h.client.editMessage('m1','再次编辑');const request=h.calls.find(c=>c.url.endsWith('/messages/m1')&&c.init?.method==='PUT')!
    assert.equal((request.init!.headers as any)['If-Match'],'"2"')
  }finally{h.client.stop()}
})
test('非OR模型不借用OR配置；容量未知不产生虚假百分比',async()=>{
  const h=await setup(url=>url.endsWith('/runtime-settings')?Response.json({driver:'deepseek',or_model:{effective:'not-the-real-model'}}):url.endsWith('/context-records')?Response.json({driver:'deepseek',exactModel:'deepseek-chat',context:{estimatedInput:20,hardCapacity:null}}):undefined)
  try{assert.deepEqual(h.client.snapshot.models,['deepseek-chat']);assert.equal(h.client.snapshot.canConfigure,false);await h.client.loadContext();assert.equal(h.client.snapshot.context.limit,null)}finally{h.client.stop()}
})

test('锚点在实时和历史工具行都显示为我们的锚点',async()=>{
  const event={kind:'turn.tool',turn_id:'turn-fixture',attempt_id:'a1',request_id:'r1',tool_call_id:'anchor-call',tool:'identity_milestone_write',effective_tool:'identity_milestone_write'}
  const h=await setup(url=>url.includes('/messages?')?Response.json({messages:[dto('m-anchor','合成输入')]}):url.endsWith('/reasoning')?Response.json({blocks:[],tools:[{...event,tool:'tool_invoke',label:'更新长期记忆里程碑',sequence:2,phase:'result',ok:true}]}):undefined)
  try{
    const steps=()=>h.client.snapshot.messages.find(m=>m.id==='m-anchor')!.steps!
    h.client.handleEvent({...event,label:'我们的锚点',sequence:1,phase:'start'})
    assert.equal(steps()[0].text,'我们的锚点 · 进行中')
    await h.client.loadTurnDetails('turn-fixture')
    assert.equal(steps()[0].text,'我们的锚点 · 完成')
  }finally{h.client.stop()}
})


test('图片能力预检失败明确消息已保存、模型未发送，不自动重发',async()=>{
  const h=await setup()
  try{
    h.client.handleEvent({kind:'message.persisted',sequence:1,message:dto('m1','保留的消息')})
    h.client.handleEvent({kind:'turn.started',sequence:2,turn_id:'turn-fixture'})
    const requestsBefore=h.calls.length
    h.client.handleEvent({kind:'turn.status',sequence:3,turn_id:'turn-fixture',state:'failed',reason:'MODEL_VISION_UNAVAILABLE'})
    assert.equal(h.client.snapshot.notice,'暂时无法核实模型的图片能力，本轮未发送；消息已保存，请稍后重试。')
    assert.equal(h.client.snapshot.messages.length,1)
    assert.equal(h.client.snapshot.messages[0].text,'保留的消息')
    assert.ok(h.calls.slice(requestsBefore).every(c=>!c.init?.method||c.init.method==='GET'), '状态刷新只读，不自动重发')
  }finally{h.client.stop()}
})

test('SDK 验证过期在实时提示和重载后的消息上可见，新尝试清除旧原因',async()=>{
  const message = { ...dto('expired','原文'),reply_status:{ state:'blocked', can_retry:true, reason:null,
    attempt_id:'old', failure_code:'SDK_PROBE_EVIDENCE_EXPIRED' } }
  const h=await setup(url=>url.includes('/messages?')?Response.json({messages:[message]}):undefined)
  try {
    const notice=h.client.snapshot.messages[0].retryReason
    assert.match(notice!,/本机验证已过期/)
    assert.equal(h.client.snapshot.messages[0].canRetry,true)
    h.client.handleEvent({kind:'turn.status',sequence:10,turn_id:'turn-fixture',attempt_id:'old',state:'blocked',reason:'SDK_PROBE_EVIDENCE_EXPIRED'})
    assert.equal(h.client.snapshot.notice,notice)
    h.client.handleEvent({kind:'turn.started',sequence:11,turn_id:'turn-fixture',attempt_id:'new'})
    assert.equal(h.client.snapshot.messages[0].retryReason,undefined)
  } finally { h.client.stop() }
})

test('重载恢复失败消息的重试入口；原文重试不追加用户气泡，不动底部草稿',async()=>{
  const failed={...dto('retry-message','原文'),reply_status:{state:'failed',can_retry:true,reason:null,turn_id:'turn-fixture',attempt_id:'old-attempt'}}
  let body:any
  const h=await setup((url,init)=>{
    if(url.includes('/messages?'))return Response.json({messages:[failed]})
    if(url.endsWith('/retry')){body=JSON.parse(String(init?.body));return Response.json({message:{...failed,reply_status:{...failed.reply_status,state:'pending',can_retry:false,attempt_id:'new-attempt'}},turn_id:'turn-fixture',attempt_id:'new-attempt'})}
  })
  try{
    assert.equal(h.client.snapshot.messages[0].canRetry,true)
    h.client.setDraft('另一条尚未发送的草稿')
    assert.equal(await h.client.retryMessage('retry-message'),true)
    assert.deepEqual(body,{content:'原文'})
    assert.equal(h.client.snapshot.messages.length,1)
    assert.equal(h.client.snapshot.messages[0].replyState,'pending')
    assert.equal(h.client.snapshot.messages[0].canRetry,false)
    assert.equal(h.client.snapshot.draft,'另一条尚未发送的草稿')
  }finally{h.client.stop()}
})

test('编辑重发双击只提交一次，回执丢失沿用操作键和旧版本，即使SSE已更新正文',async()=>{
  let complete!:(r:Response)=>void;let posts=0
  const h=await setup((url,init)=>{
    if(url.endsWith('/retry')){
      posts++
      if(posts===1)return Promise.reject(new Error('lost response'))
      return new Promise(resolve=>{complete=resolve})
    }
  })
  try{
    h.client.handleEvent({kind:'message.persisted',sequence:1,message:dto('m1','原文')})
    assert.equal(await h.client.editMessage('m1','修改后',true,1),false)
    h.client.handleEvent({kind:'message.edited',sequence:2,message:dto('m1','修改后',2)})
    const retry=h.client.editMessage('m1','修改后',true,1)
    assert.equal(await h.client.editMessage('m1','修改后',true,1),false)
    assert.equal(posts,2)
    const requests=h.calls.filter(c=>c.url.endsWith('/retry'))
    assert.deepEqual(requests[0].init,requests[1].init)
    assert.equal((requests[1].init!.headers as any)['If-Match'],'"1"')
    complete(Response.json({message:dto('m1','修改后',2),turn_id:'turn-fixture',attempt_id:'a2',duplicate:true}))
    assert.equal(await retry,true)
    assert.equal(h.client.snapshot.messages.length,1)
    assert.equal(h.client.snapshot.messages[0].editPending,false)
  }finally{h.client.stop()}
})

test('未知回执不能用新内容另起操作；直接重试先确认冻结的原操作',async()=>{
  let posts=0;const bodies:any[]=[]
  const h=await setup((url,init)=>{
    if(url.endsWith('/retry')){posts++;bodies.push(JSON.parse(String(init?.body)));return posts===1?Promise.reject(new Error('offline')):Response.json({message:dto('m1','第一次修改',2)})}
  })
  try{
    h.client.handleEvent({kind:'message.persisted',sequence:1,message:dto('m1','原文')})
    await h.client.editMessage('m1','第一次修改',true,1)
    assert.equal(await h.client.editMessage('m1','第二次修改',true,1),false)
    assert.equal(posts,1)
    assert.match(h.client.snapshot.notice,/尚未确认/)
    assert.equal(await h.client.retryMessage('m1'),true)
    assert.deepEqual(bodies,[{content:'第一次修改'},{content:'第一次修改'}])
  }finally{h.client.stop()}
})

test('编辑基于打开时版本，409不静默覆盖其他端的新修订且保留底部草稿',async()=>{
  const h=await setup((url,init)=>url.endsWith('/retry')?Response.json({error:{code:'revision_conflict',message:'版本已更新'}},{status:409}):undefined)
  try{
    h.client.handleEvent({kind:'message.persisted',sequence:1,message:dto('m1','原文')})
    const original=h.client.messageRevision('m1')
    h.client.handleEvent({kind:'message.edited',sequence:2,message:dto('m1','另一端的修改',2)})
    h.client.setDraft('底部草稿')
    assert.equal(await h.client.editMessage('m1','本地编辑',true,original),false)
    const request=h.calls.find(c=>c.url.endsWith('/retry'))!
    assert.equal((request.init!.headers as any)['If-Match'],'"1"')
    assert.equal(h.client.snapshot.messages[0].text,'另一端的修改')
    assert.equal(h.client.snapshot.draft,'底部草稿')
    assert.match(h.client.snapshot.notice,/编辑内容已保留/)
  }finally{h.client.stop()}
})

test('失败事件刷新真实重试资格，同版本状态更新生效，旧响应不覆盖后续状态',async()=>{
  let first!:(r:Response)=>void;let reads=0
  const h=await setup(url=>{
    if(url.endsWith('/messages/m1'))return ++reads===1?new Promise(resolve=>{first=resolve}):Response.json({message:{...dto('m1','原文'),reply_status:{state:'completed',can_retry:false,reason:'RETRY_NOT_FAILED'}}})
  })
  try{
    h.client.handleEvent({kind:'message.persisted',sequence:1,message:dto('m1','原文')})
    h.client.handleEvent({kind:'turn.status',sequence:2,turn_id:'turn-fixture',state:'failed',reason:'OR_NETWORK_ERROR'})
    h.client.handleEvent({kind:'turn.status',sequence:3,turn_id:'turn-fixture',state:'completed'})
    first(Response.json({message:{...dto('m1','原文'),reply_status:{state:'failed',can_retry:true,reason:null}}}))
    for(let i=0;i<10;i++)await new Promise(resolve=>setImmediate(resolve))
    assert.equal(reads,2)
    assert.equal(h.client.snapshot.messages[0].replyState,'completed')
    assert.equal(h.client.snapshot.messages[0].canRetry,false)
  }finally{h.client.stop()}
})

test('迟到的重试回执不能把已由SSE确认的终态退回pending',async()=>{
  let finishPost!:(response:Response)=>void;let reads=0
  const terminal={...dto('m1','原文'),reply_status:{state:'failed',can_retry:true,reason:null,attempt_id:'new-attempt'}}
  const h=await setup((url,init)=>{
    if(url.endsWith('/retry'))return new Promise(resolve=>{finishPost=resolve})
    if(url.endsWith('/messages/m1')){reads++;return Response.json({message:terminal})}
  })
  try{
    h.client.handleEvent({kind:'message.persisted',sequence:1,message:dto('m1','原文')})
    const submission=h.client.editMessage('m1','原文',true,1)
    h.client.handleEvent({kind:'turn.status',sequence:2,turn_id:'turn-fixture',attempt_id:'new-attempt',state:'failed'})
    for(let i=0;i<5;i++)await new Promise(resolve=>setImmediate(resolve))
    assert.equal(h.client.snapshot.messages[0].replyState,'failed')
    finishPost(Response.json({message:{...terminal,reply_status:{...terminal.reply_status,state:'pending',can_retry:false}},attempt_id:'new-attempt'}))
    assert.equal(await submission,true)
    for(let i=0;i<5;i++)await new Promise(resolve=>setImmediate(resolve))
    assert.ok(reads>=2,'成功回执后再次读取当前状态，即使之前刷新已空闲')
    assert.equal(h.client.snapshot.messages[0].replyState,'failed')
    assert.equal(h.client.snapshot.messages[0].canRetry,true)
  }finally{h.client.stop()}
})

test('后来发布的系统或助手消息立即隐藏旧失败消息的直接重试',async()=>{
  const failed={...dto('m1','原文'),reply_status:{state:'failed',can_retry:true,reason:null,attempt_id:'old'}}
  const h=await setup(url=>url.includes('/messages?')?Response.json({messages:[failed]}):undefined)
  try{
    assert.equal(h.client.snapshot.messages[0].canRetry,true)
    h.client.handleEvent({kind:'message.published',sequence:2,message:{...dto('later','稍后发布'),sequence:2,speaker:'system',turn_id:null}})
    assert.equal(h.client.snapshot.messages.find(m=>m.id==='m1')!.canRetry,false)
  }finally{h.client.stop()}
})

test('聊天保留心跳邀请与真实发言，牌面不成聊天行；心跳轮照常承载思考与工具步骤',async()=>{
  const turnId='heartbeat-turn'
  const invite={...dto('invite','合成心跳邀请'),sequence:2,speaker:'system',turn_id:turnId,heartbeat:'invite'}
  const card={...dto('card','合成揭牌'),sequence:3,speaker:'system',turn_id:turnId,heartbeat:'progress',heartbeat_card:{run_id:'heartbeat-run'}}
  const ordinary={...dto('ordinary','普通对话回复'),sequence:4,speaker:'assistant'}
  const sent={...dto('sent','心跳真实发言'),sequence:5,speaker:'assistant',turn_id:turnId,heartbeat:'assistant'}
  const h=await setup(url=>url.includes('/messages?')?Response.json({messages:[invite,card,ordinary],event_cursor:10,
    active_turns:[{turn_id:turnId,state:'running',trigger:'cache_keepalive'}]})
    :url.includes('/turns/'+turnId+'/reasoning')?Response.json({blocks:[{id:'rbl',visibility:'summary',state:'complete',text:'合成心跳思考',created_at:'2026-10-13T12:00:01Z',updated_at:'2026-10-13T12:00:05Z'}],tools:[]}):undefined)
  try{
    assert.deepEqual(h.client.snapshot.messages.map(m=>m.id),['invite','ordinary'])
    assert.equal(h.client.snapshot.messages[0]?.system,true)
    const tool=(id:string,sequence:number)=>({kind:'turn.tool',turn_id:id,tool:'heartbeat_draw',tool_call_id:'fixture-call',phase:'start',sequence})
    h.client.handleEvent(tool(turnId,11))
    h.client.handleEvent({kind:'message.published',sequence:12,message:sent})
    h.client.handleEvent({kind:'message.published',sequence:13,message:invite})
    h.client.handleEvent({kind:'message.published',sequence:14,message:{...card,id:'later-card',sequence:6}})
    h.client.handleEvent(tool('turn-fixture',15))
    assert.deepEqual(h.client.snapshot.messages.map(m=>m.id),['invite','ordinary','sent'])
    const visible=h.client.snapshot.messages.find(m=>m.id==='sent')!
    assert.equal(visible.heartbeat,true)
    assert.equal(visible.text,sent.revision.content)
    assert.deepEqual(visible.steps?.map(s=>s.text),['heartbeat_draw · 进行中'])
    assert.equal(h.client.snapshot.messages.find(m=>m.id==='ordinary')?.steps?.length,1)
    await h.client.loadTurnDetails(turnId)
    assert.ok(h.calls.some(call=>String(call.url).includes('/turns/'+turnId+'/reasoning')))
    assert.deepEqual(h.client.snapshot.messages.find(m=>m.id==='sent')!.steps?.map(s=>s.text),['合成心跳思考','heartbeat_draw · 进行中'])
  }finally{h.client.stop()}
})

test('安静结束的心跳（noop）：唤醒提示承载本轮思考，未抽卡提示不成聊天行',async()=>{
  const turnId='silent-heartbeat-turn'
  const invite={...dto('invite','合成心跳邀请'),sequence:2,speaker:'system',turn_id:turnId,heartbeat:'invite'}
  const decline={...dto('decline','[心跳唤醒] 本轮未抽卡'),sequence:3,speaker:'system',turn_id:turnId,heartbeat:'progress'}
  const h=await setup(url=>url.includes('/messages?')?Response.json({messages:[invite,decline]}):undefined)
  try{
    assert.deepEqual(h.client.snapshot.messages.map(m=>m.id),['invite'])
    h.client.handleEvent({kind:'reasoning.started',sequence:11,turn_id:turnId,attempt_id:'a1',block_id:'rbl',block_revision:1,occurred_at:'2026-10-13T12:00:01Z',payload:{visibility:'summary'}})
    h.client.handleEvent({kind:'reasoning.delta',sequence:12,turn_id:turnId,attempt_id:'a1',block_id:'rbl',block_revision:2,occurred_at:'2026-10-13T12:00:03Z',payload:{delta:'这次先不打扰她',state:'streaming'}})
    h.client.handleEvent({kind:'reasoning.completed',sequence:13,turn_id:turnId,attempt_id:'a1',block_id:'rbl',block_revision:2,occurred_at:'2026-10-13T12:00:03Z',payload:{state:'complete'}})
    const wake=h.client.snapshot.messages[0]!
    assert.equal(wake.system,true);assert.equal(wake.heartbeat,true);assert.equal(wake.turnId,turnId)
    assert.deepEqual(wake.steps?.map(s=>s.text),['这次先不打扰她'])
    assert.equal(wake.thinkSecs,2)
  }finally{h.client.stop()}
})

test('普通聊天里他读完没回（noop）：她的消息后留一条承载本轮思考的占位行；已回复的轮次不留',async()=>{
  const turnId='chat-noop-turn',answeredId='chat-answered-turn'
  const status=(attempt_id:string,state:string)=>({state,attempt_id,can_retry:false,reason:'RETRY_NOT_FAILED'})
  const ownerNoop={...dto('owner-noop','（她的话）'),sequence:1,turn_id:turnId,reply_status:status('a1','completed')}
  const ownerAnswered={...dto('owner-answered','（她的另一句话）'),sequence:2,turn_id:answeredId,reply_status:status('a2','completed')}
  const reply={...dto('reply','（他的回复）'),sequence:3,speaker:'assistant',turn_id:answeredId}
  const h=await setup(url=>url.includes('/messages?')?Response.json({messages:[ownerNoop,ownerAnswered,reply],event_cursor:10})
    :url.includes('/turns/'+turnId+'/reasoning')?Response.json({blocks:[{id:'rbl',visibility:'summary',state:'complete',text:'读完了，这次不用回',created_at:'2026-10-13T12:00:01Z',updated_at:'2026-10-13T12:00:03Z'}],tools:[]}):undefined)
  try{
    const ids=()=>h.client.snapshot.messages.map(m=>m.id)
    assert.deepEqual(ids(),['owner-noop','silent:'+turnId,'owner-answered','reply'])
    const silent=h.client.snapshot.messages[1]!
    assert.equal(silent.role,'ai');assert.equal(silent.silent,true);assert.equal(silent.turnId,turnId);assert.equal(silent.pending,undefined)
    await h.client.loadTurnDetails(turnId)
    assert.ok(h.calls.some(call=>String(call.url).includes('/turns/'+turnId+'/reasoning')))
    assert.deepEqual(h.client.snapshot.messages[1]!.steps?.map(s=>s.text),['读完了，这次不用回'])
    assert.equal(h.client.snapshot.messages[3]!.silent,undefined)
    // 按日期查看时只装了一天，跨零点的回复和「没回」分不清，所以不补占位行
    assert.ok(await h.client.jumpToDate('2026-10-13'))
    assert.deepEqual(ids(),['owner-noop','owner-answered','reply'])
  }finally{h.client.stop()}
})

test('进行中的回合结束而他没说话：等待占位换成承载本轮思考的占位行',async()=>{
  const turnId='live-noop-turn'
  const owner={...dto('owner-live','（她的话）'),sequence:1,turn_id:turnId,reply_status:{state:'running',attempt_id:'a1',can_retry:false,reason:'RETRY_NOT_FAILED'}}
  const h=await setup(url=>url.includes('/messages?')?Response.json({messages:[owner],event_cursor:10,active_turns:[{turn_id:turnId,state:'running'}]}):undefined)
  try{
    const ids=()=>h.client.snapshot.messages.map(m=>m.id)
    assert.deepEqual(ids(),['owner-live','pending:'+turnId])
    h.client.handleEvent({kind:'turn.completed',sequence:11,turn_id:turnId,attempt_id:'a1'})
    assert.deepEqual(ids(),['owner-live','silent:'+turnId])
    assert.equal(h.client.snapshot.messages[1]!.silent,true)
  }finally{h.client.stop()}
})

test('失败状态经SSE回放保留原因，打开活动日志不丢失也不重复',async()=>{
  const h=await setup(url=>url.includes('/context-records/events?')?Response.json({events:[]}):undefined)
  try{
    const failure={kind:'turn.status',sequence:10,turn_id:'turn-fixture',state:'failed',reason:'MODEL_VISION_UNAVAILABLE:unknown'}
    h.client.handleEvent(failure);h.client.handleEvent(failure)
    await h.client.loadPanel('log')
    assert.equal(h.client.snapshot.activity.length,1)
    assert.equal(h.client.snapshot.activity[0].d,'failed · MODEL_VISION_UNAVAILABLE:unknown')
    assert.equal(h.client.snapshot.panelNote,'')
    h.client.handleEvent({kind:'turn.status',sequence:11,turn_id:'other-turn',state:'blocked',reason:'IDENTITY_NOT_READY'})
    await h.client.loadPanel('log')
    assert.equal(h.client.snapshot.activity.length,2)
    assert.equal(h.client.snapshot.activity[0].d,'blocked · IDENTITY_NOT_READY')
  }finally{h.client.stop()}
})

test('回忆展开只发定点GET，保持同轮引用和分页游标，不发送聊天',async()=>{
 const h=await setup(url=>url.includes('/memories')?Response.json({sections:{memory:{text:'全文'}},next_cursor:null}):undefined)
 try {
  h.calls.length=0
  await h.client.loadSurfacedMemories('turn-a')
  await h.client.loadSurfacedMemoryDetail('turn-a','sf_one','p1')
  assert.equal(h.calls.length,2)
  assert.ok(h.calls[0].url.endsWith('/conversations/primary/turns/turn-a/memories'))
  assert.ok(h.calls[1].url.endsWith('/conversations/primary/turns/turn-a/memories/sf_one?section=memory&cursor=p1'))
  assert.ok(h.calls.every(c=>!c.init?.method||c.init.method==='GET'))
 } finally {h.client.stop()}
})

test('服务端派发资格决定编辑：queued可改，已派发不可改，迟到同修订不得恢复资格',async()=>{
  const h=await setup()
  try{
    h.client.handleEvent({kind:'message.persisted',sequence:1,message:dto('mutation','queued')})
    assert.equal(h.client.snapshot.messages[0].canEdit,true)
    h.client.handleEvent({kind:'message.persisted',sequence:2,message:{...dto('mutation','queued'),mutation_status:{can_edit:false,can_withdraw:false,reason:'MESSAGE_ALREADY_DISPATCHED'}}})
    assert.equal(h.client.snapshot.messages[0].canEdit,false)
    assert.equal(h.client.snapshot.messages.length,1)
    assert.equal(h.client.snapshot.newMessages,false)
    const count=h.calls.length
    assert.equal(await h.client.editMessage('mutation','rewrite'),false)
    assert.equal(h.calls.slice(count).filter(c=>c.init?.method==='PUT').length,0)
    h.client.handleEvent({kind:'message.persisted',sequence:3,message:dto('mutation','queued')})
    assert.equal(h.client.snapshot.messages[0].canEdit,false)
  }finally{h.client.stop()}
})

test('旧DS协议缺失通过既有失败事件明确提示正常人工换窗，不自动派发',async()=>{
 const h=await setup();try{
  h.client.handleEvent({kind:'message.persisted',sequence:1,message:dto('legacy-ds','已保存输入')});
  const before=h.calls.filter(c=>c.init?.method==='POST').length;
  h.client.handleEvent({kind:'turn.status',sequence:2,turn_id:'turn-fixture',state:'failed',reason:'DS_PROTOCOL_HISTORY_REQUIRES_NEW_WINDOW:unknown'});
  assert.match(h.client.snapshot.notice,/正常手动换窗/);assert.match(h.client.snapshot.notice,/本轮没有发出模型请求/);
  assert.equal(h.calls.filter(c=>c.init?.method==='POST').length,before);
 }finally{h.client.stop()}
});
test('订阅入口首次切入也显示已配置 SDK 型号，不被上一笔 API 记录显示成未配置',async()=>{
  let policy='configured'
  const h=await setup((url,init)=>{
    if(url.endsWith('/runtime-settings')){
      if(init?.method==='PUT')policy=JSON.parse(String(init.body)).access_policy
      return Response.json({driver:policy==='configured'?'openrouter':'claude-agent-sdk',configured_entry:'openrouter',sdk_model:'claude-sonnet-5',access:{policy},or_model:{effective:'anthropic/claude-opus-4.6'}})
    }
    if(url.endsWith('/context-records'))return Response.json({driver:'openrouter',exactModel:'anthropic/claude-opus-4.6',context:{}})
  })
  try{
    await h.client.setAccessPolicy('subscription-first')
    assert.deepEqual(h.client.snapshot.modelIds,['claude-sonnet-5'])
    await h.client.setAccessPolicy('configured')
    assert.deepEqual(h.client.snapshot.modelIds,['anthropic/claude-opus-4.6'])
  }finally{h.client.stop()}
})

test('SDK model picker writes SDK IDs and does not use the last response model as the selected model', async()=>{
 let selected='claude-opus-4-6';const writes:any[]=[];
 const h=await setup((url,init)=>{
  if(url.endsWith('/runtime-settings')){
   if(init?.method==='PUT'){const body=JSON.parse(String(init.body));writes.push(body);if(body.sdk_model)selected=body.sdk_model;}
   return Response.json({driver:'claude-agent-sdk',sdk_model:selected,sdk_model_options:['claude-opus-4-6','claude-opus-5-5'],effort_options:['default','low','medium','high','max'],reasoning_effort:{effective:'medium'}})
  }
  if(url.endsWith('/context-records'))return Response.json({driver:'claude-agent-sdk',exactModel:'claude-sonnet-5',context:{}})
 });
 try{
  assert.deepEqual(h.client.snapshot.models,['opus4.6','opus5.5']);
  await h.client.setModel(1);
  assert.deepEqual(writes,[{sdk_model:'claude-opus-5-5'}]);
  assert.equal(h.client.snapshot.model,1);
  assert.deepEqual(h.client.snapshot.efforts,['low','medium','high','max']);
  await h.client.setEffort(2);
  assert.deepEqual(writes.at(-1),{reasoning_effort:'high'});
 }finally{h.client.stop()}
});

test('one reply keeps live reasoning, media and text when an earlier detail read finishes late', async () => {
  const {chatRows, replyContent} = await import('../../apps/web/react/src/chat-rows.ts')
  let resolveDetails!: (response: Response) => void
  let reads = 0
  const h = await setup(url => {
    if (url.includes('/messages?')) return Response.json({messages:[dto('owner','合成请求')]})
    if (url.includes('/reasoning')) {
      reads++
      return new Promise<Response>(resolve => { resolveDetails = resolve })
    }
  })
  const turn_id = 'turn-fixture', attempt_id = 'a1'
  let sequence = 0
  const send = (kind: string, data: object = {}) => h.client.handleEvent({kind,turn_id,attempt_id,sequence:++sequence,...data})
  const reply = () => chatRows(h.client.snapshot.messages).find(row => row.key === 'reply:'+turn_id)!
  try {
    send('turn.started')
    const key = reply().key
    assert.equal(reply().parts[0].thinking,false)
    const details = h.client.loadTurnDetails(turn_id)
    const block = {block_id:'b1',block_revision:1}
    send('reasoning.started',{...block,payload:{visibility:'summary'}})
    assert.equal(reply().parts[0].thinking,true)
    send('reasoning.delta',{...block,block_revision:2,payload:{delta:'合成摘要',state:'streaming'}})
    assert.equal(reply().parts[0].steps?.[0].text,'合成摘要')
    send('reasoning.completed',{...block,block_revision:2,payload:{state:'complete'}})
    assert.equal(reply().parts[0].thinking,false)
    send('turn.tool',{phase:'start',tool:'image_generate',effective_tool:'image_generate',label:'生成图片',tool_call_id:'c1'})
    const image={...dto('img',''),sequence:2,speaker:'assistant'}
    send('message.published',{message:{...image,revision:{...image.revision,attachments:[{asset_id:'pic',presentation:'image'}]}}})
    send('message.published',{message:{...dto('desc','完成。'),sequence:3,speaker:'assistant'}})
    resolveDetails(Response.json({blocks:[{id:'b1',revision:2,state:'streaming',visibility:'summary',text:'合成摘要'}]}))
    await details
    const row=reply()
    assert.equal(row.key,key)
    assert.deepEqual(row.parts.map(p=>p.id),['img','desc'])
    assert.deepEqual(replyContent(row.parts).map(c=>c.part.kind ?? c.part.text),['image','完成。'])
    assert.equal(row.parts[0].thinking,false)
    assert.equal(row.parts[0].steps?.[0].text,'合成摘要')
    assert.equal(reads,1)
  } finally { h.client.stop() }
})

test('历史加载使用已核对的显示正文', async () => {
  const raw = dto('reply','实发文字。\n\n重复台词[语音消息：本条无转写，原音频已保留]');
  const h = await setup((url,init) => {
    if(url.includes('/messages') && init?.method !== 'POST') return Response.json({
      messages:[{...raw,speaker:'assistant',display_content:'实发文字。'}],has_more:false});
  });
  try { assert.equal(h.client.snapshot.messages.find(m=>m.id==='reply')?.text,'实发文字。'); }
  finally { h.client.stop(); }
});

test('默认声音设置只显示可用本地配方，选定后读取真实回执', async () => {
  let selected = 'sample-1';
  const h = await setup((url,init) => {
    if (url.endsWith('/voice/profiles')) return Response.json({defaultProfileId:selected, profiles:[
      {id:'legacy',provider:'volc',has_recipe:false}, {id:'sample-2',display_name:'第二版',provider:'local',has_recipe:true}]});
    if (url.endsWith('/voice/profiles/sample-2/default') && init?.method==='POST') {
      selected='sample-2';return Response.json({default_profile_id:selected,version:1});
    }
  });
  try {
    assert.deepEqual(await h.client.voiceProfiles(),{defaultProfileId:'sample-1',choices:[{id:'sample-2',name:'第二版'}]});
    assert.equal((await h.client.setDefaultVoice('sample-2')).default_profile_id,'sample-2');
    assert.equal((await h.client.voiceProfiles()).defaultProfileId,'sample-2');
  } finally { h.client.stop(); }
});

test('text, voice and a later text revision retain publication order and original selection anchors', async () => {
  const {replyContent} = await import('../../apps/web/react/src/chat-rows.ts')
  const first={id:'t',role:'ai' as const,time:'',text:'先说🌙\n\n后续文字',publicationBreaks:[{before_message_id:'v',end_char:3}]}
  const voice={id:'v',role:'ai' as const,time:'',kind:'voice' as const,text:'合成语音'}
  const segments=replyContent([first,voice])
  assert.deepEqual(segments.map(c=>c.part.text),['先说🌙','合成语音','后续文字'])
  assert.deepEqual(segments.map(c=>c.anchor),['t','v',undefined])
  assert.equal(replyContent([first])[0].part.text,first.text)
})

/** The model's list page contract. Only complete list entries cross this
 * boundary; a single oversized entry is still returned intact. A continuation
 * rereads the same source through the owning tool, never a cached body. */
import type { HostToolSpec } from './contracts.ts';
import { sha256Hex } from '../util/id.ts';
import mariposaContract from '../integrations/mariposa/contracts/capabilities.v1.json' with {type:'json'};

export const MODEL_LIST_PAGE_BYTES = 24_576;
export const MODEL_LIST_CURSOR = 'page_cursor';
type Args = Record<string, unknown>;
type Rule = (input:Args)=>readonly string[];
const all = (...fields:string[]):Rule=>()=>fields;
const when = (predicate:(a:Args)=>boolean,...fields:string[]):Rule=>a=>predicate(a)?fields:[];

/** The canonical list fields of the existing real model projections which
 * can be reread without replaying a mutation. Source-owned stateful pages
 * (conversation, recall, detail, notification consumption) stay at their
 * existing owner and use the same whole-entry rule there. */
const LIST_RULES: Record<string,Rule> = {
  tool_catalog:all('tools','results','candidates','more_matches'),
  partner_activity_list:when(a=>!a.receipt,'items'),
  wishstar_read:a=>a.what==='notifications'||a.star_id?[]:a.what==='offers'||a.what==='requests'?['incoming','outgoing']:['items'],
  wishstar_hidden_stars:all('items'), wishstar_special_dates:all('items'), wishstar_list_offers:all('incoming','outgoing'),
  reading_list_books:all('books'), reading_get_toc:all('chapters'), reading_search_book:all('results'),
  reading_list_threads:all('threads'), reading_get_thread:when(a=>!a.message_id,'messages'), reading_inbox:all('pending_messages','deletion_requests'),
  reading_get_page:all('annotations'),
  diary_read:when(a=>a.action==='list','items'),diary_delete:when(a=>a.action==='requests','items'),
  content_albums_read:all('albums','items'),content_creations_read:when(a=>!a.creation_id,'items'),
  wake_manage:when(a=>a.operation==='list','tasks'),
  family_inbox:all('items'),family_read:when(a=>!a.messageId,'items','entries','messages','threads'),family_members:all('members'),
  family_attachment:when(a=>a.action==='zip_preview','inspection.entries','inspection.files','entries','items','files'),
  media_search:all('items','results','matches'), archives_search:all('items'),
  plans_read:all('plans','links'),memory_i_read:all('items','revisions','versions','mood_text_memories','mood_tag_counts','vocabulary'),
  memory_open:when(a=>a.action==='recollections'||a.action==='keeps','recollections','marks'),
  memory_correct:when(a=>['trace','relations','corrections'].includes(String(a.action)),'earlier','later','relations','corrections'),
  memory_relations:when(a=>a.action==='list'||a.action==='trace','relations','earlier','later'),
  deletion_review:when(a=>a.action==='requests','requests'), episode_list:all('episodes'),episode_read:when(a=>!a.episode_id,'episodes'),
  conversation_read:when(a=>!!a.locate||!!a.anchor,'candidates'),
  voice_design:when(a=>a.action==='list','profiles'),call_control:when(a=>a.action==='status','recent'),
  oido_find:all('items','matches','results'),oido_capabilities:all('providers','profiles','capabilities'),
};
const OWNER_PAGE_NOTES: Record<string,string> = {
  memory_recall:'候选按完整条目分页，超过页上限后用 memory_recall_next 显式查看下一页。',
  memory_recall_next:'每条候选保持完整，不把一条候选切成多页。',
  memory_read_full:'来源与关系等列表按完整条目分页；单独阅读记忆正文仍沿用正文游标。',
  content_posts_list:'帖子目录按完整预览条目分页；明确打开一篇帖子正文时沿用正文游标。',
  oido_get:'逐字谱列表按完整音节分页，使用回执游标继续。',
  wishstar_notifications:'通知逐页读取；若还有未读，使用回执继续。',
};

export function modelListBytes(value:unknown):number { return Buffer.byteLength(JSON.stringify(value),'utf8'); }
function canonical(value:unknown):unknown {
  if(Array.isArray(value))return value.map(canonical);
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([,v])=>v!==undefined)
    .sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,canonical(v)]));
  return value;
}
const digest=(value:unknown)=>sha256Hex(JSON.stringify(canonical(value)));

/** Use the same envelope in the actual frozen wire, discovery and executor. */
export function modelListPageDefinition(spec:HostToolSpec):HostToolSpec {
  const def=spec.function;
  if(!LIST_RULES[def.name]){
    const note=OWNER_PAGE_NOTES[def.name];
    return note&&def.description&&!def.description.includes(note)
      ?{...spec,function:{...def,description:def.description+' '+note}}:spec;
  }
  const properties=def.parameters.properties as Args|undefined;
  if(!properties)return spec;
  // Some existing deferred diary windows predate the source's native request
  // cursor. Import the actual owner contract, only for its read branch.
  const oldDiary=def.name==='diary_delete'&&(!properties.cursor||!properties.limit);
  if(MODEL_LIST_CURSOR in properties&&!oldDiary)return spec;
  const compact=def.description==='';
  const description=def.name==='conversation_read'?def.description.replace(/长文自动分页|长文自动分片/g,'列表按完整消息分页，单条消息不拆分'):def.description;
  const cursorField=compact?{type:'string'}:
    {type:'string',minLength:1,maxLength:512,description:'仅使用上页 next_list_page 中的游标；保留原查询参数。'};
  const native=(oldDiary?mariposaContract.capabilities.find(cap=>cap.canonical_name==='memory.diary.delete.list')?.input_schema.properties:undefined) as Args|undefined;
  // Closed action branches (diary's allOf/then schemas, for example) validate
  // the same top-level object as the root. Do not add the field to nested
  // argument objects, or to predicates/not clauses.
  const permitCursor=(schema:Args, root=false):Args=>{
    const result={...schema};
    if(root||schema.additionalProperties===false){
      result.properties={...(schema.properties as Args|undefined),[MODEL_LIST_CURSOR]:cursorField};
    }
    const ownProps=schema.properties as Args|undefined;
    if(native&&(root||(ownProps?.action as Args|undefined)?.const==='requests')){
      result.properties={...(result.properties as Args|undefined),
        cursor:ownProps?.cursor??native.cursor,limit:ownProps?.limit??native.limit};
    }
    for(const key of ['allOf','anyOf','oneOf'])if(Array.isArray(schema[key])){
      result[key]=(schema[key] as Args[]).map(branch=>permitCursor(branch));
    }
    for(const key of ['then','else'])if(schema[key]&&typeof schema[key]==='object'){
      result[key]=permitCursor(schema[key] as Args);
    }
    return result;
  };
  return {...spec,function:{...def,description:compact?'':MODEL_LIST_CURSOR in properties?description:description+' 列表超过当页上限时按完整条目分页；若返回 next_list_page，原样使用其中的工具参数继续。',
    parameters:permitCursor(def.parameters,true)}};
}

export type ListCursor = { q:string; h:string; offset:number };
export type ListPageInput = { args:Args; fields:readonly string[]; query:string; cursor:ListCursor|null };
export function listPageInput(name:string,args:Args,ctx:{roomId:string;windowId:string}):ListPageInput|null {
  const {page_cursor:raw,...original}=args;
  const fields=LIST_RULES[name]?.(original)??[];
  const q=digest([name,ctx.roomId,ctx.windowId,original]);
  let cursor:ListCursor|null=null;
  if(raw!==undefined) {
    if(!fields.length||typeof raw!=='string'||raw.length>512)return null;
    try {
      const decoded=JSON.parse(Buffer.from(raw,'base64url').toString('utf8')) as ListCursor;
      if(decoded.q!==q||!/^([a-f0-9]{64})$/.test(decoded.h)||!Number.isSafeInteger(decoded.offset)||decoded.offset<1)return null;
      cursor=decoded;
    }catch{return null;}
  }
  return {args:original,fields,query:q,cursor};
}

/** Preserve source-native continuations until this page's own items are all
 * delivered. Do not let a cursor jump over the undisclosed suffix. */
const SOURCE_CONTINUATIONS=['next_cursor','next_offset','nextCursor','nextOffset','nextBefore','nextAfterSeq','next_page','older_cursor','newer_cursor','has_more','hasMore','has_more_before','has_more_after','next_list_page'];
const atPath=(obj:Args,key:string):unknown=>key.split('.').reduce<unknown>((value,part)=>value&&typeof value==='object'?(value as Args)[part]:undefined,obj);
function replaceArray(obj:Args,key:string,value:unknown[]):void{
  const [first,...rest]=key.split('.');
  if(!rest.length){obj[first!]=value;return;}
  const nested={...(obj[first!] as Args)};obj[first!]=nested;replaceArray(nested,rest.join('.'),value);
}
function sourceContinuation(name:string,output:Args,args:Args):Args|null{
  let continuation:Args|null=null;
  if(name==='reading_get_thread'&&output.has_more_before===true&&Array.isArray(output.messages)) {
    const id=(output.messages[0] as Args|undefined)?.message_id;
    if(typeof id==='string')continuation={before_message_id:id};
  }else if(output.next_offset!==undefined&&output.next_offset!==null)continuation={offset:output.next_offset};
  else if(output.nextCursor!==undefined&&output.nextCursor!==null)continuation={ [name==='family_read'&&args.threadId?'afterSeq':'before']:output.nextCursor};
  else if(output.next_cursor!==undefined&&output.next_cursor!==null){
    const field=name==='partner_activity_list'||name==='reading_inbox'?'after':'cursor';continuation={ [field]:output.next_cursor};
  }
  return continuation?{name,arguments:{...args,...continuation}}:null;
}
export function paginateModelList(name:string,output:Args,input:ListPageInput,available?:number):{ok:true;output:Args}|{ok:false;output:Args} {
  const keys=input.fields.filter(key=>Array.isArray(atPath(output,key)));
  const entries=keys.flatMap(key=>(atPath(output,key) as unknown[]).map(value=>({key,value})));
  const fingerprint=digest(entries);
  const offset=input.cursor?.offset??0;
  if(input.cursor&&(input.cursor.h!==fingerprint||offset>=entries.length))return {ok:false,output:{error_code:'MODEL_LIST_CURSOR_STALE',detail:'列表已变化或游标失效，请用原查询重新打开列表。'}};
  const budget=Math.min(MODEL_LIST_PAGE_BYTES,available??MODEL_LIST_PAGE_BYTES);
  if(!input.cursor&&(entries.length<=1||modelListBytes(output)<=budget))return {ok:true,output};
  const page=(end:number):Args=>{
    const result={...output};for(const key of keys)replaceArray(result,key,[]);
    for(const {key,value} of entries.slice(offset,end))(atPath(result,key) as unknown[]).push(value);
    if(end<entries.length){
      for(const key of SOURCE_CONTINUATIONS)delete result[key];
      const cursor=Buffer.from(JSON.stringify({q:input.query,h:fingerprint,offset:end} satisfies ListCursor),'utf8').toString('base64url');
      result.next_list_page={name,arguments:{...input.args,page_cursor:cursor}};
    }else if(input.cursor){
      // A source-native before/after position must be taken from the entire
      // original source page, not from its last model-visible suffix.
      const next=sourceContinuation(name,output,input.args);
      if(next){for(const key of SOURCE_CONTINUATIONS)delete result[key];result.next_list_page=next;}
    }
    return result;
  };
  let end=offset+1;let result=page(end);
  // A large first entry owns the page intact. Only subsequent entries may
  // be deferred; the hard model-context gate remains a separate concern.
  while(end<entries.length){const next=page(end+1);if(modelListBytes(next)>budget)break;result=next;end++;}
  return {ok:true,output:result};
}

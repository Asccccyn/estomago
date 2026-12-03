type Obj = Record<string, any>;
const pick = (value: Obj, keys: string[]): Obj => Object.fromEntries(keys.filter(k => value[k] !== undefined).map(k => [k, value[k]]));
const rows = (value: unknown): Obj[] => Array.isArray(value) ? value : [];
const request = (v: Obj): Obj => pick(v,['id','requester_id','owner_id','status','requested_at','responded_at','opened_at','opened_star_id']);
const offer = (v: Obj): Obj => pick(v,['id','star_id','sender_id','recipient_id','status','message','offered_at','opened_at']);
const response = (v: Obj): Obj => pick(v,['id','responder_id','responder_name','type','text','content','created_at']);
function star(v: Obj): Obj {
  const out = pick(v,['id','content','visibility','state','author_id','author_name','written_at','created_at','mood_type','mood_text','note',
    'opened_at','opened_by','opened_by_name','open_mode','shared_origin','source_label','cycle_id','shared_at',
    'being_offered','waiting_random_delivery','in_active_session','new_response_ids']);
  if (Array.isArray(v.responses)) out.responses = v.responses.map(response);
  if (Array.isArray(v.views)) out.views = v.views.map((r: Obj) => pick(r,['viewer_id','viewer_name','view_count','first_view_at','last_view_at']));
  return out;
}

export function projectWishstarToolResult(name: string, v: Obj, invokedName = 'wishstar_read'): Obj {
  switch (name) {
    case 'wishstar_hidden_stars': return {items:rows(v.items).map(star)};
    case 'wishstar_bottle': return {bottle: Number(v.partner_private_count) > 0 ? '对方的私人瓶子里有星星。' : '对方的私人瓶子现在是空的。'};
    case 'wishstar_shared_detail': return {
      ...star(v), ...(v.star_id ? {star_id:v.star_id} : {}),
      ...(v.next_response_after ? {next_list_page:{name:'wishstar_read',arguments:{
        what:'shared',star_id:v.star_id??v.id,response_after:v.next_response_after,
      }}} : {}),
    };
    case 'wishstar_shared_response': return {star_id:v.star_id,response:response(v.response)};
    case 'wishstar_shared_stars': return {items:rows(v.items).map(star)};
    case 'wishstar_special_dates': return {items:rows(v.items).map(d=>pick(d,['id','name','month','day','year','type','active']))};
    case 'wishstar_list_offers': return {incoming:rows(v.incoming).map(offer),outgoing:rows(v.outgoing).map(offer)};
    case 'wishstar_notifications': return {...pick(v,['unread_count','consumed']),
      ...(v.unread_count>0 ? {next_list_page:{name:invokedName,arguments:invokedName==='wishstar_read'?{what:'notifications'}:{}}} : {}),
      items:rows(v.items).map(n=>{
      // 2026-11-26 裁定（修正 A2）：通知条目只留业务内容（标题/正文/星引用/时间）。
      // is_read 是内部已读状态；id/type 无操作用途（title 已表达含义）；null 字段不占上下文。
      const out: Obj = {};
      for (const k of ['title','body','star_id','response_id','created_at']) { const val = n[k]; if (val !== undefined && val !== null) out[k] = val; }
      return out;
    })};
    case 'wishstar_write_star': return pick(v,['id','star_id','visibility','state']);
    case 'wishstar_reply_star': return pick(v,['id','star_id','type','created_at']);
    case 'wishstar_offer_star': return offer(v);
    case 'wishstar_request_star': return request(v);
    case 'wishstar_requests': return {incoming:rows(v.incoming).map(request),outgoing:rows(v.outgoing).map(request)};
    case 'wishstar_respond_request': return {...(v.request ? {request:request(v.request)} : {}),...pick(v,['note'])};
    case 'wishstar_take_star': case 'wishstar_accept_offer': return star(v);
    case 'wishstar_start_session': case 'wishstar_confirm_session': case 'wishstar_finish_session':
      return pick(v,['id','session_id','type','special_date_id','status','initiated_by','confirmed_by','actor_a_count','actor_b_count','quota_cutoff_at','started_at','ended_at']);
    default: throw Error(`WISHSTAR_PROJECTION_MISSING:${name}`);
  }
}

import { collectDiaryRequests, type DiaryRequestCursor } from '../../../../../packages/contracts/src/diary-operations.mjs';
import type { Db } from '../../db/connection.ts';
import type { DiaryCursor, MariposaClient } from '../../integrations/mariposa/client.ts';
import type { WishstarClient } from '../../integrations/wishstar/client.ts';
import type { AntinomyClient } from '../../integrations/antinomy/client.ts';
import { contentForward, type ContentClient } from '../../integrations/content/client.ts';
import { PRIMARY_CONVERSATION } from '../../messages/constants.ts';
import type { Activity, ActivitySource, OpenTool, Viewer } from './service.ts';

type Item = Record<string, any>;
type Page = {items: Item[]; next_cursor?: unknown};
const author = (viewer: Viewer) => viewer === 'jiaming' ? '乔乔' : 'char';
const other = (viewer: Viewer) => viewer === 'jiaming' ? 'qiaosheng' : 'jiaming';
const enc = encodeURIComponent;
const tool = (name: string, args: Record<string, unknown> = {}): OpenTool => ({name, arguments: args});

async function pages(signal: AbortSignal, read: (cursor: any) => Promise<Page>): Promise<Item[]> {
  const all: Item[] = [], cursors = new Set<string>();
  let cursor: unknown = null;
  do {
    signal.throwIfAborted();
    const page = await read(cursor);
    if (!Array.isArray(page.items)) throw Error('ACTIVITY_PAGE_INVALID');
    all.push(...page.items);
    cursor = page.next_cursor ?? null;
    const key = JSON.stringify(cursor);
    if (cursor !== null && cursors.has(key)) throw Error('ACTIVITY_CURSOR_REPEATED');
    cursors.add(key);
  } while (cursor !== null);
  return all;
}

function deletionActivity(viewer: Viewer, item: Item): Activity[] {
  const {request_id, memory_id, status} = item;
  if (typeof request_id !== 'string' || typeof memory_id !== 'string') return [];
  const href = '/home/feature.html?feature=calendar&tab=diary&approval=' + enc(request_id);
  if (item.approver_principal === viewer) return [{
    key:'diary-request:'+request_id, revision:'created', at:item.created_at, label:author(viewer)+'申请删除一篇日记',
    detail:item.reason, href, open:tool('diary_delete',{action:'requests',role:'approver',memory_id,request_id}),
  }];
  if (item.requester_principal !== viewer || !['approved','rejected'].includes(status) || !item.decided_at) return [];
  return [{key:'diary-decision:'+request_id, revision:status, at:item.decided_at,
    label:author(viewer)+(status==='approved'?'批准了你的日记删除申请':'拒绝了你的日记删除申请'),
    detail:item.rejection_reason ?? undefined, href, open:tool('diary_delete',{action:'requests',role:'requester',memory_id,request_id}),
  }];
}

export function activitySources(db: Db, deps: {diary?: MariposaClient | null; stars?: WishstarClient | null;
  content?: ContentClient | null; reading?: AntinomyClient | null; readingUrl?: string | null}): ActivitySource[] {
  const sources: ActivitySource[] = [];
  const {diary, stars, content, reading} = deps;
  if (diary?.isConfigured()) sources.push({name: '日记', namespaces:['diary'], async list(viewer, signal) {
    const items = await pages(signal, async (cursor: DiaryCursor | null) => {
      const res = await diary.diaryList({author: other(viewer), unread_only: false, references_only: true, limit: 200, ...(cursor ? {cursor} : {})},
        {owner: viewer === 'qiaosheng', signal});
      if (!res.ok) throw Error(res.code);
      return res.result as Page;
    });
    return items.filter(i => i.author === other(viewer) && i.action === 'create').map(i => ({
      key: 'diary:' + i.memory_id, revision: 'created', at: i.created_at,
      label: author(viewer) + '写了一篇日记', href: '/home/feature.html?feature=calendar&tab=diary&entry=' + enc(i.memory_id),
      open: tool('diary_read', {action:'get', memory_id:i.memory_id}),
    }));
  }});
  if (diary?.isConfigured()) sources.push({
    name:'日记删除申请', namespaces:['diary-request','diary-decision'],
    async list(viewer, signal) {
      const client = diary.withSignal(signal);
      const items = await collectDiaryRequests<Item>(async cursor => {
        const result = await client.diaryDeleteList({cursor}, viewer === 'qiaosheng');
        if (!result.ok) throw Error(result.code);
        return result.result as {items:Item[]; next_cursor?:DiaryRequestCursor};
      });
      return items.flatMap(item => deletionActivity(viewer,item));
    },
    async find(viewer, key, signal) {
      const requestId = key.slice(key.indexOf(':') + 1);
      const result = await diary.withSignal(signal).diaryDeleteList({request_id:requestId},viewer === 'qiaosheng');
      if (!result.ok || !Array.isArray(result.result.items)) throw Error('DIARY_REQUESTS_UNAVAILABLE');
      return result.result.items.flatMap((item:Item) => deletionActivity(viewer,item)).find((row:Activity) => row.key === key);
    },
  });
  if (stars) sources.push({name: '许愿星', namespaces:['star'], async list(viewer, signal) {
    const items = await pages(signal, async before => {
      const res = await stars.partnerActivity(viewer === 'qiaosheng', before, signal);
      if (res.status !== 200) throw Error('STAR_ACTIVITY_UNAVAILABLE');
      return res.body as Page;
    });
    const url = (query: string) => new URL('/?' + query, stars.webBaseUrl()).href;
    return items.map(i => {
      const base = {key:'star:' + i.id, revision:i.revision, at:i.changed_at ?? null};
      if (i.kind === 'bottle') return {...base, label:author(viewer) + '的私人瓶子有了新星',
        href:url('view=observatory'), open:tool('wishstar_read',{what:'bottle'})};
      if (i.kind === 'star' || i.kind === 'star_reply') return {...base,
        label:author(viewer) + (i.kind === 'star' ? '分享了一颗星' : '回应了你的星星'),
        href:url('view=shared&star_id=' + enc(i.star_id)), open:tool('wishstar_read',{what:'shared',star_id:i.star_id})};
      return {...base, label:author(viewer) + (i.kind === 'offer' ? '递来了一颗星' : '更新了许愿星互动'),
        href:url('view=flows'), open:tool('wishstar_read',{what:i.kind === 'offer' ? 'offers' : 'requests'})};
    });
  }});
  if (reading && deps.readingUrl) sources.push({name:'共读', namespaces:['reading'], async list(viewer, signal) {
    let webOrigin = deps.readingUrl!;
    const items = await pages(signal, async after => {
      const res = await reading.call('shared_reading_activity', {view:'notices',
        author:viewer === 'jiaming' ? 'qiaoqiao' : 'owner',limit:200,...(after ? {after} : {})},false,signal);
      if (!res.ok) throw Error(String(res.error.error_code));
      if (typeof res.value.web_origin === 'string') {
        const url = new URL(res.value.web_origin);
        if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) webOrigin = url.origin;
      }
      return res.value as Page;
    });
    return items.map(i => {
      if (i.kind === 'deletion') return {key:'reading:'+i.id,revision:i.changed_at,at:i.changed_at,
        label:author(viewer)+'发起了共读批注删除申请',href:new URL('/timeline/annotations',webOrigin).href,
        open:tool('reading_inbox')};
      const review = i.kind === 'review';
      const path = review ? '/reviews/' + enc(i.book_id) + '?message_id=' + enc(i.id) + '#' + enc(i.thread_id)
        : '/read/' + enc(i.book_id) + '/' + enc(i.chapter) + '?page=' + enc(i.page) + '&annotation_id=' + enc(i.thread_id) + '&message_id=' + enc(i.id);
      const page = i.display_page ? '书中第 ' + i.display_page + ' 页' : '章内第 ' + i.page + ' 页';
      return {key:'reading:'+i.id, revision:i.changed_at, at:i.changed_at,
        label:author(viewer) + (review ? '在读后感里写了留言' : i.kind === 'annotation'
          ? '在' + page + '批注了一段原文' : '回复了' + page + '的讨论'),
        href:new URL(path,webOrigin).href,open:tool('reading_get_thread',{thread_id:i.thread_id})};
    });
  }});
  if (content) sources.push({name:'相册与作品', namespaces:['content'], async list(viewer, signal) {
    const items = await pages(signal, async cursor => {
      const res = await contentForward(content,{method:'GET',actor:viewer,signal,
        path:'/internal/partner-activity' + (cursor ? '?cursor='+enc(cursor) : '')});
      if (res.status !== 200 || res.bodyFailed) throw Error('CONTENT_ACTIVITY_UNAVAILABLE');
      return res.body as Page;
    });
    return items.map(i => {
      const base = {key:'content:'+i.id,revision:String(i.revision),at:i.changed_at};
      if (i.kind === 'album') return {...base, label:author(viewer)+'在相册里存了一张图',
        href:'/api/v1/assets/'+enc(i.asset_id)+'/content?view=image', open:tool('media_view',{asset_ref:'est:'+i.asset_id})};
      if (i.kind === 'creation') return {...base,label:author(viewer)+'保存了一件作品',
        href:'/home/album?creation='+enc(i.id), open:tool('content_creations_read',{creation_id:i.id})};
      return {...base,label:author(viewer)+(i.kind === 'post' ? '发了一条朋友圈' : '写了一条朋友圈评论'),
        href:'/home/moments?post='+enc(i.target)+(i.kind === 'comment' ? '&comment='+enc(i.id) : ''),
        open:tool('content_posts_list',{post_id:i.target,...(i.kind === 'comment' ? {comment_id:i.id} : {})})};
    });
  }});
  sources.push({name:'聊天图片', namespaces:['chat-image'],async list(viewer) {
    const rows = db.prepare(`SELECT a.id, MIN(m.created_at) at FROM messages m
      JOIN message_attachments ma ON ma.message_id=m.id AND ma.revision=m.current_revision
      JOIN media_assets a ON a.id=ma.asset_id
      WHERE m.conversation_id=? AND m.speaker=? AND m.published_at IS NOT NULL AND a.state='available'
      AND ma.presentation IN ('image','sticker') AND a.mime_type LIKE 'image/%' GROUP BY a.id`)
      .all(PRIMARY_CONVERSATION,viewer === 'jiaming' ? 'owner' : 'assistant') as Array<{id:string;at:string}>;
    return rows.map(i => ({key:'chat-image:'+i.id,revision:i.id,at:i.at,label:author(viewer)+'发了一张图片',
      href:'/api/v1/assets/'+enc(i.id)+'/content?view=image',open:tool('media_view',{asset_ref:'est:'+i.id})}));
  }});
  return sources;
}

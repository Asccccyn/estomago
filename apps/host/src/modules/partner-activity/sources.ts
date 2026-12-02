import { collectDiaryRequests, type DiaryRequestCursor } from '../../../../../packages/contracts/src/diary-operations.mjs';
import type { Db } from '../../db/connection.ts';
import type { DiaryCursor, MariposaClient } from '../../integrations/mariposa/client.ts';
import type { WishstarClient } from '../../integrations/wishstar/client.ts';
import type { AntinomyClient } from '../../integrations/antinomy/client.ts';
import { contentForward, type ContentClient } from '../../integrations/content/client.ts';
import { PRIMARY_CONVERSATION } from '../../messages/constants.ts';
import type { MediaService } from '../../media/assets.ts';
import type { Activity, ActivitySource, OpenTool, Viewer } from './service.ts';

type Item = Record<string, any>;
type Page = {items: Item[]; next_cursor?: unknown};
const author = (viewer: Viewer) => viewer === 'jiaming' ? '乔乔' : 'char';
const other = (viewer: Viewer) => viewer === 'jiaming' ? 'qiaosheng' : 'jiaming';
const enc = encodeURIComponent;
const tool = (name: string, args: Record<string, unknown> = {}): OpenTool => ({name, arguments: args});

function diaryActivity(viewer: Viewer, id: string, at: string | null, deletedBy?: string, actionId?: string): Activity {
  const isDeleted = deletedBy === 'jiaming' || deletedBy === 'qiaosheng';
  const actor = deletedBy === 'qiaosheng' ? '乔乔' : 'char';
  const group = 'diary:' + id;
  return { key: actionId ? 'diary-again:' + id + ':' + actionId : group, group, remindAgain: Boolean(actionId),
    revision: 'created', at, checksBeforeDelivery: true, label: author(viewer) + (actionId ? '请你再看一次这篇日记' : '写了一篇日记'),
    href: isDeleted ? '' : '/home/feature.html?feature=calendar&tab=diary&entry=' + enc(id),
    open: isDeleted ? null : tool('diary_read', {action:'get', memory_id:id}),
    ...(isDeleted ? { detail: '这篇日记已被' + actor + '删除。' } : {}) };
}

async function pages(signal: AbortSignal, read: (cursor: any) => Promise<Page>): Promise<Item[]> {
  const all: Item[] = [], cursors = new Set<string>();
  let cursor: unknown = null;
  do {
    try {
      signal.throwIfAborted();
      const page = await read(cursor);
      if (!Array.isArray(page.items)) throw Error('ACTIVITY_PAGE_INVALID');
      all.push(...page.items);
      cursor = page.next_cursor ?? null;
      const key = JSON.stringify(cursor);
      if (cursor !== null && cursors.has(key)) throw Error('ACTIVITY_CURSOR_REPEATED');
      cursors.add(key);
    } catch (error) {
      if (all.length) return all;
      throw error;
    }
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
  content?: ContentClient | null; reading?: AntinomyClient | null; readingUrl?: string | null;
  photos?: Pick<MediaService, 'getAsset' | 'originalImageAsset'>}): ActivitySource[] {
  const sources: ActivitySource[] = [];
  const {diary, stars, content, reading} = deps;
  if (diary?.isConfigured()) sources.push({name: '日记', namespaces:['diary','diary-again'], async list(viewer, signal) {
    const items = await pages(signal, async (cursor: DiaryCursor | null) => {
      const res = await diary.diaryList({author: other(viewer), unread_only: false, references_only: true, limit: 200, ...(cursor ? {cursor} : {})},
        {owner: viewer === 'qiaosheng', signal});
      if (!res.ok) throw Error(res.code);
      return res.result as Page;
    });
    return items.filter(i => i.author === other(viewer) && (i.action === 'create' || i.action === 'remind_again' && typeof i.action_id === 'string'))
      .map(i => diaryActivity(viewer, i.memory_id, i.created_at, i.deleted_by, i.action_id));
  }, async find(viewer, key, signal, eventAt) {
    const [,id,actionId] = key.split(':');
    if (!id || actionId && !eventAt) return;
    const res = await diary.diaryGet(id, { owner: viewer === 'qiaosheng', markRead: false, signal });
    if (res.ok) {
      if (res.result.author !== other(viewer)) return;
      return diaryActivity(viewer, id, eventAt ?? (typeof res.result.created_at === 'string' ? res.result.created_at : null), undefined, actionId);
    }
    if (res.httpStatus === 410 && res.code === 'DIARY_DELETED' && typeof res.detail?.created_at === 'string') {
      if (res.detail.author !== other(viewer)) return;
      return diaryActivity(viewer, id, eventAt ?? res.detail.created_at,
        typeof res.detail.deleted_by === 'string' ? res.detail.deleted_by : undefined, actionId);
    }
    if (res.httpStatus === 404 || res.httpStatus === 403) return;
    throw Error(res.code);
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
  if (diary?.isConfigured()) {
    const memories = async (args: {memory_id?:string;cursor?:DiaryCursor}, signal: AbortSignal) => {
      const res = await diary.partnerMemoryCreations(args, signal);
      if (!res.ok) throw Error(res.code);
      return res.result as Page;
    };
    const projectMemory = (i: Item): Activity => ({key:'memory:'+i.memory_id, revision:'created', at:i.created_at,
      checksBeforeDelivery:true, label:'char写了一篇记忆',
      href:i.deleted_by ? '' : '/home/feature.html?feature=calendar&memory_id='+enc(i.memory_id),
      open:i.deleted_by ? null : tool('memory_read_full',{memory_id:i.memory_id}),
      ...(i.deleted_by ? {detail:'这篇记忆已删除。'} : {})});
    sources.push({name:'普通记忆',namespaces:['memory'],async list(viewer,signal) {
      return viewer === 'qiaosheng' ? (await pages(signal, cursor => memories(cursor ? {cursor} : {}, signal))).map(projectMemory) : [];
    },async find(viewer,key,signal) {
      if (viewer !== 'qiaosheng') return;
      const page = await memories({memory_id:key.slice('memory:'.length)},signal);
      if (page.items[0]) return projectMemory(page.items[0]);
    }});
  }
  if (stars) {
    const starPage = async (viewer: Viewer, signal: AbortSignal, before: number | null, id?: string): Promise<Page> => {
      const res = await stars.partnerActivity(viewer === 'qiaosheng', before, signal, id);
      if (res.status !== 200) throw Error('STAR_ACTIVITY_UNAVAILABLE');
      return res.body as Page;
    };
    const url = (query: string) => new URL('/?' + query, stars.webBaseUrl()).href;
    const project = (viewer: Viewer, i: Item): Activity => {
      const starPost = i.kind === 'star' || i.kind === 'star_again';
      const publication = starPost || i.kind === 'star_reply';
      const base = {key:'star:' + i.id, revision:publication ? 'created' : i.revision,
        at:i.created_at ?? i.changed_at ?? null, checksBeforeDelivery:publication,
        ...(publication && typeof i.created_at === 'string' && !/\.\d+/.test(i.created_at) ? {legacySecondPrecision:true} : {}),
        ...(starPost ? {group:'star-source:' + i.star_id, remindAgain:i.kind === 'star_again',
          ...(Number.isSafeInteger(i.source_order) && i.source_order > 0 ? { sourceOrder: Number(i.source_order) } : {})} : {})};
      if (i.kind === 'bottle') return {...base, label:author(viewer) + '的私人瓶子有了新星',
        href:url('view=observatory'), open:tool('wishstar_read',{what:'bottle'})};
      if (publication) {
        const responseId = i.kind === 'star_reply' && typeof i.response_id === 'string' ? i.response_id : null;
        return {...base,
          label:author(viewer) + (i.kind === 'star_again' ? '请你再看一次这颗星' : starPost ? '分享了一颗星'
            : i.reply_to_viewer === false ? '给一颗星留了回复' : '回应了你的星星'),
          ...(i.kind === 'star_reply' && !responseId ? { detail: '历史提醒没有可核实的具体回应标识。' } : {}),
          href:url('view=shared&star_id=' + enc(i.star_id) + (responseId ? '&response_id=' + enc(responseId) : '')),
          open:tool('wishstar_read',{what:'shared',star_id:i.star_id,...(responseId ? {response_id:responseId} : {})})};
      }
      return {...base, label:author(viewer) + (i.kind === 'offer' ? '递来了一颗星' : '更新了许愿星互动'),
        href:url('view=flows'), open:tool('wishstar_read',{what:i.kind === 'offer' ? 'offers' : 'requests'})};
    };
    sources.push({name:'许愿星',namespaces:['star'],async list(viewer,signal) {
      return (await pages(signal, before => starPage(viewer,signal,before))).map(i => project(viewer,i));
    },async find(viewer,key,signal) {
      const page = await starPage(viewer,signal,null,key.slice('star:'.length));
      return page.items.map(i => project(viewer,i)).find(item => item.key === key);
    }});
  }
  if (reading && deps.readingUrl) {
    const readReading = (viewer: Viewer, signal: AbortSignal) => {
      let webOrigin = deps.readingUrl!;
      const page = async (query: Record<string, unknown>) => {
        const res = await reading.call('shared_reading_activity', {view:'notices',
          author:viewer === 'jiaming' ? 'qiaoqiao' : 'owner',limit:200,...query},false,signal);
        if (!res.ok) throw Error(String(res.error.error_code));
        if (typeof res.value.web_origin === 'string') {
          const url = new URL(res.value.web_origin);
          if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) webOrigin = url.origin;
        }
        return res.value as Page;
      };
      const project = (i: Item): Activity => {
        if (i.kind === 'deletion') return {key:'reading:'+i.id,revision:i.changed_at,at:i.changed_at,
          label:author(viewer)+'发起了共读批注删除申请',href:new URL('/timeline/annotations',webOrigin).href,
          open:tool('reading_inbox')};
        const review = i.kind === 'review';
        const messageId = i.message_id ?? i.id;
        const source = {key:'reading:'+i.id, revision:'created', at:i.created_at ?? i.changed_at, checksBeforeDelivery:true,
          group:'reading-message:'+messageId, remindAgain:i.action === 'remind_again'};
        if (i.deleted_at) {
          const actor = i.deleted_by === 'qiaoqiao' ? '乔乔' : i.deleted_by === 'owner' ? 'char' : null;
          return {...source, label:author(viewer)+'留过一条共读动态', href:'', open:null,
            detail:actor ? '这条共读动态已被'+actor+'删除。' : '这条共读动态已删除。'};
        }
        const path = review ? '/reviews/' + enc(i.book_id) + '?message_id=' + enc(messageId) + '#' + enc(i.thread_id)
          : '/read/' + enc(i.book_id) + '/' + enc(i.chapter) + '?page=' + enc(i.page) + '&annotation_id=' + enc(i.thread_id) + '&message_id=' + enc(messageId);
        const page = i.display_page ? '书中第 ' + i.display_page + ' 页' : '章内第 ' + i.page + ' 页';
        const label = author(viewer) + (i.action === 'remind_again' ? '请你再看一次这条共读内容' : review ? '在读后感里写了留言' : i.kind === 'annotation'
            ? '在' + page + '批注了一段原文' : '回复了' + page + '的讨论');
        return {...source,label,href:new URL(path,webOrigin).href,open:tool('reading_get_thread',{thread_id:i.thread_id,message_id:messageId})};
      };
      return {page,project};
    };
    sources.push({name:'共读',namespaces:['reading'],async list(viewer,signal) {
      const source = readReading(viewer,signal);
      return (await pages(signal, after => source.page(after ? {after} : {}))).map(source.project);
    },async find(viewer,key,signal) {
      const source = readReading(viewer,signal);
      const page = await source.page({notice_id:key.slice('reading:'.length)});
      return page.items.map(source.project).find(item => item.key === key);
    }});
  }
  if (content) {
    const contentPage = async (viewer: Viewer, signal: AbortSignal, query: URLSearchParams): Promise<Page> => {
      const res = await contentForward(content, { method:'GET', actor:viewer, signal, path:'/internal/partner-activity?' + query });
      if (res.status !== 200 || res.bodyFailed) throw Error('CONTENT_ACTIVITY_UNAVAILABLE');
      return res.body as Page;
    };
    const photoIdentity = (id: string) => {
      try {
        const asset = deps.photos?.originalImageAsset(deps.photos.getAsset(id));
        return asset?.m_content_hash ?? asset?.content_sha256 ?? id;
      } catch { return id; }
    };
    const project = (viewer: Viewer, items: Item[]): Activity[] => {
      const inPrimaryChat = viewer === 'jiaming' && items.some(i => i.kind === 'album')
        ? new Set((db.prepare(`SELECT DISTINCT ma.asset_id FROM messages m
            JOIN message_attachments ma ON ma.message_id=m.id AND ma.revision=m.current_revision
            WHERE m.conversation_id=? AND m.published_at IS NOT NULL`)
            .all(PRIMARY_CONVERSATION) as Array<{asset_id:string}>).map(row => photoIdentity(row.asset_id)))
        : null;
      return items.flatMap<Activity>(i => {
        const post = i.kind === 'post' || i.kind === 'post_again';
        const base = {key:'content:'+i.id,revision:'created',at:i.changed_at,checksBeforeDelivery:true,
          ...(post ? {group:'content-post:' + i.target, remindAgain:i.kind === 'post_again'} : {})};
        if (i.kind === 'album' && (!i.asset_id || inPrimaryChat?.has(photoIdentity(i.asset_id)))) return [];
        const label = author(viewer) + (i.kind === 'album' ? '在相册里存了一张图'
          : i.kind === 'creation' ? '保存了一件作品'
          : i.kind === 'post_again' ? '请你再看一次这条朋友圈'
          : i.kind === 'post' ? '发了一条朋友圈' : '写了一条朋友圈评论');
        if (i.deleted_at) return [{...base, label, href:'', open:null, detail:'这条动态的来源已删除。'}];
        if (i.kind === 'album') return [{...base,label,
          href:'/api/v1/assets/'+enc(i.asset_id)+'/content?view=image', open:tool('media_view',{asset_ref:'est:'+i.asset_id})}];
        if (i.kind === 'creation') return [{...base,label,
          href:'/home/album?creation='+enc(i.id), open:tool('content_creations_read',{creation_id:i.id})}];
        return [{...base,label,href:'/home/moments?post='+enc(i.target)+(i.kind === 'comment' ? '&comment='+enc(i.id) : ''),
          open:tool('content_posts_list',{post_id:i.target,...(i.kind === 'comment' ? {comment_id:i.id} : {})})}];
      });
    };
    sources.push({name:'相册与作品', namespaces:['content'], async list(viewer, signal) {
      return project(viewer, await pages(signal, cursor =>
        contentPage(viewer, signal, new URLSearchParams(cursor ? {cursor} : {}))));
    }, async find(viewer, key, signal) {
      const page = await contentPage(viewer, signal, new URLSearchParams({id:key.slice('content:'.length)}));
      return project(viewer,page.items).find(item => item.key === key);
    }});
  }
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

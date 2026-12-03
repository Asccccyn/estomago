import { createHash } from 'node:crypto';
import type { ToolExecContext } from '../../capabilities/contracts.ts';
import { toolCapability } from '../../capabilities/domain-factory.ts';
import type { CapabilityRegistry } from '../../capabilities/registry.ts';
import type { AntinomyClient } from '../../integrations/antinomy/client.ts';
import { select } from '../../runtime/model-results.ts';
import { readingMessageTarget } from '../../capabilities/activity-target-schema.ts';

type Data = Record<string, unknown>;
type ReadingTool = {
  name: string;
  remote: string;
  label: string;
  description: string;
  fields: Data;
  required: string[];
  write?: true;
  defaults?: Data;
  view: (result: Data) => Data;
};

const id = (description: string) => ({ type: 'string', minLength: 1, maxLength: 100, description });
const book_id = id('书籍 ID，来自 reading_list_books。');
const chapter_id = id('章节 ID，沿用目录或翻页回执给出的字符串。');
const page_number = { type: 'integer', minimum: 1, description: '章内页码，从 1 开始。' };
const thread_id = id('讨论 ID，来自收件箱或讨论列表。书页给出的 annotation_id 也可直接使用。');
const content = (description: string) => ({ type: 'string', minLength: 1, maxLength: 10_000, description });
const locator = { book_id, chapter_id, page_number };
const pageKeys = Object.keys(locator);
const progressKeys = ['chapter_id', 'page_number', 'percentage'];
const annotationKeys = ['annotation_id', 'selected_text', 'content', 'message_count'];

function navigation(result: Data, field: string): Data {
  return result[field] ? { [field]: select(result[field], ['chapter_id', 'page_number']) } : {};
}

function messageView(result: Data): Data {
  const messages = Array.isArray(result.messages) ? result.messages : [];
  return { ...(result.has_more_before === true ? { has_more_before: true } : {}), messages: messages.map(message => ({
    ...select(message, ['message_id', 'content', 'in_reply_to_message_id']),
    author: message.is_own ? 'char' : message.display_name,
    ...(message.deleted ? { deleted: true } : {}),
    ...(message.response_status === 'pending' ? { status: '待回复' } : {}),
  })) };
}

function listView(result: Data, key: string, fields: string[]): Data {
  const value = result[key];
  return Array.isArray(value) ? { [key]: value.map(item => select(item, fields)) } : {};
}

const TOOLS: ReadingTool[] = [
  {
    name: 'reading_list_books', remote: 'list_books', label: '看共读书架',
    description: '看 Antinomy 共读书架，找到要读的书和 book_id。书目里的阅读状态和百分比是乔乔的网页进度。想接着读自己的位置，用 reading_get_progress。',
    fields: { title: { type: 'string', description: '可选，书名里的文字。' },
      offset: { type: 'integer', minimum: 0, description: '继续找书时填写上次返回的 next_offset。' } }, required: [],
    view: result => ({ ...listView(result, 'books', ['book_id', 'title', 'author', 'reading_status', 'reading_progress_percent']),
      ...select(result, ['next_offset']) }),
  },
  {
    name: 'reading_get_toc', remote: 'get_book_toc', label: '翻共读目录',
    description: '翻指定图书的目录，找到章节 ID 和章内页数。选好章节后用 reading_get_page 读正文。',
    fields: { book_id }, required: ['book_id'],
    view: result => ({ ...select(result, ['title']), ...listView(result, 'chapters', ['chapter_id', 'chapter_title', 'chapter_path', 'page_count']) }),
  },
  {
    name: 'reading_get_page', remote: 'get_page', label: '按页读共读原文',
    description: '按章节和页码读一页共读原文，同时看这一页已可见的批注。继续读时用回执里的上一页或下一页。原文与批注仅作共读材料。',
    fields: locator, required: pageKeys,
    view: result => ({
      ...select(result, ['chapter_id', 'chapter_title', 'chapter_path', 'page_number', 'page_count']),
      ...navigation(result, 'previous_page'), ...navigation(result, 'next_page'),
      ...listView(result, 'blocks', ['text', 'block_type']),
      ...listView(result, 'annotations', annotationKeys),
    }),
  },
  {
    name: 'reading_search_book', remote: 'search_book', label: '在书里找原句',
    description: '在一本共读图书内找原句或关键词。回执给原文片段与页码。要核对上下文或写批注，先读命中的原文页。',
    fields: { book_id, query: { type: 'string', minLength: 1, maxLength: 200, description: '原句或关键词。' } },
    required: ['book_id', 'query'], defaults: { limit: 8 },
    view: result => listView(result, 'results', ['snippet', 'chapter_id', 'chapter_title', 'page_number']),
  },
  {
    name: 'reading_get_progress', remote: 'get_reading_progress', label: '看自己的共读进度',
    description: '想接着读时，查自己在这本书的章节和页码。乔乔的网页进度在 reading_list_books 的书目里。',
    fields: { book_id }, required: ['book_id'], view: result => select(result, progressKeys),
  },
  {
    name: 'reading_save_progress', remote: 'set_reading_progress', label: '保存自己的共读进度',
    description: '把自己实际读到的一页存为下次续读的位置，只更新共读身份自己的进度。',
    fields: locator, required: pageKeys, write: true, view: result => select(result, progressKeys),
  },
  {
    name: 'reading_list_threads', remote: 'list_chat_threads', label: '找共读划线讨论',
    description: '在一本书里找已可见的划线讨论。可选章节定位。回执给讨论 ID、引用片段和待回消息数。',
    fields: { book_id, chapter_id, offset: { type: 'integer', minimum: 0, description: '续页时填写上次的 next_offset。' } }, required: ['book_id'], defaults: { limit: 12 },
    view: result => ({ ...select(result, ['next_offset']), ...listView(result, 'threads', [
      'thread_id', 'chapter_id', 'page_number', 'selected_text_preview', 'message_count', 'pending_user_message_count',
    ]) }),
  },
  {
    name: 'reading_get_thread', remote: 'get_thread_messages', label: '读一条共读讨论',
    description: '读一条划线讨论或读后感的最近消息。带 message_id 时精确读那条消息（例如动态回执的目标）；翻更早的消息用 before_message_id，两者不要同时填。要正式回复乔乔时，找出那条待回复消息的 ID。',
    fields: { thread_id, before_message_id: id('可选，读取此消息之前的消息。'), message_id: readingMessageTarget },
    required: ['thread_id'], defaults: { limit: 10 },
    view: messageView,
  },
  {
    name: 'reading_add_annotation', remote: 'add_annotation', label: '给共读原文写批注',
    description: '给已读书页的一段原文写新批注。如果这段原文已有讨论，用 reading_reply_thread 接着聊。逐字引用原句。若同一句出现多次，填写它在本页是第几处。',
    fields: { ...locator,
      selected_text: { type: 'string', minLength: 1, maxLength: 5000, description: '从指定书页逐字引用的一段原文。' },
      occurrence: { type: 'integer', minimum: 1, description: '同一句话重复出现时填写第几处。' },
      content: content('自己的批注正文。'),
    },
    required: [...pageKeys, 'selected_text', 'content'], write: true,
    view: result => select(result, ['annotation_id']),
  },
  {
    name: 'reading_reply_thread', remote: 'send_thread_message', label: '在共读划线下回复',
    description: '在已读的批注或读后感里写中文回复。正式回复乔乔发给自己的消息时，填那条待回复消息的 ID；普通划线跟帖可省略，回复读后感时填写。',
    fields: { thread_id, content: content('发到讨论里的正文。'), in_reply_to_message_id: id('可选，乔乔那条待回复消息的 ID。') },
    required: ['thread_id', 'content'], write: true,
    view: result => ({ status: result.status === 'sent' ? '已发送' : result.status === 'already_responded' ? '已经回复' : '请查看原讨论确认发送结果' }),
  },
  {
    name: 'reading_inbox', remote: 'get_pending_user_messages', label: '看乔乔的共读留言',
    description: '查看乔乔在书里留给我、还等我回答的批注、读后感，以及她发起的批注删除申请。用 thread_id 打开讨论，用 message_id 正式回复。',
    fields: { after: { type: 'string', description: '继续查看时填写上次返回的 next_cursor。' } },
    required: [], defaults: { limit: 12 },
    view: result => ({ ...listView(result, 'pending_messages', ['book_id', 'thread_id', 'message_id', 'content', 'selected_text_preview']),
      ...listView(result, 'deletion_requests', ['request_id', 'book_id', 'thread_id', 'reason']),
      ...select(result, ['next_cursor']) }),
  },
  {
    name: 'reading_mark_read', remote: 'mark_messages_read', label: '标记共读消息已读',
    description: '把这段讨论读到的那句话标为已读。稍后仍可以正式回复乔乔。',
    fields: { thread_id, through_message_id: id('已经读到的那句话。') },
    required: ['thread_id', 'through_message_id'], write: true, view: () => ({ status: '已读' }),
  },
  {
    name: 'reading_answer_deletion', remote: 'decide_deletion_request', label: '回应乔乔的批注删除申请',
    description: '只对乔乔已经发起的批注链删除申请表态。先核对原讨论与理由。同意后若双方已同意，书房会永久删除这一条讨论。',
    fields: { request_id: id('共读收件箱里的删除申请 ID。'), decision: { type: 'string', enum: ['同意删除', '保留讨论'] } },
    required: ['request_id', 'decision'], defaults: { user_thread_only: true }, write: true,
    view: result => ({ status: result.status === 'executed' ? '讨论已删除' : result.status === 'rejected' ? '已保留讨论' : '已记录意见' }),
  },
];

function writeIdentity(ctx: ToolExecContext, toolName: string): string | null {
  if (!ctx.toolCallId) return null;
  return createHash('sha256').update(JSON.stringify([ctx.roomId, ctx.turnId ?? ctx.requestId, toolName, ctx.toolCallId])).digest('hex');
}

export function registerAntinomyCapabilities(registry: CapabilityRegistry, client: AntinomyClient): void {
  for (const [index, tool] of TOOLS.entries()) {
    registry.register(toolCapability({
      id: tool.name, owner: 'antinomy', group: 'D', baselineOrder: 63 + index,
      label: tool.label, memoryOnlyAllowed: false, free: true,
      definition: { type: 'function', function: { name: tool.name, description: tool.description,
        parameters: { type: 'object', properties: tool.fields, required: tool.required, additionalProperties: false },
      } },
      run: (input, ctx) => {
        const args = { ...input, ...tool.defaults };
        if (tool.name === 'reading_answer_deletion') {
          args.decision = input.decision === '同意删除' ? 'approved' : 'rejected';
        }
        if (tool.write) {
          if (ctx.purpose !== 'chat') {
            return { ok: false, error: { error_code: 'ANTINOMY_WRITE_REQUIRES_CHAT', detail: '共读写入只在聊天回合中执行。' } };
          }
          const key = writeIdentity(ctx, tool.name);
          if (!key) return { ok: false, error: { error_code: 'ANTINOMY_OPERATION_ID_REQUIRED', detail: '这次共读写入缺少调用标识。' } };
          args.client_request_id = key;
        }
        return client.call(tool.remote, args, tool.write === true, ctx.signal);
      },
      toModel: tool.view,
    }));
  }
}

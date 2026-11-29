import { createHash } from 'node:crypto';
import type { ToolExecContext } from '../../capabilities/contracts.ts';
import { toolCapability } from '../../capabilities/domain-factory.ts';
import type { CapabilityRegistry } from '../../capabilities/registry.ts';
import type { AntinomyClient } from '../../integrations/antinomy/client.ts';
import { select } from '../../runtime/model-results.ts';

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
const thread_id = id('划线线程 ID。书页给出的 annotation_id 也是线程 ID。');
const content = (description: string) => ({ type: 'string', minLength: 1, maxLength: 10_000, description });
const locator = { book_id, chapter_id, page_number };
const pageKeys = Object.keys(locator);
const progressKeys = ['book_id', 'chapter_id', 'page_number', 'percentage', 'updated_at'];
const annotationKeys = ['annotation_id', 'selected_text', 'content', 'author_participant_id', 'anchor', 'message_count'];

function listView(result: Data, key: string, fields: string[]): Data {
  const value = result[key];
  return Array.isArray(value) ? { [key]: value.map(item => select(item, fields)) } : {};
}

const TOOLS: ReadingTool[] = [
  {
    name: 'reading_list_books', remote: 'list_books', label: '看共读书架',
    description: '看 Antinomy 共读书架，找到要读的书和 book_id。书目里的阅读状态和百分比是乔乔的网页进度。想接着读自己的位置，用 reading_get_progress。',
    fields: {}, required: [],
    view: result => listView(result, 'books', ['book_id', 'title', 'author', 'reading_status', 'reading_progress_percent']),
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
      ...select(result, ['chapter_id', 'chapter_title', 'chapter_path', 'page_number', 'page_count', 'previous_page', 'next_page']),
      ...listView(result, 'blocks', ['block_id', 'text', 'start_offset', 'end_offset', 'block_type']),
      ...listView(result, 'annotations', annotationKeys),
    }),
  },
  {
    name: 'reading_search_book', remote: 'search_book', label: '在书里找原句',
    description: '在一本共读图书内找原句或关键词。回执给有限片段与页码、锚点。要核对上下文或写批注，先读命中的原文页。',
    fields: { book_id, query: { type: 'string', minLength: 1, maxLength: 200, description: '原句或关键词。' } },
    required: ['book_id', 'query'], defaults: { limit: 8 },
    view: result => listView(result, 'results', ['snippet', 'chapter_id', 'chapter_title', 'page_number', 'anchor']),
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
    fields: { book_id, chapter_id }, required: ['book_id'], defaults: { limit: 12 },
    view: result => ({ ...select(result, ['has_more']), ...listView(result, 'threads', [
      'thread_id', 'chapter_id', 'page_number', 'selected_text_preview', 'message_count', 'pending_user_message_count',
    ]) }),
  },
  {
    name: 'reading_get_thread', remote: 'get_thread_messages', label: '读一条共读讨论',
    description: '读一条划线讨论的最近消息。要继续读更早的消息，用本页第一条消息的 ID。要正式回复乔乔时，找出那条待回复消息的 ID。',
    fields: { thread_id, before_message_id: id('可选，读取此消息之前的消息。') },
    required: ['thread_id'], defaults: { limit: 10 },
    view: result => ({ ...select(result, ['thread_id', 'has_more_before']), ...listView(result, 'messages', [
      'message_id', 'display_name', 'content', 'created_at', 'deleted', 'response_status', 'in_reply_to_message_id', 'is_own',
    ]) }),
  },
  {
    name: 'reading_add_annotation', remote: 'add_annotation', label: '给共读原文写批注',
    description: '给已读书页的一段原文写新批注。如果这段原文已有讨论，用 reading_reply_thread 接着聊。原句在该页重复时，从原文页或搜索回执填写精确锚点。',
    fields: { ...locator,
      selected_text: { type: 'string', minLength: 1, maxLength: 5000, description: '从指定书页逐字引用的一段原文。' },
      anchor: { type: 'object', description: '可选，原句重复时用于精确定位。偏移是段内字符的半开区间。', properties: {
        block_id: id('原文段落 ID。'), start_offset: { type: 'integer', minimum: 0 }, end_offset: { type: 'integer', minimum: 1 },
      }, required: ['block_id', 'start_offset', 'end_offset'], additionalProperties: false },
      content: content('自己的批注正文。'),
    },
    required: [...pageKeys, 'selected_text', 'content'], write: true,
    view: result => select(result, ['book_id', 'chapter_id', 'page_number', ...annotationKeys]),
  },
  {
    name: 'reading_reply_thread', remote: 'send_thread_message', label: '在共读划线下回复',
    description: '在已读的划线讨论里发一条回复。正式回复乔乔发给自己的消息时，填那条待回复消息的 ID；仅继续讨论时省略。',
    fields: { thread_id, content: content('发到讨论里的正文。'), in_reply_to_message_id: id('可选，乔乔那条待回复消息的 ID。') },
    required: ['thread_id', 'content'], write: true,
    view: result => select(result, ['status', 'thread_id', 'message_id', 'in_reply_to_message_id', 'responded_at']),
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

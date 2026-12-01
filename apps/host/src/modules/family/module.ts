import { createHash } from 'node:crypto';
import type { CapabilityRegistry } from '../../capabilities/registry.ts';
import { toolCapability } from '../../capabilities/domain-factory.ts';
import type { FamilyClient } from '../../integrations/family/client.ts';

type Data = Record<string, unknown>;
type Tool = {
  name: string; remote: string; label: string; description: string; fields: Data;
  required?: string[]; fixed?: Data; write?: boolean; project?: (value: Data) => Data
};
const str = { type: 'string' };
const ids = { type: 'array', items: { type: 'string' }, maxItems: 64 };
const number = { type: 'integer', minimum: 0 };
const limit = { type: 'integer', minimum: 1, maximum: 100 };

const tools: Tool[] = [
  {
    name: 'family_inbox', remote: 'family_inbox_read', label: '查看 family 留言',
    description: '查看在 family 点名给char的留言。unread 查未读，pending 查仍需回应或处理的事项。目录不会自动标为已读。',
    fields: { filter: { type: 'string', enum: ['all', 'unread', 'pending'] }, before: number, limit }, fixed: { view: 'messages' }
  },
  {
    name: 'family_read', remote: 'family_thread_read', label: '读 family 话题和原话',
    description: 'threadId 逐页看话题，afterSeq 续读。messageId 读原话/附件定位，offset 续读长文。search 查公共讨论，before 翻页。operationId 查发信结果。每次选一种定位。',
    fields: {      threadId: str, messageId: str, search: str, operationId: str, relatedTaskId: str, author: str, kind: str, afterSeq: number, before: number, offset: number,
      length: { type: 'integer', minimum: 1, maximum: 16000 }, limit    }
  },
  {
    name: 'family_send', remote: 'family_message_post', label: '在 family 留言或回复',
    description: '以char身份发普通公共留言。recipients 填成员 ID，replyTo 填原消息 ID 即可回到同一话题并通知原作者。attention=reply/handle 请求回应或处理。操作结果不确定时用原 operationId 查重。',
    fields: {      body: { type: 'string', minLength: 1 }, title: str, recipients: ids, replyTo: str, threadId: str, referenceMessageId: str, attachmentIds: ids, attributedTo: str,
      attention: { type: 'string', enum: ['share', 'reply', 'handle'] }, operationId: str    }, required: ['body'], write: true
  },
  {
    name: 'family_confirm', remote: 'family_read_position_update', label: '确认 family 留言',
    description: '读完原文后仅确认实际读取的 messageIds。resolved 用于明确办结本人的待回应或处理事项。',
    fields: { messageIds: ids, state: { type: 'string', enum: ['read', 'resolved'] } }, required: ['messageIds'], write: true
  },
  {
    name: 'family_members', remote: 'family_participant_manage', label: '查 family 成员',
    description: '查可点名成员的稳定 ID 与展示名。', fields: {}, fixed: { action: 'list' },
    project: value => ({      members: (value.participants as Array<{ id: string; displayName: string; active: boolean; isTest: boolean }>)
        .filter(p => p.active && !p.isTest).map(({ id, displayName }) => ({ id, displayName }))    })
  },
  {
    name: 'family_attachment', remote: 'family_artifact_read', label: '读取 family 附件',
    description: '根据 family 消息提供的 artifactId 查看附件元数据、分行读 MD 或预览 ZIP 目录。',
    fields: { action: { type: 'string', enum: ['info', 'read_md', 'zip_preview'] }, artifactId: str, offset: number, lineLimit: { type: 'integer', minimum: 1, maximum: 2000 } },
    required: ['action', 'artifactId'], project: value => {
      if (!value.artifact) return value;
      const a = value.artifact as Data;
      return { artifactId: a.id, name: a.original_name, kind: a.kind, sizeBytes: a.size_bytes, storageState: a.storage_state };
    }
  },
];
export function registerFamilyCapabilities(registry: CapabilityRegistry, client: FamilyClient): void {
  for (const [index, tool] of tools.entries()) {
    registry.register(toolCapability<Data, Data>({
      id: tool.name, owner: 'family', group: 'D', baselineOrder: 100 + index, label: tool.label, free: true, memoryOnlyAllowed: false,
      definition: {        type: 'function', function: {          name: tool.name, description: tool.description,
          parameters: { type: 'object', properties: tool.fields, required: tool.required ?? [], additionalProperties: false }        }      },
      run: async (input, ctx) => {
        if (ctx.purpose !== 'chat') return { ok: false, error: { error_code: 'FAMILY_CHAT_REQUIRED', detail: '请在当前聊天中操作 family。' } };
        const args = { ...input, ...tool.fixed };
        if (tool.name === 'family_send' && !args.operationId) {
          if (!ctx.toolCallId) return { ok: false, error: { error_code: 'FAMILY_OPERATION_ID_REQUIRED', detail: '本次发信缺少稳定操作 ID。' } };
          args.operationId = createHash('sha256').update(JSON.stringify([ctx.roomId, ctx.turnId ?? ctx.requestId, tool.name, ctx.toolCallId])).digest('hex');
        }
        const result = await client.call(tool.remote, args, tool.write === true, ctx.signal);
        if (result.ok && tool.name === 'family_send') return { ok: true, value: { ...result.value, operationId: args.operationId } };
        return result;
      },
      toModel: value => tool.project ? tool.project(value) : value,
    }));
  }
}

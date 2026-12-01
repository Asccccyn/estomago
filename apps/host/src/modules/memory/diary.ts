import contract from '../../integrations/mariposa/contracts/capabilities.v1.json' with { type: 'json' };
import type { MariposaClient } from '../../integrations/mariposa/client.ts';
import type { HostToolSpec, ToolExecContext, ToolExecResult } from '../../capabilities/contracts.ts';
import type { CapabilityDescriptor } from '../../capabilities/registry.ts';
import { toolCapability } from '../../capabilities/domain-factory.ts';
import { originTriggerFromContext } from '../../runtime/origin-trigger.ts';
import { validDiaryReceipt } from '../../../../../packages/contracts/src/diary-receipts.mjs';
import { diaryCoverage } from '../../memory-surfacing/window-coverage.ts';

type DiaryToolName = 'diary_read' | 'diary_write' | 'diary_pin' | 'diary_delete';
type Schema = { properties: Record<string, unknown>; required?: string[]; [key: string]: unknown };

function schema(action: string): Schema {
  const found = contract.capabilities.find(cap => cap.canonical_name === `memory.diary.${action}`)?.input_schema;
  if (!found) throw new Error(`MARIPOSA_DIARY_CONTRACT_MISSING:${action}`);
  return found as Schema;
}
const keySchema = { type: 'string', minLength: 1, maxLength: 256, description: '此次操作的唯一键；结果未知或重试时沿用同一键及同一组内容。' };
const includeReadSchema = { type: 'boolean', description: '可选：默认 false（只看新未读日记；查看自己写的 author=jiaming 时默认列出最近日记）。传 true 可翻阅已读历史日记。' };

/** Business rules are imported from M. Only tool selection, minimal model projection and retry identity belong to E. */
export function diaryDefinition(name: DiaryToolName): HostToolSpec {
  if (name === 'diary_pin') {
    const input = schema('pin');
    return { type: 'function', function: { name,
      description: '把任一方的日记带入下次开窗（含标题、日期、心情、正文、我们的话），或取消携带。设 pinned=true/false；共享最多10条，其中宿主用户写的最多5条，char写的无额外个人限额。满额时先明确取消某篇pin，再选择新的；取消pin不删除日记。',
      parameters: { ...input, properties: { ...input.properties, idempotency_key: keySchema }, required: [...(input.required ?? []), 'idempotency_key'] },
    } };
  }
  if (name === 'diary_delete') {
    const actions = ['delete', 'requests', 'decide', 'withdraw'] as const;
    const capMap = { delete: 'delete', requests: 'delete.list', decide: 'delete.decide', withdraw: 'delete.withdraw' } as const;
    const inputs = actions.map(action => schema(capMap[action]));
    const properties = Object.assign({}, ...inputs.map(input => input.properties), { idempotency_key: keySchema });
    return { type: 'function', function: { name,
      description: '管理日记删除生命周期：delete 删自己写的日记直接物理删除，删对方写的须填 reason 发起审批；requests 查删除审批列表；decide 由原作者审批对方申请（approve 物理删除 / reject 必填 rejection_reason）；withdraw 撤回自己发起的待审批申请。写动作需带 idempotency_key。',
      parameters: {
        type: 'object', additionalProperties: false,
        properties: { action: { type: 'string', enum: [...actions] }, ...properties },
        required: ['action'],
        allOf: actions.map((action, index) => ({
          if: { properties: { action: { const: action } }, required: ['action'] },
          then: {
            ...inputs[index],
            properties: {
              ...inputs[index]!.properties,
              action: { const: action },
              ...(action !== 'requests' ? { idempotency_key: keySchema } : {}),
            },
            required: [...(inputs[index]!.required ?? []), 'action', ...(action !== 'requests' ? ['idempotency_key'] : [])],
          },
        })),
      },
    } };
  }
  const actions = name === 'diary_read' ? ['list', 'get'] : ['create', 'update'];
  const inputs = actions.map(action => {
    const s = schema(action);
    if (name === 'diary_read' && action === 'list') {
      const { unread_only: _unread, references_only: _references, ...restProps } = s.properties;
      return { ...s, properties: { ...restProps, include_read: includeReadSchema } };
    }
    if (name === 'diary_read' && action === 'get') {
      const { mark_read: _mark, ...restProps } = s.properties;
      return { ...s, properties: restProps };
    }
    return s;
  });
  const shared = name === 'diary_write' ? { idempotency_key: keySchema } : {};
  const properties = Object.assign({}, ...inputs.map(input => input.properties), shared);
  return { type: 'function', function: { name,
    description: name === 'diary_read'
      ? '直接翻阅日记，不进行召回。先用 action=list 只拿标题和写入日期（默认只看新未读日记；查自己写的 author=jiaming 默认给最近标题日期；传 include_read=true 可翻历史已读），挑中后再用 action=get 按 memory_id 读正文、心情与我们的话并自动标记已读。'
      : '写或修订自己的日记，正本保存在 Mariposa，直接用中文汉字撰写。create 写一篇新日记，按首次保存时间记上海日期；update 带 memory_id 和 expected_version 编辑自己的同一篇日记，修改不提醒。mood 和 our_words（说话人、文字）可选，省略即保留原值。日记话语独立于聊天原文。',
    parameters: {
      type: 'object', additionalProperties: false,
      properties: { action: { type: 'string', enum: actions }, ...properties },
      required: ['action', ...(name === 'diary_write' ? ['idempotency_key'] : [])],
      allOf: actions.map((action, index) => ({
        if: { properties: { action: { const: action } }, required: ['action'] },
        then: { ...inputs[index], properties: { ...inputs[index]!.properties, action: { const: action }, ...shared } },
      })),
    },
  } };
}

async function executeDiary(client: MariposaClient | null, name: DiaryToolName, input: Record<string, unknown>, ctx: ToolExecContext): Promise<ToolExecResult> {
  if (!client?.isConfigured()) return { ok: false, output: { error_code: 'MARIPOSA_CLIENT_UNAVAILABLE' } };
  const signal = ctx.signal ? AbortSignal.any([ctx.signal, AbortSignal.timeout(10_000)]) : AbortSignal.timeout(10_000);
  const m = client.withSignal(signal).withOriginTrigger(originTriggerFromContext(ctx));
  const { action, idempotency_key, include_read, ...payload } = input;
  const write = name === 'diary_write' || name === 'diary_pin' || (name === 'diary_delete' && action !== 'requests');
  try {
    let result;
    if (name === 'diary_read') {
      if (action === 'get') {
        result = await m.diaryGet(String(payload.memory_id), { markRead: true });
      } else {
        const author = typeof payload.author === 'string' ? payload.author : undefined;
        // 默认只看新未读日记；查自己写的(author=jiaming)或查已 pin(pinned=true) 时默认给标题日期列表（不返回空）
        const unreadOnly = typeof include_read === 'boolean'
          ? !include_read
          : author !== 'jiaming' && payload.pinned !== true;
        result = await m.diaryList({ ...payload, unread_only: unreadOnly });
      }
    } else if (name === 'diary_delete') {
      if (action === 'requests') {
        result = await m.diaryDeleteList(payload as { status?: string; memory_id?: string; role?: 'all' | 'approver' | 'requester' });
      } else {
        const capAction = action === 'decide' ? 'delete.decide' : action === 'withdraw' ? 'delete.withdraw' : 'delete';
        result = await m.diaryWrite(capAction, payload, String(idempotency_key));
      }
    } else {
      result = await m.diaryWrite(name === 'diary_pin' ? 'pin' : action as 'create' | 'update', payload, String(idempotency_key));
    }
    if (!result.ok) {
      const unknown = write && (result.httpStatus >= 500
        || result.httpStatus === 429 && !['RATE_LIMITED', 'QUOTA_EXCEEDED'].includes(result.code));
      return { ok: false, output: {
        error_code: unknown ? 'DIARY_OUTCOME_UNKNOWN' : result.code,
        ...(result.detail ? { detail: result.detail } : {}),
        ...(write ? { idempotency_key, ...(unknown ? { message: '沿用同一操作键与原内容重试，不要另建一篇。' } : {}) } : {}),
      } };
    }
    const output = result.result;
    if (write) {
      const receiptAction = name === 'diary_pin' ? 'pin' : name === 'diary_delete' && action !== 'delete'
        ? 'delete.' + action : String(action);
      if (!validDiaryReceipt(receiptAction, payload, 'jiaming', output)) throw Error('DIARY_RECEIPT_INVALID');
    }
    let coverageAdditions: ReturnType<typeof diaryCoverage> = [];
    if (name === 'diary_read' && action === 'get' && output.memory_id === payload.memory_id) {
      coverageAdditions = diaryCoverage('read', output.memory_id, output.version, output.text);
    } else if (name === 'diary_write') {
      coverageAdditions = diaryCoverage('write', output.memory_id, output.version, JSON.stringify(payload));
    }
    return { ok: true, output, ...(coverageAdditions.length ? { coverageAdditions } : {}) };
  } catch {
    return { ok: false, output: { error_code: write ? 'DIARY_OUTCOME_UNKNOWN' : 'MARIPOSA_UNREACHABLE',
      ...(write ? { idempotency_key, message: '结果暂时未知，沿用同一操作键与原内容重试。' } : {}) } };
  }
}

function projectWords(raw: unknown): Array<Record<string, unknown>> | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  return raw.map((word: Record<string, unknown>) => ({
    word_id: word.word_id, speaker: word.speaker, text: word.text,
  }));
}

function projectDeleteRequest(req: Record<string, unknown>): Record<string, unknown> {
  const keys = ['request_id', 'memory_id', 'original_title', 'written_date', 'author',
    'requester_principal', 'approver_principal', 'reason', 'status', 'rejection_reason'];
  return Object.fromEntries(keys.filter(k => req[k] !== undefined && req[k] !== null).map(k => [k, req[k]]));
}

/** 极简模型投影：按动作只给必要字段，list 绝不泄露正文 excerpt，get 聚焦正文/心情/我们的话。 */
function diaryToModel(name: DiaryToolName, value: Record<string, unknown>, input: Record<string, unknown>): Record<string, unknown> {
  if (name === 'diary_read') {
    if (input.action === 'get') {
      const out: Record<string, unknown> = {
        memory_id: value.memory_id,
        version: value.version,
        text: value.text,
      };
      if (typeof value.mood === 'string' && value.mood.trim()) out.mood = value.mood;
      const words = projectWords(value.our_words);
      if (words) out.our_words = words;
      return out;
    }
    // action=list：只给挑选所需的最小目录（ID、标题、写入日期、作者 + 分页）
    const items = Array.isArray(value.items)
      ? value.items.map((item: Record<string, unknown>) => ({
          memory_id: item.memory_id,
          original_title: item.original_title,
          written_date: item.written_date,
          author: item.author,
        }))
      : [];
    return {
      items,
      has_more: Boolean(value.has_more),
      ...(value.next_cursor ? { next_cursor: value.next_cursor } : {}),
    };
  }
  if (name === 'diary_pin') {
    return {
      memory_id: value.memory_id,
      pinned: value.pinned,
      ...(value.pin_summary !== undefined ? { pin_summary: value.pin_summary } : {}),
    };
  }
  if (name === 'diary_delete') {
    if (input.action === 'requests') {
      const items = Array.isArray(value.items)
        ? value.items.map((r: Record<string, unknown>) => projectDeleteRequest(r))
        : [];
      return { items };
    }
    const out: Record<string, unknown> = {};
    for (const k of ['memory_id', 'request_id', 'status', 'deleted']) {
      if (value[k] !== undefined) out[k] = value[k];
    }
    if (value.request && typeof value.request === 'object') {
      out.request = projectDeleteRequest(value.request as Record<string, unknown>);
    }
    return out;
  }
  // diary_write
  const out: Record<string, unknown> = {
    memory_id: value.memory_id,
    version: value.version,
    author: value.author,
    written_date: value.written_date,
    original_title: value.original_title,
    pinned: value.pinned,
  };
  if (typeof value.mood === 'string' && value.mood.trim()) out.mood = value.mood;
  return out;
}

export function registerDiaryCapabilities(registry: { register(d: CapabilityDescriptor<any, any>): void }, client: MariposaClient | null): void {
  const specs: Array<{ name: DiaryToolName; label: string; hb?: 'diary_write' | 'diary_pin' | 'diary_delete' }> = [
    { name: 'diary_read', label: '读日记' },
    { name: 'diary_write', label: '写日记', hb: 'diary_write' },
    { name: 'diary_pin', label: '日记携带', hb: 'diary_pin' },
    { name: 'diary_delete', label: '删日记', hb: 'diary_delete' },
  ];
  for (const [index, spec] of specs.entries()) {
    registry.register(toolCapability({ owner: 'memory', id: spec.name, baselineOrder: 80 + index,
      definition: () => diaryDefinition(spec.name), memoryOnlyAllowed: true, free: true,
      label: spec.label,
      heartbeatAction: input => spec.name === 'diary_delete' && input.action === 'requests' ? undefined : spec.hb,
      run: (input: Record<string, unknown>, ctx) => executeDiary(client, spec.name, input, ctx),
      toModel: (value, input) => diaryToModel(spec.name, value as Record<string, unknown>, input as Record<string, unknown>),
    }));
  }
}

import contract from '../../integrations/mariposa/contracts/capabilities.v1.json' with { type: 'json' };
import type { MariposaClient } from '../../integrations/mariposa/client.ts';
import type { HostToolSpec, ToolExecContext, ToolExecResult } from '../../capabilities/contracts.ts';
import type { CapabilityDescriptor } from '../../capabilities/registry.ts';
import { toolCapability } from '../../capabilities/domain-factory.ts';
import { originTriggerFromContext } from '../../runtime/origin-trigger.ts';

type Schema = { properties: Record<string, unknown>; required?: string[]; [key: string]: unknown };
function schema(action: string): Schema {
  const found = contract.capabilities.find(cap => cap.canonical_name === `memory.diary.${action}`)?.input_schema;
  if (!found) throw new Error('MARIPOSA_DIARY_CONTRACT_MISSING');
  return found as Schema;
}
const keySchema = { type: 'string', minLength: 1, maxLength: 256, description: '此次操作的唯一键；结果未知或重试时沿用同一键及同一组内容。' };

/** Business rules are imported from M. Only tool selection and retry identity belong to E. */
export function diaryDefinition(name: 'diary_read' | 'diary_write' | 'diary_pin'): HostToolSpec {
  if (name === 'diary_pin') {
    const input = schema('pin');
    return { type: 'function', function: { name,
      description: '把任一方的日记带入下次开窗，或取消携带。设 pinned=true/false；共享最多10条，其中宿主用户写的最多5条，char写的无额外个人限额。满额时先明确取消某篇pin，再选择新的；取消pin不删除日记。',
      parameters: { ...input, properties: { ...input.properties, idempotency_key: keySchema }, required: [...(input.required ?? []), 'idempotency_key'] },
    } };
  }
  const actions = name === 'diary_read' ? ['list', 'get'] : ['create', 'update'];
  const inputs = actions.map(action => schema(action));
  const shared = name === 'diary_write' ? { idempotency_key: keySchema } : {};
  const properties = Object.assign({}, ...inputs.map(input => input.properties), shared);
  return { type: 'function', function: { name,
    description: name === 'diary_read'
      ? '直接翻阅两人的日记，不进行召回。action=list可按作者或pinned筛选；action=get按memory_id读全文、当前版本与原话。列表返回当前pin名额。'
      : '写或修订日记，正本保存到Mariposa。create写你自己的新日记，update可修订任一方日记并保留原作者，带memory_id和expected_version。日期自动记上海当天写入日期，不能补档或删除。our_words可选填说话人与原话，无需绑定聊天原文；编辑省略则保留，传数组则更新整组。',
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

async function executeDiary(client: MariposaClient | null, name: 'diary_read' | 'diary_write' | 'diary_pin', input: Record<string, unknown>, ctx: ToolExecContext): Promise<ToolExecResult> {
  if (!client?.isConfigured()) return { ok: false, output: { error_code: 'MARIPOSA_CLIENT_UNAVAILABLE' } };
  const signal = ctx.signal ? AbortSignal.any([ctx.signal, AbortSignal.timeout(10_000)]) : AbortSignal.timeout(10_000);
  const m = client.withSignal(signal).withOriginTrigger(originTriggerFromContext(ctx));
  const { action, idempotency_key, ...payload } = input;
  const write = name !== 'diary_read';
  try {
    const result = !write
      ? action === 'get' ? await m.diaryGet(String(payload.memory_id)) : await m.diaryList(payload)
      : await m.diaryWrite(name === 'diary_pin' ? 'pin' : action as 'create' | 'update', payload, String(idempotency_key));
    if (!result.ok) {
      const unknown = write && (result.httpStatus >= 500
        || result.httpStatus === 429 && !['RATE_LIMITED', 'QUOTA_EXCEEDED'].includes(result.code));
      return { ok: false, output: {
        error_code: unknown ? 'DIARY_OUTCOME_UNKNOWN' : result.code,
        ...(result.detail ? { detail: result.detail } : {}),
        ...(write ? { idempotency_key, ...(unknown ? { message: '沿用同一操作键与原内容重试，不要另建一篇。' } : {}) } : {}),
      } };
    }
    return { ok: true, output: result.result };
  } catch {
    return { ok: false, output: { error_code: write ? 'DIARY_OUTCOME_UNKNOWN' : 'MARIPOSA_UNREACHABLE',
      ...(write ? { idempotency_key, message: '结果暂时未知，沿用同一操作键与原内容重试。' } : {}) } };
  }
}

function diaryToModel(value: Record<string, unknown>): Record<string, unknown> {
  const keys = ['memory_id', 'version', 'author', 'written_date', 'original_title', 'text', 'excerpt',
    'pinned', 'pin_summary', 'count', 'has_more', 'next_cursor'];
  const out = Object.fromEntries(keys.filter(key => value[key] !== undefined).map(key => [key, value[key]]));
  if (Array.isArray(value.items)) out.items = value.items.map(diaryToModel);
  if (Array.isArray(value.our_words)) out.our_words = value.our_words.map(word => ({
    word_id: word.word_id, speaker: word.speaker, text: word.text,
  }));
  return out;
}

export function registerDiaryCapabilities(registry: { register(d: CapabilityDescriptor<any, any>): void }, client: MariposaClient | null): void {
  for (const [index, name] of (['diary_read', 'diary_write', 'diary_pin'] as const).entries()) {
    registry.register(toolCapability({ owner: 'memory', id: name, baselineOrder: 80 + index,
      definition: () => diaryDefinition(name), memoryOnlyAllowed: true, free: true,
      label: name === 'diary_read' ? '读日记' : name === 'diary_write' ? '写日记' : '日记携带',
      ...(name !== 'diary_read' ? { heartbeatAction: name } : {}),
      run: (input: Record<string, unknown>, ctx) => executeDiary(client, name, input, ctx),
      toModel: diaryToModel,
    }));
  }
}

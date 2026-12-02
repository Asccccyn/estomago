import { isDeepStrictEqual } from 'node:util';
import type { HostToolSpec } from './contracts.ts';

// These suffixes appeared outside complete objects in native SDK calls.
const MODEL_ARGUMENT_SUFFIXES = new Map([
  ['content_album_entry_write', '}'],
  ['memory_recall', '</invoke>'],
]);

// The model-authored text consumed by each write path. IDs, enums, verbatim
// source selectors and artifact code are represented by their own contracts.
const PROSE_FIELDS = new Map<string, readonly string[]>([
  ['memory_hold', ['original_title', 'text', 'mood_tags', 'mood_note']],
  ['memory_update', ['original_title', 'text']],
  ['diary_write', ['original_title', 'text', 'mood', 'our_words[].text']],
  ['diary_delete', ['reason', 'rejection_reason']],
  ['memory_open', ['text']],
  ['memory_correct', ['note', 'custom_label', 'replacement.custom_label', 'replacement.reverse_label']],
  ['memory_relations', ['custom_label']],
  ['memory_i_write', ['text', 'content', 'change_reason']],
  ['plans_write', ['title', 'text', 'content']],
  ['deletion_review', ['rejection_reason']],
  ['episode_apply', ['label', 'note']],
  ['wake_manage', ['note']],
  ['identity_milestone_write', ['text', 'change_reason']],
  ['conversation_archive', ['note']],
  ['content_post_create', ['title', 'text', 'body']],
  ['content_comment_create', ['text', 'body']],
  ['content_album_entry_write', ['caption', 'meaning']],
  ['wishstar_write_star', ['text', 'content', 'mood_type', 'mood_text', 'note']],
  ['wishstar_offer_star', ['message']],
  ['wishstar_reply_star', ['text']],
  ['chat_send_text', ['text']],
  ['chat_send_attachment', ['text', 'content']],
  ['chat_send_voice', ['text', 'tts_script', 'direction']],
  ['voice_design', ['display_name', 'description', 'sample_text', 'default_direction', 'text', 'direction']],
  ['image_generate', ['prompt', 'title']],
  ['reading_add_annotation', ['content']],
  ['reading_reply_thread', ['content']],
]);

const LITERAL_HAN_GUIDE = '用中文撰写，中文直接填汉字。原文、专名和代码保留实际字符。';

export function describeLiteralHanFields(spec: HostToolSpec): HostToolSpec {
  const fields = PROSE_FIELDS.get(spec.function.name);
  const properties = spec.function.parameters.properties as Record<string, Record<string, unknown>> | undefined;
  if (!fields || !properties) return spec;
  let projected: typeof properties | undefined;
  const topFields = new Set(fields.map(path => path.split('.')[0]!.replace(/\[\]$/, '')));
  for (const field of topFields) {
    const property = properties[field];
    if (!property) continue;
    const description = typeof property.description === 'string' ? property.description : '';
    const arrayNested = fields
      .filter(path => path.startsWith(field + '[].'))
      .map(path => path.slice(field.length + 3));
    const objectNested = fields
      .filter(path => path.startsWith(field + '.'))
      .map(path => path.slice(field.length + 1));
    let updated: Record<string, unknown> = property;
    if (arrayNested.length > 0 && property.items && typeof property.items === 'object' && !Array.isArray(property.items)) {
      const items = property.items as Record<string, unknown>;
      const itemProps = items.properties as Record<string, Record<string, unknown>> | undefined;
      if (itemProps) {
        let nextItemProps: typeof itemProps | undefined;
        for (const sub of arrayNested) {
          const subProp = itemProps[sub];
          if (!subProp) continue;
          const subDesc = typeof subProp.description === 'string' ? subProp.description : '';
          if (subDesc.includes(LITERAL_HAN_GUIDE)) continue;
          (nextItemProps ??= { ...itemProps })[sub] = {
            ...subProp,
            description: [subDesc, LITERAL_HAN_GUIDE].filter(Boolean).join(' '),
          };
        }
        if (nextItemProps) updated = { ...updated, items: { ...items, properties: nextItemProps } };
      }
    }
    if (!description.includes(LITERAL_HAN_GUIDE)) {
      const nestedFields = [...objectNested, ...arrayNested];
      const guide = nestedFields.length > 0 ? nestedFields.join('、') + '：' + LITERAL_HAN_GUIDE : LITERAL_HAN_GUIDE;
      updated = { ...updated, description: [description, guide].filter(Boolean).join(' ') };
    }
    if (updated !== property) (projected ??= { ...properties })[field] = updated;
  }
  return projected ? { ...spec, function: { ...spec.function,
    parameters: { ...spec.function.parameters, properties: projected } } } : spec;
}

/** Recover the domain name and argument envelope from either supported tool protocol.
 * Authorization and validation still belong to the execution path. */
export function unwrapToolInvocation(name: string, raw: unknown): { name: string; arguments: unknown } {
  if (name === 'tool_invoke') {
    let envelope = raw;
    if (typeof raw === 'string') {
      try { envelope = JSON.parse(raw); } catch { envelope = null; }
    }
    if (envelope && typeof envelope === 'object' && 'name' in envelope && typeof envelope.name === 'string') {
      return { name: envelope.name, arguments: 'arguments' in envelope ? envelope.arguments : undefined };
    }
  }
  return { name, arguments: raw };
}

type SourceReviver = (this: object, key: string, value: unknown, context?: { source?: string }) => unknown;

export function decodeModelArguments(name: string, input: unknown, reviver?: SourceReviver): unknown {
  if (typeof input !== 'string') return input;
  const suffix = MODEL_ARGUMENT_SUFFIXES.get(name);
  if (!suffix && name !== 'memory_hold') return input;
  try {
    return JSON.parse(input, reviver);
  } catch {
    const trimmed = input.trimEnd();
    if (!suffix || !trimmed.endsWith(suffix)) return undefined;
    try {
      return JSON.parse(trimmed.slice(0, -suffix.length), reviver);
    } catch {
      return undefined;
    }
  }
}

const HAN = /\p{Script=Han}/u;
// Consume escaped backslashes as complete tokens; only a real JSON Unicode
// escape can encode a character. Match a surrogate pair before a single unit.
const JSON_ESCAPES = /\\(?:u(?:[dD][89aAbB][0-9a-fA-F]{2}\\u[dD][c-fC-F][0-9a-fA-F]{2}|[0-9a-fA-F]{4})|.)/gs;

function hasEscapedHan(source: string): boolean {
  for (const [escape] of source.matchAll(JSON_ESCAPES)) {
    if (escape.startsWith('\\u') && HAN.test(JSON.parse('"' + escape + '"'))) return true;
  }
  return false;
}

/** Require plain Han characters only for the current, provably matching
 * argument source. Code, references and literal reverse solidi stay intact. */
export function escapedHanArgumentField(
  name: string,
  args: Record<string, unknown>,
  source: string | undefined,
  viaInvoke: boolean,
): string | undefined {
  const fields = PROSE_FIELDS.get(name);
  if (!fields || !source?.includes('\\u')) return undefined;
  const escaped = new WeakMap<object, Set<string>>();
  const collect: SourceReviver = function (key, value, context) {
    if (typeof value === 'string' && context?.source && hasEscapedHan(context.source)) {
      const keys = escaped.get(this) ?? new Set<string>();
      keys.add(key);
      escaped.set(this, keys);
    }
    return value;
  };
  let value: unknown;
  try {
    const input = JSON.parse(source, collect);
    if (!viaInvoke) value = input;
    else if (input?.name === name) value = decodeModelArguments(name, input.arguments, collect);
  } catch {
    return undefined;
  }
  if (!isDeepStrictEqual(value, args)) return undefined;
  const object = value as Record<string, unknown>;
  return fields.find(path => {
    const arrayIdx = path.indexOf('[].');
    if (arrayIdx > 0) {
      const head = path.slice(0, arrayIdx);
      const nested = path.slice(arrayIdx + 3);
      const list = object[head];
      if (!Array.isArray(list)) return false;
      return list.some(elem => elem && typeof elem === 'object' && !Array.isArray(elem)
        && escaped.get(elem)?.has(nested));
    }
    const [head, nested] = path.split('.');
    if (!head) return false;
    const parent = nested === undefined ? object : object[head];
    if (!parent || typeof parent !== 'object' || Array.isArray(parent)) return false;
    const field = nested ?? head;
    const child = (parent as Record<string, unknown>)[field];
    return escaped.get(parent)?.has(field) || (Array.isArray(child) && escaped.has(child));
  });
}

import type { OrMessage } from '../../runtime/or-payload.ts';
import { unwrapToolInvocation } from '../../capabilities/model-arguments.ts';

/** Match a received detail to the exact call in a confirmed provider envelope. */
export function* activityDetails(messages: OrMessage[], receipts: ReadonlySet<string>) {
  const calls = new Map<string,string>();
  for (const message of messages) {
    if (message.role === 'assistant' && Array.isArray(message.tool_calls)) {
      for (const call of message.tool_calls) {
        calls.delete(call.id);
        try {
          const action = unwrapToolInvocation(call.function.name.replace(/^mcp__est__/,''), JSON.parse(call.function.arguments));
          const args = typeof action.arguments === 'string' ? JSON.parse(action.arguments) : action.arguments;
          if (action.name === 'partner_activity_list' && receipts.has(args?.receipt)) calls.set(call.id,args.receipt);
        } catch { /* Unrecognized calls do not establish an opening. */ }
      }
    }
    if (message.role !== 'tool' || typeof message.tool_call_id !== 'string') continue;
    const receipt = calls.get(message.tool_call_id);
    if (!receipt) continue;
    const text = typeof message.content === 'string' ? message.content : message.content?.find(block => block.type === 'text')?.text;
    if (typeof text !== 'string') continue;
    try {
      const detail = JSON.parse(text);
      if (typeof detail?.label === 'string' && typeof detail.related_content?.name === 'string')
        yield {receipt, detail};
    } catch { /* Truncated results cannot confirm a display. */ }
  }
}

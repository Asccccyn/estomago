// modules/voice/call-triggers.ts（语音升级 2026-11-27，协议 v3）：程序触发的通话话轮与播放事实。
//
// char在电话里的两类"自己开口"——接通开场、通话内主动发言——没有用户发言，由 Siren 的同一通话
// 控制器给出一次机会，经 /v1/chat/stream 的 trigger 送到这里；走与用户话轮相同的串行链、上下文、
// 工具约束与输出流。本文件只有纯逻辑：解析 trigger、给模型的事实文案、把 Siren 随话轮上报的
// "已生成 vs 她实际听到"整理成一条宿主事实。
import type { SubmitProgramFact } from './call-events.ts';

export type CallTriggerKind = 'call_opening' | 'proactive_opportunity';

export interface CallTrigger {
  kind: CallTriggerKind;
  eventId: string;
  opportunityId: string;
}

const TRIGGER_KINDS: ReadonlyArray<unknown> = ['call_opening', 'proactive_opportunity'];
const idText = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 128;

/** Siren 随话轮请求带来的 trigger；不合法返回 null */
export function parseCallTrigger(value: unknown): CallTrigger | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (!TRIGGER_KINDS.includes(v['kind']) || !idText(v['opportunity_id'])) return null;
  return { kind: v['kind'] as CallTriggerKind, eventId: typeof v['event_id'] === 'string' ? v['event_id'] : '', opportunityId: v['opportunity_id'] };
}

/** 机会的程序事实（唯一来源）：短、真实、允许不说，并说明通话回复出口语义 */
export const CALL_TRIGGER_FACTS: Record<CallTriggerKind, string> = {
  call_opening: '电话刚接通，她还没有说话。这是你的开场机会：想说的直接放在这轮回复里，她会在同一通电话里实时听到；' +
    '没有想说的也可以不说（回复留空）。简短就好，不要背台词。' +
    '聊天语音条是另一个动作，通话回复无需另外发送语音条。回复正文只放你要说的话，略去宿主的内部标记。',
  proactive_opportunity: '电话里安静了一会儿——她没有在说话，也不是在等你回答什么。这是你主动开口的一次机会：' +
    '有话就说，放在这轮回复里她会在同一通电话里实时听到；没什么要说的就不说（回复留空）。不要为了开口而开口。' +
    '聊天语音条是另一个动作，通话回复无需另外发送语音条。回复正文只放你要说的话，略去宿主的内部标记。',
};

/** 程序事实轮的 kind（program_fact_turns.kind），与 supervisor.admitProgramFact 对齐 */
export function callTriggerFactKind(trigger: CallTrigger): CallTriggerKind {
  return trigger.kind;
}

/** 机会的唯一消费标识：同一机会至多调度一次 */
export function callTriggerDedupeKey(trigger: CallTrigger): string {
  return `call_opportunity:${trigger.opportunityId}`;
}

/** 提交一次机会话轮（与其它程序事实同一入口） */
export function submitCallTrigger(submit: SubmitProgramFact, conversationId: string, trigger: CallTrigger): { turnId: string } | { deduplicated: true } {
  return submit(conversationId, callTriggerFactKind(trigger), CALL_TRIGGER_FACTS[trigger.kind], callTriggerDedupeKey(trigger));
}

interface PlaybackReport {
  responseId: string;
  segmentsTotal: number;
  segmentsDrained: number;
  partial: { sequence: number } | null;
  unplayedFrom: number | null;
  discarded: boolean;
}

function parsePlaybackReports(value: unknown): PlaybackReport[] {
  if (!Array.isArray(value)) return [];
  const out: PlaybackReport[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (!idText(r['response_id']) || typeof r['segments_total'] !== 'number' || typeof r['segments_drained'] !== 'number') continue;
    const partial = r['partial'] && typeof r['partial'] === 'object' && typeof (r['partial'] as Record<string, unknown>)['sequence'] === 'number'
      ? { sequence: Number((r['partial'] as Record<string, unknown>)['sequence']) } : null;
    out.push({
      responseId: r['response_id'],
      segmentsTotal: r['segments_total'],
      segmentsDrained: r['segments_drained'],
      partial,
      unplayedFrom: typeof r['unplayed_from'] === 'number' ? r['unplayed_from'] : null,
      discarded: r['discarded'] === true,
    });
  }
  return out;
}

/**
 * "已生成 vs 她实际听到"：片段粒度，没有词级对齐，不用百分比冒充已听字数。
 * 全部听完的回复不提；没有可报告的事实返回 null。
 */
export function playbackReportNote(value: unknown): string | null {
  const reports = parsePlaybackReports(value);
  const lines: string[] = [];
  for (const report of reports) {
    if (report.discarded) {
      lines.push('你上一条通话回复，她明确表示不用继续了：剩下的部分没有播给她听。');
      continue;
    }
    if (report.segmentsDrained >= report.segmentsTotal && !report.partial && report.unplayedFrom === null) continue;
    const parts: string[] = [];
    if (report.segmentsDrained > 0) parts.push(`她听到第 ${report.segmentsDrained} 段`);
    else parts.push('她一段都还没听到');
    if (report.partial) parts.push(`第 ${report.partial.sequence} 段只听到一半`);
    if (report.unplayedFrom !== null) {
      const unheard = report.segmentsTotal - report.unplayedFrom + 1;
      parts.push(unheard > 0 ? `第 ${report.unplayedFrom} 段起${unheard > 1 ? `的 ${unheard} 段` : ''}没有听到` : '最后一段没有听到');
    }
    lines.push(`你上一条通话回复共 ${report.segmentsTotal} 段：${parts.join('，')}。没听到的内容她并不知道。`);
  }
  return lines.length > 0 ? lines.join('\n') : null;
}

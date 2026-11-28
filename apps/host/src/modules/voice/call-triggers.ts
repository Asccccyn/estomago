// modules/voice/call-triggers.ts（语音升级 2026-11-27，协议 v3 + 2026-11-28 排障单修复）：
// 程序触发的通话话轮与无损播放实况。
//
// char在电话里的两类"自己开口"——接通开场、通话内主动发言——没有用户发言，由 Siren 的同一通话
// 控制器给出一次机会，经 /v1/chat/stream 的 trigger 送到这里；走与用户话轮相同的串行链、上下文、
// 工具约束与输出流。
// - 允许安静时提供明确的安静终止标记 [SILENT]，避免空回复触发 SDK 自动续答与重复计量；
// - playback_report 按 response 和逐段真实状态/采样进度说明播放器事实，不再自相矛盾、不再把任意部分播放
//   硬写成"听到一半"、不再从播放器渲染推断本人注意力。
import type { SubmitProgramFact } from './call-events.ts';

export type CallTriggerKind = 'call_opening' | 'proactive_opportunity';

export interface CallTrigger {
  kind: CallTriggerKind;
  eventId: string;
  opportunityId: string;
}

/** 主动开口/开场机会的安静终止标记：模型仅输出此标记时宿主不发布气泡也不合成语音，避免空输出触发 SDK 自动续答 */
export const CALL_SILENT_SENTINEL = '[SILENT]';

const TRIGGER_KINDS: ReadonlyArray<unknown> = ['call_opening', 'proactive_opportunity'];
const idText = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 128;

/** Siren 随话轮请求带来的 trigger；不合法返回 null */
export function parseCallTrigger(value: unknown): CallTrigger | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (!TRIGGER_KINDS.includes(v['kind']) || !idText(v['opportunity_id'])) return null;
  return { kind: v['kind'] as CallTriggerKind, eventId: typeof v['event_id'] === 'string' ? v['event_id'] : '', opportunityId: v['opportunity_id'] };
}

/** 机会的程序事实（唯一来源）：短、真实、允许不说，并说明通话回复出口语义与安静终止标记 */
export const CALL_TRIGGER_FACTS: Record<CallTriggerKind, string> = {
  call_opening: '电话刚接通，她还没有说话。这是你的开场机会：想说的直接放在这轮回复里，她会在同一通电话里实时听到；' +
    `没有想说的也可以保持安静（只需单独回复 ${CALL_SILENT_SENTINEL} 即可结束本轮，不会发出声音或聊天消息）。简短就好，不要背台词。` +
    '聊天语音条是另一个动作，通话回复无需另外发送语音条。回复正文只放你要说的话，略去宿主的内部标记。',
  proactive_opportunity: '电话里安静了一会儿——她没有在说话，也不是在等你回答什么。这是你主动开口的一次机会：' +
    `有话就说，放在这轮回复里她会在同一通电话里实时听到；没什么要说的就保持安静（只需单独回复 ${CALL_SILENT_SENTINEL} 即可结束本轮，不会发出声音或聊天消息）。不要为了开口而开口。` +
    '回复正文只放你要说的话，略去宿主的内部标记。',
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

type SegmentPlaybackState = 'unplayed' | 'sent' | 'drained' | 'partial' | 'failed' | 'cancelled' | 'unknown';

interface PlaybackSegmentFact {
  sequence: number;
  state: SegmentPlaybackState;
  playedSamples: number;
  totalSamples: number | null;
}

interface PlaybackReport {
  responseId: string;
  segmentsTotal: number;
  segmentsDrained: number;
  partial: { sequence: number; playedSamples: number | null; totalSamples: number | null } | null;
  unplayedFrom: number | null;
  discarded: boolean;
  segments: PlaybackSegmentFact[] | null;
}

const VALID_SEG_STATES = new Set<string>(['unplayed', 'sent', 'drained', 'partial', 'failed', 'cancelled', 'unknown']);

function parseNumberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function parsePlaybackReports(value: unknown): PlaybackReport[] {
  if (!Array.isArray(value)) return [];
  const out: PlaybackReport[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (!idText(r['response_id']) || typeof r['segments_total'] !== 'number' || typeof r['segments_drained'] !== 'number') continue;
    let partial: PlaybackReport['partial'] = null;
    if (r['partial'] && typeof r['partial'] === 'object') {
      const p = r['partial'] as Record<string, unknown>;
      if (typeof p['sequence'] === 'number' && Number.isFinite(p['sequence'])) {
        partial = {
          sequence: Number(p['sequence']),
          playedSamples: parseNumberOrNull(p['played_samples']),
          totalSamples: parseNumberOrNull(p['total_samples']),
        };
      }
    }
    let segments: PlaybackSegmentFact[] | null = null;
    if (Array.isArray(r['segments']) && r['segments'].length > 0) {
      const parsed: PlaybackSegmentFact[] = [];
      for (const s of r['segments']) {
        if (!s || typeof s !== 'object') continue;
        const so = s as Record<string, unknown>;
        if (typeof so['sequence'] !== 'number' || !Number.isFinite(so['sequence'])) continue;
        const st = typeof so['state'] === 'string' && VALID_SEG_STATES.has(so['state']) ? (so['state'] as SegmentPlaybackState) : 'unknown';
        parsed.push({
          sequence: Number(so['sequence']),
          state: st,
          playedSamples: parseNumberOrNull(so['played_samples']) ?? 0,
          totalSamples: parseNumberOrNull(so['total_samples']),
        });
      }
      if (parsed.length > 0) {
        parsed.sort((a, b) => a.sequence - b.sequence);
        segments = parsed;
      }
    }
    out.push({
      responseId: r['response_id'],
      segmentsTotal: r['segments_total'],
      segmentsDrained: r['segments_drained'],
      partial,
      unplayedFrom: typeof r['unplayed_from'] === 'number' ? r['unplayed_from'] : null,
      discarded: r['discarded'] === true,
      segments,
    });
  }
  return out;
}

/** 把升序段号列表压缩成可读标签（如 [1,2,4] → "1、2、4"；[1,2,3,4] → "1–4"） */
function formatSeqList(seqs: number[]): string {
  if (seqs.length === 0) return '';
  const ranges: string[] = [];
  let start = seqs[0]!;
  let prev = start;
  const push = (a: number, b: number) => {
    if (a === b) ranges.push(`${a}`);
    else if (b === a + 1) ranges.push(`${a}、${b}`);
    else ranges.push(`${a}–${b}`);
  };
  for (let i = 1; i < seqs.length; i++) {
    const cur = seqs[i]!;
    if (cur === prev + 1) {
      prev = cur;
    } else {
      push(start, prev);
      start = cur;
      prev = cur;
    }
  }
  push(start, prev);
  return ranges.join('、');
}

function formatPartialProgress(playedSamples: number | null, totalSamples: number | null): string {
  if (playedSamples !== null && totalSamples !== null && totalSamples > 0) {
    const pct = Math.max(0, Math.min(100, Math.round((playedSamples / totalSamples) * 100)));
    return `仅播到约 ${pct}%（${playedSamples}/${totalSamples} 采样）`;
  }
  if (playedSamples !== null && playedSamples > 0) {
    return `仅播了部分（已播 ${playedSamples} 采样，总长未知）`;
  }
  return '仅播了部分（进度未知）';
}

/**
 * 播放器实况说明（片段粒度，按 response 与具体段号/区间无损表述）。
 * - 全部正常播完的回复不提；
 * - 保留已播、部分播（真实比例，不硬写"一半"）、失败、明确舍弃、未播与未知状态；
 * - 只陈述播放器渲染事实，不推断用户本人是否听见或是否知道。
 */
export function playbackReportNote(value: unknown): string | null {
  const reports = parsePlaybackReports(value);
  const lines: string[] = [];
  for (const report of reports) {
    const label = `回复 ${report.responseId}`;
    if (report.segments && report.segments.length > 0) {
      const drained = report.segments.filter((s) => s.state === 'drained').map((s) => s.sequence);
      const failed = report.segments.filter((s) => s.state === 'failed');
      const partial = report.segments.filter((s) => s.state === 'partial' || (s.state === 'sent' && s.playedSamples > 0));
      const cancelled = report.segments.filter((s) => s.state === 'cancelled').map((s) => s.sequence);
      const unknown = report.segments.filter((s) => s.state === 'unknown').map((s) => s.sequence);
      const pending = report.segments.filter((s) => s.state === 'unplayed' || (s.state === 'sent' && s.playedSamples === 0)).map((s) => s.sequence);

      if (!report.discarded && drained.length === report.segments.length) continue;

      const parts: string[] = [];
      if (drained.length > 0) parts.push(`第 ${formatSeqList(drained)} 段已播完`);
      else parts.push('尚无完整播完的段落');
      for (const seg of partial) {
        parts.push(`第 ${seg.sequence} 段${formatPartialProgress(seg.playedSamples, seg.totalSamples)}`);
      }
      for (const seg of failed) {
        if (seg.playedSamples > 0) {
          parts.push(`第 ${seg.sequence} 段播放失败（${formatPartialProgress(seg.playedSamples, seg.totalSamples)}）`);
        } else {
          parts.push(`第 ${seg.sequence} 段播放失败`);
        }
      }
      if (cancelled.length > 0) {
        parts.push(report.discarded ? `第 ${formatSeqList(cancelled)} 段因她明确要求停止继续而舍弃未播` : `第 ${formatSeqList(cancelled)} 段已取消未播`);
      }
      if (pending.length > 0) parts.push(`第 ${formatSeqList(pending)} 段尚未播完`);
      if (unknown.length > 0) parts.push(`第 ${formatSeqList(unknown)} 段播放状态未知`);
      const prefix = report.discarded ? `${label}（共 ${report.segments.length} 段，她明确表示不用继续）` : `${label}（共 ${report.segments.length} 段）`;
      lines.push(`播放器实况 · ${prefix}：${parts.join('；')}。`);
      continue;
    }

    // 兼容不含逐段明细的旧摘要：用“已播完数量”而非序数“听到第 N 段”，避免非连续失败区间产生自相矛盾
    if (report.discarded) {
      lines.push(`播放器实况 · ${label}（共 ${report.segmentsTotal} 段）：她明确表示不用继续，已播完 ${report.segmentsDrained} 段，其余已舍弃未播。`);
      continue;
    }
    if (report.segmentsDrained >= report.segmentsTotal && !report.partial && report.unplayedFrom === null) continue;
    const parts: string[] = [];
    if (report.segmentsDrained > 0) parts.push(`已播完 ${report.segmentsDrained}/${report.segmentsTotal} 段`);
    else parts.push(`已播完 0/${report.segmentsTotal} 段`);
    if (report.partial) {
      parts.push(`第 ${report.partial.sequence} 段${formatPartialProgress(report.partial.playedSamples, report.partial.totalSamples)}`);
    }
    if (report.unplayedFrom !== null) {
      const remaining = Math.max(0, report.segmentsTotal - report.segmentsDrained - (report.partial ? 1 : 0));
      if (remaining > 0 && report.segmentsDrained < report.unplayedFrom) {
        parts.push(`第 ${report.unplayedFrom} 段起有 ${remaining} 段未播完或失败`);
      } else {
        parts.push(`第 ${report.unplayedFrom} 段存在未播完或失败（缺逐段明细，其他段可能已播完）`);
      }
    }
    lines.push(`播放器实况 · ${label}（共 ${report.segmentsTotal} 段）：${parts.join('；')}。`);
  }
  return lines.length > 0 ? lines.join('\n') : null;
}

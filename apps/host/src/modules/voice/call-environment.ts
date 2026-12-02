// modules/voice/call-environment.ts（语音升级 2026-11-27，协议 v3，P6）：
// 活动通话的环境观察快照投影（带 TTL，只服务当前活动通话，不另建数据库、不冒充用户消息）。
//
// 权威正本在 oído；Siren 负责窗口生命周期并通过 /v1/call-events(environment_observation) 投递；
// 宿主只保留每个活动 call_id 的最新有效快照，在下一次符合条件的通话模型运行前注入精简事实：
// - 过期自动作废；挂断/结束立即清空，旧观察不进入下一通电话；
// - 不触发模型、不修改已开始的请求、不混入逐条语音深听（VoiceObservationService）。
export interface EnvironmentSoundEventDto {
  class: string;
  at: string;
  end_at?: string;
  duration: 'continuous' | 'short';
  uncertainty: 'low' | 'medium' | 'high';
  /** C13：跨窗沿用短事件保留其原始分析编号、采集代次、自身播放污染标记与原始有效期 */
  analysis_id?: string;
  capture_id?: string;
  possibly_contaminated?: boolean;
  contamination_ratio?: number;
  expires_at?: string;
}

export interface CallEnvironmentObservation {
  observation_id: string;
  analysis_id: string;
  capture_id?: string;
  version: number;
  window: { from: string; to: string };
  events: EnvironmentSoundEventDto[];
  coverage: { analyzed_s: number; gaps: Array<{ from: string; to: string; reason: string }> };
  possibly_contaminated: boolean;
  contamination_ratio?: number;
  source?: { method: string; model_version: string };
  expires_at: string;
}

const isIso = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));

export function parseEnvironmentObservation(raw: unknown): CallEnvironmentObservation | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (typeof o['observation_id'] !== 'string' || !o['observation_id']) return null;
  if (typeof o['analysis_id'] !== 'string' || !o['analysis_id']) return null;
  if (typeof o['version'] !== 'number' || !Number.isInteger(o['version']) || o['version'] < 0) return null;
  if (!isIso(o['expires_at'])) return null;
  const win = o['window'];
  if (!win || typeof win !== 'object' || !isIso((win as Record<string, unknown>)['from']) || !isIso((win as Record<string, unknown>)['to'])) return null;
  const cov = o['coverage'];
  if (!cov || typeof cov !== 'object' || typeof (cov as Record<string, unknown>)['analyzed_s'] !== 'number') return null;
  const rawEvents = Array.isArray(o['events']) ? o['events'] : [];
  const events: EnvironmentSoundEventDto[] = [];
  for (const item of rawEvents) {
    if (!item || typeof item !== 'object') continue;
    const e = item as Record<string, unknown>;
    if (typeof e['class'] !== 'string' || !e['class'] || !isIso(e['at'])) continue;
    const duration = e['duration'] === 'continuous' ? 'continuous' : 'short';
    const uncertainty = e['uncertainty'] === 'low' || e['uncertainty'] === 'medium' || e['uncertainty'] === 'high' ? e['uncertainty'] : 'high';
    const itemOut: EnvironmentSoundEventDto = { class: e['class'], at: e['at'], duration, uncertainty };
    if (isIso(e['end_at'])) itemOut.end_at = e['end_at'];
    if (typeof e['analysis_id'] === 'string' && e['analysis_id']) itemOut.analysis_id = e['analysis_id'];
    if (typeof e['capture_id'] === 'string' && e['capture_id']) itemOut.capture_id = e['capture_id'];
    if (typeof e['possibly_contaminated'] === 'boolean') itemOut.possibly_contaminated = e['possibly_contaminated'];
    if (typeof e['contamination_ratio'] === 'number' && Number.isFinite(e['contamination_ratio'])) {
      itemOut.contamination_ratio = e['contamination_ratio'];
    }
    if (isIso(e['expires_at'])) itemOut.expires_at = e['expires_at'];
    events.push(itemOut);
  }
  const rawGaps = Array.isArray((cov as Record<string, unknown>)['gaps']) ? ((cov as Record<string, unknown>)['gaps'] as unknown[]) : [];
  const gaps: Array<{ from: string; to: string; reason: string }> = [];
  for (const g of rawGaps) {
    if (!g || typeof g !== 'object') continue;
    const rec = g as Record<string, unknown>;
    if (isIso(rec['from']) && isIso(rec['to']) && typeof rec['reason'] === 'string') {
      gaps.push({ from: rec['from'], to: rec['to'], reason: rec['reason'] });
    }
  }
  const srcRaw = o['source'];
  let source: { method: string; model_version: string } | undefined;
  if (srcRaw && typeof srcRaw === 'object') {
    const s = srcRaw as Record<string, unknown>;
    if (typeof s['method'] === 'string' && s['method'] && typeof s['model_version'] === 'string' && s['model_version']) {
      source = { method: s['method'], model_version: s['model_version'] };
    }
  }
  const out: CallEnvironmentObservation = {
    observation_id: o['observation_id'],
    analysis_id: o['analysis_id'],
    version: o['version'],
    window: { from: (win as Record<string, unknown>)['from'] as string, to: (win as Record<string, unknown>)['to'] as string },
    events,
    coverage: { analyzed_s: (cov as Record<string, unknown>)['analyzed_s'] as number, gaps },
    possibly_contaminated: o['possibly_contaminated'] === true,
    expires_at: o['expires_at'],
  };
  if (typeof o['capture_id'] === 'string' && o['capture_id']) out.capture_id = o['capture_id'];
  if (typeof o['contamination_ratio'] === 'number' && Number.isFinite(o['contamination_ratio'])) {
    out.contamination_ratio = o['contamination_ratio'];
  }
  if (source) out.source = source;
  return out;
}

const ENV_CLASS_LABELS: Record<string, string> = {
  nearby_speech: '旁边有人在说话',
  speech: '附近人声',
  cat_meow: '猫声（猫叫/呼噜等）',
  dog_bark: '狗声（犬吠/呜咽等）',
  traffic: '交通工具/车流声（含道路/轨道/航空）',
  rain: '风雨/雷雨声',
  music: '音乐/歌声',
  laughter: '笑声',
  cough_sneeze: '咳嗽/清嗓/喷嚏/吸鼻',
  keyboard_typing: '键盘/打字声',
  door_knock: '门声/门铃/敲门声',
  low_freq_ambient: '低频持续背景声',
  continuous_ambient_sound: '持续背景声',
  short_transient_sound: '短促声响',
};

export class CallEnvironmentStore {
  private readonly byCall = new Map<string, CallEnvironmentObservation>();

  record(callId: string, obs: CallEnvironmentObservation): boolean {
    const existing = this.byCall.get(callId);
    if (existing && obs.version < existing.version) return false;
    this.byCall.set(callId, obs);
    return true;
  }

  clear(callId: string): void {
    this.byCall.delete(callId);
  }

  getActive(callId: string, nowMs = Date.now()): CallEnvironmentObservation | null {
    const obs = this.byCall.get(callId);
    if (!obs) return null;
    if (Date.parse(obs.expires_at) <= nowMs) {
      this.byCall.delete(callId);
      return null;
    }
    return obs;
  }

  /** 生成给模型的精简环境观察事实；无有效观察或无检出事件/缺口时返回 null（C13：逐项表达真实来源与播放污染标记） */
  snapshotNote(callId: string, nowMs = Date.now()): string | null {
    const obs = this.getActive(callId, nowMs);
    return obs ? environmentNote(obs, nowMs) : null;
  }
}

/** Render only the authenticated observation attached to this spoken turn. */
export function environmentNote(obs: CallEnvironmentObservation, nowMs = Date.now()): string | null {
  if (Date.parse(obs.expires_at) <= nowMs) return null;
  const activeEvents = obs.events.filter((ev) => !ev.expires_at || Date.parse(ev.expires_at) > nowMs);
  if (activeEvents.length === 0 && obs.coverage.gaps.length === 0) return null;
  const parts: string[] = [];
  for (const ev of activeEvents.slice(0, 6)) {
    const kind = ev.duration === 'continuous' ? '持续背景声' : `刚才(${ev.at})听到短促声音`;
    const label = ENV_CLASS_LABELS[ev.class] ?? ev.class;
    const evAnalysisId = ev.analysis_id ?? obs.analysis_id;
    const evContaminated = ev.possibly_contaminated !== undefined ? ev.possibly_contaminated : obs.possibly_contaminated;
    const meta: string[] = [`不确定度:${ev.uncertainty}`];
    if (evAnalysisId !== obs.analysis_id) meta.push(`来源:oído ${evAnalysisId}`);
    if (evContaminated) meta.push('可能受自身播放声音污染');
    parts.push(`${kind}:${label}(${ev.class}，${meta.join('，')})`);
  }
  const notes: string[] = [`通话环境观察（oído ${obs.analysis_id}，覆盖约 ${obs.coverage.analyzed_s} 秒，截止 ${obs.expires_at}）：`];
  if (parts.length > 0) notes.push(parts.join('；') + '。');
  if (obs.possibly_contaminated) notes.push('注意：该窗口与你的播放有重叠，可能受自身播放声音污染。');
  if (obs.coverage.gaps.length > 0) notes.push(`存在 ${obs.coverage.gaps.length} 段未分析覆盖的缺口（不可据此断言期间安静）。`);
  notes.push('仅为信号/声学参考，不是她的话；不得据此断言具体地址、特定人物或某只宠物。');
  return notes.join('');
}

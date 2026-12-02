import type { Db } from '../db/connection.ts';
import type { MariposaClient } from '../integrations/mariposa/client.ts';
import { sha256Hex } from '../util/id.ts';
import { diaryCoverage } from './window-coverage.ts';

const PREFIX = '开窗资料\n下面的「我」、记忆和计划供你阅读。';
const HEADINGS = [
  '\n\n携带的日记\n这些是你们选中带入本窗口的日记（含标题、写入日期、心情、正文和我们的话）。写入日期是实际落笔日期。日记不参与召回，可用 diary_read 翻阅、diary_write 修改、diary_pin 选择或取消下次开窗携带、diary_delete 管理删除。\n\n',
  '\n\n携带的日记\n这些是你们选中带入本窗口的日记。写入日期是实际落笔日期。日记不参与召回，可用 diary_read 翻阅、diary_write 修改、diary_pin 选择或取消下次开窗携带。\n\n',
];

function systemTexts(json: string): string[] {
  const value = JSON.parse(json);
  const messages = Array.isArray(value) ? value : value.messages;
  return (messages ?? []).filter((m: {role:string}) => m.role === 'system').flatMap((m: {content:unknown}) =>
    typeof m.content === 'string' ? [m.content] : Array.isArray(m.content)
      ? m.content.filter(b => b.type === 'text' && typeof b.text === 'string').map(b => b.text) : []);
}

type Marker = {id:string; version:number; bodyStart:number; markerStart:number; day:string};
function oldMarkers(block: string): Marker[] {
  if (!block.startsWith(PREFIX)) return [];
  const heading = HEADINGS.find(text => block.includes(text));
  if (!heading) return [];
  const start = block.indexOf(heading) + heading.length;
  const section = block.slice(start);
  const markers: Marker[] = [];
  // Only the old host's title / attributed date / stable ID header is an
  // identification hint. A naked ID in a diary or another system block is not.
  const header = /(?:^|\n)([^\n]+?) · 写入日期 (\d{4}-\d{2}-\d{2})(?: · 心情：[\s\S]*?)?\n日记 ID (\d{5}) · 版本 ([1-9]\d*)\n/g;
  for (const m of section.matchAll(header)) {
    markers.push({id:m[3]!,version:Number(m[4]),day:m[2]!,markerStart:start+m.index!,bodyStart:start+m.index!+m[0].length});
  }
  return markers;
}

/** v96 froze rendered text before pin identities were recorded. Verify against
 * the source without marking it read or consulting today's pin list. Keep only
 * an ID, a range and the hash of the frozen block in the existing manifest. */
export async function recoverLegacyDiaryOpenings(db: Db, source: Pick<MariposaClient,'diaryGet'|'isConfigured'>) {
  const report = {verified:0,unverified:0};
  const windows = db.prepare(`SELECT w.id,t.messages_json FROM windows w JOIN conversations c ON c.active_window_id=w.id
    JOIN window_trajectories t ON t.window_id=w.id WHERE w.status='ACTIVE'
    AND w.created_at <= (SELECT applied_at FROM schema_migrations WHERE version=99)`).all() as {id:string;messages_json:string}[];
  for (const w of windows) {
    const current = systemTexts(w.messages_json).filter(s => s.startsWith(PREFIX) && HEADINGS.some(heading => s.includes(heading)));
    if (!current.length) continue;
    const rows = db.prepare(`SELECT id,COALESCE(payload_wire_json,payload_json) payload FROM (
      SELECT id,payload_wire_json,payload_json FROM provider_requests WHERE window_id=? AND sent_at IS NOT NULL
      AND purpose IN ('chat','proactive_turn','cache_keepalive') ORDER BY sent_at DESC,rowid DESC LIMIT 1)
      UNION ALL SELECT id,COALESCE(payload_wire_json,payload_json) FROM (
      SELECT id,payload_wire_json,payload_json FROM provider_requests WHERE window_id=? AND sent_at IS NULL
      AND purpose IN ('chat','proactive_turn','cache_keepalive') ORDER BY rowid DESC LIMIT 1)`).all(w.id,w.id) as {id:string;payload:string}[];
    for (const block of current) {
      const request = rows.find(r => systemTexts(r.payload).includes(block));
      if (!request) continue;
      const hash = sha256Hex(block);
      const previous = db.prepare(`SELECT p.id,j.key AS idx,j.value AS record FROM provider_requests p,
        json_each(p.seen_manifest_json) j WHERE p.window_id=? AND j.type='object'
        AND json_extract(j.value,'$.legacy_diary_opening')=? LIMIT 1`).get(w.id,hash) as {id:string;idx:number;record:string}|undefined;
      const old = previous ? JSON.parse(previous.record) : undefined;
      if (old && !old.legacy_diary_unverified.length) continue;
      const ranges: ReturnType<typeof diaryCoverage> = old?.window_coverage ?? [];
      const verified = new Set(ranges.map(r => r.resource_ref.slice('diary:pin:'.length)));
      const unresolved = new Set<string>();
      const retryIds = old ? new Set<string>(old.legacy_diary_unverified) : null;
      const markers = oldMarkers(block);
      const signal = AbortSignal.timeout(3000);
      let bodyEnd = -1, requests = 0;
      for (const mark of markers) {
        // A header quoted inside an independently verified body is ordinary prose.
        if (mark.markerStart < bodyEnd || verified.has(mark.id) || (retryIds && !retryIds.has(mark.id))) continue;
        let body: string | undefined;
        if (source.isConfigured() && !signal.aborted && requests < 10) {
          requests++;
          try {
            const result = await source.diaryGet(mark.id,{markRead:false,signal});
            if (result.ok && result.result.memory_id === mark.id && result.result.version === mark.version
                && result.result.written_date === mark.day && typeof result.result.text === 'string') body=result.result.text;
          } catch { /* An unconfirmed old candidate stays local to this frozen block. */ }
        }
        if (body?.trim() && block.startsWith(body,mark.bodyStart)
            && [undefined,'\n'].includes(block[mark.bodyStart+body.length])) {
          ranges.push(...diaryCoverage('pin',mark.id,mark.version,body));
          verified.add(mark.id); unresolved.delete(mark.id); bodyEnd=mark.bodyStart+body.length;
        } else unresolved.add(mark.id);
      }
      report.verified += verified.size;
      report.unverified += unresolved.size;
      const record = JSON.stringify({legacy_diary_opening:hash,window_coverage_block:hash,window_coverage:ranges,legacy_diary_unverified:[...unresolved]});
      if (previous) db.prepare('UPDATE provider_requests SET seen_manifest_json=json_set(seen_manifest_json,?,json(?)) WHERE id=?')
        .run(`$[${previous.idx}]`,record,previous.id);
      else db.prepare("UPDATE provider_requests SET seen_manifest_json=json_insert(seen_manifest_json,'$[#]',json(?)) WHERE id=?")
        .run(record,request.id);
    }
  }
  return report;
}

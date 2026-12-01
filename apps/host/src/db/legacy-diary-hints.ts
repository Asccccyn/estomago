import { activityDetails } from '../modules/partner-activity/detail-receipt.ts';
import type { Db } from './connection.ts';

const prefix = '[新动态] 宿主送达的动态线索：';
const suffix = '你可以现在打开，也可以继续聊天。以后可用 partner_activity_list 查看。按需工具用 tool_define 按名启用。';

/** A v97 edit could replace the receipt for a creation already shown to the
 * model. Check the old Host's actual round-zero hint slot once on upgrade. The
 * unshown remainder and unconfirmed requests provide no delivery evidence. */
function recoverDeliveredDiaryHints(db: Db): number {
  const pending = new Set(db.prepare(`SELECT item_key FROM partner_activity_delivery
    WHERE viewer='jiaming' AND revision IN ('v97-edit','v97-unknown','legacy-completed')`).all().map(row => String(row.item_key)));
  const initial = pending.size;
  if (!initial) return 0;
  const rows = db.prepare(`WITH packets AS (
    SELECT p.purpose,p.background_run_id,COALESCE(p.payload_wire_json,p.payload_json) AS packet,
           CASE WHEN p.purpose='chat' THEN '$.messages[#-2]' ELSE '$.messages[#-1]' END slot
      FROM provider_requests p JOIN windows w ON w.id=p.window_id
     WHERE w.conversation_id='primary' AND p.purpose IN ('chat','cache_keepalive') AND p.sent_at IS NOT NULL
       AND p.sent_at >= (SELECT started_at FROM partner_activity_start)
       AND p.sent_at <= (SELECT applied_at FROM schema_migrations WHERE version=98)
       AND json_extract(p.context_fingerprint_json,'$.round_no')=0
    )
    SELECT purpose,h.invite_text,
      COALESCE(json_extract(packet,slot||'.content[0].text'),json_extract(packet,slot||'.content')) AS hint
      FROM packets LEFT JOIN heartbeat_runs h ON h.run_id=background_run_id
      WHERE json_extract(packet,slot||'.role')='user' AND json_extract(packet,'$.messages[#-1].role')='user'`);
  const confirm = db.prepare(`UPDATE partner_activity_delivery SET revision='created',opened=1,delivered=1
    WHERE viewer='jiaming' AND item_key=? AND revision IN ('v97-edit','v97-unknown','legacy-completed')`);
  for (const row of rows.iterate()) {
    if (typeof row.hint !== 'string') continue;
    let text=row.hint;
    if (row.purpose === 'cache_keepalive') {
      if (typeof row.invite_text !== 'string' || !text.startsWith(row.invite_text+'\n')) continue;
      text=text.slice(row.invite_text.length+1);
    }
    if (!text.startsWith(prefix) || !text.endsWith(suffix)) continue;
    const json=text.slice(prefix.length,-suffix.length).replace(/(?:；还有 [0-9]+ 项。|。)$/, '');
    let items:unknown;
    try { items=JSON.parse(json); } catch { continue; }
    if (!Array.isArray(items) || items.length>4) continue;
    for (const item of items) {
      if (item?.动态 !== '乔乔写了一篇日记' || item.打开?.name !== 'diary_read'
          || item.打开.arguments?.action !== 'get' || typeof item.打开.arguments.memory_id !== 'string') continue;
      const key='diary:'+item.打开.arguments.memory_id;
      if (pending.delete(key)) confirm.run(key);
    }
    if (!pending.size) break;
  }
  return initial - pending.size;
}

export function v97PendingDiaryEdits(db: Db): string[] {
  return db.prepare(`SELECT receipt FROM partner_activity_delivery WHERE item_key LIKE 'diary:%'
    AND delivered=0 AND CAST(revision AS INTEGER)>1`).all().map(row => String(row.receipt));
}

export function reconcileLegacyDiaryReceipts(db: Db, edits?: readonly string[]): void {
  const mark = db.prepare('UPDATE partner_activity_delivery SET revision=? WHERE receipt=?');
  if (edits) {
    for (const receipt of edits) mark.run('v97-edit',receipt);
  } else {
    // An already-installed v98 erased the old revision. Its migration time
    // still distinguishes old receipts from creation receipts issued by v98.
    const stamp = db.prepare('SELECT applied_at FROM schema_migrations WHERE version=98').get()?.applied_at;
    const cutoff = Date.parse(String(stamp));
    const pending = db.prepare(`SELECT receipt FROM partner_activity_delivery WHERE item_key LIKE 'diary:%'
      AND opened=0 AND delivered=0`).all();
    for (const row of pending) {
      const issued = /^activity_([a-z0-9]+)[a-f0-9]{16}$/.exec(String(row.receipt));
      if (issued && parseInt(issued[1]!,36) < cutoff) mark.run('v97-unknown',row.receipt);
    }
  }
  recoverDeliveredDiaryHints(db);
}

// Old collectors used completion bits to silence entries predating their watermark.
// The creation source supplies the date on first observation after migration. Preserve
// verifiable old model displays before classifying the remaining inherited bits.
export function preserveLegacyDiaryDisplays(db: Db): number {
  const recovered = recoverDeliveredDiaryHints(db);
  const rows = db.prepare("SELECT receipt,item_key,detail_receipt FROM partner_activity_delivery WHERE viewer='jiaming' AND revision='legacy-completed'").all();
  if (!rows.length) return recovered;
  const keys = new Map(rows.map(row => [String(row.receipt),row]));
  const receipts = new Set(keys.keys());
  const mark = db.prepare("UPDATE partner_activity_delivery SET opened=1 WHERE viewer='jiaming' AND receipt=? AND revision='legacy-completed'");
  const packets = db.prepare(`SELECT p.sent_at,COALESCE(p.payload_wire_json,p.payload_json) packet
    FROM provider_requests p JOIN windows w ON w.id=p.window_id
    WHERE w.conversation_id='primary' AND p.sent_at >= (SELECT started_at FROM partner_activity_start)
      AND instr(COALESCE(p.payload_wire_json,p.payload_json),'partner_activity_list')>0`);
  const v99 = String(db.prepare('SELECT applied_at FROM schema_migrations WHERE version=99').get()!.applied_at);
  for (const packet of packets.iterate()) {
    let messages;
    try { messages = JSON.parse(String(packet.packet)).messages; } catch { continue; }
    if (!Array.isArray(messages)) continue;
    for (const {receipt,detail} of activityDetails(messages,receipts)) {
      const related = detail.related_content;
      const row = keys.get(receipt)!;
      const verified = typeof detail.detail_receipt === 'string' ? detail.detail_receipt === row.detail_receipt
        : String(packet.sent_at) <= v99;
      if (verified && related.name === 'diary_read' && related.arguments?.action === 'get'
          && row.item_key === 'diary:'+related.arguments.memory_id) {
        mark.run(receipt);
        receipts.delete(receipt);
      }
    }
    if (!receipts.size) break;
  }
  return recovered + rows.length - receipts.size;
}

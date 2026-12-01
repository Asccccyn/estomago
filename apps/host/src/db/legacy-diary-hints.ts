import type { Db } from './connection.ts';

const prefix = '[新动态] 宿主送达的动态线索：';
const suffix = '你可以现在打开，也可以继续聊天。以后可用 partner_activity_list 查看。按需工具用 tool_define 按名启用。';

/** A v97 edit could replace the receipt for a creation already shown to the
 * model. Check the old Host's actual round-zero hint slot once on upgrade. The
 * unshown remainder and unconfirmed requests provide no delivery evidence. */
function recoverDeliveredDiaryHints(db: Db): void {
  const pending = new Set(db.prepare(`SELECT item_key FROM partner_activity_delivery
    WHERE viewer='jiaming' AND revision IN ('v97-edit','v97-unknown')`).all().map(row => String(row.item_key)));
  if (!pending.size) return;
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
    WHERE viewer='jiaming' AND item_key=? AND revision IN ('v97-edit','v97-unknown')`);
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

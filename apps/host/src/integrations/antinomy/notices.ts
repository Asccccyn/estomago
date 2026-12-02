import type { Db } from '../../db/connection.ts';
import { PRIMARY_CONVERSATION } from '../../messages/constants.ts';
import { storedToolset } from '../../runtime/tool-discovery.ts';
import { genId } from '../../util/id.ts';
import type { AntinomyClient } from './client.ts';

/** The book stays authoritative. The host stores only a delivery cursor and a generic notice. */
export async function collectReadingNotices(db: Db, client: AntinomyClient, room: string, windowId: string, signal: AbortSignal): Promise<void> {
  if (room !== PRIMARY_CONVERSATION || signal.aborted) return;
  const tools = storedToolset(db, windowId);
  if (!tools?.catalog.some(tool => tool.function.name === 'reading_inbox')) return;
  const last = db.prepare("SELECT payload_json FROM host_notices WHERE conversation_id=? AND kind='reading_inbox' ORDER BY rowid DESC LIMIT 1")
    .get(room) as { payload_json: string } | undefined;
  const after: unknown = last ? JSON.parse(last.payload_json).cursor : null;
  const args = { ...(typeof after === 'string' ? { after } : {}), notice_only: true, limit: 100 };
  const result = await client.call('get_pending_user_messages', args, false,
    AbortSignal.any([signal, AbortSignal.timeout(1500)]));
  if (!result.ok || signal.aborted) return;
  const cursor = result.value.last_cursor;
  if (typeof cursor !== 'string' || !cursor || cursor.length > 320) return;
  const text = '[共读提醒] 乔乔在书房有新的共读事项，可以打开共读收件箱查看。';
  db.prepare(`INSERT INTO host_notices (id,conversation_id,kind,payload_json,dedupe_key,created_at)
              VALUES (?,?,?,?,?,?) ON CONFLICT(dedupe_key) DO NOTHING`)
    .run(genId('notice'), room, 'reading_inbox', JSON.stringify({ text, cursor }), 'reading-inbox:' + room + ':' + cursor, new Date().toISOString());
}

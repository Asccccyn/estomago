// 每窗口 append-only 协议轨迹（§2.2/§7.1）：实际送出的有序输入投影的唯一正本。
// 普通聊天成功后推进；后台实际派发后的实质协议在失败/取消时也保留，待送达来源另标pending。
// 换窗重建新轨迹（近期原话固定为初始段）；跨轮 previousPayload 断言以本表为依据。
// 审计 F06/F14：manifest_json=实际已见对话清单（id/revision/seq）——提醒范围、书签视野、
// 已检查去重全部以这份"实际发送证据"为准，不从聊天库另行投影。
import type { Db } from '../db/connection.ts';
import { tx } from '../db/connection.ts';
import type { OrMessage } from './or-payload.ts';
import type { PrevBoundary } from './cache-plan.ts';
import type { ManifestEntry } from '../context/review-policy.ts';
import { HEARTBEAT_SOURCE_KINDS, isHeartbeatExtensionKind } from '../../../../packages/contracts/src/heartbeat.ts';

export type TrajectoryRow = { windowId: string; messages: OrMessage[]; lastBoundary: PrevBoundary | null; manifest: ManifestEntry[] | null; pendingManifest: ManifestEntry[] }; // manifest=null：v11 前旧行未知（F27：不当作空清单）

/** A card's authorization and revision apply to its live draw, not to a
 * later turn. All card kinds, even a frozen archive slice or album asset, have
 * a revocable source relationship. Keep the protocol identity, never its body
 * or attached media, in later history. Actual wire and delivery ledgers remain
 * evidence; independently published user/assistant messages are untouched. */
export function retainPublicationReceipts(messages: OrMessage[], only?: ReadonlySet<string>): OrMessage[] {
  const receipt = (text: string, id: string): string | null => {
    if (!text.includes('"heartbeat_card"')) return null;
    try {
      const card = JSON.parse(text)?.heartbeat_card;
      if (card?.operation_id === id && Number.isInteger(card.card_number)
        && (HEARTBEAT_SOURCE_KINDS.some(kind => kind === card.source_kind) || isHeartbeatExtensionKind(card.source_kind))) {
        return JSON.stringify({ heartbeat_card_reference: { operation_id:id, card_number:card.card_number, source_kind:card.source_kind } });
      }
    } catch { /* Other tool results retain their original representation. */ }
    return null;
  };
  return messages.map(message => {
    if (message.role !== 'tool' || typeof message.tool_call_id !== 'string') return message;
    const id = message.tool_call_id;
    if (only && !only.has(id)) return message;
    if (typeof message.content === 'string') {
      const content = receipt(message.content, id);
      return content === null ? message : { ...message, content };
    }
    if (!Array.isArray(message.content)) return message;
    // toolResultContent emits the card JSON followed by its image references
    // (materialized images in the wire record). Both belong to this result.
    for (const block of message.content) {
      if (block.type !== 'text' || typeof block.text !== 'string') continue;
      const text = receipt(block.text, id);
      if (text !== null) return { ...message, content: [{ ...block, text }] };
    }
    return message;
  });
}

export class WindowTrajectoryService {
  private db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  forWindow(windowId: string): TrajectoryRow | null {
    const row = this.db.prepare('SELECT messages_json, last_boundary_json, manifest_json FROM window_trajectories WHERE window_id = ?').get(windowId) as
      | { messages_json: string; last_boundary_json: string | null; manifest_json: string | null }
      | undefined;
    if (!row) return null;
    const manifest = row.manifest_json === null ? null : (JSON.parse(row.manifest_json) as ManifestEntry[]);
    return {
      windowId,
      messages: retainPublicationReceipts(JSON.parse(row.messages_json) as OrMessage[]),
      lastBoundary: row.last_boundary_json ? (JSON.parse(row.last_boundary_json) as PrevBoundary) : null,
      manifest: manifest?.filter(entry => entry.pending_dispatch !== true) ?? null,
      pendingManifest: manifest?.filter(entry => entry.pending_dispatch === true) ?? [],
    };
  }

  /** Retry preparation only before any dispatch. Failure/unknown outcome is not
   * proof of non-delivery; either transport-start or sent evidence freezes B.
   * The predicate and deletion share the write transaction; audit requests stay. */
  discardUnsent(windowId: string): boolean {
    return tx(this.db, () => {
      const deleted = this.db.prepare(
        `DELETE FROM window_trajectories
         WHERE window_id = ? AND last_boundary_json IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM provider_requests
             WHERE window_id = ?
               AND (dispatch_started_at IS NOT NULL OR sent_at IS NOT NULL)
           )`,
      ).run(windowId, windowId);
      return Number(deleted.changes) === 1;
    });
  }

  /** 初始化（幂等）：system+I+近期原话固定为初始段；manifest=初始段对应的真实消息清单 */
  init(windowId: string, messages: OrMessage[], manifest: ManifestEntry[]): void {
    if (this.forWindow(windowId) !== null) return;
    tx(this.db, () => {
      this.db.prepare('INSERT INTO window_trajectories(window_id, messages_json, last_boundary_json, manifest_json, updated_at) VALUES (?,?,NULL,?,?)')
        .run(windowId, JSON.stringify(retainPublicationReceipts(messages)), JSON.stringify(manifest), new Date().toISOString());
    });
  }

  /** WP-07（CX-09）：切换事务内写入初始轨迹——由 WindowManager 的
   *  rotate/createWindow 事务回调调用（换窗成功返回时新窗已具备完整
   *  可发送快照：选集消费+窗口指针+初始轨迹同一事务）。 */
  initInTx(db: Db, windowId: string, messages: OrMessage[], manifest: ManifestEntry[]): void {
    const exists = db.prepare('SELECT 1 AS x FROM window_trajectories WHERE window_id = ?').get(windowId);
    if (exists) return;
    db.prepare('INSERT INTO window_trajectories(window_id, messages_json, last_boundary_json, manifest_json, updated_at) VALUES (?,?,NULL,?,?)')
      .run(windowId, JSON.stringify(retainPublicationReceipts(messages)), JSON.stringify(manifest), new Date().toISOString());
  }

  /** 审计 F27：只为旧轨迹行回填重建出的 manifest（不动消息/边界） */
  replaceManifest(windowId: string, manifest: ManifestEntry[]): void {
    tx(this.db, () => {
      this.db.prepare('UPDATE window_trajectories SET manifest_json = ?, updated_at = ? WHERE window_id = ?')
        .run(JSON.stringify(manifest), new Date().toISOString(), windowId);
    });
  }

  /** 整体替换轨迹，可在同一连接上登记这次替换的凭据。 */
  replace(windowId: string, messages: OrMessage[], lastBoundary: PrevBoundary | null, manifest: ManifestEntry[], record?: (db: Db) => void): void {
    tx(this.db, () => {
      const updated = this.db.prepare('UPDATE window_trajectories SET messages_json = ?, last_boundary_json = ?, manifest_json = ?, updated_at = ? WHERE window_id = ?')
        .run(JSON.stringify(retainPublicationReceipts(messages)), lastBoundary ? JSON.stringify(lastBoundary) : null, JSON.stringify(manifest), new Date().toISOString(), windowId);
      if (record) {
        if (Number(updated.changes) !== 1) throw new Error('BACKGROUND_TRAJECTORY_MISSING');
        record(this.db);
      }
    });
  }
}

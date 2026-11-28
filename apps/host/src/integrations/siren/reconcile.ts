// est voice_calls 投影对账；Host 拥有启动、定时触发和关闭取消。
// Siren 是通话生死正本；终态事件可能丢失（Siren 或 est 重启期间）——宿主启动时及每个对账周期
// 按正本逐一核对 active 投影，只处理**确定事实**：
//   - Siren 正本 ended / 正本无此通话 → 收口投影；
//   - WS 会话仍在 → 保留；
//   - 正本 active 但无会话：从未连接（connected_at 空）且签发时效（reserved_until）
//     已过 → 永不可连，收口孤儿；时效未过 → 保留（她可能正要连接）。
// 对账只修正投影。"通话已结束"要不要让char回应由 Siren 的 ended 通话事件决定
// （至少一次投递、重启后补投），对账不另发事实。
import type { Db } from '../../db/connection.ts';
import type { SirenAdapter } from './adapter.ts';
import { endCallConfirmed } from '../../modules/voice/call-service.ts';

export async function reconcileVoiceCallsOnStartup(db: Db, sirenCall: SirenAdapter | null, signal?: AbortSignal): Promise<{ ended: number; kept: number; skipped: number }> {
  const out = { ended: 0, kept: 0, skipped: 0 };
  if (!sirenCall) return out;
  const rows = db.prepare(`SELECT vc.call_id, vc.connected_at, vc.reserved_until FROM voice_calls vc WHERE vc.state='active'`).all() as Array<{ call_id: string; connected_at: string | null; reserved_until: string | null }>;
  for (const row of rows) {
    if (signal?.aborted) break;
    let status: Awaited<ReturnType<SirenAdapter['callStatus']>>;
    try {
      status = await sirenCall.callStatus(row.call_id, { signal });
    } catch {
      out.skipped++; // Siren 不可达：不动投影，下一次对账重试。
      continue;
    }
    if (signal?.aborted) break;
    if (status === null || status === 'not_found' || status.dbStatus === 'ended') {
      endCallConfirmed(db, row.call_id);
      out.ended++;
      continue;
    }
    if (status.sessionActive) { out.kept++; continue; }
    // 孤儿判定：本地与 S 均无真实会话证据（连接/话轮/started_at）且预留时效已过 → 收口投影
    const hasSessionEvidence = row.connected_at !== null
      || Boolean(db.prepare('SELECT 1 FROM voice_stream_turns WHERE call_id=? LIMIT 1').get(row.call_id))
      || status.startedAt != null;
    const reservationExpired = row.reserved_until !== null && Date.parse(row.reserved_until) <= Date.now();
    if (!hasSessionEvidence && reservationExpired) {
      endCallConfirmed(db, row.call_id);
      out.ended++;
      continue;
    }
    out.kept++;
  }
  return out;
}

import { activityDetails } from './detail-receipt.ts';
import { genId } from '../../util/id.ts';
import { tx, type Db } from '../../db/connection.ts';

export type Viewer = 'qiaosheng' | 'jiaming';
export type OpenTool = { name: string; arguments: Record<string, unknown> };
export type Activity = {
  key: string; revision: string; at: string | null; label: string;
  href: string; open: OpenTool; detail?: string;
};
export type ActivitySource = {
  name: string;
  namespaces: readonly string[];
  list(viewer: Viewer, signal: AbortSignal): Promise<Activity[]>;
  find?(viewer: Viewer, key: string, signal: AbortSignal): Promise<Activity | undefined>;
};
export type ActivityRow = Activity & {receipt: string; pending: boolean; hintPending: boolean};
type ReceiptState = {revision:string; receipt:string; delivered:number; opened:number; notice_policy:'normal'|'historical'|'list_only'};
type Feed = {rows: ActivityRow[]; unavailable: string[]; legacyReading: boolean};

export class ActivitySourceUnavailable extends Error {}

function withReceipt(item: Activity, state: ReceiptState): ActivityRow {
  return {...item,receipt:state.receipt,pending:!state.opened && state.notice_policy !== 'historical',
    hintPending:!state.opened && !state.delivered && state.notice_policy === 'normal'};
}

// Only current source references and the latest delivery receipt are retained.
// Reading, deleting and changing permissions continue to belong to each source.
export class PartnerActivity {
  private inFlight = new Map<Viewer, Promise<Feed>>();
  private readonly db: Db;
  private readonly sources: ActivitySource[];
  constructor(db: Db, sources: ActivitySource[]) {
    this.db = db;
    this.sources = sources;
  }

  read(viewer: Viewer): Promise<Feed> {
    const running = this.inFlight.get(viewer);
    if (running) return running;
    const result = this.load(viewer).finally(() => this.inFlight.delete(viewer));
    this.inFlight.set(viewer, result);
    return result;
  }

  /** Issue on collection; an individual open must still match the exact stored receipt. */
  private receiptProjection(viewer: Viewer) {
    const started = Date.parse(String(this.db.prepare('SELECT started_at FROM partner_activity_start').get()!.started_at));
    const lookup = this.db.prepare('SELECT revision,receipt,delivered,opened,notice_policy FROM partner_activity_delivery WHERE viewer=? AND item_key=?');
    const issue = this.db.prepare(`INSERT INTO partner_activity_delivery(viewer,item_key,revision,receipt,notice_policy)
      VALUES(?,?,?,?,?) ON CONFLICT(viewer,item_key) DO UPDATE SET revision=excluded.revision,
      receipt=excluded.receipt, notice_policy=excluded.notice_policy, delivered=0, opened=0, detail_receipt=NULL`);
    const reconcile = this.db.prepare("UPDATE partner_activity_delivery SET revision='created',notice_policy=?,delivered=?,opened=? WHERE viewer=? AND receipt=?");
    return (item: Activity, expectedReceipt?: string): ActivityRow | null => {
      let state = lookup.get(viewer,item.key) as ReceiptState | undefined;
      if (expectedReceipt && state?.receipt !== expectedReceipt) return null;
      const beforeStart = item.at !== null && Date.parse(item.at) < started;
      if (state && item.key.startsWith('diary:') && item.revision === 'created') {
        const edit = state.revision === 'v97-edit' || state.revision === 'v97-unknown';
        const completion = state.revision === 'legacy-completed';
        if (edit || completion || beforeStart && state.notice_policy === 'normal' && !state.opened) {
          const policy = beforeStart ? 'historical' : edit ? 'list_only' : state.notice_policy;
          const keep = completion && !beforeStart;
          state = {...state,revision:'created',notice_policy:policy,
            delivered:keep ? 1 : state.delivered, opened:keep ? 1 : state.opened};
          reconcile.run(policy,state.delivered,state.opened,viewer,state.receipt);
        }
      }
      if (state?.revision !== item.revision) {
        if (expectedReceipt) return null;
        const policy = !state && beforeStart ? 'historical' : 'normal';
        state = {revision:item.revision,receipt:genId('activity'),delivered:0,opened:0,notice_policy:policy};
        issue.run(viewer,item.key,state.revision,state.receipt,policy);
      }
      return withReceipt(item,state);
    };
  }

  private async load(viewer: Viewer): Promise<Feed> {
    const groups = await Promise.allSettled(this.sources.map(source => source.list(viewer, AbortSignal.timeout(3500))));
    const rows: ActivityRow[] = [], unavailable: string[] = [];
    let legacyReading = false;
    tx(this.db, () => {
      const project = this.receiptProjection(viewer);
      const seen = new Set<string>();
      for (const [index,group] of groups.entries()) {
        if (group.status === 'rejected') {
          unavailable.push(this.sources[index]!.name);
          if (group.reason instanceof Error && group.reason.message === 'READING_ACTIVITY_NOT_INSTALLED') legacyReading = true;
          continue;
        }
        for (const item of group.value) {
          if (seen.has(item.key)) continue;
          seen.add(item.key);
          rows.push(project(item)!);
        }
      }
    });
    rows.sort((a,b) => (b.at === null ? Infinity : Date.parse(b.at)) - (a.at === null ? Infinity : Date.parse(a.at))
      || a.key.localeCompare(b.key));
    return {rows, unavailable, legacyReading};
  }

  async open(viewer: Viewer, receipt: string): Promise<(ActivityRow & {detailReceipt: string}) | null> {
    const stored = this.db.prepare('SELECT item_key FROM partner_activity_delivery WHERE viewer=? AND receipt=?').get(viewer,receipt);
    if (!stored) return null;
    const key = String(stored.item_key);
    const namespace = key.split(':',1)[0]!;
    const source = this.sources.find(item => item.namespaces.includes(namespace));
    if (!source) throw new ActivitySourceUnavailable();
    let current: Activity | undefined;
    try {
      const signal = AbortSignal.timeout(3500);
      current = source.find ? await source.find(viewer,key,signal)
        : (await source.list(viewer,signal)).find(item => item.key === key);
    } catch { throw new ActivitySourceUnavailable(); }
    if (!current) return null;
    const item = current;
    return tx(this.db, () => {
      const row = this.receiptProjection(viewer)(item,receipt);
      if (!row) return null;
      const proof = this.db.prepare(`UPDATE partner_activity_delivery SET detail_receipt=COALESCE(detail_receipt,?)
        WHERE viewer=? AND receipt=? RETURNING detail_receipt`).get(genId('detail'),viewer,receipt)!;
      return {...row, detailReceipt:String(proof.detail_receipt)};
    });
  }

  confirmOpen(viewer: Viewer, receipt: string, detailReceipt: string): boolean {
    const changed = this.db.prepare(`UPDATE partner_activity_delivery SET opened=1
      WHERE viewer=? AND receipt=? AND detail_receipt=? AND opened=0 RETURNING receipt`).get(viewer,receipt,detailReceipt);
    if (changed) return true;
    return Boolean(this.db.prepare(`SELECT 1 FROM partner_activity_delivery
      WHERE viewer=? AND receipt=? AND detail_receipt=? AND opened=1`).get(viewer,receipt,detailReceipt));
  }

  /** Confirm only successful detail results present in this actual provider request. */
  confirmModelOpens(requestId: string): void {
    const pending = new Set(this.db.prepare(`SELECT receipt FROM partner_activity_delivery
      WHERE viewer='jiaming' AND opened=0 AND detail_receipt IS NOT NULL`).all().map(row => String(row.receipt)));
    if (!pending.size) return;
    const request = this.db.prepare('SELECT COALESCE(payload_wire_json,payload_json) payload FROM provider_requests WHERE id=? AND sent_at IS NOT NULL').get(requestId);
    if (typeof request?.payload !== 'string') return;
    const messages = JSON.parse(request.payload).messages;
    if (!Array.isArray(messages)) return;
    for (const {receipt,detail} of activityDetails(messages,pending)) {
      if (typeof detail.detail_receipt === 'string' && (detail.detail === null || typeof detail.detail === 'string')
          && (detail.at === null || typeof detail.at === 'string'))
        this.confirmOpen('jiaming',receipt,detail.detail_receipt);
    }
  }

  confirmHints(viewer: Viewer, receipts: readonly string[]): void {
    tx(this.db, () => this.confirmHintsInTx(viewer, receipts));
  }

  confirmHintsInTx(viewer: Viewer, receipts: readonly string[]): void {
    const mark = this.db.prepare('UPDATE partner_activity_delivery SET delivered=1 WHERE viewer=? AND receipt=? AND delivered=0');
    for (const receipt of receipts) mark.run(viewer, receipt);
  }

  async forModel() {
    const {rows, legacyReading} = await this.read('jiaming');
    const pending = rows.filter(row => row.hintPending);
    if (!pending.length) return {text: null, receipts: [] as string[], legacyReading};
    const shown = pending.slice(0, 4);
    const items = shown.map(row => ({动态: row.label, 打开: activityOpenTool(row.receipt)}));
    const text = '[新动态] 宿主送达的动态线索：' + JSON.stringify(items) +
      (pending.length > items.length ? '；还有 ' + (pending.length-items.length) + ' 项。' : '。') +
      '你可以现在打开，也可以继续聊天。以后可用 partner_activity_list 查看。按需工具用 tool_define 按名启用。';
    return {text, receipts: shown.map(row => row.receipt), legacyReading};
  }
}

export function activityOpenTool(receipt: string): OpenTool {
  return {name: 'partner_activity_list', arguments: {receipt}};
}

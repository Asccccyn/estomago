import type { OrMessage } from '../../runtime/or-payload.ts';
import { unwrapToolInvocation } from '../../capabilities/model-arguments.ts';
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
  list(viewer: Viewer, signal: AbortSignal): Promise<Activity[]>;
};
export type ActivityRow = Activity & {receipt: string; pending: boolean; hintPending: boolean};
type ReceiptState = {revision:string; receipt:string; delivered:number; opened:number; notice_policy:'normal'|'historical'|'list_only'};
type Feed = {rows: ActivityRow[]; unavailable: string[]; legacyReading: boolean};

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

  private async load(viewer: Viewer): Promise<Feed> {
    const groups = await Promise.allSettled(this.sources.map(source => source.list(viewer, AbortSignal.timeout(3500))));
    const rows: ActivityRow[] = [], unavailable: string[] = [];
    let legacyReading = false;
    const started = Date.parse((this.db.prepare('SELECT started_at FROM partner_activity_start').get() as {started_at:string}).started_at);
    const lookup = this.db.prepare('SELECT revision,receipt,delivered,opened,notice_policy FROM partner_activity_delivery WHERE viewer=? AND item_key=?');
    const save = this.db.prepare(`INSERT INTO partner_activity_delivery(viewer,item_key,revision,receipt,notice_policy)
      VALUES(?,?,?,?,?) ON CONFLICT(viewer,item_key) DO UPDATE SET revision=excluded.revision,
      receipt=excluded.receipt, notice_policy=excluded.notice_policy, delivered=0, opened=0, detail_receipt=NULL`);
    const reconcile = this.db.prepare("UPDATE partner_activity_delivery SET revision='created',notice_policy=? WHERE viewer=? AND receipt=?");
    tx(this.db, () => {
      const seen = new Set<string>();
      for (const [index, group] of groups.entries()) {
        if (group.status === 'rejected') {
          unavailable.push(this.sources[index]!.name);
          if (group.reason instanceof Error && group.reason.message === 'READING_ACTIVITY_NOT_INSTALLED') legacyReading = true;
          continue;
        }
        for (const item of group.value) {
          if (seen.has(item.key)) continue;
          seen.add(item.key);
          let state = lookup.get(viewer, item.key) as ReceiptState | undefined;
          const beforeStart = item.at !== null && Date.parse(item.at) < started;
          const diaryCreation = item.key.startsWith('diary:') && item.revision === 'created';
          const inheritedEdit = state?.revision === 'v97-edit' || state?.revision === 'v97-unknown';
          if (state && diaryCreation && (inheritedEdit || beforeStart && state.notice_policy === 'normal' && !state.opened)) {
            // An overwritten v97 receipt proves an edit, not a new creation or
            // delivery. Silence historical rows; keep ambiguous later ones in the list.
            state = {...state,revision:'created',notice_policy:beforeStart?'historical':'list_only'};
            reconcile.run(state.notice_policy,viewer,state.receipt);
          } else if (state?.revision !== item.revision) {
            const policy = !state && beforeStart ? 'historical' : 'normal';
            state = {revision:item.revision,receipt:genId('activity'),delivered:0,opened:0,notice_policy:policy};
            save.run(viewer,item.key,state.revision,state.receipt,policy);
          }
          rows.push({...item,receipt:state.receipt,pending:!state.opened && state.notice_policy!=='historical',
            hintPending:!state.opened && !state.delivered && state.notice_policy==='normal'});
        }
      }
    });
    rows.sort((a,b) => (b.at === null ? Infinity : Date.parse(b.at)) - (a.at === null ? Infinity : Date.parse(a.at))
      || a.key.localeCompare(b.key));
    return {rows, unavailable, legacyReading};
  }

  async open(viewer: Viewer, receipt: string): Promise<(ActivityRow & {detailReceipt: string}) | null> {
    const {rows} = await this.read(viewer);
    const item = rows.find(row => row.receipt === receipt);
    if (!item) return null;
    const proof = this.db.prepare(`UPDATE partner_activity_delivery SET detail_receipt=COALESCE(detail_receipt,?)
      WHERE viewer=? AND receipt=? RETURNING detail_receipt`).get(genId('detail'),viewer,receipt);
    return proof ? {...item, detailReceipt:String(proof.detail_receipt)} : null;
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
      WHERE viewer='jiaming' AND opened=0 AND detail_receipt IS NOT NULL`).all().map(row => row.receipt));
    if (!pending.size) return;
    const request = this.db.prepare('SELECT COALESCE(payload_wire_json,payload_json) payload FROM provider_requests WHERE id=? AND sent_at IS NOT NULL').get(requestId);
    if (typeof request?.payload !== 'string') return;
    const messages: OrMessage[] = JSON.parse(request.payload).messages ?? [];
    const calls = new Map<string,string>();
    for (const message of messages) {
      if (message.role === 'assistant' && Array.isArray(message.tool_calls)) for (const call of message.tool_calls) {
        const name = call.function.name.replace(/^mcp__est__/, '');
        if (name !== 'partner_activity_list' && name !== 'tool_invoke') continue;
        try {
          const action = unwrapToolInvocation(name, JSON.parse(call.function.arguments));
          const args = typeof action.arguments === 'string' ? JSON.parse(action.arguments) : action.arguments;
          if (action.name === 'partner_activity_list' && typeof args?.receipt === 'string' && pending.has(args.receipt)) calls.set(call.id,args.receipt);
        } catch { /* No verified opening in this invocation. */ }
      }
      if (message.role !== 'tool' || typeof message.tool_call_id !== 'string') continue;
      const receipt = calls.get(message.tool_call_id);
      if (!receipt) continue;
      const text = typeof message.content === 'string' ? message.content : message.content?.find(block => block.type === 'text')?.text;
      if (!text) continue;
      let detail;
      try { detail = JSON.parse(text); } catch { continue; }
      if (typeof detail?.detail_receipt === 'string' && typeof detail.label === 'string'
          && (detail.detail === null || typeof detail.detail === 'string')
          && (detail.at === null || typeof detail.at === 'string') && detail.related_content?.name)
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

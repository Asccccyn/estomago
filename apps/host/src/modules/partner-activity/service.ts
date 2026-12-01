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
    const lookup = this.db.prepare('SELECT revision,receipt,delivered,opened FROM partner_activity_delivery WHERE viewer=? AND item_key=?');
    const save = this.db.prepare(`INSERT INTO partner_activity_delivery(viewer,item_key,revision,receipt,delivered,opened)
      VALUES(?,?,?,?,?,?) ON CONFLICT(viewer,item_key) DO UPDATE SET revision=excluded.revision,
      receipt=excluded.receipt, delivered=excluded.delivered, opened=excluded.opened`);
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
          let state = lookup.get(viewer, item.key) as {revision:string;receipt:string;delivered:number;opened:number} | undefined;
          if (state?.revision !== item.revision) {
            const historical = !state && item.at !== null && Date.parse(item.at) < started;
            state = { revision: item.revision, receipt: genId('activity'), delivered: +historical, opened: +historical };
            save.run(viewer, item.key, state.revision, state.receipt, state.delivered, state.opened);
          }
          rows.push({...item, receipt: state.receipt, pending: !state.opened, hintPending: !state.delivered});
        }
      }
    });
    rows.sort((a,b) => (b.at === null ? Infinity : Date.parse(b.at)) - (a.at === null ? Infinity : Date.parse(a.at))
      || a.key.localeCompare(b.key));
    return {rows, unavailable, legacyReading};
  }

  async open(viewer: Viewer, receipt: string): Promise<ActivityRow | null> {
    const {rows} = await this.read(viewer);
    const item = rows.find(row => row.receipt === receipt);
    if (!item) return null;
    this.db.prepare('UPDATE partner_activity_delivery SET opened=1,delivered=1 WHERE viewer=? AND receipt=?').run(viewer, receipt);
    return {...item, pending: false, hintPending: false};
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

import type { IncomingMessage, ServerResponse } from 'node:http';
import type { RequestDeps } from '../http.ts';
import { json, readJson } from '../http-leaf.ts';

export async function handlePartnerActivity(req: IncomingMessage, res: ServerResponse, d: RequestDeps, url: URL) {
  res.setHeader('Cache-Control', 'private, no-store');
  const feed = d.partnerActivity;
  if (!feed) return json(res,503,{error:{code:'activity_unavailable'}});
  if (req.method === 'POST') {
    if (url.pathname.endsWith('/open') || url.pathname.endsWith('/opened')) {
      const body = await readJson(req,d,1024) as {receipt?:unknown; detail_receipt?:unknown} | null;
      if (typeof body?.receipt !== 'string' || !body.receipt || body.receipt.length > 128)
        return json(res,400,{error:{code:'invalid_receipt'}});
      if (url.pathname.endsWith('/opened')) {
        if (typeof body.detail_receipt !== 'string' || !body.detail_receipt || body.detail_receipt.length > 128)
          return json(res,400,{error:{code:'invalid_detail_receipt'}});
        return feed.confirmOpen('qiaosheng',body.receipt,body.detail_receipt)
          ? json(res,200,{ok:true}) : json(res,404,{error:{code:'activity_not_found'}});
      }
      const row = await feed.open('qiaosheng',body.receipt);
      return row ? json(res,200,{key:row.key,label:row.label,href:row.href,at:row.at,receipt:row.receipt,detail_receipt:row.detailReceipt,
        detail:row.detail ?? null})
        : json(res,404,{error:{code:'activity_not_found'}});
    }
    const body = await readJson(req,d,64_000) as {receipts?:unknown} | null;
    if (!Array.isArray(body?.receipts) || body.receipts.length > 500 || !body.receipts.every(id => typeof id === 'string' && id.length <= 128))
      return json(res,400,{error:{code:'invalid_receipts'}});
    feed.confirmHints('qiaosheng',body.receipts);
    return json(res,200,{ok:true});
  }
  const {rows,unavailable} = await feed.read('qiaosheng');
  const after = url.searchParams.get('after');
  const start = after ? rows.findIndex(row => row.key === after) : -1;
  if (after && start < 0) return json(res,409,{error:{code:'activity_cursor_expired'}});
  const page = rows.slice(start+1,start+41);
  const pending = rows.filter(row => row.pending);
  const hints = rows.filter(row => row.hintPending);
  return json(res,200,{items:page.map(({key,label,href,at,pending,receipt}) => ({key,label,href,at,pending,receipt})),
    pending_count:pending.length, hints:after ? [] : hints.slice(0,1).map(({receipt,label}) => ({receipt,label})),
    next_cursor:start+1+page.length < rows.length ? page.at(-1)?.key : null,unavailable});
}

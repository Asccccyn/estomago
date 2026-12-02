"""Export only one notification page actually delivered in a confirmed est model request."""
import argparse
import json
import os
from pathlib import Path
import sqlite3


def export_receipt(db: sqlite3.Connection, request_id: str, call_id: str) -> dict:
    row = db.execute("SELECT turn_id,sent_at,payload_json FROM provider_requests WHERE id=? AND purpose='chat' AND sent_at IS NOT NULL", (request_id,)).fetchone()
    if row is None:
        raise ValueError("no confirmed chat request")
    messages = json.loads(row["payload_json"])["messages"]
    tail_start = max(i for i, m in enumerate(messages) if m.get("role") == "user")
    tail = messages[tail_start + 1:]
    calls = [c["function"] for m in tail if m.get("role") == "assistant" for c in m.get("tool_calls", []) if c.get("id") == call_id]
    results = [m for m in tail if m.get("role") == "tool" and m.get("tool_call_id") == call_id]
    if len(calls) != 1 or len(results) != 1:
        raise ValueError("not a unique call/result pair in the current input")
    name, args = calls[0]["name"], json.loads(calls[0]["arguments"])
    if name == "tool_invoke":
        name, args = args.get("name"), args.get("arguments", {})
    if not (name == "wishstar_notifications" or name == "wishstar_read" and args.get("what") == "notifications"):
        raise ValueError("not a notification read")
    result = json.loads(results[0]["content"])
    if not isinstance(result.get("items"), list) or result.get("consumed") != 0:
        raise ValueError("not a legacy, unacknowledged page")
    events = db.execute("""SELECT occurred_at,payload_ref FROM runtime_stream_events WHERE turn_id=? AND kind='turn.tool'
        AND json_extract(payload_ref,'$.tool_call_id')=? AND occurred_at<=? ORDER BY sequence""", (row["turn_id"],call_id,row["sent_at"])).fetchall()
    started = [r["occurred_at"] for r in events if json.loads(r["payload_ref"]).get("phase") == "start"]
    success = any(json.loads(r["payload_ref"]).get("phase") == "result" and json.loads(r["payload_ref"]).get("ok") is True for r in events)
    if not started or not success:
        raise ValueError("no confirmed tool execution")
    return {"format":"est-wishstar-read-v1","recipient":"jiaming","read_started_at":min(started),
            "model_sent_at":row["sent_at"],"items":[{k:v for k,v in item.items()
            if k in ("title","body","created_at","star_id") and v is not None} for item in result["items"]]}


if __name__ == "__main__":
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--database",type=Path,required=True)
    args.add_argument("--request-id",required=True)
    args.add_argument("--tool-call-id",required=True)
    args.add_argument("--output",type=Path,required=True)
    a=args.parse_args()
    con=sqlite3.connect(a.database.resolve().as_uri()+"?mode=ro",uri=True)
    con.row_factory=sqlite3.Row
    try:
        con.execute("PRAGMA query_only=ON")
        receipt=export_receipt(con,a.request_id,a.tool_call_id)
    finally:
        con.close()
    with os.fdopen(os.open(a.output,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600),"w",encoding="utf-8") as dest:
        json.dump(receipt,dest,ensure_ascii=False)
    print(f"Confirmed {len(receipt['items'])} delivered items.")

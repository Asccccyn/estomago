// The authenticated host supplies its normal JSON reader. Only a date-level
// permission to decorate leaves this adapter; no diary/star content is stored.

async function hasWrittenStar(date,read){
  const cursors=new Set();
  let cursor;
  do{
    const query=new URLSearchParams({date,source:"stars",origin_group:"normal"});
    if(cursor)query.set("cursor",cursor);
    const page=await read("/api/v1/calendar/day/items?"+query);
    if(page.date!==date||page.source!=="stars"||page.status!=="ready"||!Array.isArray(page.items))throw new Error("许愿星日历数据不可用");
    if(page.hidden_written?.count>0||page.items.some(row=>row.matched_events?.includes("star_written")))return true;
    if(!page.has_more)return false;
    cursor=page.next_cursor;
    if(typeof cursor!=="string"||!cursor||cursors.has(cursor))throw new Error("许愿星分页游标无效");
    cursors.add(cursor);
  }while(cursor);
}

export async function readEstomagoMonth(month,read,onCounts){
  const summary=await read("/api/v1/calendar/month?"+new URLSearchParams({month}));
  if(summary.month!==month||!Array.isArray(summary.days))throw new Error("月历数据不可用");
  const counts=new Map(),unverifiedCounts=new Map();
  const eventsReady=summary.source_status?.memory==="ready"&&Array.isArray(summary.jiaming_events);
  if(eventsReady){
    for(const {date,confirmed,unverified} of summary.jiaming_events){
      if(!date.startsWith(month+"-")||counts.has(date)||
          ![confirmed,unverified].every(n=>Number.isSafeInteger(n)&&n>=0))throw new Error("事件日统计无效");
      counts.set(date,confirmed+unverified);
      if(unverified)unverifiedCounts.set(date,unverified);
    }
  }
  const spans=eventsReady&&Array.isArray(summary.jiaming_spans)?summary.jiaming_spans:[];
  const diaryStatus=summary.source_status?.diary,starStatus=summary.source_status?.stars;
  const known=["ready","not_configured","unavailable"];
  if(!known.includes(diaryStatus)||!known.includes(starStatus))throw new Error("月历来源状态无效");
  const writtenDays=new Set(),unresolved=new Set(),toCheck=[];
  for(const day of summary.days){
    if(diaryStatus==="ready"&&day.counts?.diary>0 || starStatus==="ready"&&day.hidden_written_stars>0){
      writtenDays.add(day.date);
    }else{
      if(starStatus==="ready"&&day.counts?.stars>0)toCheck.push(day.date);
      if(diaryStatus!=="ready"||starStatus!=="ready")unresolved.add(day.date);
    }
  }
  // The main scene can paint immediately. A month with many visible stars
  // resolves their write/open distinction with at most three reads in flight.
  if(toCheck.length)onCounts?.({counts,unverifiedCounts,spans,eventsReady,writtenDays:new Set(writtenDays),unresolved:new Set([...unresolved,...toCheck])});
  async function resolveDays(){
    while(toCheck.length){
      const date=toCheck.pop();
      try{
        if(await hasWrittenStar(date,read)){
          writtenDays.add(date);unresolved.delete(date);
        }
      }catch(error){
        if(error?.name==="AbortError")throw error;
        unresolved.add(date);
      }
    }
  }
  await Promise.all(Array.from({length:Math.min(3,toCheck.length)},resolveDays));
  return {counts,unverifiedCounts,spans,writtenDays,unresolved,eventsReady};
}

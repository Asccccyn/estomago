import test from 'node:test';
import assert from 'node:assert/strict';

test('monthly scenery caps, chronological separation, wrapped intervals and first-day projection', async () => {
  const moduleUrl=(name:string)=>new URL('../../apps/web/src/home/grove/'+name+'.js',import.meta.url).href;
  const {monthLayout}=await import(moduleUrl('calendar'));
  const {arrangeSpans}=await import(moduleUrl('spring-spans'));
  const date=(n:number)=>'2026-04-'+String(n).padStart(2,'0');
  const ranges=[
    [2,3],[6,9],[13,17],[18,19],[19,20],[22,23],[22,23],[23,24],[25,26],[27,28],[28,29]
  ].map(([a,b],i)=>({memory_id:'m'+i,start:date(a),end:date(b),anchor:date(b)}));
  ranges.push({memory_id:'to-may',start:date(22),end:'2026-05-20',anchor:'2026-05-03'});
  const counts=new Map<string,number>();
  for(const r of ranges)counts.set(r.anchor,(counts.get(r.anchor)??0)+1);
  const month=(period:string,today:string)=>{
    const layout=monthLayout(period,counts,today);
    arrangeSpans(layout.days,[...ranges,ranges[0]].reverse());
    return layout.days as {date:string;memoryCount:number;eventCount:number;spans?:{start:string,end:string}[]}[];
  };
  const april=month('2026-04','2026-12-02'),may=month('2026-05','2026-12-02');
  const scenes=Array.from(new Set(april.flatMap(d=>(d.spans??[]).map(s=>s.start+'/'+s.end))));
  assert.deepEqual(scenes,[[2,3],[6,9],[13,17],[19,20]].map(([a,b])=>date(a)+'/'+date(b)));
  assert.equal(april[17].memoryCount,1);
  assert.equal(april[17].eventCount,0);
  assert.equal(april[21].memoryCount,3);
  assert.equal(april[29].spans,undefined);
  assert.equal(may[2].eventCount,1);
  assert.equal(may[2].memoryCount,0);
  assert.equal([...april,...may].reduce((sum,d)=>sum+d.memoryCount,0),ranges.length);
  assert.deepEqual(month('2026-04',date(14)),april.slice(0,14));
});

test('the printed month is complete before loading and future plots cannot gain memory or accessories', async () => {
  const {monthLayout}=await import(new URL('../../apps/web/src/home/grove/calendar.js',import.meta.url).href);
  const future='2026-12-25',counts=new Map([[future,5]]);
  const printed=monthLayout('2026-12',counts,'',new Set([future]));
  const today=monthLayout('2026-12',counts,'2026-12-02',new Set([future]));
  assert.deepEqual(printed.plots,today.plots);
  assert.equal(printed.plots.length,31);
  assert.deepEqual(printed.plots[0],{date:'2026-12-01',number:1,col:2,row:0});
  assert.equal(printed.days.length,0);
  assert.deepEqual(today.days.map((d:{date:string})=>d.date),['2026-12-01','2026-12-02']);
  assert.equal(monthLayout('2028-02',counts,'2026-12-02').plots.length,29);
});

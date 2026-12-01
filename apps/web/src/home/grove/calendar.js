export const weekdays=Array.from("日一二三四五六");
export const monthsEN="January February March April May June July August September October November December".split(" ");
export const monthsCN="一 二 三 四 五 六 七 八 九 十 十一 十二".split(" ");
export const validMonth=value=>/^\d{4}-(0[1-9]|1[0-2])$/.test(value);
const china=new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"});
export const todayInChina=(instant=new Date())=>china.format(instant);
export function shiftMonth(period,delta){
  const [y,m]=period.split("-").map(Number);
  const time=new Date(Date.UTC(y,m-1+delta,1,12));
  return time.toISOString().slice(0,7);
}
export function monthLayout(period,counts,today=todayInChina(),writtenDays=new Set(),unverifiedCounts=new Map()){
  const [year,m]=period.split("-").map(Number);
  const first=new Date(Date.UTC(year,m-1,1)).getUTCDay(), length=new Date(Date.UTC(year,m,0)).getUTCDate();
  const days=[];
  for(let number=1;number<=length;number++){
    const date=period+"-"+String(number).padStart(2,"0");
    if(date>today)break;
    const slot=first+number-1;
    days.push({date,number,col:slot%7,row:Math.floor(slot/7),memoryCount:counts.get(date)??0,unverifiedCount:unverifiedCounts.get(date)??0,hasEntry:writtenDays.has(date)});
  }
  // Use the entire month's occupied rows for each weekday, even during the
  // current month. New writes and tomorrow's new plot must not shift the header.
  const columnRanges=weekdays.map((_,col)=>{
    const firstRow=col<first?1:0;
    const lastRow=Math.floor((first+length-1-col)/7);
    return {firstRow,lastRow};
  });
  return {days,rows:Math.ceil((first+length)/7),columnRanges};
}
export const tier=count=>count>=5?"trees":count>=3?"wood":count>=1?"flowers":"";
export function seedOf(text){
  let n=2166136261;
  for(const char of text)n=Math.imul(n^char.charCodeAt(0),16777619);
  return n>>>0;
}
export function seeded(n){return ()=>{n=(Math.imul(n,1664525)+1013904223)>>>0;return n/4294967296;};}
export function shuffle(items,r=Math.random){
  const a=[...items];
  for(let i=a.length-1;i>0;i--){const j=Math.floor(r()*(i+1));[a[i],a[j]]=[a[j],a[i]];}
  return a;
}
// April's art-direction palette maps each approved design to its visual tier only.
export const aprilCounts=[1,6,0,3,2,5,1,8,0,4,7,2,5,1,6,3,0,8,2,4,9,1,0,6,3,2,7,1,5,8];
// The assignments in the reviewed April demo are also the seasonal rotation palette.
export const localMaterial={
  "2026-04-01": "butter",
  "2026-04-02": "willow",
  "2026-04-04": "shortlog",
  "2026-04-05": "forget",
  "2026-04-06": "cherry",
  "2026-04-07": "daisy",
  "2026-04-08": "pine",
  "2026-04-10": "sproutlog",
  "2026-04-11": "birches",
  "2026-04-12": "meadow",
  "2026-04-13": "lime",
  "2026-04-14": "poppy",
  "2026-04-15": "lime",
  "2026-04-16": "stump",
  "2026-04-18": "fir",
  "2026-04-19": "bells",
  "2026-04-20": "mosslog",
  "2026-04-21": "cherry",
  "2026-04-22": "butter",
  "2026-04-24": "magnolia",
  "2026-04-25": "logpair",
  "2026-04-26": "fern",
  "2026-04-27": "birches",
  "2026-04-28": "daisy",
  "2026-04-29": "willow",
  "2026-04-30": "fir"
};
export const aprilFlowers={"2026-04-30":0};

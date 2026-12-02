import {parkPlates} from "./park-plates.js";
import {winterPlates} from "./winter-plates.js";
import {halloweenPlates} from "./halloween-plates.js";
import {collectionFor,companionIndex} from "./seasons.js";
import {todayInChina,monthsEN,monthsCN,shiftMonth,validMonth,weekdays,monthLayout,localMaterial,seeded,seedOf,shuffle,tier} from "./calendar.js";
import {artDefs,library,specimen,companionBeds} from "./art.js";
import {readEstomagoMonth} from "./calendar-entries.js";
import {dateInkBounds} from "./date-ink.js";
import {renderGrid} from "./paper.js?layout=4";
import {setupArrangement} from "./arrangement.js?layout=4";
import {arrangeSpans,seasonalSpanSymbols} from "./spring-spans.js";
import {Grove} from "./grove.js";

const $=id=>document.getElementById(id), board=$("board");
const query=new URLSearchParams(location.search),mobile=matchMedia("(max-width:700px)"),reduced=matchMedia("(prefers-reduced-motion:reduce)");
const homeSeason=["spring","summer","autumn","winter"].includes(query.get("season"))?query.get("season"):null;
$("ink-library").firstElementChild.innerHTML=artDefs();
const world=new Grove($("grove"));
$("grove").hidden=!world.renderer;
const picture=$("valley-scene"),widePlate=picture.querySelector("source"),portraitPlate=picture.querySelector("img");
const plates=Object.fromEntries(["spring","summer","autumn","winter"].map(name=>[name,[widePlate.dataset[name],portraitPlate.dataset[name]]]));
let paintedTheme=null,month=validMonth(query.get("month"))?query.get("month"):todayInChina().slice(0,7);
const catalog=()=>collectionFor(month)?.catalog??library;
const symbolSheets={summer:parkPlates,autumn:halloweenPlates,winter:winterPlates};
const installedSheets=new Set();
let companionPanel=false;
let selected=null,layout,artByDate=new Map(),pickerYear,boundary=0;
let monthDate="",lastTap=null;
const snapshots=new Map(), animations=new Set();
const storageKey="estomago.calendar.materials.v2";
const companionKey="estomago.calendar.flowers.v1";
let companionPrefs={};
try{const saved=JSON.parse(localStorage.getItem(companionKey)||"{}");if(saved&&typeof saved==="object"&&!Array.isArray(saved))companionPrefs=saved;}catch{}
let overrides={};
try{const value=JSON.parse(localStorage.getItem(storageKey)||"{}");if(value&&typeof value==="object"&&!Array.isArray(value))overrides=value;}catch{}
const composition=setupArrangement({view:$("month-view"),field:$("field"),mobile,onMonth:changeMonth,onEnter:()=>{
  closePicker();stopAnimation();lastTap=null;
}});
const localDay=()=>layout.days.find(d=>d.date===selected);
const springNames={flowers:"花草",wood:"木头",trees:"树木"};

function assignArt(){
  const result=new Map(),orders={},used={flowers:0,wood:0,trees:0};
  const collection=collectionFor(month),assets=catalog();let palette;
  if(collection){
    palette=Object.fromEntries(Object.entries(collection.rotation?.(month)??assets).map(([t,items])=>[t,items.map(([id])=>id).filter(id=>id!==collection.landmark)]));
  }else{
    palette={flowers:new Set(),wood:new Set(),trees:new Set()};
    for(const [date,defaultArt] of Object.entries(localMaterial)){
      const type=Object.keys(library).find(kind=>library[kind].some(([id])=>id===defaultArt));
      const chosen=overrides[date];
      palette[type].add(library[type].some(([id])=>id===chosen)?chosen:defaultArt);
    }
  }
  for(const type of Object.keys(palette))orders[type]=shuffle(palette[type],seeded(seedOf(month+type)));
  // One default Ferris wheel is the park's landmark. The user may choose more.
  let landmarkPlaced=false;
  for(const d of layout.days){
    const type=tier(d.memoryCount);if(!type||d.spanOnly)continue;
    const options=orders[type];
    let fallback;
    if(collection?.landmark&&type==="trees"&&!landmarkPlaced){fallback=collection.landmark;landmarkPlaced=true;}
    else fallback=options[used[type]++%options.length];
    const saved=overrides[d.date];
    const preferred=collection?.retired?.get(saved)??saved;
    result.set(d.date,assets[type].some(([id])=>id===preferred)?preferred:fallback);
  }
  return result;
}
function stopAnimation(){
  for(const a of animations)a.cancel();animations.clear();world.finish();
}
function run(el,frames,options){
  if(!el||!el.animate)return;
  const a=el.animate(frames,options);animations.add(a);
  a.onfinish=()=>{animations.delete(a);a.cancel();};
}
function grow(el,delay=0){
  if(!el||reduced.matches||document.hidden)return;
  if(collectionFor(month)?.keepDatesClear){
    // Reveal the placed SVG in situ; scaling a whole cluster about a shared
    // pivot would sweep its outer ornaments back through a neighbouring date.
    run(el,[{opacity:0,clipPath:"inset(100% 0 0 0) fill-box"},{opacity:1,clipPath:"inset(0) fill-box"}],
      {duration:440,delay,fill:"backwards",easing:"ease-out"});
    return;
  }
  el.style.transformBox="fill-box";el.style.transformOrigin="50% 96%";
  run(el,[{opacity:0,transform:"translateY(4px) scale(.70,.42)"},{opacity:1,transform:"translateY(-.7px) scale(1,1.025)",offset:.8},{opacity:1,transform:"none"}],{duration:440,delay,fill:"backwards",easing:"cubic-bezier(.2,.82,.25,1)"});
}
function animateMonth(){
  stopAnimation();lastTap=null;
  if(reduced.matches||document.hidden)return;
  const cells=shuffle([...board.querySelectorAll('.cell')].filter(el=>el.dataset.tier||el.dataset.span||Number(el.dataset.bed)>=0));
  const delays=new Map();
  cells.forEach((el,i)=>{
    const delay=280+i*70;delays.set(el.dataset.date,delay);
    if(world.renderer&&el.dataset.tier)run(el.querySelector(".selection"),[{transform:"translateY(0px)"},{transform:"translateY("+world.offsetY()+"px)"}],{delay,duration:360,fill:"backwards",easing:"ease-in-out"});
    run($("wash-"+el.dataset.date),[{opacity:0},{opacity:1}],{delay,duration:360,fill:"backwards",easing:"ease-out"});
    grow($("figure-"+el.dataset.date),delay+140);
    if(el.dataset.span){
      for(const prefix of ["landscape-","span-front-"])
        run($(prefix+el.dataset.date),[{opacity:0},{opacity:1}],{delay,duration:360,fill:"backwards"});
    }
  });
  world.play(delays);
}
function monthButton(period,mode){
  const b=document.createElement("button"),num=Number(period.slice(5));
  b.dataset.period=period;b.setAttribute("aria-label",period.slice(0,4)+"年"+num+"月");
  b.setAttribute("aria-current",String(period===month));
  if(mode==="short"){b.textContent=num;}
  else{b.textContent=monthsEN[num-1];const cn=document.createElement("small");cn.textContent=monthsCN[num-1]+"月";b.append(cn);}
  return b;
}
function recordsURL(values={}){
  const params=new URLSearchParams({month,...values});
  if(homeSeason)params.set("season",homeSeason);
  return "/home/calendar-records.html?"+params;
}
function nav(){
  $("record-link").href=recordsURL();
  $("diary-link").href=recordsURL({tab:"diary"});
  $("month-view").dataset.month=month;
  const theme=collectionFor(month)?.name??"spring";
  $("journal").dataset.season=theme;
  if(symbolSheets[theme]&&!installedSheets.has(theme)){
    $("ink-library").firstElementChild.insertAdjacentHTML("beforeend",symbolSheets[theme]);
    installedSheets.add(theme);
  }
  if(picture.dataset.paint!==theme){
    picture.style.setProperty("--calendar-wide",(theme==="autumn"||theme==="winter")?'url("'+plates[theme][0]+'")':"none");
    picture.dataset.paint=theme;
  }
  if(paintedTheme!==theme){
    const [wide,portrait]=plates[theme];widePlate.srcset=wide;portraitPlate.src=portrait;paintedTheme=theme;
  }
  const i=Number(month.slice(5))-1;
  $("month-name").textContent=monthsEN[i];$("year").textContent=month.slice(0,4);
  $("pick").setAttribute("aria-label",monthsEN[i]+"，选择月份");
  $("subtitle").textContent="关于我们的"+monthsCN[i]+"月";
  document.title="calendar · "+$("subtitle").textContent;
  $("recent").replaceChildren(...[-2,-1,0].map((n,i)=>{
    const button=monthButton(shiftMonth(month,n),"short");button.dataset.piece="quick-"+i;return button;
  }));
}
function setSelection(date,scroll=false){
  if(!layout.days.some(d=>d.date===date))return;
  const old=board.querySelector('[aria-pressed="true"]');
  if(old)old.setAttribute("aria-pressed","false");
  if(selected!==date)companionPanel=false;
  selected=date;
  board.querySelector('[data-date="'+date+'"]').setAttribute("aria-pressed","true");
  edit(scroll);
}
function swatch(key,label,graphic,active,isCompanion){
  const button=document.createElement("button");button.className="swatch";
  if(isCompanion)button.dataset.bedChoice=key;else button.dataset.art=key;
  button.setAttribute("aria-pressed",String(active));button.setAttribute("aria-label","换成"+label);
  button.innerHTML='<svg viewBox="0 0 100 100" aria-hidden="true">'+graphic+'</svg><span>'+label+'</span>';
  return button;
}
function edit(scroll=false){
  const d=localDay(),sw=$("swatches"),empty=$("empty"),type=d&&!d.spanOnly?tier(d.memoryCount):"";
  const collection=collectionFor(month),canPair=!!d?.hasEntry;
  $("record-link").href=recordsURL(d?{date:d.date}:{});
  if(!canPair)companionPanel=false;
  else if(!type)companionPanel=true;
  sw.replaceChildren();sw.hidden=!type&&!canPair;empty.hidden=!sw.hidden;
  const companionNoun=collection?"配饰":"花朵";
  sw.setAttribute("aria-label",companionPanel?"可更换的"+companionNoun:"可替换素材");
  $("companions").textContent="更换"+companionNoun;
  $("edit-category").hidden=!type;$("companions").hidden=!canPair;
  $("edit-category").textContent=type?"更换"+(collection?.labels??springNames)[type]:"";
  $("edit-category").setAttribute("aria-pressed",String(!companionPanel));
  $("companions").setAttribute("aria-pressed",String(companionPanel));
  const caption=$("edit-date");
  caption.textContent=month.replace("-"," / ");
  if(d){
    const stamp=document.createElement("time"),weekday=document.createElement("span");
    stamp.dateTime=d.date;stamp.textContent=Number(month.slice(5))+"."+d.number;
    weekday.className="edit-weekday";weekday.textContent="周"+weekdays[d.col];
    caption.replaceChildren(stamp,weekday);
  }
  if(d&&d.eventCount!==d.memoryCount){
    const note=document.createElement("small");note.className="event-origin";
    note.textContent="按发生日计入 "+d.eventCount+" 段 · 本格按 "+d.memoryCount+" 段显示";$("edit-date").append(note);
  }
  if(d?.singleStarts?.length){
    const note=document.createElement("small");note.className="event-origin";
    note.textContent="归入起始日的跨天记忆 "+d.singleStarts.length+" 段";$("edit-date").append(note);
  }
  if(d?.spans){
    const note=document.createElement("small");note.className="event-origin";
    note.textContent="跨天记忆 · "+[...new Set(d.spans.map(s=>s.start.slice(5).replace("-","/")+"–"+s.end.slice(5).replace("-","/")))].join("、");
    $("edit-date").append(note);
  }
  if(!type&&!canPair){
    if(d?.spans){empty.hidden=true;return;}
    if(d)empty.textContent=snapshots.get(month)?.unresolved?.has(d.date)?"当天的配饰记录暂未确认":(d.inRange?.length?"这天没有单独计入的记忆":"这天没有记忆或配饰记录");
    else if(!snapshots.has(month))empty.textContent=sourceFailures.has(month)?"本月记录暂时未能读取":"等待本月记录";
    else empty.textContent="这个月还未到来";
    return;
  }
  const active=artByDate.get(d.date);
  if(companionPanel){
    const current=companionIndex(d.date,active,companionPrefs,collection);
    if(collection){
      const options=collection.accessories;
      const manual=options.some(choice=>choice.id===companionPrefs[d.date]);
      const automatic=options[companionIndex(d.date,active,null,collection)];
      sw.append(swatch("auto","自动搭配",specimen(automatic.id,0,0,100),!manual,true));
      options.forEach((item,i)=>sw.append(swatch(item.id,item.name,specimen(item.id,0,0,100),manual&&current===i,true)));
    }else companionBeds.forEach((bed,i)=>{
      const graphic=specimen(bed.left,-5,0,78)+specimen(bed.right,41,19,65);
      sw.append(swatch(i,bed.name,graphic,i===current,true));
    });
  }else{
    for(const [id,title] of catalog()[type])sw.append(swatch(id,title,specimen(id,0,0,100),id===active,false));
  }
  const item=sw.querySelector('[aria-pressed="true"]');
  if(item){const a=item.getBoundingClientRect(),r=sw.getBoundingClientRect();if(a.right>r.right||a.left<r.left)sw.scrollTo({left:sw.scrollLeft+a.left-r.left-(r.width-a.width)/2,behavior:scroll&&!reduced.matches?"smooth":"auto"});}
}
function swap(id){
  const d=localDay();if(!d||d.spanOnly||!catalog()[tier(d.memoryCount)]?.some(([value])=>value===id)||artByDate.get(d.date)===id)return;
  overrides[d.date]=id;try{localStorage.setItem(storageKey,JSON.stringify(overrides));}catch{}
  artByDate.set(d.date,id);
  stopAnimation();
  rebuildPlants();
  if(world.renderer&&!reduced.matches&&!document.hidden)world.play(new Map([[d.date,0]]));else world.finish();
  grow($("figure-"+d.date));
  for(const b of $("swatches").children)b.setAttribute("aria-pressed",String(b.dataset.art===id));
  lastTap=null;
}
function rebuildPlants(){
  if(world.renderer)world.rebuild(layout,artByDate,companionPrefs);
  renderGrid($("ground"),board,world,layout,artByDate,selected,mobile.matches,companionPrefs,month);
  composition.refresh();
}
$("edit-category").onclick=()=>{companionPanel=false;edit();};
$("companions").onclick=()=>{if(localDay()?.hasEntry){companionPanel=true;edit();}};
function swapCompanion(key){
  const d=localDay(),collection=collectionFor(month);
  if(!d?.hasEntry)return;
  if(collection){
    if(key==="auto")delete companionPrefs[d.date];
    else if(collection.accessories.some(item=>item.id===key))companionPrefs[d.date]=key;
    else return;
  }else{
    const index=Number(key);
    if(!Number.isInteger(index)||!companionBeds[index])return;
    companionPrefs[d.date]=index;
  }
  try{localStorage.setItem(companionKey,JSON.stringify(companionPrefs));}catch{}
  stopAnimation();rebuildPlants();world.finish();edit();lastTap=null;
}
function render(animate=true){
  stopAnimation();lastTap=null;monthDate=todayInChina();nav();
  const snapshot=snapshots.get(month);
  layout=monthLayout(month,snapshot?.counts??new Map(),snapshot?monthDate:"",snapshot?.writtenDays,snapshot?.unverifiedCounts);
  arrangeSpans(layout.days,snapshot?.spans??[]);
  const hasSpans=layout.days.some(d=>d.spans);
  $("month-view").toggleAttribute("data-has-spans",hasSpans);
  const theme=collectionFor(month)?.name;
  if(hasSpans&&theme&&!$("span-library-"+theme)){
    $("ink-library").firstElementChild.insertAdjacentHTML("beforeend",seasonalSpanSymbols(theme));
  }
  artByDate=assignArt();
  if(!layout.days.some(d=>d.date===selected)){
    const last=[...layout.days].reverse();
    selected=last.find(d=>d.date===monthDate)?.date||last.find(d=>d.memoryCount||d.hasEntry)?.date||last[0]?.date||null;
  }
  $("sheet").style.setProperty("--weeks",layout.rows);
  drawField();edit();
  if(animate)animateMonth();
}
function drawField(){
  const field=$("field");
  if(!layout||!field.clientWidth||!field.clientHeight){fieldSize="";return;}
  const metrics=collectionFor(month)?.keepDatesClear?dateInkBounds(board):null;
  world.layout(field.clientWidth,field.clientHeight,layout,artByDate,month,mobile.matches,companionPrefs,metrics);
  fieldInk=metrics;
  renderGrid($("ground"),board,world,layout,artByDate,selected,mobile.matches,companionPrefs,month);
  fieldSize=field.clientWidth+"/"+field.clientHeight;composition.refresh();
}
const redraw=new ResizeObserver(()=>{
  const field=$("field");
  if(field.clientWidth && field.clientHeight && fieldSize!==field.clientWidth+"/"+field.clientHeight){stopAnimation();drawField();}
});
let fieldSize="",fieldInk=null;
redraw.observe($("field"));

function updateURL(){
  const u=new URL(location.href);u.searchParams.set("month",month);u.hash="";
  try{history.replaceState(null,"",u);}catch{}
}
function changeMonth(period){
  if(!validMonth(period))return;
  closePicker();month=period;selected=null;companionPanel=false;updateURL();render();refreshMonth();
}
function openDay(d){
  if(!d)return;lastTap=null;stopAnimation();
  location.assign(recordsURL({date:d.date})+"#day");
}
function fillList(year,focus=false){
  const list=$("month-options");
  $("picker-year").textContent=year;
  list.replaceChildren(...monthsEN.map((_,i)=>monthButton(year+"-"+String(i+1).padStart(2,"0"),"full")));
  const item=list.children[Number(month.slice(-2))-1];
  list.scrollTop=item.offsetTop-list.firstElementChild.offsetTop-(list.clientHeight-item.offsetHeight)/2;
  if(focus)item.focus({preventScroll:true});
}
function closePicker(focus=false){$("picker").hidden=true;$("pick").setAttribute("aria-expanded","false");if(focus)$("pick").focus({preventScroll:true});}
$("pick").onclick=()=>{
  if(!$("picker").hidden){closePicker(true);return;}
  pickerYear=Number(month.slice(0,4));$("picker").hidden=false;
  $("pick").setAttribute("aria-expanded","true");fillList(pickerYear,true);
  const opener=$("pick").getBoundingClientRect(),parent=$("sheet").getBoundingClientRect(),menu=$("picker");
  menu.style.left=Math.max(0,Math.min(opener.left-parent.left,parent.width-menu.offsetWidth))+"px";
  const bottom=opener.bottom+6+menu.offsetHeight;
  const top=bottom>innerHeight-10&&opener.top>menu.offsetHeight+8?opener.top-6-menu.offsetHeight:opener.bottom+6;
  menu.style.top=top-parent.top+"px";
};
document.addEventListener("pointerdown",e=>{if(!$("picker").hidden&&!$("picker").contains(e.target)&&!$("pick").contains(e.target))closePicker();});
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!$("picker").hidden){e.preventDefault();closePicker(true);}});
for(const [id,delta] of [["prev-year",-1],["next-year",1]]){
  $(id).onclick=()=>fillList(pickerYear+=delta);
}
for(const id of ["recent","month-options"])$(id).onclick=e=>{
  const b=e.target.closest("button[data-period]");if(b)changeMonth(b.dataset.period);
};
$("swatches").onclick=e=>{
  const b=e.target.closest(".swatch");if(!b)return;
  if(b.dataset.bedChoice!==undefined)swapCompanion(b.dataset.bedChoice);else swap(b.dataset.art);
};
board.addEventListener("click",e=>{
  const figure=e.target.closest("[data-figure]");
  let el=figure?board.querySelector('[data-date="'+figure.dataset.figure+'"]'):e.target.closest(".cell");
  if(e.detail!==0){
    const label=el?.querySelector(".day-number")?.getBoundingClientRect();
    const onNumber=label&&e.clientX>=label.left-1&&e.clientX<=label.right+1&&e.clientY>=label.top-1&&e.clientY<=label.bottom+1;
    const picked=world.pick(e.clientX,e.clientY,onNumber,Number(el?.closest("[data-week-row]")?.dataset.weekRow??-1));
    if(picked)el=board.querySelector('[data-date="'+month+'-'+String(picked).padStart(2,"0")+'"]');
  }
  if(!el)return;
  const date=el.dataset.date, time=performance.now();
  const twice=e.detail!==0&&lastTap?.date===date&&time-lastTap.time<=400;
  setSelection(date,true);lastTap={date,time};
  if(twice)openDay(localDay());
});
board.addEventListener("keydown",e=>{
  const el=e.target.closest(".cell");if(!el||!["Enter"," "].includes(e.key))return;
  e.preventDefault();setSelection(el.dataset.date,true);if(e.key==="Enter")openDay(localDay());
});
$("back").onclick=()=>location.assign("/home/index.html"+(homeSeason?"?season="+homeSeason:""));

async function readJSON(path,signal){
  const res=await fetch(path,{credentials:"same-origin",cache:"no-store",signal});
  if(res.status===401){location.assign("/login");throw new Error("需要重新登录");}
  if(!res.ok)throw new Error("日历来源读取失败");
  return res.json();
}
let loadEpoch=0,controller=null;
const sourceFailures=new Set();
function notice(message){
  const el=$("source-notice");el.hidden=!message;el.firstElementChild.textContent=message;
}
async function refreshMonth(){
  const period=month,epoch=++loadEpoch;
  controller?.abort();controller=new AbortController();
  const signal=controller.signal;notice("");
  const previous=snapshots.get(period);
  function display(snapshot,animate){
    if(epoch!==loadEpoch)return;
    if(!snapshot.eventsReady&&previous){
      snapshot.counts=previous.counts;snapshot.unverifiedCounts=previous.unverifiedCounts;snapshot.spans=previous.spans;
    }
    for(const date of snapshot.unresolved)if(previous?.writtenDays.has(date))snapshot.writtenDays.add(date);
    sourceFailures.delete(period);snapshots.set(period,snapshot);render(animate);
  }
  try{
    const snapshot=await readEstomagoMonth(period,path=>readJSON(path,signal),partial=>display(partial,false));
    if(epoch!==loadEpoch)return;
    display(snapshot,true);
    if(!snapshot.eventsReady)notice("普通记忆的事件日统计暂不可用。");
    else if(snapshot.unresolved.size)notice("部分日期的配饰记录暂未确认。");
  }catch{
    if(epoch!==loadEpoch)return;
    sourceFailures.add(period);edit();notice("本月记录暂未能更新。");
  }
}
$("reload-month").onclick=refreshMonth;
function midnight(){
  clearTimeout(boundary);
  const next=Date.parse(todayInChina()+"T00:00:00+08:00")+86400000;
  boundary=setTimeout(()=>{render(false);refreshMonth();midnight();},Math.max(60,next-Date.now()+60));
}
document.addEventListener("visibilitychange",()=>{if(document.hidden)stopAnimation();else{refreshMonth();midnight();}});
window.addEventListener("pageshow",e=>{if(e.persisted)refreshMonth();});
mobile.addEventListener("change",()=>render(false));reduced.addEventListener("change",()=>{if(reduced.matches)stopAnimation();});
render();refreshMonth();
if(query.get("arrange")==="1")composition.open();
document.fonts.ready.then(()=>{
  if(fieldInk&&fieldInk!==dateInkBounds(board))drawField();
});
midnight();

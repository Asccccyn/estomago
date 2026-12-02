import {shiftMonth,validMonth} from "./calendar.js";
import {aprilPose,phonePose,headerPins,aprilQuickWidth} from "./april-design.js";
// A draft belongs to the displayed year/month and viewport. The legacy shared
// preferences are a read-only starting point for devices upgrading in place.
const empty=()=>({x:0,y:0,scale:1,angle:0});
const bound=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
const wrapAngle=n=>n>180?n-360:n< -180?n+360:n;
const pagePieces={title:"calendar 标题",subtitle:"关于我们的月份",divider:"分割线",grid:"整张日期格",materials:"素材替换栏",footer:"底部记录入口"};
const weekNames=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];

export function setupArrangement({view,field,mobile,onMonth,onEnter}){
  const $=id=>document.getElementById(id);
  view.tabIndex=-1;
  const toggle=$("arrange"),panel=$("layout-panel"),target=$("layout-target"),slider=$("layout-size");
  const angleSlider=$("layout-angle");
  const periodInput=$("layout-period"),storageStatus=$("layout-storage");
  const viewport=()=>mobile.matches?"phone":"wide";
  const key=()=>"estomago.calendar.layout.v4."+viewport()+"."+view.dataset.month;
  const applied=new Map();
  let values={},profile="",editing=false,selected="year",drag=null,dirty=false;
  function read(){
    if(!view.dataset.month||profile===key())return;
    if(profile&&editing)persist();
    if(drag){const pid=drag.pid;drag=null;if(view.hasPointerCapture(pid))view.releasePointerCapture(pid);}
    profile=key();values={};dirty=false;applied.clear();
    const period=view.dataset.month;
    if(periodInput){
      periodInput.value=period;
      $("layout-prev").disabled=period==="0001-01";
      $("layout-next").disabled=period==="9999-12";
      storageStatus.textContent="本月尚未单独保存";
    }
    try{
      const previous="estomago.calendar.layout.";
      const monthly=localStorage.getItem(profile);
      if(monthly!==null&&storageStatus)storageStatus.textContent="本月已保存";
      const current=monthly??localStorage.getItem(previous+"v3."+viewport());
      const data=JSON.parse(current??localStorage.getItem(previous+"v2."+viewport())
        ??localStorage.getItem(previous+"v1."+viewport())??"{}");
      for(const [id,v] of Object.entries(data||{})){
        if(!v||![v.x,v.y,v.scale].every(Number.isFinite))continue;
        const weekday=id.startsWith("week-");
        // Retire only the old hand-set weekday offsets. New edits are relative
        // to the projected tile rim, even when the month starts midweek.
        if(current===null&&weekday){
          values[id]={...empty(),scale:bound(v.scale,.5,2)};
        }else{
          values[id]={x:v.x,y:v.y,scale:bound(v.scale,.5,2),
            angle:weekday&&Number.isFinite(v.angle)?bound(v.angle,-180,180):0};
        }
      }
    }catch{}
  }
  function persist(confirmMonth=false){
    if(!profile||(!dirty&&confirmMonth!==true))return true;
    try{
      localStorage.setItem(profile,JSON.stringify(values));dirty=false;
      if(storageStatus)storageStatus.textContent="本月已保存";
      return true;
    }catch{
      if(storageStatus)storageStatus.textContent="保存失败，请重试";
      return false;
    }
  }
  if(periodInput){
    const browse=period=>{
      if(validMonth(period)&&period!==view.dataset.month&&persist(true))onMonth(period);
      periodInput.value=view.dataset.month;
    };
    periodInput.onchange=()=>browse(periodInput.value);
    $("layout-prev").onclick=()=>browse(shiftMonth(view.dataset.month,-1));
    $("layout-next").onclick=()=>browse(shiftMonth(view.dataset.month,1));
  }
  window.addEventListener("pagehide",()=>persist());
  document.addEventListener("visibilitychange",()=>{if(document.hidden)persist();});
  const node=id=>view.querySelector('[data-piece="'+id+'"]');
  const ids=()=>[...view.querySelectorAll("[data-piece]")].map(el=>el.dataset.piece);
  function zone(){
    const v=view.getBoundingClientRect(),f=field.getBoundingClientRect();
    return {l:v.left+4,r:v.right-4,t:v.top+4,b:Math.max(f.bottom+13,v.bottom-4,innerHeight-(parseFloat(getComputedStyle($("journal")).paddingBottom)||0)-4),w:v.width,h:Math.max(1,f.bottom-v.top)};
  }
  const defaults=id=>(mobile.matches?phonePose[id]:null)??aprilPose[id];
  const setting=id=>values[id]??defaults(id)??empty();
  const incline=id=>Number(node(id)?.dataset.incline??0);
  function correction(id,box,z,scale){
    if(id==="materials"&&mobile.matches&&$("sheet").style.getPropertyValue("--weeks")==="6")return [0,-16];
    if(mobile.matches&&view.dataset.month==="2026-04")return [0,0];
    const base=aprilPose[id]??empty();
    let dx=0,dy=0;
    if(headerPins[id]){
      const pin=headerPins[id],monthView=view.getBoundingClientRect(),controls=$("sheet").querySelector(".controls");
      const em=parseFloat(getComputedStyle($("year")).fontSize);
      const defaultW=box.width*base.scale/scale,defaultH=box.height*base.scale/scale;
      const belowMonth=id==="recent"&&getComputedStyle(view).getPropertyValue("--recent-below-month").trim()==="1";
      const anchor=belowMonth?$("pick").getBoundingClientRect():null;
      const inline=getComputedStyle(view).getPropertyValue("--inline-month").trim()==="1";
      const yearBox=inline?$("year").getBoundingClientRect():null;
      let cx=anchor?anchor.left+defaultW/2:id==="recent"?monthView.right-pin.margin*z.w-defaultW/2:monthView.left+pin.margin*z.w+defaultW/2;
      if(inline&&id==="month")cx=yearBox.right+9+defaultW/2;
      if(inline&&id==="recent")cx=yearBox.left+defaultW/2;
      dx=cx-(box.left+box.width/2);
      let top=anchor?anchor.bottom+8:controls.getBoundingClientRect().top+pin.top*em;
      if(inline&&id==="month")top=yearBox.bottom-defaultH*.82;
      if(inline&&id==="recent")top=$("pick").getBoundingClientRect().bottom+4;
      dy=top+defaultH/2-(box.top+box.height/2);
    }else if(id.startsWith("quick-")){
      const ratio=$("recent").getBoundingClientRect().width/aprilQuickWidth;
      dx=base.x*430*ratio;dy=base.y*607.6*ratio;
    }
    // Weekday anchors are already expressed in the current month's plot coordinates.
    return [dx-base.x*z.w,dy-base.y*z.h];
  }
  function place(id,z){
    const el=node(id);if(!el)return;
    if(!values[id]&&!defaults(id)&&!id.startsWith("week-")&&id!=="materials"&&id!=="footer"){
      el.style.removeProperty("transform");applied.delete(id);return;
    }
    const value=setting(id);
    const {scale,angle}=value;
    const rotation=wrapAngle(angle+incline(id));
    const shape=(rotation?"rotate("+rotation+"deg) ":"")+"scale("+scale+")";
    el.style.transform=shape;
    const r=el.getBoundingClientRect();
    const [ox,oy]=correction(id,r,z,scale);
    const wide=Object.hasOwn(pagePieces,id)&&r.width>z.w*.68;
    const left=wide?z.l+Math.min(44,r.width/2)-r.right:z.l-r.left;
    const right=wide?z.r-Math.min(44,r.width/2)-r.left:z.r-r.right;
    const x=bound(ox+value.x*z.w,left,right);
    let bottom=z.b;
    if(mobile.matches&&(id==="materials"||id==="footer")){
      const inset=parseFloat(getComputedStyle($("journal")).paddingBottom)||0;
      bottom=Math.min(bottom,innerHeight-inset-6);
      if(id==="materials")bottom-=$("gesture").offsetHeight+8;
    }
    const y=bound(oy+value.y*z.h,z.t-r.top,Math.max(z.t-r.top,bottom-r.bottom));
    let factorX=1,factorY=1;
    if(el instanceof SVGElement){
      const matrix=el.ownerSVGElement.getScreenCTM();
      if(matrix){factorX=matrix.a;factorY=matrix.d;}
    }else if(id.startsWith("quick-"))factorX=factorY=setting("recent").scale;
    el.style.transform="translate("+x/factorX+"px,"+y/factorY+"px) "+shape;
    applied.set(id,{x:(x-ox)/z.w,y:(y-oy)/z.h,scale,angle});
  }
  function label(id){
    if(pagePieces[id])return pagePieces[id];
    if(id==="year")return "年份 · "+$("year").textContent;
    if(id==="month")return "月份 · "+$("month-name").textContent;
    if(id==="recent")return "三个换月按钮";
    if(id.startsWith("week-"))return weekNames[Number(id.slice(5))];
    return (node(id)?.textContent.trim()??"")+" 月按钮";
  }
  function syncSelection(){
    const scale=setting(selected).scale;
    target.value=selected;slider.value=String(Math.round(scale*100));
    $("layout-percent").textContent=slider.value+"%";
    $("layout-rotation").hidden=!selected.startsWith("week-");
    angleSlider.value=String(Math.round(wrapAngle(setting(selected).angle+incline(selected))));
    $("layout-degrees").textContent=angleSlider.value+"°";
    for(const el of view.querySelectorAll("[data-piece]"))el.classList.toggle("piece-selected",editing&&el.dataset.piece===selected);
  }
  function refresh(){
    read();if(view.hidden||!field.clientWidth)return;
    const keys=ids();
    field.style.removeProperty("margin-top");
    let z=zone();
    $("recent").classList.toggle("loose",keys.some(id=>id.startsWith("quick-")&&(values[id]??aprilPose[id])));
    view.classList.add("layout-custom");
    for(const id of keys)place(id,z);
    if(!(mobile.matches&&view.dataset.month==="2026-04")){
      // Long month names can extend over the first real weekday in a short
      // opening week. Leave room for the ink and its underline above the field.
      const captions=[$("year"),$("pick"),...$("recent").children].map(el=>el.getBoundingClientRect());
      let gap=0;
      for(const label of field.querySelectorAll(".weekday")){
        const r=label.getBoundingClientRect();
        for(const c of captions){
          if(r.right>c.left&&r.left<c.right&&c.top<r.bottom&&c.bottom+7>r.top)
            gap=Math.max(gap,c.bottom+7-r.top);
        }
      }
      if(gap>0&&gap<60){
        field.style.marginTop=Math.ceil(gap)+"px";
        z=zone();for(const id of keys)place(id,z);
      }
    }
    if(editing){
      const order=["title","subtitle","divider","year","month","recent","quick-0","quick-1","quick-2","grid",...weekNames.map((_,i)=>"week-"+i),"materials","footer"];
      target.replaceChildren(...order.map(id=>new Option(label(id),id)));syncSelection();
    }
  }
  function change(id,value){
    const z=zone();
    values[id]=value;dirty=true;
    if(storageStatus)storageStatus.textContent="正在调整";
    view.classList.add("layout-custom");
    if(id.startsWith("quick-"))$("recent").classList.add("loose");
    place(id,z);values[id]=applied.get(id)??value;
    if(id==="recent")for(const el of $("recent").children)place(el.dataset.piece,z);
    syncSelection();
  }
  function select(id){
    selected=id;syncSelection();
    if(id==="materials"&&editing&&panel.dataset.dock!=="top"){
      const bar=$("editor").getBoundingClientRect(),tools=panel.getBoundingClientRect();
      if(bar.bottom>tools.top&&bar.top<tools.bottom)$("layout-dock").click();
    }
  }
  function finish(){
    if(drag){const pid=drag.pid;drag=null;if(view.hasPointerCapture(pid))view.releasePointerCapture(pid);}
    if(editing&&!persist(true))return;
    editing=false;view.classList.remove("arranging");panel.hidden=true;
    toggle.setAttribute("aria-expanded","false");toggle.textContent="排版";syncSelection();
  }
  toggle.onclick=()=>{
    if(editing){finish();return;}
    onEnter();editing=true;panel.hidden=false;view.classList.add("arranging");
    toggle.setAttribute("aria-expanded","true");toggle.textContent="完成";refresh();
  };
  $("layout-done").onclick=()=>{finish();toggle.focus({preventScroll:true});};
  target.onchange=()=>select(target.value);
  slider.oninput=()=>{change(selected,{...(applied.get(selected)??empty()),scale:Number(slider.value)/100});};
  $("layout-dock").onclick=()=>{
    const top=panel.dataset.dock!=="top";panel.dataset.dock=top?"top":"bottom";
    $("layout-dock").textContent=top?"工具置底":"工具置顶";
  };
  slider.onchange=persist;
  function rotate(angle){
    if(selected.startsWith("week-"))change(selected,{...(applied.get(selected)??setting(selected)),angle:wrapAngle(angle-incline(selected))});
  }
  angleSlider.oninput=()=>rotate(Number(angleSlider.value));
  angleSlider.onchange=persist;
  $("layout-level").onclick=()=>{rotate(0);persist();};
  $("layout-restore").onclick=()=>{delete values[selected];dirty=true;refresh();persist();};
  function nudge(dx,dy){
    const val=applied.get(selected)??empty(),z=zone();
    change(selected,{...val,x:val.x+dx/z.w,y:val.y+dy/z.h});persist();
  }
  for(const el of panel.querySelectorAll("[data-nudge]"))el.onclick=()=>nudge(...el.dataset.nudge.split(",").map(Number));
  view.addEventListener("pointerdown",e=>{
    if(!editing||drag||e.button!==0||panel.contains(e.target)||toggle.contains(e.target))return;
    const el=e.target.closest("[data-piece]");if(!el)return;
    e.preventDefault();e.stopImmediatePropagation();select(el.dataset.piece);view.focus({preventScroll:true});
    drag={id:selected,pid:e.pointerId,cx:e.clientX,cy:e.clientY,start:applied.get(selected)??empty(),z:zone()};
    view.setPointerCapture(e.pointerId);
  },true);
  view.addEventListener("pointermove",e=>{
    if(!drag||e.pointerId!==drag.pid)return;
    const {start,z,id,cx,cy}=drag;
    change(id,{...start,x:start.x+(e.clientX-cx)/z.w,y:start.y+(e.clientY-cy)/z.h});
  });
  function end(e){
    if(!drag||e.pointerId!==drag.pid)return;
    drag=null;persist();
    if(view.hasPointerCapture(e.pointerId))view.releasePointerCapture(e.pointerId);
  }
  for(const event of ["pointerup","pointercancel","lostpointercapture"])view.addEventListener(event,end);
  view.addEventListener("click",e=>{
    if(editing&&!panel.contains(e.target)&&!toggle.contains(e.target)){e.preventDefault();e.stopImmediatePropagation();}
  },true);
  view.addEventListener("keydown",e=>{
    if(!editing)return;
    if(e.key==="Escape"){e.preventDefault();e.stopPropagation();finish();toggle.focus();return;}
    if(panel.contains(e.target)||toggle.contains(e.target))return;
    const dirs={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]};
    if(dirs[e.key]){e.preventDefault();nudge(...dirs[e.key].map(v=>v*(e.shiftKey?8:1)));}
    if(e.key==="Enter"||e.key===" ")e.preventDefault();
    e.stopImmediatePropagation();
  },true);
  // Selecting another date can change the height of the shelf independently of the grid.
  new ResizeObserver(()=>{
    if(!view.hidden&&field.clientWidth){const z=zone();place("materials",z);place("footer",z);}
  }).observe($("editor"));
  window.addEventListener("resize",refresh);
  document.fonts.ready.then(refresh);
  return {refresh,finish,open(){if(!editing)toggle.click();}};
}

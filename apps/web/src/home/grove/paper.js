import {groundCover,groundCoverSvg} from "./ground-cover.js";
import {plotBaseSvg} from "./grove.js";
import {snowWashes} from "./snowfield.js";
import {collectionFor,companionIndex} from "./seasons.js";
import {spanArt,spanPlacement,spanInkClip} from "./spring-spans.js";
import {weekdays,tier} from "./calendar.js";
import {specimen,companionBeds} from "./art.js";
const f=n=>Number(n.toFixed(2));
const xy=p=>p.map(f).join(" ");
const poly=points=>"M"+points.map(xy).join("L")+"Z";
// Offsets in em centre the visible ink of these unkerned brush labels.
// In particular the leading W and the terminal d of Wed overhang its advance.
const weekdayHeadings=[
  ["Sun",-.0765],["Mon",-.030],["Tue",-.119],["Wed",-.1405],
  ["Thu",-.1105],["Fri",-.093],["Sat",-.108]
];

function weekdayWash(left,right,y,h){
  const w=right-left;
  const point=(u,v)=>xy([left+w*u,y+h*v]);
  const edge=`M${point(0,-.30)} Q${point(.18,-.54)} ${point(.44,-.46)}
    T${point(.985,-.42)} L${point(1,-.25)} L${point(.993,.06)} L${point(1,.30)}
    Q${point(.82,.54)} ${point(.56,.46)} T${point(.015,.42)}
    L${point(0,.25)} L${point(.007,-.06)} Z`;
  return `<path aria-hidden="true" pointer-events="none" d="${edge}" fill="url(#weekday-pigment)"/>`;
}
export function paintedPlot(world,day,pose){
  let ground=plotBaseSvg(world,day);
  const season=world.collection?.name??"spring";
  if(season!=="winter"){
    const cover=groundCover(day,world.pitch-.018,world.depth-.018,season);
    ground+=groundCoverSvg(world,day,cover);
  }
  if(pose?.snow){
    const [cx,cz]=world.cell(day.col,day.row);
    ground+=`<g data-snow-cover="${day.date}">${snowWashes(pose.snow,([x,y,z])=>world.project(cx+x,.174+y,cz+z))}</g>`;
  }
  return ground;
}
export function renderGrid(base,board,world,layout,ids,selected,mobile,companions,period){
  const {width:w,height:h,pitch,depth}=world;
  for(const svg of [base,board])svg.setAttribute("viewBox",`0 0 ${w} ${h}`);
  const buttons=[];
  const weeks=Array.from({length:layout.rows},()=>({strokes:[],washes:[],buttons:[],figures:[],landscapes:[],crossings:[]}));
  // Use each column's first legal date, including partial opening weeks.
  buttons.push(`<defs><linearGradient id="weekday-pigment"><stop stop-color="#f4e4b1" stop-opacity=".22"/><stop offset=".09" stop-color="#f8e8bc" stop-opacity=".64"/><stop offset=".62" stop-color="#f4e5b5" stop-opacity=".57"/><stop offset=".93" stop-color="#f7e9c4" stop-opacity=".61"/><stop offset="1" stop-color="#f4e4b1" stop-opacity=".19"/></linearGradient></defs>`);
  const collection=collectionFor(period);
  // All seven paper strips share a clearance above the first tile in their
  // column. Use the painted outline, including its inset, in board space.
  const rimGap=Math.round(mobile?46*w/430:57*w/1070);
  weekdays.forEach((name,col)=>{
    const [word,inkOffset]=weekdayHeadings[col],row=layout.columnRanges[col].firstRow;
    const corners=world.points({col,row},0,.016),[a,b,c]=corners;
    // Opposite corners locate the centre of the entire projected tile.
    const x=(a[0]+c[0])/2,y=(a[1]+b[1])/2-rimGap;
    const xs=corners.map(point=>point[0]);
    const left=Math.min(...xs),right=Math.max(...xs);
    const incline=Math.atan2(b[1]-a[1],b[0]-a[0])*180/Math.PI;
    const hitWidth=Math.max(30,Math.min(right-left,52)),hitHeight=mobile?32:34;
    buttons.push(`<g data-piece="week-${col}" data-incline="${f(incline)}" class="week-piece" data-cx="${f(x)}" data-cy="${f(y)}" style="transform-origin:${f(x)}px ${f(y)}px">
      <g transform="translate(0 ${f(y)}) skewY(${f(incline)}) translate(0 ${f(-y-x*Math.tan(incline*Math.PI/180))})">${weekdayWash(left,right,y,mobile?18:23)}</g>
      <g class="week-ink" transform="rotate(${f(incline)} ${f(x)} ${f(y)})">
      <rect class="piece-hit" x="${f(x-hitWidth/2)}" y="${f(y-hitHeight/2)}" width="${f(hitWidth)}" height="${hitHeight}" rx="5"/>
      <text class="weekday" data-col="${col}" dx="${inkOffset}em" text-anchor="middle" dominant-baseline="central" aria-label="星期${name}" x="${f(x)}" y="${f(y)}">${word}</text></g></g>`);
  });
  let floorBottom=0;
  for(const plot of layout.plots){
    const {strokes,washes,buttons,figures,landscapes,crossings}=weeks[plot.row];
    const outline=world.points(plot,0,.016),[a,b,c,e]=outline;
    floorBottom=Math.max(floorBottom,...outline.map(point=>point[1]));
    strokes.push(`<path d="${poly(outline)}" class="bare-plot" fill="#edf0cb" fill-opacity=".63" stroke="#a8b99c" stroke-opacity=".73" stroke-width=".9"/><path d="M${xy(e)}L${xy(a)}L${xy(b)}" fill="none" class="bare-highlight" stroke="#f2f2d7" stroke-opacity=".77" stroke-width="1.12"/>`);
    const hit=world.points(plot),pos=world.dateAnchor(plot);
    const numeral=`<text class="day-number" data-col="${plot.col}" text-anchor="middle" dominant-baseline="central" x="${f(pos[0])}" y="${f(pos[1])}">${plot.number}</text>`;
    const d=layout.days[plot.number-1];
    if(!d){
      buttons.push(`<g class="paper-date" data-date="${plot.date}" role="img" aria-label="${plot.date} 星期${weekdays[plot.col]}"><path class="hit" fill="transparent" d="${poly(hit)}"/>${numeral}</g>`);
      continue;
    }
    const is3d=!!world.renderer,art=ids.get(d.date),offset=(art||d.spans)&&is3d?f(world.offsetY()):0;
    const cellWidth=Math.hypot(b[0]-a[0],b[1]-a[1]),size=cellWidth*.83;
    const center=world.cell(d.col,d.row),anchor=world.project(center[0]+pitch*.05,0,center[1]+depth*.16);
    const bedIndex=d.hasEntry?companionIndex(d.date,art,companions,collection):-1;
    let fallback="";
    if(d.spans){
      const scene=spanArt(world,d);
      landscapes.push(`<g id="landscape-${d.date}" data-span-ground="${d.date}" pointer-events="none" aria-hidden="true">${scene.ground}</g>`);
      if(scene.front)crossings.push(`<g id="span-front-${d.date}" pointer-events="none" aria-hidden="true">${scene.front}</g>`);
    }
    if((art||d.hasEntry||d.spans)&&!is3d){
      let drawing,pose;
      if(collection){
        pose=world.miniaturePose(d,art,bedIndex);
        // Paint from the far edge to the near edge at the same anchors as the 3D board.
        const ordered=pose.parts.filter(part=>part.scale>0).sort((a,b)=>(a.z+a.x*collection.yaw)-(b.z+b.x*collection.yaw));
        drawing=ordered.map(part=>{
          const image=specimen(part.id,...world.spriteBox(d,part));
          if(part.accent)return `<g data-accent="${part.id}">${image}</g>`;
          return `<g data-model="${part.id===art?'main':'companion'}">${image}</g>`;
        }).join("");
      }else{
        const bed=companionBeds[bedIndex];
        drawing=art?`<g data-model="main">${specimen(art,anchor[0]-size/2,anchor[1]-size*.87,size)}</g>`:"";
        if(bed)drawing+=`<g data-model="companion">${specimen(bed.left,anchor[0]-size*.44,anchor[1]-size*.16,size*.30)}${specimen(bed.right,anchor[0]+size*.17,anchor[1]-size*.10,size*.23)}</g>`;
      }
      if(d.spans&&!collection){
        const {dx,dz,scale}=spanPlacement(d,pitch,depth);
        const [x,z]=center,[ox,oy]=world.project(x,0,z),[nx,ny]=world.project(x+dx,art?0:.174,z+dz);
        drawing=`<g transform="translate(${nx} ${ny}) scale(${scale}) translate(${-ox} ${-oy})">${drawing}</g>`;
      }
      if(art||d.spans)washes.push(`<g id="wash-${d.date}" class="wash">${paintedPlot(world,d,pose)}</g>`);
      fallback=`<defs><g class="growth" id="artwork-${d.date}">${drawing}</g></defs>`;
      figures.push(`<g id="figure-${d.date}" data-figure="${d.date}" aria-hidden="true"><use href="#artwork-${d.date}"/></g>`);
    }
    const corners=outline.map((p,i)=>{
      const before=outline[(i+3)%4],after=outline[(i+1)%4];
      const toward=q=>p.map((v,k)=>v+(q[k]-v)*.16);
      return "M"+xy(toward(before))+"L"+xy(p)+"L"+xy(toward(after));
    }).join("");
    buttons.push(`<g class="cell" role="button" tabindex="0" data-date="${d.date}" data-tier="${art?tier(d.memoryCount):""}" ${d.spans?'data-span="'+d.spans.length+'"':""} data-material="${art||""}" data-bed="${bedIndex}" aria-label="${d.date} 星期${weekdays[d.col]}，按发生日计入 ${d.eventCount??d.memoryCount} 段${d.spans?"，跨天记忆 "+d.spans.length+" 段":""}${d.unverifiedCount?"，其中 "+d.unverifiedCount+" 段来源待核实":""}${d.hasEntry?"，有许愿星或日记写入":""}" aria-pressed="${d.date===selected}">
      <path class="hit" d="${poly(hit)}" fill="transparent"/>${fallback}
      <path d="${corners}" class="selection" style="transform:translateY(${offset}px)" fill="none" stroke="#476a4e" stroke-width="2"/>
      ${numeral}</g>`);
  }
  const protectDates=world.dateObstacles&&layout.days.some(day=>day.spans);
  base.replaceChildren();
  const paint=weeks.map((week,row)=>{
    if(!week.buttons.length)return "";
    const native=world.renderer?'<foreignObject class="native-week" x="0" pointer-events="none" aria-hidden="true"></foreignObject>':"";
    const inkClip=protectDates?spanInkClip(world,'span-front-clear-'+row,row):'';
    return '<g data-week-row="'+row+'">'+inkClip+week.strokes.join("")+week.washes.join("")+native+
      week.landscapes.join("")+week.crossings.join("")+week.figures.join("")+week.buttons.join("")+'</g>';
  }).join("");
  board.dataset.floorBottom=String(floorBottom||h);
  board.innerHTML=buttons.join("")+paint;
  world.mountWeeks(board,layout);
  world.draw();
}

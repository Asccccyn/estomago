const DAY=120;
const ordinal=date=>Date.parse(date+"T00:00:00Z")/86400000;

const n=v=>+v.toFixed(2);
const path=(d,fill)=>`<path d="${d}" fill="${fill}"/>`;
const line=(d,color,width=1,opacity=1)=>`<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" opacity="${opacity}" stroke-linecap="round" stroke-linejoin="round"/>`;
// The creek is on the turf. Its changing width and bank curves are shared by
// both halves of a wrapped bridge. At mid-depth the channel is on the seam.
const creekExtent=.475;
function banks(t){
  const centre=1+.082*(Math.sin(5.6*t)-Math.sin(2.8))-.055*(t-.5);
  const width=.20+.066*Math.sin(3.8*t+.43);
  return [centre-width,centre+width];
}
const xy=point=>point.map(n).join(' ');
function contour(points,close=false){return 'M'+points.map(xy).join('L')+(close?'Z':'');}
function strip(bound,width,project){
  const a=[],b=[];
  for(let j=0;j<=32;j++){
    const t=j/32,u=bound(t),du=width(t);
    a.push(project(u,t));b.push(project(u+du,t));
  }
  return contour(a.concat(b.reverse()),true);
}
function creek(prefix,start,end,project){
  const crop=contour([project(start,0),project(end,0),project(end,1),project(start,1)],true);
  const bank=(i)=>t=>banks(t)[i],west=bank(0),east=bank(1);
  let s=path(strip(west,t=>east(t)-west(t),project),'#8fc6b9');
  s+=path(strip(west,t=>.035+.011*Math.sin(7*t),project),'#add5c6');
  s+=path(strip(west,()=>-.032,project),'#ccddae');
  s+=path(strip(east,()=>.030,project),'#ccddae');
  // Short ripples follow the cross-sections of the original winding channel.
  for(const [t,from,to] of [[.10,.17,.50],[.19,.47,.76],[.76,.24,.58],[.85,.50,.77],[.91,.16,.35]]){
    const pts=[];
    for(let j=0;j<=6;j++){
      const f=from+(to-from)*j/6,at=t+.005*Math.sin(j*.92+t*11);
      const [l,r]=banks(at);pts.push(project(l+(r-l)*f,at));
    }
    s+=line(contour(pts),'#deedda',Math.max(.65,Math.abs(project(1,0)[0]-project(0,0)[0])*.012),.92);
  }
  return `<defs><clipPath id="${prefix}-banks"><path d="${crop}"/></clipPath></defs><g data-creek="true" clip-path="url(#${prefix}-banks)">${s}</g>`;
}
// Plan the whole month before clipping the display to today. A range that wraps
// (including into another month) is an ordinary, single-day scene on its first date.
export function arrangeSpans(days,rows){
  if(!days.length)return;
  const month=days[0].date.slice(0,7);
  const unique=new Map(rows.map(row=>[row.memory_id,row]));
  const records=Array.from(unique.values(),row=>{
    const first=ordinal(row.start),last=ordinal(row.end),length=last-first+1;
    const sameRow=row.start.slice(0,7)===month&&row.end.slice(0,7)===month&&
      new Date(row.start+"T00:00:00Z").getUTCDay()+length<=7;
    return {...row,first,last,length,sameRow,connected:false};
  }).sort((a,b)=>a.first-b.first||a.last-b.last||a.memory_id.localeCompare(b.memory_id));

  const used={pair:0,trail:0};
  let groupEnd=-Infinity;
  for(const record of records){
    if(!record.sameRow)continue;
    const earliestInRun=record.first>groupEnd+1;
    groupEnd=Math.max(groupEnd,record.last);
    const kind=record.length===2?'pair':'trail';
    if(earliestInRun&&used[kind]<2){
      used[kind]++;
      record.connected=true;
    }
  }

  const byDate=new Map(days.map(d=>[d.date,d]));
  for(const d of days){
    d.eventCount=d.memoryCount;  // Preserve the source count in the detail view.
    d.inRange=records.filter(r=>r.start<=d.date&&r.end>=d.date);
    d.singleStarts=d.inRange.filter(r=>!r.connected&&r.start===d.date);
  }
  for(const r of records){
    if(r.connected||r.start===r.anchor)continue;
    const from=byDate.get(r.anchor),to=byDate.get(r.start);
    if(from)from.memoryCount--;
    if(to)to.memoryCount++;
  }
  for(const d of days){
    const scene=d.inRange.find(r=>r.connected);
    if(!scene)continue;
    d.spans=[scene];
    d.bridges=scene.length===2?[scene]:[];
    d.fence=scene.length>2?scene:null;
    d.spanOnly=scene.anchor===d.date&&d.memoryCount===1;
  }
}

export function spanPlacement(day,pitch,depth){
  const bridge=day.bridges.length>0;
  return {dx:pitch*(bridge?.12:.09),dz:depth*(bridge?-.31:.15),scale:bridge?.72:.78};
}

// The dated cells and enlarged illustrations share these immutable vector plates.
const pairedScenes={summer:'park-train',autumn:'witch-broom',winter:'reindeer-sleigh'};
const continuousScenes={summer:'coaster',autumn:'pumpkin-walk',winter:'snow-village'};
// For the three ground-level strips the horizontal turn is the inverse of
// the board camera's X/Z ratio. Share the authored view with the offline baker.
export const spanViews={
  'park-train':{elevation:7,yaw:0,width:240,version:3},
  'coaster':{elevation:41,yaw:-.20,width:600,version:3},
  'witch-broom':{elevation:32,yaw:.23,width:240,version:2},
  'pumpkin-walk':{elevation:41,yaw:.25,width:600,version:3},
  'reindeer-sleigh':{elevation:31,yaw:.31,width:240,version:2},
  'snow-village':{elevation:41,yaw:-.17,width:600,version:3}
};
export function seasonalSpanSymbols(name){
  const plate=(id,width)=>`<g id="span-${id}"><image x="0" y="-62" width="${width}" height="90" href="/home/grove/v1/span-${id}-v${spanViews[id].version}.svg"/></g>`;
  return `<g id="span-library-${name}">${plate(pairedScenes[name],DAY*2)}${plate(continuousScenes[name],DAY*5)}</g>`;
}

const artPath='/home/grove/v1/spring-';
function image(name,x,width,mirror=false,season){
  if(season){
    const bridge=name==="bridge",scale=width/((bridge?2:5)*DAY);
    const placement=`translate(${mirror?x+width:x} 0) scale(${mirror?-scale:scale} 1)`;
    return `<use href="#span-${bridge?pairedScenes[season]:continuousScenes[season]}" transform="${placement}"/>`;
  }
  const transform=mirror?` transform="translate(${2*x+width} 0) scale(-1 1)"`:'';
  return `<image href="${artPath}${name}.svg" x="${x}" y="-62" width="${width}" height="90" preserveAspectRatio="none"${transform}/>`;
}

// Fit the approved short and long strips to the real duration. Wider ranges
// turn at a shared end post, so a break at Sunday or at a month boundary
// always reveals the same section. Work only on the current day's viewport.
function fenceSlice(span,index,season){
  if(season){
    // Keep transverse lines true to the ground plane. Reversing or stretching a
    // baked strip would reverse or stretch the depth axis at the next join.
    return image('fence-5',Math.floor(index/5)*5*DAY,5*DAY,false,season);
  }
  const length=span.length,tile=length>=19?29:5,sourceWidth=tile*DAY;
  const repeats=Math.max(1,Math.round(length/tile)),total=length*DAY;
  const step=sourceWidth-14,stretch=total/(repeats*step+14);
  const left=index*DAY,right=left+DAY;
  const first=Math.max(0,Math.ceil((left/stretch-sourceWidth)/step)),last=Math.min(repeats-1,Math.floor(right/stretch/step));
  let pieces='';
  for(let i=first;i<=last;i++)pieces+=image('fence-'+tile,i*step*stretch,sourceWidth*stretch,i%2===1,season);
  return pieces;
}

function slice(world,day,start,content,fence){
  const offset=ordinal(day.date)-ordinal(start),[cx,cz]=world.cell(day.col,day.row);
  const z=cz-(fence?world.depth*.05:0);
  const L=world.project(cx-world.pitch/2,.174,z),R=world.project(cx+world.pitch/2,.174,z);
  const a=(R[0]-L[0])/DAY,b=(R[1]-L[1])/DAY;
  let slope=b,vertical=a,baseY=L[1];
  if(fence&&world.collection){
    const view=spanViews[continuousScenes[world.collection.name]];
    const Z=world.project(cx-world.pitch/2,.174,z+world.pitch);
    const bakedRise=Math.sin(view.elevation*Math.PI/180)*Math.hypot(1,view.yaw);
    vertical=((Z[1]-L[1])/DAY-b*view.yaw)/bakedRise;
  }else if(!fence&&world.collection?.name==="summer"){
    // Both halves of the side-on train sit on one level axle line.
    slope=0;
    baseY=world.project(cx+(.5-offset)*world.pitch,.174,z)[1];
  }
  return `<g transform="matrix(${a} ${slope} 0 ${vertical} ${L[0]} ${baseY})"><svg x="0" y="-62" width="120" height="90" viewBox="${offset*DAY} -62 120 90" overflow="hidden">${content}</svg></g>`;
}

// Reserve the same measured numeral bounds used for the freestanding miniatures.
export function spanInkClip(world,id,row){
  const outer=`M0 0H${world.width}V${world.height}H0Z`;
  const holes=world.dateObstacles.filter(obstacle=>obstacle.day.row===row).map(({box:[l,t,r,b]})=>`M${l} ${t}V${b}H${r}V${t}Z`).join("");
  return `<defs><clipPath id="${id}"><path d="${outer+holes}" clip-rule="evenodd"/></clipPath></defs>`;
}

export function spanArt(world,day,protectInk=true){
  const theme=world.collection;
  let ground='',front='';
  const [cx,cz]=world.cell(day.col,day.row);
  for(const span of day.bridges){
    const offset=ordinal(day.date)-ordinal(span.start);
    const project=(u,t)=>world.project(cx+(u-offset-.5)*world.pitch,.174,cz+(t-.5)*2*creekExtent*world.depth);
    if(!theme)ground+=creek('brook-'+day.date+'-'+offset,offset,offset+1,project);
    front+=slice(world,day,span.start,image('bridge',0,2*DAY,false,theme?.name),false);
  }
  if(day.fence){
    const span=day.fence,offset=ordinal(day.date)-ordinal(span.start);
    ground+=slice(world,day,span.start,fenceSlice(span,offset,theme?.name),true);
  }
  if(protectInk&&world.dateObstacles){
    if(ground)ground=`<g clip-path="url(#span-front-clear-${day.row})">${ground}</g>`;
    if(front)front=`<g clip-path="url(#span-front-clear-${day.row})">${front}</g>`;
  }
  return {ground,front};
}

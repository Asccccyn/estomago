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
// The two-day pieces share their centre bearing on adjoining days. Overlapping
// long memories share one fence line; their individual records stay in day.spans.
export function arrangeSpans(days,spans){
  for(const day of days){
    const onDay=spans.filter(span=>span.start<=day.date&&day.date<=span.end);
    if(!onDay.length)continue;
    day.spans=onDay;
    const bridges=new Map();
    let fence=null;
    for(const span of onDay){
      const length=ordinal(span.end)-ordinal(span.start)+1;
      if(length===2)bridges.set(span.start,span);
      else if(!fence||length>fence.length||(length===fence.length&&span.start<fence.start))fence={...span,length};
    }
    day.bridges=[...bridges.values()];
    day.fence=fence;
    const anchors=onDay.filter(span=>span.anchor===day.date).length;
    day.spanOnly=anchors>0&&anchors===day.memoryCount;
  }
}

export function spanPlacement(day,pitch,depth){
  const bridge=day.bridges.length>0;
  return {dx:pitch*(bridge?.12:.09),dz:depth*(bridge?-.31:.15),scale:bridge?.72:.78};
}

// The dated cells and enlarged illustrations share these immutable vector plates.
const pairedScenes={summer:'park-train',autumn:'witch-broom',winter:'reindeer-sleigh'};
const continuousScenes={summer:'coaster',autumn:'pumpkin-walk',winter:'snow-village'};
export function seasonalSpanSymbols(name){
  const plate=(id,width)=>`<g id="span-${id}"><image x="0" y="-62" width="${width}" height="90" href="/home/grove/v1/span-${id}-v2.svg"/></g>`;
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
  const length=span.length,tile=!season&&length>=19?29:5,sourceWidth=tile*DAY;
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
  return `<g transform="matrix(${a} ${b} 0 ${a} ${L[0]} ${L[1]})"><svg x="0" y="-62" width="120" height="90" viewBox="${offset*DAY} -62 120 90" overflow="hidden">${content}</svg></g>`;
}

// Reserve the same measured numeral bounds used for the freestanding miniatures.
export function spanInkClip(world,id){
  const outer=`M0 0H${world.width}V${world.height}H0Z`;
  const holes=world.dateObstacles.map(({box:[l,t,r,b]})=>`M${l} ${t}V${b}H${r}V${t}Z`).join("");
  return `<defs><clipPath id="${id}"><path d="${outer+holes}" clip-rule="evenodd"/></clipPath></defs>`;
}

export function spanArt(world,day){
  const low=world.points(day,0,.033),top=world.points(day,.174,.033);
  const theme=world.collection;
  const sides=path(contour([low[0],low[3],top[3],top[0]],true),theme?.base??'#b5a78c')+path(contour([low[3],low[2],top[2],top[3]],true),theme?.rim??'#aab899');
  const surface=sides+path(contour(top,true),theme?.paving(day.date)??'#bed19c');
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
  if(world.dateObstacles){
    if(ground)ground=`<g clip-path="url(#span-ground-clear)">${ground}</g>`;
    if(front)front=`<g clip-path="url(#span-front-clear)">${front}</g>`;
  }
  return {ground:surface+ground,front};
}

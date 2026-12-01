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

// Season-specific vector artwork. One two-day illustration and one repeatable
// five-day strip share the same day-space projection and clipping as spring.
const pairedScenes={summer:'park-train',autumn:'witch-broom',winter:'reindeer-sleigh'};
const continuousScenes={summer:'coaster',autumn:'pumpkin-walk',winter:'snow-village'};
const ellipse=(x,y,rx,ry,fill)=>`<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${fill}"/>`;
const group=(body,transform)=>`<g transform="${transform}">${body}</g>`;
const star=(x,y,r,color)=>group(path('M0 -1 Q.1 -.13 .75 0 Q.12 .13 0 1 Q-.12 .14 -.75 0 Q-.13 -.13 0 -1Z',color),`translate(${x} ${y}) scale(${r})`);

function wash(id,light,mid,shade){
  return `<linearGradient id="span-ink-${id}" x1=".13" y1="0" x2=".9" y2="1" gradientUnits="objectBoundingBox"><stop stop-color="${light}"/><stop offset=".53" stop-color="${mid}"/><stop offset="1" stop-color="${shade}"/></linearGradient>`;
}
const ink=id=>'url(#span-ink-'+id+')';

function trainWheel(x,y,r){
  const spokes='M-5 0H5 M-2.5 -4.3L2.5 4.3 M2.5 -4.3L-2.5 4.3';
  return ellipse(x,y,r,r,'#566b69')+ellipse(x,y,r*.75,r*.75,ink('brass'))+
    group(line(spokes,'#ac7558',1.35),`translate(${x} ${y}) scale(${r/8})`)+ellipse(x,y,r*.25,r*.25,'#a2705c');
}
function parkTrain(){
  let art=line('M24 8Q101 4 214 8','#a7b7a9',2.8)+line('M26 6Q111 2 213 6','#d9c5a1',1.5);
  art+=line('M119 -2Q125 4 136 -2','#7c8276',3.7);
  // Open-sided passenger coach, with a two-tone scalloped canvas roof.
  art+=path('M137 -5L136 -30L141 -30L142 -6 M194 -7L195 -31L200 -31L199 -5','#cb9c65');
  art+=path('M140 -10L140 -18Q141 -22 147 -21L154 -20L155 -12 M169 -11L169 -18Q171 -22 177 -21L185 -20L185 -12','#df8876');
  art+=path('M132 -12Q165 -15 202 -11L199 -1Q173 4 136 0Z',ink('enamel'))+line('M137 -9Q166 -11 197 -9','#f8dca5',2.4);
  art+=path('M130 -32Q139 -40 166 -40Q194 -40 204 -32L202 -28Q168 -31 132 -27Z','#f3d69d');
  for(const x of [132,153,175])art+=path(`M${x} -32l4 -6 10 -1 -4 8q-3 4 -10 3Z`,'#df9a85');
  art+=line('M130 -32Q168 -37 204 -32','#e6b67d',2);
  for(const x of [145,190])art+=trainWheel(x,1,6.2);
  // Locomotive faces left. The open cab window shows daylight above the boiler.
  art+=path('M83 -10L84 -37L112 -38L116 -12L121 -9L118 -3L82 -4Z',ink('enamel'));
  art+=path('M89 -24L89 -32Q89 -34 92 -34L101 -34L102 -23Z','#fbebbd')+path('M105 -33L110 -33L111 -24L106 -24Z','#acd3c6');
  art+=path('M79 -38Q84 -44 97 -44L116 -43L122 -38Q103 -39 81 -36Z','#d98973')+line('M81 -37Q102 -41 121 -38','#a96860',2);
  art+=path('M43 -23Q48 -29 74 -26L86 -25L89 -11Q69 -6 39 -12Z',ink('enamel'))+path('M42 -22Q61 -25 84 -22L84 -19Q59 -21 42 -18Z','#a5d1b6');
  art+=line('M65 -25Q62 -18 65 -11 M78 -25Q75 -19 78 -11','#ddc193',1.55)+ellipse(43,-18,5.7,8,'#5b9690')+ellipse(41,-18,3,5.4,'#f1c777');
  art+=path('M50 -25L49 -35L46 -38L47 -41L61 -41L63 -38L59 -35L59 -25Z','#5a8381')+line('M47 -39L62 -39','#d9ad75',2.2);
  art+=ellipse(72,-27,5.8,4.4,'#e6bd79')+path('M35 -11L119 -12L122 -6L41 -4L32 0L26 0Z','#c48467');
  art+=line('M41 -9Q74 -8 116 -10','#f3cb84',2);
  for(const [x,r] of [[48,5.4],[66,8.2],[85,8.2],[106,7.1]])art+=trainWheel(x,-1,r);
  art+=line('M65 0L86 -3L105 0','#e2a886',2.6);
  art+=path('M52 -44Q46 -44 46 -47Q42 -47 43 -50Q39 -50 40 -53Q41 -57 46 -55Q49 -58 52 -55Q57 -55 56 -52Q60 -51 58 -48Q55 -46 52 -47Z','#fff2d9');
  art+=line('M144 -8L150 -8 M183 -8L190 -8','#f6e3b8',1.4)+ellipse(114,-11,1.2,1.2,'#efd3a1');
  return art;
}
function coaster(){
  const rail='M7 -12C35 -12 56 -47 103 -47S172 -8 208 -8S259 -33 294 -33S348 -13 387 -13S438 -45 478 -45S552 -15 593 -15';
  const supports=[[10,12],[34,22],[59,36],[84,46],[108,47],[134,40],[160,26],[185,13],[211,8],[236,15],[262,26],[288,33],[315,29],[341,20],[367,14],[394,13],[420,23],[446,37],[471,45],[497,42],[523,32],[549,21],[576,16],[590,15]];
  let art='';
  for(let i=0;i<supports.length;i++){
    const [x,h]=supports[i];
    art+=line(`M${x} ${3-h}L${x+2} 4`,i%2?'#a4bcab':'#7da99f',3.3);
    if(i&&h>17){const [prev]=supports[i-1];art+=line(`M${prev+2} 3L${x-.5} ${6-h}`,'#c5b898',2.2);}
  }
  art+=group(line(rail,'#bb8777',3),'translate(0 4.3)')+line(rail,'#dc8d78',3.1)+group(line(rail,'#f6cda1',1.3),'translate(0 -1.4)');
  function car(x,y,angle,paint){
    const body=ellipse(-5,-1.3,2,2,'#6b7773')+ellipse(5,-1.3,2,2,'#6b7773')+
      path('M-9 -10L-6 -10L-4 -6Q0 -4 4 -6L6 -10L9 -10L8 -3Q1 0 -7 -3Z',paint)+line('M-7 -4Q0 -1 7 -4','#f9d9a4',1.25);
    return group(body,`translate(${x} ${y}) rotate(${angle})`);
  }
  return art+car(88,-47,-5,'#e9947e')+car(107,-47,3,'#7bbeb1')+car(126,-44,13,'#e8b861');
}

function witchBroom(){
  let art=ellipse(120,10,46,2.7,'#d5bcac');
  // The bristle bundle fans behind the flying handle and meets it at a bound neck.
  art+=path('M30 2Q43 -12 63 -17Q79 -21 94 -15L103 -9Q85 6 52 10L32 10L39 5L26 6Z',ink('straw'));
  art+=path('M32 2Q52 -15 73 -17L94 -14Q70 -9 57 -2L39 4Z','#d8a25e')+
    path('M34 8Q57 -5 91 -12L97 -9Q78 2 61 6L46 9L50 6Z','#e4b66c');
  for(const d of ['M36 4Q58 -11 79 -12','M44 6Q61 -5 86 -10','M58 7Q79 1 93 -8'])art+=line(d,'#bc8b58',1.2);
  art+=path('M86 -13Q112 -20 135 -22Q151 -23 171 -33Q189 -41 208 -35Q212 -33 210 -31Q207 -30 201 -33Q189 -36 175 -30Q147 -16 128 -16L93 -7Z','#94684e')+
    line('M94 -13Q120 -21 136 -20Q154 -21 175 -32Q193 -39 206 -34','#c79a68',2);
  art+=line('M86 -17L92 -6 M91 -18L97 -8','#966270',3)+line('M86 -17L91 -7 M91 -18L96 -8','#ebbf75',1.4);
  art+=path('M105 -21Q115 -25 116 -29Q122 -44 138 -50Q148 -54 157 -49Q146 -49 143 -43Q140 -33 145 -27Q152 -24 161 -24Q150 -18 134 -16Q114 -14 104 -18Q102 -20 105 -21Z',ink('felt'));
  art+=path('M118 -28Q128 -47 143 -49Q138 -44 136 -37L134 -29Z','#8a6395')+path('M116 -27Q130 -26 142 -32L145 -27Q132 -21 114 -22Z','#c18973')+
    path('M129 -27L136 -29L138 -24L130 -22Z','#e7bb6a')+path('M131 -26L135 -27L135 -25L132 -24Z','#775564');
  art+=line('M42 0Q56 -8 68 -11 M38 8Q53 0 63 -2 M62 5L77 -.4 M49 -9Q60 -14 70 -15','#e7bb7e',.95);
  art+=star(132,-37,1.7,'#d4a979')+star(126,-33,1.0,'#d4a979');
  art+=star(178,-17,4.2,'#f2c76e')+star(167,-10,2.3,'#dca75e')+star(54,-24,2.7,'#e9bf72');
  return art;
}
function pumpkin(x,y,size){
  let s=path('M0 -4Q-3 -8 1 -9L3 -8Q0 -7 1 -4Z','#767d56')+
    ellipse(0,0,7,5.4,'#bc7044')+ellipse(-1,0,5.7,5.6,ink('gourd'))+ellipse(.8,-.1,2.9,5.5,'#f1a653');
  s+=path('M-4 -.3L-2.6 -2.4L-1.4 -.2Z M1 -.2L2.7 -2.4L4 -.5Z M-2.8 1.3Q.3 4.5 3.6 .8Q1.8 6 -2.8 1.3Z','#805445')+
    line('M-2 1.9Q1 4 2.8 2','#ffe2a1',.65);
  return group(s,`translate(${x} ${y}) scale(${size})`);
}
function pumpkinWalk(){
  const lane='M5 -5C49 -5 63 -20 112 -18S185 4 234 -1S290 -22 340 -19S411 4 461 -2S546 -15 595 -10';
  let art=line(lane,'#c6a3a0',13)+group(line(lane,'#debbc0',10),'translate(0 -1)');
  const stones=[[14,-6],[42,-9],[69,-15],[97,-18],[125,-17],[153,-13],[181,-6],[209,-2],[237,-2],[265,-6],[293,-13],[321,-18],[349,-18],[377,-13],[405,-6],[433,-2],[461,-3],[489,-7],[517,-11],[545,-13],[573,-12],[591,-11]];
  for(const [i,[x,y]] of stones.entries()){
    const d='M-9 0Q-7 -2 -2 -2.4L5 -2Q10 -1.5 9 .5Q4 3 -6 2Z';
    art+=group(path(d,i%3===0?'#edcda4':i%3===1?'#ead2bd':'#d7bec8'),`translate(${x} ${y}) rotate(${i%2?7:-9})`);
  }
  for(const [i,[x,y]] of [[56,-22],[152,-22],[246,-13],[330,-29],[425,-12],[543,-23]].entries()){
    art+=ellipse(x+2,y+5.8,12,2.4,'#d6ad99')+pumpkin(x,y,i%2?1.18:1.55);
    if(i===1||i===4){
      art+=line(`M${x+18} ${y+4}q-.5 -12 .2 -20q2 -6 6 -3q1 2 -.5 4`,'#887474',1.65);
      const lamp=path('M-4 -4L0 -7L4 -4L3.1 3.8L-2.8 4Z','#a98365')+path('M-2.7 -3L2.6 -3L2 2.5L-1.8 2.8Z','#ffda92')+line('M0 -2L.8 1.5','#fff2bb',1);
      art+=group(lamp,`translate(${x+23.6} ${y-12.3})`);
    }
    if(i%2===0)art+=pumpkin(x+13,y+3,.72);
    const leaf=path('M0 0L-2 -3L-1 -3L-3 -7L0 -5L2 -9L3 -5L7 -7L5 -3L7 -3L2 0Z',i%2?'#c68755':'#cd9c60');
    art+=group(leaf,`translate(${x+22} ${y+7}) rotate(30)`);
  }
  return art;
}

function gift(x,y,scale,paper,ribbon){
  const box=path('M-7 -9L3 -11L8 -8L8 0L-2 2L-7 -.5Z',paper)+path('M3 -11L8 -8L-2 -6L-7 -9Z','#f3d6ac')+
    path('M-2 -7L.3 -7.5L.4 1.5L-2 2Z',ribbon)+line('M-2 -8Q-9 -13 -6 -14Q-3 -15 -1 -9Q0 -16 3 -15Q7 -13 -2 -8',ribbon,1.4);
  return group(box,`translate(${x} ${y}) scale(${scale})`);
}
function reindeerSleigh(){
  let art=line('M26 8Q61 4 96 8 M128 9Q157 6 208 8','#cadadf',2.6);
  // The lead deer is the approved velvet-antler miniature from the winter sheet.
  art+=line('M47 -25Q92 -7 115 -8Q130 -8 144 -14','#9d7463',1.9)+line('M49 -22Q94 -3 116 -5Q134 -6 144 -12','#c49c77',1.2);
  art+='<use href="#art-bell-deer" x="22" y="-60" width="78" height="70"/>';
  art+=line('M139 -6L143 4 M178 -9L184 3','#c49c69',3.5)+line('M127 -1Q126 7 138 7L189 6Q201 6 206 -1','#bd9565',4)+line('M129 1Q131 5 139 5L190 4Q198 4 203 0','#edd5a1',1.8);
  art+=gift(159,-20,1.3,'#8baa88','#c37363')+gift(176,-21,1.55,'#e3bc8a','#b95851')+gift(163,-34,.8,'#c9796b','#f0c783');
  art+=path('M126 -25Q131 -31 135 -26Q132 -26 133 -23Q137 -14 149 -15L176 -19Q188 -20 190 -34Q192 -39 198 -36Q194 -31 197 -26L196 -13Q194 -6 183 -5L146 -3Q134 -3 128 -17Q127 -20 124 -21Z',ink('lacquer'))+
    path('M130 -24Q137 -10 150 -12L178 -16Q190 -18 193 -30Q194 -17 188 -12Q184 -9 176 -9L149 -6Q137 -7 130 -24Z','#d98173')+
    line('M126 -23Q131 -29 133 -25Q136 -13 150 -14L176 -18Q189 -20 192 -34Q194 -38 197 -36','#e5c691',2.2);
  art+=star(163,-10,3.6,'#f3dcad')+line('M152 -9Q155 -7 159 -9 M167 -11Q172 -14 177 -13','#f0c891',.95);
  return art;
}
function chalet(x,y,scale,paint,roof){
  let h=path('M-16 0L-16 -17L-4 -30L13 -21L17 -1L3 2Z',paint)+path('M3 2L2 -16L13 -22L17 -1Z',roof)+
    path('M-21 -15L-7 -34L6 -32L20 -21L16 -17L5 -24L1 -15L-4 -14L-7 -24L-15 -14Z',roof)+
    path('M-22 -16L-8 -35L7 -33L21 -22L17 -19L5 -27L1 -18L-3 -17L-7 -26L-15 -15Z','#f8faf2')+
    path('M8 -28L8 -38L13 -38L14 -25Z',roof)+line('M8 -38L13 -38','#f9f6ea',2.7)+
    path('M-13 -13L-7 -14L-7 -7L-13 -6Z M5 -12L10 -14L11 -9L5 -7Z','#f7d38c')+path('M-3 1L-4 -9Q-1 -13 2 -9L2 1Z','#8b756c');
  return group(h,`translate(${x} ${y}) scale(${scale})`);
}
function pine(x,y,s){
  const leaves=path('M-1 0L-1 -4L-9 -3L-5 -10L-8 -9L-3 -17L-5 -16L0 -25L5 -15L3 -16L8 -9L5 -10L10 -3L2 -4L2 0Z','#779a8a')+
    path('M0 -25L4 -17L1 -18L-2 -15L-4 -16Z M-4 -13L-7 -9L-4 -10L-2 -9L0 -12Z M1 -9L5 -10L8 -6L5 -7L3 -6Z','#e9f3ed');
  return group(leaves,`translate(${x} ${y}) scale(${s})`);
}
function snowVillage(){
  const lane='M5 0C55 0 65 -10 113 -8S201 5 247 -1S314 -10 365 -7S452 5 501 -2S558 -8 595 -5';
  let art=line(lane,'#cedde4',9)+group(line(lane,'#eff5f2',6),'translate(0 -1.5)');
  const cottages=[[43,-7,.86],[167,-3,1.0],[270,-7,.88],[387,-10,.94],[532,-8,.87]];
  for(const [i,[x,y,s]] of cottages.entries()){
    art+=ellipse(x,y+1,24,3,'#d5e1e3')+pine(x+23,y-1,.72)+chalet(x,y,s,i%2?'#ce9c81':'#c1ad93',i%2?'#aa7367':'#8797a2');
    art+=ellipse(x-9,y+2,12,2,'#f6f8ef')+pine(x+52,y+2,i%2?.70:.93);
    if(i===1||i===4){
      const tower=path('M-5 0L-5 -23L4 -25L6 0Z','#c2ae9c')+path('M-7 -22L-.5 -36L7 -24L3 -22L-.5 -29L-4 -22Z','#8799a0')+line('M-6 -23L-.5 -35L5 -26','#f8f7ed',1.7)+path('M-2 -15Q0 -20 2 -16L2 -11L-2 -10Z','#f2c985');
      art+=group(tower,`translate(${x+16} ${y}) scale(.86)`);
    }
    if(i===2)art+=line(`M${x+9} ${y-36}q5 -4 0 -6t3 -7`,'#d8d7d4',2,.75);
    if(i%2===0){const cx=x+35;art+=line(`M${cx} ${y+2}l0 -11`,'#9b9487',1.5)+ellipse(cx,y-10,1.8,2.4,'#f7ce80')+path(`M${cx-2.8} ${y-12}l2.7 -2 2.8 2Z`,'#8f948d');}
  }
  return art;
}
export function seasonalSpanSymbols(name){
  const pair={summer:parkTrain,autumn:witchBroom,winter:reindeerSleigh}[name]();
  const trail={summer:coaster,autumn:pumpkinWalk,winter:snowVillage}[name]();
  const tones=name==='summer'?wash('brass','#f3d49b','#e4b97d','#b69369')+wash('enamel','#b2d8be','#85bfae','#5e9f9b'):
    name==='autumn'?wash('straw','#e1ae68','#c99256','#9c704f')+wash('felt','#9a76a0','#78547f','#614369')+wash('gourd','#fac171','#e89346','#c87745'):
    wash('lacquer','#e5a187','#c97869','#a35a57');
  return `<g id="span-library-${name}"><defs>${tones}</defs><g id="span-${pairedScenes[name]}">${pair}</g><g id="span-${continuousScenes[name]}">${trail}</g></g>`;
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

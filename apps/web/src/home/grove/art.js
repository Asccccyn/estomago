import {woodlandIcon} from "./woodland.js";
// Miniature botanical plates. Each drawing is defined once and reused with SVG <use>.
import {seeded,seedOf} from "./calendar.js";
const n=v=>Number(v.toFixed(2));
const path=(d,fill,extra="")=>`<path d="${d}" fill="${fill}" ${extra}/>`;
const ink=(d,col,width=1,extra="")=>path(d,"none",`stroke="${col}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" ${extra}`);
const oval=(x,y,rx,ry,fill,angle=0)=>`<ellipse cx="${n(x)}" cy="${n(y)}" rx="${n(rx)}" ry="${n(ry)}" fill="${fill}"${angle?` transform="rotate(${n(angle)} ${n(x)} ${n(y)})"`:""}/>`;
const group=(body,transform)=>`<g transform="${transform}">${body}</g>`;
const use=(id,x,y,w,h)=>`<use href="#${id}" x="${x}" y="${y}" width="${w}" height="${h}"/>`;
const shadow=()=>'<ellipse cx="42" cy="93" rx="23" ry="5" transform="rotate(-6 42 93)" fill="url(#soilshade)"/>';

function leaf(x,y,len,w,ang,color,vein=false){
  const k=n(len),v=n(w);
  return group(path(`M0 0Q${-v} ${n(-len*.61)} 0 ${-k}Q${v} ${n(-len*.51)} 0 0Z`,color)+
    (vein?ink(`M0 -.5Q-.6 ${n(-len*.36)} 0 ${n(-len*.82)}`,"#e3eab7",.48):""),`translate(${n(x)} ${n(y)}) rotate(${n(ang)})`);
}
function grass(x,y,scale=1,seed=6){
  const r=seeded(seed);let out="";
  for(let i=0;i<13;i++){
    const ox=(r()-.5)*16,dx=(r()-.48)*29,h=7+r()*16;
    out+=path(`M${n(ox-1)} 0Q${n(ox+dx*.5)} ${n(-h*.82)} ${n(ox+dx)} ${n(-h)}Q${n(ox+dx*.27)} ${n(-h*.31)} ${n(ox+.8)} 0Z`,["#718f58","#94ad65","#668d66","#b6bd71","#aac386"][i%5]);
  }
  return group(out,`translate(${x} ${y}) scale(${scale})`);
}
function rosette(x,y,s,col="#fff9df",heart="#d0a54e",tilt=0){
  let p="";
  for(let j=0;j<7;j++)p+=group(oval(0,-2.8,1.52,2.75,col),`rotate(${j*360/7})`);
  p+=oval(0,0,1.65,1.45,heart);
  return group(p,`translate(${n(x)} ${n(y)}) rotate(${tilt}) scale(${s})`);
}
function flowers(type){
  let out=shadow()+grass(44,92,.79,21)+grass(61,91,.69,8);
  const spots=[[24,64],[36,51],[50,62],[60,43],[71,58],[43,37],[31,75],[62,73],[53,81]];
  for(const [i,[x,y]] of spots.entries()){
    const baseX=43+(i%4)*4;
    out+=ink(`M${baseX} 91Q${x+(i%2?7:-7)} ${y+17} ${x} ${y}`,"#6c9063",1.2);
    out+=leaf((baseX+x)/2,y+(91-y)*.56,8,3,i%2?48:-53,"#88a96e");
    if(type==="bells"){
      out+=ink(`M${x} ${y}q4-8 8-1`,"#718d68",1);
      out+=path(`M${x+5} ${y-1}q2-4 5 0l3 7-3-1-1 2-2-2-3 1z`,"#9d9fc1");
      out+=oval(x+8,y+5,2.6,.8,"#dbd8ed");
    }else if(type==="poppy"){
      for(const [dx,dy,sz,cl] of [[-2,0,4,"#e9a990"],[2,-1,4.2,"#efbca1"],[0,1,3.7,"#d8957e"]])out+=oval(x+dx,y+dy,sz,sz*.82,cl);
      out+=oval(x,y+1,1.45,1.25,"#9e7d55");
    }else out+=rosette(x,y,i%3===0?1.05:.83,type==="butter"?"#f0d57d":"#fffaf0",type==="butter"?"#ca9e4c":"#d7b05b",i*16);
  }
  return out;
}
function springFlowers(kind){
  let o=shadow()+grass(37,91,.54,41)+grass(67,91,.45,8);
  const spots=kind==="tulip"?[[34,56],[54,37],[68,60]]:[[28,68],[40,49],[62,57],[55,72],[73,64]];
  for(const [i,[x,y]] of spots.entries()){
    const foot=40+i*5;
    o+=ink(`M${foot} 91Q${x+4} ${y+15} ${x} ${y}`,"#718e66",1.55);
    if(kind==="tulip"){
      o+=leaf(foot,90,25,5,-27,"#89a581",true)+leaf(foot+2,90,22,4.7,32,"#a4b886",true);
      o+=group(path("M-7-7Q-5-5-3-4L0-10 3-5 7-8Q9 1 5 5 0 10-5 5-8 1-7-7Z",i===1?"#e3a18a":"#ebbc94")
        +path("M-1 6Q-4 0-2-6L1-9Q4-2 1 6Z","#f2c7a8"),`translate(${x} ${y})`);
    }else if(kind==="clover"){
      const cx=foot-5,cy=y+14;
      for(let k=0;k<3;k++)o+=group(path("M0 0Q-6-2-6-6Q-6-10-2-9L0-7Q3-11 6-8Q10-4 0 0Z",["#78a475","#9ab57c","#85a971"][k])+ink("M0-1v-5","#c7d59b",.6),`translate(${cx} ${cy}) rotate(${k*120+i*18}) scale(.73)`);
      o+=oval(x,y,4.7,5.8,"#cc9aa4");
      for(let k=0;k<8;k++){const t=k*2.4,r=Math.sqrt(k/8)*3.9;o+=oval(x+r*Math.cos(t),y-1+r*Math.sin(t),1.5,2,["#e9bbc3","#dca8b6","#edc9c6"][k%3],k*19);}
    }else{
      o+=leaf(foot,82,11,3.4,44,"#87a67c");
      for(let k=0;k<5;k++){const t=k*Math.PI*2/5;o+=oval(x+2.7*Math.cos(t),y+2.5*Math.sin(t),2.5,2.1,i%2?"#91b5d0":"#a7c3da",k*72);}
      o+=oval(x,y,1.55,1.55,"#efce73")+oval(x+4,y+7,2,2.5,"#9cacc3",-23);
    }
  }return o;
}

function ring(x,y,rx,ry,angle,birch=false){
  let o=oval(0,0,rx,ry,birch?"#b4aa89":"#85664e")+oval(0,-.4,rx-.9,ry-1,"url(#cut)");
  for(const f of [.72,.48,.25])o+=`<ellipse cx="${n(-rx*.06)}" cy="-.3" rx="${n(rx*f)}" ry="${n(ry*f*.9)}" fill="none" stroke="#ac8960" stroke-width=".72"/>`;
  o+=ink(`M${n(rx*.28)} ${n(ry*.13)}l${n(rx*.58)} ${n(ry*.3)}`,"#a1835c",.6);
  return group(o,`translate(${x} ${y}) rotate(${angle})`);
}
function fallen(birch=false){
  let wood=path("M18 52Q16 48 21 45L62 26Q68 23 74 28Q83 33 82 43L38 66Q27 68 18 52Z",birch?"url(#birchbark)":"url(#bark)");
  wood+=path("M21 45Q46 35 64 26Q71 24 75 29L33 51Z",birch?"#f0e8cc":"#b49e74",'opacity=".88"');
  if(birch){
    for(const [x,y,w] of [[39,43,6],[47,43,6],[48,37,3],[56,39,4],[62,30,5],[67,35,6],[69,42,3],[38,55,4],[49,51,5],[57,47,3],[73,32,4]])
      wood+=ink(`M${x} ${y}q${w} 0 ${w} 2`,"#74796c",1.25);
  }else{
    for(const [x,y] of [[39,57],[40,60],[38,54],[36,51]])wood+=ink(`M${x} ${y}q11-6 18-8t19-10`,"#93765b",.9);
    wood+=path("M28 43q9-7 18-8l5-4 8 0 5-3 5 2-7 5-6 1-7 3-7 1-9 6z","#859b66");
    wood+=ink("M32 43l10-5 9-2 7-3","#bdca8e",1);
  }
  wood+=path("M52 34l-4-13 3-2 8 13z",birch?"#bdbba1":"#947858")+ring(50,20,2.1,1.3,-18,birch);
  wood+=ring(26,56,10.5,14.2,-28,birch);
  wood+=ink("M18 48q-4 4-1 11m18 0q1 3-1 6",birch?"#a5a18b":"#79624c",1.05);
  wood+=group(oval(0,0,3.8,1.7,birch?"#898b7b":"#846b52")+oval(.1,-.3,2,.7,birch?"#ded9c3":"#b29368"),"translate(59 45) rotate(-30)");
  if(!birch)wood+=grass(41,42,.28,41);
  return wood;
}
function timber(type){
  let o=shadow()+grass(67,90,.55,7);
  if(type==="stump"){
    o+=path("M27 61Q26 74 23 82L14 90Q24 92 31 87l1 4 11-2q10 4 18-3l9 3-7-10-4-20z","url(#bark)");
    o+=ink("M30 65q-1 13-7 20m14-20q0 13-4 19m11-16-2 15m13-18q-1 9 3 16","#80664f",1.25);
    o+=path("M25 61q2-6 14-9 14-4 21 2 5 4-1 8-5 5-17 7-11 2-16-3z","#866c50");
    o+=path("M27 60q2-5 13-8 12-3 18 2 4 4-1 7-8 5-17 6-10 1-13-3z","url(#cut)");
    o+=ink("M31 61q2-6 13-7 12-2 12 3-2 5-15 7-8 1-10-2m5-1q1-4 9-5 7 0 7 2-3 4-11 5-4 0-5-1m9-2 11 1 4-2","#ba9469",.77);
    o+=oval(26,84,7,2.7,"#899f68",-14)+oval(21,87,5,1.7,"#a7b77e",-16);
    o+=ink("M56 75q6-5 9-12","#8e7554",2.6)+leaf(64,65,8,2.9,28,"#94af70",true);
  } else if(type==="shortlog"||type==="logpair"){
    // Rounded silhouettes, warm bark and a single cushion of moss echo the first grove.
    const rounded=path("M18 54Q16 48 22 45L54 29Q61 26 66 32Q72 40 68 45L36 62Q26 66 18 54Z","url(#bark)")
      +ink("M36 54q11-6 26-12","#b49069",1.2)+ring(25,55,8.1,10.7,-33)
      +oval(43,39,8,2.8,"#92a366",-26);
    if(type==="shortlog")o+=group(rounded+path("M44 40l-6-13 4-1 8 12z","#977756")+oval(40,27,2.4,1.2,"#d4b183",-18),"translate(4 21)");
    else o+=group(rounded,"translate(30 34) scale(.68)")+group(rounded,"translate(2 29) scale(.83)");
  } else if(type==="sproutlog"){
    o+=group(fallen(false),"translate(3 24)");
    o+=ink("M52 60Q50 51 44 45M46 48l7-6","#947355",2.6);
    o+=leaf(45,47,12,4.7,-39,"#9eb76e",true)+leaf(48,51,11,4.1,54,"#79a467",true)+leaf(52,43,7.8,3.2,21,"#bbca86",true);
  } else o+=group(fallen(type==="birchlog"),"translate(2 23)")+grass(27,91,.47,5);
  return o;
}

function bark(x,y,h,w,light=false,lean=0){
  let out=path(`M${x-w} ${y}Q${x-w*.45} ${y-h*.47} ${x+lean-w*.33} ${y-h}l${w*.7} 0Q${x+w*.27} ${y-h*.38} ${x+w} ${y}l2 2-5-1-4 1z`,light?"url(#birchbark)":"url(#bark)");
  if(light)for(let j=1;j<=6;j++)out+=ink(`M${n(x-w*.65+lean*j/7)} ${n(y-j*h/7)}q${n(w*.87)} 1 ${n(w*1.05)} 0`,"#717969",j%2?.9:1.25);
  return out;
}
const palettes={
  oak:["#507b5e","#7e9f67","#a7b97b","#c2c88b"],lime:["#73935d","#92ad6a","#b4c579","#d4d89a"],
  cherry:["#b58e89","#d6a8a1","#e9c2b4","#f7dacf"],blue:["#578377","#77a18b","#9bbca1","#c0cda1"],
  olive:["#698c67","#91aa76","#acbc8b","#c8d2a5"]
};
function crown(x,y,rx,ry,pal,seed){
  const r=seeded(seed),points=[];
  for(let i=0;i<22;i++){const a=i*2*Math.PI/22,f=.88+r()*.16;points.push([x+rx*Math.cos(a)*f,y+ry*Math.sin(a)*f]);}
  const mid=(a,b)=>a.map((v,i)=>n((v+b[i])/2)).join(" ");
  let d="M"+mid(points.at(-1),points[0]);
  for(let i=0;i<points.length;i++)d+="Q"+points[i].map(n).join(" ")+" "+mid(points[i],points[(i+1)%points.length]);
  let o=path(d+"Z","url(#canopy-"+pal[0].slice(1)+")");
  for(let j=0;j<17;j++){
    const angle=r()*Math.PI*2,rr=Math.sqrt(r()),xx=x+Math.cos(angle)*rx*.80*rr,yy=y+Math.sin(angle)*ry*.75*rr;
    const lit=(y-yy)/ry+(x-xx)/rx*.5;const color=lit>.26?pal[2+(r()>.67?1:0)]:pal[r()>.48?1:0];
    const a=rx*(.12+r()*.12),b=ry*(.08+r()*.12);
    o+=path(`M${n(xx-a)} ${n(yy)}q${n(a*.17)} ${n(-b)} ${n(a*.74)} ${n(-b*.8)}q${n(a*.5)} ${n(-b*.92)} ${n(a*1.12)} ${n(b*.28)}q${n(a*.63)} ${n(b*1.15)} ${n(-a*.78)} ${n(b*1.21)}q${n(-a*.72)} ${n(b*.25)} ${n(-a*1.08)} ${n(-b*.7)}z`,color,'opacity=".76"');
    if(j%2===0)o+=ink(`M${n(xx-a*.55)} ${n(yy-b*.2)}q1.2-1.4 2.2-.8m.6-1.4 1.4-.5`,pal[3],.59);
  }return o;
}
function boughs(){
  return bark(48,92,56,3.8,false,-2)+ink("M48 72Q35 61 27 51m19 9q14-6 24-21M47 54q-6-14-14-20","#876e54",2.6)+ink("M46 77q0-15-2-25","#c3a681",.95);
}
function broad(type){
  const pal=palettes[type],puffs=type==="cherry"?[[31,55,18,13],[65,49,18,15],[35,40,20,16],[55,32,21,16],[54,49,24,15]]:
     type==="lime"?[[30,56,13,13],[65,45,13,14],[43,34,15,19],[53,27,11,16],[48,50,19,18]]:
     [[30,54,19,14],[64,49,20,15],[34,38,21,14],[53,31,21,16],[52,49,24,16]];
  let o=shadow()+boughs();
  puffs.forEach(([x,y,rx,ry],i)=>{o+=crown(x,y,rx,ry,pal,243+i*371);});
  if(type==="cherry"){
    const r=seeded(38);for(let i=0;i<17;i++){const x=27+r()*38,y=28+r()*25;o+=rosette(x,y,.36,"#fae1d3","#dfb5a5",i);}
    o+=oval(37,86,2.2,.8,"#dfbbb0",12)+oval(58,87,1.6,.8,"#e5c1b1",-20);
  }else o+=ink("M49 63q-3-8-9-12m7 15q5-6 10-8","#718667",1.25);
  return o+grass(53,94,.38,19);
}
function birches(){
  let o=shadow();
  for(const [x,y,h,s,lean] of [[33,91,54,.75,-3],[62,92,65,.85,3],[47,94,75,1,-2]]){
    o+=bark(x,y,h,2.8*s,true,lean)+ink(`M${x} ${y-29}q-9-8-12-16m12 9q7-5 12-15`,"#a09d83",1.6);
    o+=crown(x+lean-4,y-h+13,13*s,19*s,palettes.olive,Math.round(h*3))+crown(x+lean+4,y-h+6,10*s,15*s,palettes.lime,h);
  }return o;
}
function willow(){
  let o=shadow()+boughs();
  [[31,46,16,14],[51,34,23,15],[69,47,15,13],[48,48,24,15]].forEach(([x,y,rx,ry],i)=>o+=crown(x,y,rx,ry,palettes.lime,i*41+23));
  const r=seeded(541);
  for(let i=0;i<23;i++){const x=16+i*2.95,y=35+r()*12+Math.abs(i-11)*.65,len=16+r()*15;
    o+=ink(`M${n(x)} ${n(y)}q-3 8 -1 ${n(len)}`,i%3?"#93aa69":"#b5bf78",.95);
    for(let j=1;j<=4;j++)o+=leaf(x-1,y+j*len/5,4.2,1.2,145+i%3*14,i%2?"#a7b875":"#85a16e");
  }
  return o;
}
function conifer(type){
  let o=shadow()+bark(48,93,60,3,false,0);const r=seeded(type==="fir"?13:81);
  if(type==="cypress"){
    for(const [x,y,h,w] of [[30,86,50,8],[57,86,66,10],[43,84,75,12]]){
      o+=path(`M${x} ${y-h}q-2 11-5 18C${x-w-3} ${y-16} ${x-w} ${y-4} ${x} ${y}Q${x+w+9} ${y-4} ${x+5} ${y-h+20}Z`,"url(#needle)");
      for(let j=0;j<17;j++){const yy=y-h+10+r()*(h-17),xx=x+(r()-.5)*w*.8;o+=ink(`M${n(xx)} ${n(yy)}l-1.3 4.4`,j%3?"#71937b":"#a9b68d",.9);}
      o+=bark(x,y+5,7,1.6);
    }
  }else{
    for(let i=0;i<6;i++){const y=75-i*9,w=28-i*4.1;
      o+=path(`M49 ${n(y-24)}Q${n(49-w*.5)} ${y-7} ${n(49-w)} ${y-1}l4 1-2 2 7-1-2 2q${n(w*.65)} 3 ${n(w*1.28)} -1l-2-1 7 1-2-2 5 0Q57 ${y-11} 49 ${y-24}Z`,i%2?"#6b9680":"#547f71");
      for(let j=0;j<5;j++){const dx=-w*.8+j*w*.32;o+=ink(`M49 ${y-16}q${n(dx*.45)} 9 ${n(dx)} 13`,"#a5ba96",.79);}
    }
  }return o;
}
function pine(){
  let o=shadow()+path("M40 93q8-16 5-29-3-10 4-18l5-12 3 2-4 15q-6 7-3 15 4 12-3 27z","url(#bark)");
  o+=ink("M47 70q-9-10-23-14m23 6q14-4 25-17M49 45q-8-5-13-9","#806b53",3.4);
  for(const [i,[x,y,w]] of [[26,54,17],[65,46,19],[37,36,16],[55,27,19]].entries()){
    o+=crown(x,y,w,8,palettes.blue,233+i);
    for(let j=0;j<6;j++)o+=ink(`M${x-w+5+j*4} ${y}l-2-4m2 4 0-5m0 5 3-4`,"#a0b49c",.67);
  }return o;
}
function magnolia(){
  let o=shadow()+boughs()+ink("M26 53q-7-8-7-19m13 23q3-12-3-25m19 21q6-13 3-26m15 20q7-10 7-18m-32 23q-9-10-9-23m16 20q-3-14 1-24","#997c6a",1.6);
  for(const [i,[x,y]] of [[19,35],[23,43],[29,32],[36,49],[42,39],[50,26],[51,34],[56,39],[64,42],[72,29],[69,33],[33,26],[48,20],[26,52],[60,48],[36,35]].entries()){
    o+=group(path("M0 2Q-7 0-6-7Q-2-7 0-1Q0-9 4-11Q7-5 3 0Q6-5 9-4Q8 1 1 3Z",i%3?"#e6bab3":"#d5a5a4")+ink("M0 1q1-4 3-7","#fae3d2",1.15),`translate(${x} ${y}) rotate(${i%3*12-10}) scale(.85)`);
  }
  return o;
}
function ginkgo(){
  let o=shadow()+boughs();
  const r=seeded(516);
  for(const [cx,cy,rx,ry] of [[29,51,14,11],[65,46,14,12],[35,34,15,13],[52,28,13,13],[52,44,20,14]]){
    for(let j=0;j<20;j++){const a=r()*Math.PI*2,rr=Math.sqrt(r()),x=cx+Math.cos(a)*rx*rr,y=cy+Math.sin(a)*ry*rr;
      o+=group(path("M0 3Q-2-1-7-4Q-5-9-1-8L0-6l1-2q4-1 6 3Q3-1 0 3Z",["#81a267","#a7bb72","#b9be71","#cbd389"][Math.floor(r()*4)]),`translate(${n(x)} ${n(y)}) rotate(${n(r()*125-60)}) scale(.78)`);
    }
  }return o;
}

export const rotation={
  flowers:[["meadow","新草"],["daisy","雏菊"],["fern","卷蕨"],["butter","毛茛"],["bells","风铃草"],["poppy","虞美人"]],
  wood:[["mosslog","苔木"],["birchlog","白桦倒木"],["branch","抽芽枝"],["stump","老树桩"],["stack","菌耳树桩"]],
  trees:[["oak","春栎"],["cherry","山樱"],["willow","垂柳"],["birches","白桦林"],["pine","山松"],["magnolia","玉兰"],["cypress","意柏"],["ginkgo","银杏"],["fir","冷杉"],["lime","椴树"]]
};
export const library={...rotation,flowers:[...rotation.flowers,["forget","勿忘草"],["clover","红三叶草"],["tulip","杏色郁金香"]],wood:[...rotation.wood,["shortlog","断枝原木"],["logpair","双段原木"],["sproutlog","春芽原木"]]};
export function artDefs(){
  const drawings={forget:()=>springFlowers("forget"),clover:()=>springFlowers("clover"),tulip:()=>springFlowers("tulip"),meadow:()=>shadow()+woodlandIcon("meadow"),daisy:()=>flowers("daisy"),fern:()=>shadow()+woodlandIcon("fern"),butter:()=>flowers("butter"),bells:()=>flowers("bells"),poppy:()=>flowers("poppy"),
    sproutlog:()=>timber("sproutlog"),shortlog:()=>timber("shortlog"),logpair:()=>timber("logpair"),mosslog:()=>timber("moss"),birchlog:()=>timber("birchlog"),branch:()=>shadow()+woodlandIcon("branch"),stump:()=>timber("stump"),stack:()=>shadow()+woodlandIcon("stack"),
    oak:()=>broad("oak"),cherry:()=>broad("cherry"),willow,birches,pine,magnolia,cypress:()=>conifer("cypress"),ginkgo,fir:()=>conifer("fir"),lime:()=>broad("lime")};
  const gradients=Object.values(palettes).map(p=>`<linearGradient id="canopy-${p[0].slice(1)}" x1=".15" y1="0" x2=".83" y2="1"><stop stop-color="${p[3]}"/><stop offset=".39" stop-color="${p[2]}"/><stop offset=".68" stop-color="${p[1]}"/><stop offset="1" stop-color="${p[0]}"/></linearGradient>`).join("");
  return gradients+`<linearGradient id="bark" x2=".8" y2=".7" gradientUnits="objectBoundingBox"><stop stop-color="#c3a681"/><stop offset=".41" stop-color="#ae8c65"/><stop offset="1" stop-color="#78634e"/></linearGradient>
  <linearGradient id="cut" x2=".8" y2="1"><stop stop-color="#f9e4b8"/><stop offset=".7" stop-color="#e5c69d"/><stop offset="1" stop-color="#cda77e"/></linearGradient>
  <linearGradient id="birchbark" x2="1" y2=".2"><stop stop-color="#fcf3da"/><stop offset=".45" stop-color="#e4d9b9"/><stop offset="1" stop-color="#a39f89"/></linearGradient>
  <linearGradient id="needle" x2="1" y2=".3"><stop stop-color="#a8b992"/><stop offset=".52" stop-color="#72947c"/><stop offset="1" stop-color="#4f7666"/></linearGradient>
  <radialGradient id="soilshade"><stop stop-color="#647c69" stop-opacity=".31"/><stop offset=".7" stop-color="#7a9482" stop-opacity=".13"/><stop offset="1" stop-color="#7a9482" stop-opacity="0"/></radialGradient>`+
  Object.entries(drawings).map(([id,draw])=>`<symbol id="art-${id}" viewBox="0 0 100 100">${draw()}</symbol>`).join("");
}
export function specimen(id,x,y,width,height=width){return use("art-"+id,x,y,width,height);}


// Each side of the trunk has its own shape, scale and stem count.
export const companionBeds=[
  {name:"蓝星与金盏",left:"forget",right:"butter",a:.89,b:.59,countA:5,countB:2},
  {name:"红三叶与铃花",left:"clover",right:"bells",a:.83,b:.71,countA:3,countB:3},
  {name:"杏色郁金香",left:"tulip",right:"forget",a:.82,b:.68,countA:2,countB:4},
  {name:"野罂粟与蓝铃",left:"poppy",right:"bells",a:.89,b:.60,countA:3,countB:2},
  {name:"草间雏菊",left:"daisy",right:"clover",a:.79,b:.71,countA:4,countB:2},
  {name:"金色毛茛",left:"butter",right:"tulip",a:.91,b:.63,countA:4,countB:2}
];
export function companionIndex(date,id,preferences){
  const saved=preferences?.[date];
  return Number.isInteger(saved)&&saved>=0&&saved<companionBeds.length?saved:seedOf(date+"/"+id)%companionBeds.length;
}

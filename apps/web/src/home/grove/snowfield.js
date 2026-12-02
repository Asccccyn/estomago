import {seeded,seedOf} from "./calendar.js";

// Rows follow the wind-carved rim. The broad flat area carries the soft
// contact shadow as vertex colour, so the snow under a deer has one shadow.
const lanes=[0,.09,.18,.27,.36,.45,.54,.63,.72,.80,.87,.91,.945,.97,.988,1];
const edgeColours=["#f7f8f3","#f9faf5","#fffdf6","#f3f6f2","#dbe6e9","#cbdce4"];
const ridgeTint=["#f7f8f3","#e1eaf0","#d8e4e9","#f5f8f6","#fffdf6","#f7f8f3"];
const shaded=new Map();
function pigment(white,amount){
  const step=Math.round(amount*22),key=white+step;
  if(!shaded.has(key)){
    const shade=1-step*.0105;
    const rgb=[1,3,5].map(i=>Math.round(parseInt(white.slice(i,i+2),16)*shade));
    shaded.set(key,"#"+rgb.map(c=>c.toString(16).padStart(2,"0")).join(""));
  }
  return shaded.get(key);
}
export function snowfield(date,width,depth,root,material,large){
  const rng=seeded(seedOf(date+"/snowfield"));
  // Keep snow parallel to the tile's long horizontal edge. The date may
  // reverse the wind or the snowy side, but never turn the bank upright.
  const direction=rng()<.5?1:-1,mean=.65+.13*rng(),phase=rng()*Math.PI*2,bend=.064+.058*rng(),curl=rng()*Math.PI*2;
  const deer=material==="bell-deer",shadowX=deer?.4:large?.45:.34,shadowZ=deer?.083:large?.25:.18;
  function ground(u,v,h){
    const x=direction*u*(width-.031);
    const z=direction*v*(depth-.031);
    return [x,h,z];
  }
  const boundary=s=>mean+bend*Math.sin(s*6.5+phase)+.032*Math.sin(s*12+curl)+.013*Math.cos(s*24+phase);
  const rows=[],colours=[];
  for(let k=0;k<=22;k++){
    const s=k/22;
    const span=boundary(s);
    const points=[],inks=[];
    for(let i=0;i<lanes.length;i++){
      const t=lanes[i],v=span*t-.5,u=s-.5;
      const [x,,z]=ground(u,v,0);
      const tint=Math.max(0,i-(lanes.length-edgeColours.length)),white=edgeColours[tint];
      const dx=root?x-root[0]:0,dz=root?z-root[1]:0;
      const shade=root?Math.exp(-2.6*((dx/shadowX)**2+((dz+(deer?.17:0)*dx)/shadowZ)**2)):0;
      const y=.0025+.014*Math.exp(-((t-.946)**2)/.0025)*(.82+.18*Math.cos(s*7+phase));
      points.push([x,y,z]);inks.push(pigment(white,shade));
    }
    rows.push(points);colours.push(inks);
  }
  // Tapered strokes follow the same wind as the scalloped edge. Only the lee
  // slope is blue. Both sides feather back to the colour of the open snow.
  const banks=[],side=rng()<.5?1:-1;
  function ridge(u,v,length,thickness,bow,slant){
    const rows=[];
    const levels=[-.90,-.47,-.12,.02,.33,.95],height=[0,.004,.007,.016,.021,0];
    for(let i=0;i<=18;i++){
      const along=i/9-1,taper=Math.max(.009,(1-along*along)**.75);
      const baseV=v+bow*(1-along*along)+slant*along;
      rows.push(levels.map((level,j)=>ground(u+along*length,baseV+level*thickness*taper,.005+taper*height[j])));
    }
    banks.push(rows);
  }
  const middle=side*(.12+.067*rng());
  ridge(middle,-.24+.046*rng(),.19+.082*rng(),.032+.024*rng(),side*.05,side*.028);
  if(rng()<.77){
    const u=-side*(.19+.071*rng());
    const v=Math.min(boundary(u+.5)-.68,-.055);
    ridge(u,v,.103+.045*rng(),.023+.014*rng(),-.022,-side*.024);
  }
  return {rows,colours,banks};
}

export function drawSnow(b,{rows,colours,banks}){
  for(let j=1;j<rows.length;j++)for(let i=1;i<lanes.length;i++){
    const a=rows[j-1][i-1],c=rows[j-1][i],d=rows[j][i],e=rows[j][i-1];
    const ac=colours[j-1][i-1],cc=colours[j-1][i],dc=colours[j][i],ec=colours[j][i-1];
    b.surface(a,c,d,[ac,cc,dc],true);b.surface(a,d,e,[ac,dc,ec],true);
  }
  for(const bank of banks)for(let i=1;i<bank.length;i++){
    for(let j=1;j<ridgeTint.length;j++){
      const a=bank[i-1][j-1],c=bank[i-1][j],d=bank[i][j],e=bank[i][j-1];
      const lo=ridgeTint[j-1],hi=ridgeTint[j];
      b.surface(a,c,d,[lo,hi,hi],true);b.surface(a,d,e,[lo,hi,lo],true);
    }
  }
}
export function snowWashes({rows,banks},project){
  const strokes=[];
  // An opaque base under the ribbons also prevents SVG antialiasing seams.
  for(const [i,j,k] of [[0,15,0],[10,15,1],[11,15,2],[12,15,3],[13,15,4],[14,15,5]]){
    const points=rows.map(row=>project(row[i])).concat(rows.map(row=>project(row[j])).reverse());
    const d="M"+points.map(([x,y])=>x.toFixed(2)+" "+y.toFixed(2)).join("L")+"Z";
    strokes.push('<path fill="'+edgeColours[k]+'" d="'+d+'"/>');
  }
  for(const bank of banks)for(let j=1;j<ridgeTint.length;j++){
    const edge=bank.map(row=>row[j-1]).concat(bank.map(row=>row[j]).reverse());
    const d="M"+edge.map(p=>project(p).map(v=>v.toFixed(2)).join(" ")).join("L")+"Z";
    strokes.push('<path fill="'+ridgeTint[j]+'" d="'+d+'"/>');
  }
  return strokes.join("");
}

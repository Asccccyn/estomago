// These four small plants are built once. The board and the botanical swatches
// use the same vertices, including the folded leaves and their unopened buds.
const add=(a,b)=>a.map((v,i)=>v+b[i]);
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
const mul=(a,k)=>a.map(v=>v*k);
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const unit=a=>mul(a,1/(Math.hypot(...a)||1));
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const tau=2*Math.PI;
const curve=(a,b,c,t)=>add(add(mul(a,(1-t)**2),mul(b,2*(1-t)*t)),mul(c,t*t));
const cache=new Map();

export function makeForm(){
  const faces=[];
  function tri(a,b,c,color,both=false){
    if(Math.hypot(...cross(sub(b,a),sub(c,a)))<1e-9)return;
    faces.push([a,b,c,color]);if(both)faces.push([c,b,a,color]);
  }
  // Tapered cross-sections share vertices along a curved stem.
  function tube(points,radii,color,sides=7){
    const axis=unit(sub(points.at(-1),points[0]));
    const guide=Math.abs(axis[2])<.90?[0,0,1]:[1,0,0];
    const rings=points.map((p,i)=>{
      const t=unit(sub(points[Math.min(i+1,points.length-1)],points[Math.max(0,i-1)]));
      const u=unit(cross(t,guide)),v=cross(t,u);
      return Array.from({length:sides},(_,k)=>add(p,add(mul(u,radii[i]*Math.cos(tau*k/sides)),mul(v,radii[i]*Math.sin(tau*k/sides)))));
    });
    for(let k=0;k<sides;k++){
      const j=(k+1)%sides;
      tri(points[0],rings[0][j],rings[0][k],color);
      for(let i=1;i<rings.length;i++){
        tri(rings[i-1][k],rings[i-1][j],rings[i][j],color);
        tri(rings[i-1][k],rings[i][j],rings[i][k],color);
      }
      tri(points.at(-1),rings.at(-1)[k],rings.at(-1)[j],color);
    }
  }
  function blade(root,bend,tip,w,lit,shade){
    const side=unit(cross([.04,.84,.65],sub(tip,root)));
    let last;
    for(const t of [0,.22,.48,.73,1]){
      const p=curve(root,bend,tip,t),v=w*Math.sin(Math.PI*t);
      const row=[sub(p,mul(side,v)),add(p,[0,v*.30,v*.17]),add(p,mul(side,v))];
      if(last){
        for(let k=0;k<2;k++){
          const c=k?lit:shade;
          tri(last[k],last[k+1],row[k+1],c,true);tri(last[k],row[k+1],row[k],c,true);
        }
      }
      last=row;
    }
  }
  return {faces,tri,tube,blade};
}

function sproutingBranch(m){
  const wood="#986f4f",tips="#b49462";
  const stem=[[-.47,.065,.22],[-.31,.096,.15],[-.12,.145,.07],[.045,.206,-.012],[.19,.31,-.081],[.32,.46,-.14]];
  m.tube(stem,[.070,.063,.055,.044,.030,.015],wood,10);
  const cut=stem[0],along=unit(sub(stem[1],cut));
  for(const [r,off,c] of [[.058,.002,"#e1b783"],[.034,.004,"#a47f59"],[.024,.006,"#ead0a2"]]){
    m.tube([sub(cut,mul(along,off+.002)),sub(cut,mul(along,off))],[r,r],c,10);
  }
  // A low, sweeping main bough and two very legible forks, like the guide plate.
  m.tube([stem[2],[-.103,.205,.08],[-.110,.265,.078],[-.149,.35,.062],[-.17,.46,.043]],[.040,.035,.029,.021,.011],wood);
  m.tube([[-.112,.27,.073],[-.022,.338,.105],[.045,.395,.106]],[.030,.020,.011],tips);
  m.tube([stem[4],[.30,.335,-.005],[.396,.392,.018]],[.029,.022,.009],tips);
  m.tube([[-.405,.096,.174],[-.23,.141,.105],[-.12,.177,.068]],[.008,.009,.004],"#c19872",5);
  function shoot(p,dx,dy,dz,w,c1,c2){
    const bend=add(p,[dx*.45,dy*.88+.023,dz*.47]),end=add(p,[dx,dy,dz]);
    m.blade(p,bend,end,w,c1,c2);
    const vein=[.04,.30,.56,.81].map(t=>add(curve(p,bend,end,t),[0,w*.30*Math.sin(Math.PI*t)+.001,w*.17*Math.sin(Math.PI*t)+.001]));
    m.tube(vein,[.006,.005,.0035,.001],"#d1d698",5);
  }
  shoot(stem[5],.128,.176,-.022,.052,"#b8ce7b","#789c5d");
  shoot(stem[5],-.123,.135,.044,.049,"#c7d784","#89aa63");
  shoot([-.17,.454,.043],-.171,.113,.036,.054,"#a9c877","#71985d");
  shoot([-.17,.454,.043],.045,.155,-.01,.041,"#c8d789","#90ac68");
  shoot([.045,.394,.106],.132,.098,.043,.047,"#b3c77e","#83a15c");
  shoot([.396,.392,.018],.068,.134,-.046,.038,"#c6d685","#92ad65");
  function bud(p,lean,h,r){
    const base=add(p,[lean*.10,h*.18,0]),waist=add(p,[lean*.51,h*.51,.013]),tip=add(p,[lean,h,.006]);
    m.tube([p,base,waist],[r*.40,r*.80,r*.90],"#b28a60",7);
    m.tube([base,waist,tip],[r*.69,r*.98,.0025],"#c4d57c",7);
    m.blade(base,add(waist,[r*.50,.008,.018]),add(tip,[.008,-.010,.012]),r*.46,"#e1e2a0","#9eb96c");
  }
  bud([-.159,.442,.058],-.022,.156,.043);
  bud([.315,.453,-.126],.04,.162,.042);
  bud([.39,.383,.03],-.02,.082,.029);
}

function springGrass(m){
  // Three airy fans, swept in the same breeze. Each blade folds along a pale rib.
  for(const [ox,oz,k,turn] of [[-.19,.055,.75,-.28],[.025,-.08,1.06,.12],[.20,.11,.65,.35]]){
    for(const [i,[dx,dy,dz,w]] of [[-.16,.38,.08,.042],[-.25,.25,-.04,.040],[-.05,.51,-.08,.035],[.11,.47,-.06,.046],[.25,.31,.07,.044],[.15,.24,.18,.041],[.02,.32,.21,.032]].entries()){
      const p=[ox+(i%2)*.016,.012,oz],x=k*(dx+turn*.10),y=k*dy,z=k*dz;
      const arch=i===1||i===4||i===5;
      const tip=add(p,[x*(arch?1.25:1)+.035,y*(arch?.70:1),z]);
      m.blade(p,add(p,[x*.28,y*(arch?1.50:1.12),z*.28]),tip,w*k,
        ["#b7cc75","#a3c082","#bfd28a"][i%3],["#719a65","#7ca86c","#8daa62"][i%3]);
    }
  }
  // Two translucent-looking dew highlights tucked in the low leaves.
  m.tube([[-.17,.13,.105],[-.175,.148,.10],[-.179,.171,.10]],[.009,.021,.002],"#d6e2bb",7);
  m.tube([[.15,.12,.17],[.153,.136,.169],[.157,.157,.169]],[.008,.016,.002],"#dbe8c7",7);
}

function fiddleheads(m){
  function scroll(cx,cy,cz,r,side,thick){
    const ps=[[cx-side*r*.53,.012,cz+.012],[cx-side*r*.88,cy*.36,cz+.022]];
    const rs=[thick*1.20,thick*1.08];
    for(let i=0;i<=20;i++){
      const t=i/20,a=Math.PI-t*tau*1.16,rad=r*(1-.77*t);
      ps.push([cx+side*rad*Math.cos(a),cy+rad*Math.sin(a),cz-.022*t]);
      rs.push(thick*(1-.52*t));
    }
    m.tube(ps,rs,"#76a064",8);
    const p=ps.at(-1);m.tube([p,add(p,[.004,.018,.001])],[thick*.55,.006],"#bbcb84",7);
  }
  scroll(.052,.53,-.045,.142,1,.029);scroll(.23,.34,.04,.10,-1,.022);
  m.blade([-.074,.33,-.036],[-.16,.40,-.06],[-.20,.414,-.07],.034,"#9cbb77","#74a06e");
  m.blade([.318,.19,.04],[.36,.23,.05],[.397,.283,.045],.027,"#b2ca87","#84ae71");
  for(const [dx,dz,h,size,n] of [[-.40,.08,.34,1,7],[.30,.18,.27,.79,5],[-.20,-.28,.35,.86,6]]){
    const apex=t=>[dx*t,h*Math.sin(t*1.94),dz*t];
    const stem=Array.from({length:8},(_,i)=>apex(i/7));
    m.tube(stem,stem.map((_,i)=>.014-i*.0016),"#799961",5);
    for(let j=1;j<=n;j++){
      const t=j/(n+1),p=apex(t),l=.185*size*(1-.67*t);
      for(const side of [-1,1]){
        const v=[dx*.13+side*dz*l/.38,.034+(.015*side),dz*.13-side*dx*l/.38];
        m.blade(p,add(p,[v[0]*.56,.066,v[2]*.56]),add(p,v),l*.32,side===1?"#a8c886":"#95b97c","#63926c");
      }
    }
  }
}

function bracketStump(m){
  const N=16,rings=[],cols=["#987255","#a58261","#88694f","#aa896a","#987a5d"];
  const ang=i=>tau*i/N+.028*Math.sin(i*1.8);
  for(let layer=0;layer<4;layer++)rings.push(Array.from({length:N},(_,i)=>{
    const a=ang(i),r=.266+.016*Math.cos(3*a)+.012*Math.sin(5*a);
    const rad=r*[1.15+((i%4===0)?.35:0),1.05,.94,.90][layer];
    const h=[.013,.125,.310,.399+.063*Math.sin(a+.8)+.022*Math.sin(4*a)-(i===6?.072:0)][layer];
    return [rad*Math.cos(a)-.035,h,rad*Math.sin(a)*.87-.025];
  }));
  for(let k=1;k<rings.length;k++)for(let i=0;i<N;i++){
    const j=(i+1)%N,col=cols[i%cols.length];
    m.tri(rings[k-1][i],rings[k][i],rings[k][j],col);m.tri(rings[k-1][i],rings[k][j],rings[k-1][j],col);
  }
  let rim=rings.at(-1);
  for(const [ratio,drop,col] of [[.88,.002,"#d7b78a"],[.69,.018,"#c8a373"],[.58,.032,"#a6825e"],[.54,.08,"#775f49"],[.42,.17,"#685640"],[0,.19,"#775f46"]]){
    const next=rings.at(-1).map(([x,y,z])=>[(x+.035)*ratio-.035,y-drop,(z+.025)*ratio-.025]);
    for(let i=0;i<N;i++){const j=(i+1)%N;
      m.tri(rim[i],next[i],next[j],col);m.tri(rim[i],next[j],rim[j],col);
    }rim=next;
  }
  function shelf(x,y,z,w){
    const base=[x,y,z];let last;
    for(const rad of [.22,.62,.85,1]){
      const row=Array.from({length:11},(_,i)=>{const a=-1.33+i*.266;return [x+w*rad*Math.sin(a),y+w*(.25-.25*rad*rad),z+w*rad*Math.cos(a)*.81];});
      const col=rad<.8?"#b87f54":rad<1?"#ca9568":"#e3c49a";
      for(let j=0;j<row.length-1;j++){
        if(!last)m.tri(base,row[j],row[j+1],col,true);
        else{m.tri(last[j],row[j],row[j+1],col,true);m.tri(last[j],row[j+1],last[j+1],col,true);}
        if(rad===1)m.tri(row[j],add(row[j],[0,-.021,0]),row[j+1],"#cdb493",true);
      }
      last=row;
    }
  }
  shelf(.09,.238,.135,.167);shelf(-.038,.14,.173,.125);shelf(.178,.307,.062,.098);
  for(const [i,a] of [2.7,3.0,3.3,3.65,4.0].entries()){
    const p=[-.035+.255*Math.cos(a),.08,.23*Math.sin(a)-.025];
    m.blade(p,add(p,[-.015,.055,.01]),add(p,[-.038,.060+i*.006,.026]),.025,"#a4b776","#809860");
  }
}

const makers={branch:sproutingBranch,stack:bracketStump,meadow:springGrass,fern:fiddleheads};
export function woodlandMesh(id){
  if(!Object.hasOwn(makers,id))return null;
  if(!cache.has(id)){const form=makeForm();makers[id](form);cache.set(id,form.faces);}
  return cache.get(id);
}
const light=unit([.62,1,-.46]);
// A static vector thumbnail projected from exactly the board's 3D miniature.
export function woodlandIcon(id){
  const g=woodlandMesh(id),eye=unit([-.14,.80,1]),right=unit(cross([0,1,0],eye)),up=cross(eye,right);
  const screen=p=>[dot(p,right),-dot(p,up)];
  const polys=[];
  for(const [a,b,c,color] of g){
    const normal=unit(cross(sub(b,a),sub(c,a)));
    if(dot(normal,eye)<=.001)continue;
    const shade=.68+.38*Math.max(0,dot(normal,light))+.045*normal[1];
    const rgb=color.slice(1).match(/../g).map(k=>Math.min(255,Math.round(parseInt(k,16)*Math.pow(shade,.46))));
    polys.push({depth:(dot(a,eye)+dot(b,eye)+dot(c,eye))/3,points:[a,b,c].map(screen),color:"rgb("+rgb.join(",")+")"});
  }
  const all=polys.flatMap(p=>p.points),xs=all.map(p=>p[0]),ys=all.map(p=>p[1]);
  const lo=Math.min(...xs),hi=Math.max(...xs),bottom=Math.max(...ys),factor=Math.min(82/(hi-lo),78/(bottom-Math.min(...ys)));
  const project=p=>((p[0]-(lo+hi)/2)*factor+50).toFixed(1)+" "+((p[1]-bottom)*factor+88).toFixed(1);
  return polys.sort((a,b)=>a.depth-b.depth).map(p=>{
    return `<path d="M${p.points.map(project).join("L")}Z" fill="${p.color}" stroke="${p.color}" stroke-width=".24" stroke-linejoin="round"/>`;
  }).join("");
}

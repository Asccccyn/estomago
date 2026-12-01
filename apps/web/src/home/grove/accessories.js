// Hand-selectable companions and date-seeded seasonal placement in plot units.
import {winterAccents,accentViews} from "./seasonal-accents.js";
import {makeForm} from "./woodland.js";
import {seeded,seedOf,shuffle,tier} from "./calendar.js";
import {quad,rod,block,disc,oval,lathe} from "./miniatures.js";
const tau=2*Math.PI,gold="#e5b675",cream="#fff0d1",wood="#b28767",coral="#eb9782",mint="#8ac6b6";

function flags(m){
  for(const x of [-.132,.132]){
    block(m,x,.020,0,.061,.032,.065,wood);
    rod(m,[x,.036,0],[x,.222,0],.012,mint,6);
    oval(m,x,.228,0,.020,.023,.020,gold,7);
  }
  block(m,0,.087,0,.270,.020,.019,mint);
  const line=[[-.134,.201,.008],[-.077,.189,.013],[.003,.182,.018],[.077,.188,.011],[.134,.200,.007]];
  m.tube(line,line.map(()=>.006),wood,5);
  m.tri(line[0],line[2],[-.064,.088,.035],coral,true);
  m.tri(line[2],line[4],[.069,.100,.032],"#f7ca74",true);
}
function queue(m){
  for(const x of [-.124,.124]){
    lathe(m,x,0,[[.039,.007],[.045,.017],[.026,.042],[.012,.052]],8,gold);
    rod(m,[x,.044,0],[x,.170,0],.010,gold,6);
    oval(m,x,.182,0,.025,.027,.025,"#f5c980",8);
  }
  m.tube([[-.124,.162,0],[-.077,.109,.012],[0,.093,.019],[.077,.109,.012],[.124,.162,0]],
    [.009,.013,.014,.013,.009],coral,7);
}
function buoy(m){
  lathe(m,-.071,0,[[.033,.008],[.035,.170],[.038,.187]],9,wood);
  for(const y of [.097,.123])disc(m,-.071,y,0,.038,.009,cream,9);
  const cx=.043,cy=.105,z=.012,r=.089;
  for(let i=0;i<8;i++){
    const arc=Array.from({length:4},(_,j)=>{const a=(i+j/3)*tau/8;return [cx+r*Math.cos(a),cy+r*Math.sin(a),z-.026*Math.sin(a)];});
    m.tube(arc,arc.map(()=>.021),i%2?cream:coral,7);
  }
}
function tickets(m){
  block(m,-.044,.055,-.011,.154,.098,.086,"#b88868");
  for(const x of [-.089,.003])block(m,x,.056,-.011,.013,.101,.090,gold);
  rod(m,[-.067,.111,-.012],[-.018,.111,-.012],.009,wood,5);
  for(const [x,z,h,c] of [[.050,.059,.017,coral],[.079,.077,.026,"#f9d188"]]){
    block(m,x,h,z,.118,.009,.061,c);
    block(m,x+.031,h+.005,z,.006,.003,.056,cream);
    for(let j=0;j<3;j++)block(m,x-.035+j*.013,h+.006,z,.005,.003,.021,wood);
  }
}
function signpost(m){
  rod(m,[0,.012,0],[0,.232,0],.016,wood,7);
  for(const [side,y,c] of [[1,.174,mint],[-1,.116,"#f0b679"]]){
    block(m,side*.015,y,0,.169,.050,.024,c);
    const x=side*.100;m.tri([x,y+.036,.013],[x+side*.045,y,.013],[x,y-.036,.013],c,true);
  }
  oval(m,0,.233,0,.020,.021,.020,gold,7);
}

function votive(m){
  disc(m,-.033,.005,.004,.085,.015,gold,12,.85);
  lathe(m,-.033,.004,[[.047,.021],[.043,.110],[.041,.120]],11,cream);
  oval(m,-.052,.106,.036,.015,.030,.010,"#f6cc98",7);
  m.tube([[-.033,.122,.004],[-.036,.155,.003],[-.021,.192,.005]],[.011,.015,.002],"#ffa550",7);
  for(const [x,z,s] of [[.076,.051,.027],[.117,.034,.017]])oval(m,x,.015,z,s,.010,s*.80,"#edc695",7);
}
function fallenStar(m){
  const cx=-.049,cy=.079,r=.082,points=[];
  for(let i=0;i<10;i++){const a=Math.PI/2+i*tau/10,v=i%2?r*.45:r;points.push([cx+v*Math.cos(a),cy+v*Math.sin(a),-.017-.028*Math.sin(a)]);}
  points.forEach((p,i)=>m.tri([cx,cy,.018],p,points[(i+1)%10],i%2?"#ffdb83":"#e9ad59",true));
  const tip=[.148,.054,.054],base=[.006,.027,.039];
  for(const side of [-1,1]){
    m.tri(base,[.063,.067,.045],[.072,.031,.040+side*.042],side<0?"#ec985e":"#de8353",true);
    m.tri(tip,[.063,.067,.045],[.072,.031,.040+side*.042],side<0?"#ec985e":"#de8353",true);
  }
}
function sweetBag(m){
  lathe(m,-.039,-.012,[[.045,.006],[.072,.041],[.052,.100],[.068,.122],[.045,.124]],9,
    (_,k)=>k===2?"#dc98aa":"#bc7f9d",.81);
  for(const [x,y,z,c] of [[-.054,.125,-.012,gold],[-.014,.130,.003,"#f1ad83"],[.075,.035,.042,"#efab81"],[.123,.030,-.029,"#b596c2"]]){
    oval(m,x,y,z,.036,.025,.025,c,8);
    for(const side of [-1,1])m.tri([x+side*.024,y,z],[x+side*.049,y+.018,z],[x+side*.049,y-.008,z+.015],c,true);
  }
}
function keyScroll(m){
  const a=[-.118,.045,-.043],b=[.028,.045,-.043];
  rod(m,a,b,.031,"#efd3a6",10);
  quad(m,[-.109,.041,-.042],[.021,.041,-.042],[.046,.012,.086],[-.097,.012,.077],cream,true);
  for(const z of [.018,.044])rod(m,[-.079,.029,z],[-.024,.028,z],.004,"#b4947c",5);
  const ring=Array.from({length:13},(_,i)=>[.078+.031*Math.cos(i*tau/12),.020,.057+.028*Math.sin(i*tau/12)]);
  m.tube(ring,ring.map(()=>.008),gold,6);rod(m,[.095,.020,.036],[.146,.020,-.051],.009,gold,6);
  rod(m,[.138,.020,-.038],[.118,.020,-.050],.007,gold,5);
}
function mushrooms(m){
  for(const [x,z,s,col] of [[-.050,-.017,1,"#d77b68"],[.074,.030,.67,"#efa264"]]){
    lathe(m,x,z,[[.026*s,.010],[.020*s,.110*s],[.028*s,.135*s]],8,cream);
    lathe(m,x,z,[[.065*s,.115*s],[.076*s,.129*s],[.064*s,.151*s],[.033*s,.177*s],[.011*s,.181*s]],10,col,.87);
    for(const dx of [-.028,.023])oval(m,x+dx*s,.160*s,z+.020*s,.011*s,.006*s,.009*s,cream,6);
  }
}
function pinwheel(m,x,z,h,r,colors,turn){
  rod(m,[x,0,z],[x,h,z],.010,"#b49368",6);
  const point=(u,v,d)=>[x+u,h+v,z+d-.28*v];
  for(let i=0;i<4;i++){
    const a=turn+i*Math.PI/2;
    const blade=(u,v,d)=>point(u*Math.cos(a)-v*Math.sin(a),u*Math.sin(a)+v*Math.cos(a),d);
    m.tri(blade(0,0,.028),blade(r,.56*r,.012),blade(.83*r,-.24*r,.036),colors[i],true);
    m.tri(blade(0,0,.028),blade(.83*r,-.24*r,.036),blade(.50*r,-.24*r,.061),colors[(i+1)%4],true);
  }
  oval(m,x,h,z+.040,.018,.018,.014,"#ffe7a1",8);
}
function paperSpinners(m){
  pinwheel(m,-.065,.032,.188,.096,["#ef866c","#ffcf73","#77bcb3","#fff2cd"],.13);
  pinwheel(m,.072,-.045,.130,.066,["#8bbbd0","#fff1cd","#ffc279","#93ceba"],-.28);
}
function ticket(m,x,z,s,angle,col){
  const at=(u,v,y=.013)=>[x+s*(u*Math.cos(angle)-v*Math.sin(angle)),y,z+s*(u*Math.sin(angle)+v*Math.cos(angle))];
  const outline=[[-.113,-.052],[.113,-.052],[.113,-.021],[.096,-.009],[.096,.010],[.113,.022],[.113,.054],[-.113,.054],[-.113,.018],[-.097,.008],[-.097,-.010],[-.113,-.022]];
  for(let i=0;i<outline.length;i++)m.tri(at(0,0),at(...outline[i]),at(...outline[(i+1)%outline.length]),col,true);
  for(const u of [-.071,.063]){
    for(const v of [-.027,.014])
      quad(m,at(u,v,.016),at(u+.009,v,.016),at(u+.009,v+.024,.016),at(u,v+.024,.016),"#fff4c9",true);
  }
  for(const [u,length] of [[-.041,.069],[-.024,.039]])
    quad(m,at(u,u+.026,.017),at(u+length,u+.026,.017),at(u+length,u+.035,.017),at(u,u+.035,.017),"#fff3ce",true);
}
function ticketPair(m){
  ticket(m,-.048,-.032,.97,-.48,"#eb977e");ticket(m,.086,.045,.75,.22,"#75bfb4");
}
function ribbon(m,x,z,s,a,col,fold){
  const at=(u,v,h)=>[x+s*(u*Math.cos(a)-v*Math.sin(a)),s*h,z+s*(u*Math.sin(a)+v*Math.cos(a))];
  const p=[[-.127,.011,.025],[-.079,-.023,.036],[-.025,-.026,.089],[.025,.001,.103],[.044,.026,.063],[.079,.024,.020],[.139,-.008,.012]];
  for(let i=1;i<p.length;i++){
    const [u,v,h]=p[i-1],[q,w,j]=p[i];
    quad(m,at(u,v-.016,h),at(q,w-.016,j),at(q,w+.016,j+.006),at(u,v+.016,h+.006),i===3||i===4?fold:col,true);
  }
}
function streamers(m){
  ribbon(m,-.045,0,1,.61,"#e98b76","#ffbf88");ribbon(m,.076,.042,.64,-.42,"#75bdb8","#a8dbcd");
  for(const [x,z] of [[-.155,.052],[.111,-.056],[.142,-.035]])
    m.tri([x,.009,z],[x+.034,.013,z+.009],[x+.016,.011,z+.037],"#efc46f",true);
}
function paperBoat(m){
  const ink="#6db8c0",foam="#c7e5dc";
  for(const [s,z,col] of [[1,.055,ink],[.64,.101,foam]]){
    const wave=[[-.158,z-.009],[-.084,z+.021],[.002,z+.032],[.081,z+.027],[.150,z+.006]];
    for(let i=1;i<wave.length;i++){
      const [x,v]=wave[i-1],[w,u]=wave[i];quad(m,[x*s,.007,v],[w*s,.007,u],[w*s,.007,u+.012],[x*s,.007,v+.012],col,true);
    }
  }
  const stern=[-.136,.095,-.022],bow=[.134,.107,-.040],keelL=[-.067,.015,.018],keelR=[.067,.015,.009],fold=[0,.065,.042],peak=[-.010,.166,-.022];
  m.tri(stern,peak,fold,"#fff2c7",true);m.tri(peak,bow,fold,"#f7c48a",true);
  m.tri(stern,keelL,fold,"#e9b58d",true);quad(m,fold,keelL,keelR,bow,"#fff3d6",true);
}

function tiedBalloons(m){
  const anchor=[0,.018,.036];
  for(const [x,y,z,r,col] of [[-.055,.206,.008,.060,"#e99685"],[.056,.255,-.017,.052,"#eec46d"]]){
    m.tube([anchor,[x*.48,.106,z+.012],[x,y-r*1.14,z]],[.005,.005,.004],"#b79e81",5);
    oval(m,x,y,z,r,r*1.25,r*.90,col,10);
    m.tri([x,y-r,z],[x-.012,y-r*1.36,z+.005],[x+.011,y-r*1.32,z+.006],col,true);
  }
  oval(m,...anchor,.038,.022,.030,"#bfa383",8);
}

function mapleLeaf(m,x,z,s,turn,base,light){
  const edge=[[0,-.97],[-.21,-.54],[-.25,-.67],[-.32,-.32],[-.69,-.49],[-.59,-.20],[-.79,-.20],[-.67,-.04],[-.90,.07],[-.39,.31],[-.45,.48],[-.11,.40],[0,.61],[.09,.40],[.46,.48],[.39,.32],[.90,.07],[.67,-.04],[.79,-.20],[.59,-.20],[.69,-.49],[.32,-.32],[.25,-.67],[.21,-.54]];
  const p=(u,v,y)=>[x+s*(u*Math.cos(turn)-v*Math.sin(turn)),.005+s*y,z+s*(u*Math.sin(turn)+v*Math.cos(turn))];
  const center=p(0,.08,.14);
  for(let i=0;i<edge.length;i++)m.tri(center,p(...edge[i],.02),p(...edge[(i+1)%edge.length],.02),i<12?base:light,true);
  rod(m,p(0,.78,.04),p(0,-.61,.12),.006,"#a97149",5);
}
function leafSpill(m){
  mapleLeaf(m,-.070,-.006,.125,-.63,"#e98e59","#f8b069");
  mapleLeaf(m,.101,.021,.084,1.14,"#dda94f","#f4c56e");
  mapleLeaf(m,.151,-.074,.051,.30,"#b77f70","#dc9880");
}
function acorns(m){
  for(const [x,z,s] of [[-.068,.017,1],[.060,-.008,.82]]){
    oval(m,x,.043*s,z,.047*s,.052*s,.048*s,"#dca064",9);
    lathe(m,x,z,[[.044*s,.057*s],[.056*s,.070*s],[.046*s,.095*s],[.017*s,.104*s]],10,"#9d7554",.95);
    rod(m,[x,.098*s,z],[x+.017,.134*s,z-.006],.007,"#876b4d",5);
  }
  mapleLeaf(m,.105,.077,.073,1.09,"#c38957","#e0ac69");
}
function gourds(m){
  for(const [x,z,r,col,hi] of [[-.062,.018,.076,"#eb9952","#f3ad64"],[.078,-.047,.057,"#ded8a7","#f2e3b8"]]){
    const n=20,levels=[[.48,0],[.93,.25],[1,.70],[.73,1.13],[.20,1.23]];
    const rings=levels.map(([rr,h])=>Array.from({length:n},(_,i)=>{
      const a=tau*i/n,v=rr*r*(i%4===0?.86:1);
      return [x+v*Math.cos(a),.005+h*r,z+.90*v*Math.sin(a)];
    }));
    for(let j=1;j<rings.length;j++)for(let i=0;i<n;i++)quad(m,rings[j-1][i],rings[j][i],rings[j][(i+1)%n],rings[j-1][(i+1)%n],i%4<2?col:hi);
    rod(m,[x,1.14*r,z],[x+.019,1.49*r,z-.004],.012,"#838155",6);
  }
}
function bonbons(m){
  for(const [x,z,s,c] of [[-.068,.028,1,"#dc997f"],[.071,-.045,.84,"#ab91bc"]]){
    oval(m,x,.047*s,z,.050*s,.037*s,.039*s,c,9);
    for(const side of [-1,1]){
      const end=x+side*.087*s;
      m.tri([x+side*.041*s,.044*s,z],[end,.071*s,z-.017],[end,.021*s,z+.017],c,true);
    }
    rod(m,[x-.011,.078*s,z-.023],[x+.006,.080*s,z+.016],.007,"#ffdfaa",5);
  }
}

function leafLantern(m){
  mapleLeaf(m,.062,.052,.090,.85,"#ce8454","#e8a165");
  const x=-.048,z=-.018;
  lathe(m,x,z,[[.054,.005],[.062,.019],[.048,.034],[.045,.107],[.058,.115],[.045,.125]],8,
    (_,j)=>j===2?"#ffd492":j===3?"#cc9660":"#94705d",.86);
  for(const dx of [-.035,.035])rod(m,[x+dx,.027,z+.021],[x+dx,.115,z+.021],.005,"#967159",5);
  m.tube([[x-.039,.119,z],[x-.027,.154,z],[x+.010,.165,z],[x+.036,.125,z]],[.006,.006,.006,.006],"#8b715d",6);
}

export const summerAccessories=[
  {id:"flags-rail",name:"彩旗护栏",matches:["wheel","coaster","tethered-balloon"],draw:flags},
  {id:"velvet-rope",name:"金柱绒绳",matches:["carousel","teacups","wheel"],draw:queue},
  {id:"pier-buoy",name:"木桩救生圈",matches:["swan-boat","pirate-ship"],draw:buoy},
  {id:"luggage-tickets",name:"旅行箱与票根",matches:["steam-train"],draw:tickets},
  {id:"park-waypost",name:"彩色路牌",matches:["coaster","tethered-balloon","teacups"],draw:signpost},
  {id:"fair-spinners",name:"折纸风车",matches:[],draw:paperSpinners},
  {id:"fair-tickets",name:"双色游园票",matches:[],draw:ticketPair},
  {id:"fair-ribbon",name:"卷卷彩带",matches:[],draw:streamers},
  {id:"fair-boat",name:"水纹纸船",matches:[],draw:paperBoat},
  {id:"fair-balloons",name:"系绳小气球",matches:[],draw:tiedBalloons}
];
export const autumnAccessories=[
  {id:"amber-votive",name:"琥珀烛盏",matches:["pumpkin-coach","clock-tower"],draw:votive},
  {id:"fallen-star",name:"落星卷叶",matches:["moon-cat","ghost-music-box"],draw:fallenStar},
  {id:"spilled-sweets",name:"散糖布袋",matches:["ghost-cottage","candy-wagon"],draw:sweetBag},
  {id:"key-scroll",name:"咒卷与铜钥匙",matches:["spell-library","clock-tower"],draw:keyScroll},
  {id:"woodland-caps",name:"林边蘑菇",matches:["lantern-tree","ghost-cottage"],draw:mushrooms},
  {id:"fall-maples",name:"散落枫叶",matches:[],draw:leafSpill},
  {id:"fall-acorns",name:"橡果与秋叶",matches:[],draw:acorns},
  {id:"fall-gourds",name:"迷你南瓜",matches:[],draw:gourds},
  {id:"fall-bonbons",name:"双色糖果",matches:[],draw:bonbons},
  {id:"fall-votive",name:"枫叶提灯",matches:[],draw:leafLantern}
];
function snowySprig(m){
  const stem=[[-.127,.028,.039],[-.042,.047,.016],[.056,.063,-.032],[.108,.078,-.058]];
  m.tube(stem,[.009,.008,.007,.003],wood,5);
  for(const [x,y,z] of stem.slice(0,3))for(const k of [-1,1]){
    m.blade([x,y,z],[x+.028,y+.027,z+.019*k],[x+.061,y+.037,z+.044*k],.016,"#92ac91","#547666");
  }
  for(const [x,z] of [[-.077,.020],[-.030,.038],[-.054,.067]])oval(m,x,.051,z,.024,.025,.024,"#d67967",7);
}
function parcels(m){
  for(const [x,z,w,h,c] of [[-.042,-.018,.122,.090,"#83aa95"],[.071,.034,.087,.070,"#ce8276"]]){
    block(m,x,h/2,z,w,h,w*.78,c);
    block(m,x,h/2+.001,z,w*.19,h+.004,w*.78+.005,cream);
    block(m,x,h+.003,z,w+.002,.004,w*.15,gold);
  }
}
function littleSkis(m){
  for(const k of [-1,1]){
    const x=k*.037;
    const path=[[x,.017,.100],[x,.016,-.056],[x+k*.009,.027,-.105],[x+k*.013,.051,-.133]];
    path.slice(1).forEach((v,i)=>{const u=path[i];quad(m,[u[0]-.015,u[1],u[2]],[u[0]+.015,u[1],u[2]],[v[0]+.014,v[1],v[2]],[v[0]-.014,v[1],v[2]],k>0?"#9ac7be":"#d98874",true);});
    block(m,x,.030,0,.031,.021,.033,wood);
  }
}
function tinyFir(m){
  for(const [x,z,s] of [[-.047,.013,1],[.071,-.022,.7]]){
    rod(m,[x,.010,z],[x,.115*s,z],.013,wood,5);
    for(const [r,y] of [[.070,.048],[.054,.094],[.035,.133]])lathe(m,x,z,[[r*s,y*s],[r*.79*s,(y+.021)*s],[.004*s,(y+.083)*s]],9,
      (_,k)=>k===0?"#86a590":"#e9eee3",.91);
  }
}
function snowballs(m){
  for(const [x,y,z,r] of [[-.054,.045,.009,.045],[.016,.041,.036,.041],[-.009,.098,.014,.036],[.091,.025,-.028,.023]])oval(m,x,y,z,r,r,r,creamSnow,9);
  rod(m,[.048,.023,-.046],[.115,.075,-.068],.006,wood,5);
}
// Wind-shaped snow with an ice-blue lower lip and a continuous white crest.
function snowBank(m,x,z,width,depth,height){
  const ring=(radius,y,lean)=>Array.from({length:16},(_,i)=>{
    const a=tau*i/16,edge=1+.11*Math.cos(3*a+.35)+.065*Math.sin(2*a);
    return [x+width*(radius*edge*Math.cos(a)+lean),y*height,z+depth*radius*edge*Math.sin(a)];
  });
  const rings=[ring(.90,.09,0),ring(1,.24,0),ring(.85,.56,-.035),ring(.56,.84,-.12),ring(.18,.98,-.18)];
  const snow=["#c3d4e1","#dce6ef","#f3f6f7","#fffaf2"];
  for(let j=0;j<4;j++)for(let i=0;i<16;i++){
    const k=(i+1)%16;quad(m,rings[j][i],rings[j+1][i],rings[j+1][k],rings[j][k],snow[j]);
  }
  for(let i=0;i<16;i++)m.tri([x-width*.18,height,z],rings[4][(i+1)%16],rings[4][i],"#fffcf4");
}
function windDrift(m){
  snowBank(m,-.003,.008,.154,.099,.065);
  snowBank(m,.058,-.054,.079,.048,.086);
  const fork=[-.057,.086,-.026];
  m.tube([[-.025,.030,-.014],fork,[-.080,.108,-.032],[-.110,.118,-.040]],[.008,.006,.005,.002],"#846c5c",7);
  m.tube([fork,[-.051,.103,-.032],[-.055,.126,-.043]],[.005,.004,.002],"#947860",6);
  oval(m,-.080,.113,-.032,.022,.009,.012,"#fffaf2",9);
}
function snowTracks(m){
  const ring=(sx,sz,h,lean)=>Array.from({length:20},(_,i)=>{
    const a=tau*i/20,edge=1+.09*Math.cos(3*a+.4)+.045*Math.sin(5*a);
    const x=sx*edge*Math.cos(a),z=sz*edge*Math.sin(a);
    return [x+.42*z+lean,h,z-.20*x];
  });
  const lower=ring(.161,.088,.007,0),lip=ring(.170,.096,.022,0),cap=ring(.143,.084,.034,-.006);
  for(let i=0;i<20;i++){
    const k=(i+1)%20;
    quad(m,lower[i],lip[i],lip[k],lower[k],"#c9dae6");
    quad(m,lip[i],cap[i],cap[k],lip[k],"#e5eef3");
    m.tri([0,.034,0],cap[k],cap[i],"#fffaf2");
  }
  // Each pad is a shallow bowl in the snow. Space the toes so their shadows
  // remain distinct even in the small selection swatch.
  for(const [x,z,turn] of [[-.074,.024,-.30],[.066,-.016,.12]]){
    function hollow(u,v,rx,rz){
      const at=(xx,zz,y)=>[x+xx*Math.cos(turn)-zz*Math.sin(turn),y,z+xx*Math.sin(turn)+zz*Math.cos(turn)];
      const n=12,rim=[],inner=[];
      for(let i=0;i<n;i++){
        const a=i*tau/n,dx=rx*Math.cos(a),dz=rz*Math.sin(a);
        rim.push(at(u+dx,v+dz,.039));inner.push(at(u+dx*.75,v+dz*.75+.002,.0355));
      }
      for(let i=0;i<n;i++){
        const j=(i+1)%n;
        quad(m,rim[i],inner[i],inner[j],rim[j],i<n/2?"#d2e0eb":"#91acbf",true);
        m.tri(at(u,v+.001,.0355),inner[j],inner[i],"#a5bdcd");
      }
    }
    hollow(0,.018,.027,.021);
    hollow(-.029,-.005,.011,.014);
    hollow(-.007,-.023,.011,.015);
    hollow(.018,-.020,.011,.014);
  }
}
const creamSnow="#f2f3ec";
export const winterAccessories=[
  {id:"winter-sprig",name:"冬青红果",matches:["christmas-fir","alpine-chapel","ginger-lodge"],draw:snowySprig},
  {id:"winter-parcels",name:"小礼盒组",matches:["gift-sleigh","santa-workshop","snow-post"],draw:parcels},
  {id:"winter-skis",name:"一双雪板",matches:["skating-pond","alpine-chapel"],draw:littleSkis},
  {id:"winter-saplings",name:"覆雪小杉",matches:["snow-post","ginger-lodge","gift-sleigh"],draw:tinyFir},
  {id:"winter-snowballs",name:"初雪团子",matches:["skating-pond","santa-workshop","christmas-fir"],draw:snowballs},
  {id:"winter-drift",name:"风积初雪",matches:["christmas-fir","alpine-chapel","ginger-lodge","snow-post"],draw:windDrift},
  {id:"winter-tracks",name:"雪地爪印",matches:["gift-sleigh","skating-pond","santa-workshop"],draw:snowTracks}
];
const cached=new Map();
export function accessoryMesh(choice){
  if(!cached.has(choice.id)){
    const form=makeForm();choice.draw(form);cached.set(choice.id,form.faces);
  }
  return cached.get(choice.id);
}
// Back-left, side and front pockets. Keep the front-left date label clear.
const pockets=[
  [-.31,-.19],[-.32,.015],[-.27,-.30],[-.095,-.350],[.30,-.343],[.30,-.22],[.32,-.016],
  [.30,.17],[.285,.344],[.098,.350],[-.055,.347],[.12,-.34]
];
const views=[{w:1.242,d:1.802,elevation:13.1/13},{w:1.732,d:1.592,elevation:10.65/13}];
const silhouettes=new WeakMap(),strip=.045;
function project(x,y,z,yaw,elevation){
  const az=Math.hypot(1,yaw),el=Math.hypot(az,elevation);
  return [(x-yaw*z)/az,((z+yaw*x)*elevation/az-y*az)/el];
}
function outlineBands(mesh,yaw){
  if(silhouettes.has(mesh))return silhouettes.get(mesh);
  const edges=views.map(view=>{
    const bands=new Map();
    for(const [a,b,c] of mesh){
      const points=[a,b,c].map(p=>project(...p,yaw,view.elevation));
      const first=Math.floor(Math.min(...points.map(p=>p[0]))/strip);
      const last=Math.floor(Math.max(...points.map(p=>p[0]))/strip);
      const ys=points.map(p=>p[1]),top=Math.min(...ys),bottom=Math.max(...ys);
      for(let i=first;i<=last;i++){
        const band=bands.get(i);
        if(band){band.top=Math.min(band.top,top);band.bottom=Math.max(band.bottom,bottom);}
        else bands.set(i,{top,bottom});
      }
    }
    return bands;
  });
  silhouettes.set(mesh,edges);
  return edges;
}
export function accessoryCorner(width,depth,collection,date,id){
  const yaw=collection.yaw;
  const edges=outlineBands(collection.mesh(id),yaw);
  const random=seeded(seedOf(date+"/"+id+"/corner"));
  let best,highest=-Infinity;
  for(const [u,v] of shuffle(pockets,random)){
    const x=u+(random()-.5)*.044,z=v+(random()-.5)*.052;
    let clearance=Infinity;
    // Avoid the visible outline at both camera angles, so rotating the phone
    // does not change the chosen side. The margin fits even the widest pair.
    for(let k=0;k<views.length;k++){
      const view=views[k];
      const cx=x*view.w-(id==="wheel"?.02:.08),cz=(z+.045)*view.d;
      const [sx,top]=project(cx,.218,cz,yaw,view.elevation);
      const [,bottom]=project(cx,0,cz,yaw,view.elevation);
      for(let j=Math.floor((sx-.128)/strip);j<=Math.floor((sx+.128)/strip);j++){
        const band=edges[k].get(j);
        if(band)clearance=Math.min(clearance,Math.max(top-band.bottom,band.top-bottom));
      }
    }
    if(clearance>highest){highest=clearance;best=[x*width,z*depth];}
    if(clearance>=.014)break;
  }
  return best;
}

const accentBounds=new WeakMap();
function dimensions(mesh){
  if(!accentBounds.has(mesh)){
    let rx=0,rz=0,height=0;
    for(const face of mesh)for(const [x,y,z] of face.slice(0,3)){
      rx=Math.max(rx,Math.abs(x));rz=Math.max(rz,Math.abs(z));height=Math.max(height,y);
    }
    accentBounds.set(mesh,{rx,rz,height});
  }
  return accentBounds.get(mesh);
}

// Choose a free part of the ground at both supported camera inclinations. The
// camera never enters the seed, so the same arrangement survives a rotation.
function scatterSpot(collection,id,rng,size,scale,taken){
  const {yaw}=collection,edges=id?outlineBands(collection.mesh(id),yaw):null;
  const candidates=shuffle([...pockets,[-.25,.26],[-.16,.34],[.21,-.18],[-.23,-.10],[.18,.27],[-.20,.17],[.22,.12],[.045,.20]],rng);
  const rx=size.rx*scale,rz=size.rz*scale,height=size.height*scale;
  let best,highest=-Infinity;
  for(const [u,v] of candidates){
    const limitX=.48-rx/views[0].w,limitZ=.48-rz/views[1].d;
    const x=Math.max(-limitX,Math.min(limitX,u+(rng()-.5)*.12));
    const z=Math.max(-limitZ,Math.min(limitZ,v+(rng()-.5)*.12));
    let clearance=Infinity;
    for(let k=0;k<views.length;k++){
      const {w,d,elevation}=views[k];
      const cx=x*w-(id==="wheel"?.02:.08),cz=(z+.045)*d;
      const [sx,top]=project(cx,height,cz,yaw,elevation);
      const [,bottom]=project(cx,0,cz,yaw,elevation);
      const halfWidth=(rx+Math.abs(yaw)*rz)/Math.hypot(1,yaw),padY=(rz+Math.abs(yaw)*rx)*.65;
      for(let j=Math.floor((sx-halfWidth)/strip);j<=Math.floor((sx+halfWidth)/strip);j++){
        const band=edges?.[k].get(j);
        if(band)clearance=Math.min(clearance,Math.max(top-padY-band.bottom,band.top-bottom-padY));
      }
      for(const prev of taken){
        const gapX=Math.abs(x-prev.u)*w-rx-prev.rx,gapZ=Math.abs(z-prev.v)*d-rz-prev.rz;
        clearance=Math.min(clearance,Math.max(gapX,gapZ));
      }
    }
    if(clearance>highest){best={u:x,v:z,rx,rz};highest=clearance;}
    if(clearance>.005)break;
  }
  return {spot:best,clearance:highest};
}
export function scatterAccents(collection,day,id,width,depth,companion){
  // Summer and autumn use only their one large-scene companion. Winter also
  // scatters the approved low accents over each written day's snow.
  if(collection.name!=="winter")return [];
  const rng=seeded(seedOf(day.date+"/"+id+"/scenery"));
  const bag=shuffle(winterAccents,rng);
  if(id==="bell-deer"){
    const i=bag.findIndex(a=>a.id==="snow-prints");
    if(i>0)bag.unshift(...bag.splice(i,1));
  }
  const taken=[],parts=[];
  if(companion){
    const {rx,rz}=dimensions(companion.mesh);
    taken.push({u:companion.x/width,v:companion.z/depth,rx,rz});
  }
  const type=tier(day.memoryCount);
  const chance=type==="flowers"?.22:type==="wood"?.68:.50;
  const count=1+Number(rng()<chance+.17);
  for(let i=0;i<count;i++){
    const variants=accentViews(bag[i]),accent=variants[Math.floor(rng()*variants.length)],mesh=accessoryMesh(accent);
    const scale=i===0?1.06+rng()*.25:.72+rng()*.24;
    const {spot,clearance}=scatterSpot(collection,id,rng,dimensions(mesh),scale,taken);
    if(i>0&&clearance<-.015)continue;
    taken.push(spot);
    parts.push({id:accent.id,mesh,x:spot.u*width,z:spot.v*depth,scale,y:.017,accent:true});
  }
  return parts;
}

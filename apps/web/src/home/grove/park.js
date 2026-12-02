import {quad,rod,block,lathe,disc,oval} from "./miniatures.js";
// Daylight miniatures of the striped fairground in the user's reference.
// Dimensions are in plot units; y is height. All geometry is cached by design.
import {seedOf} from "./calendar.js";
import {makeForm} from "./woodland.js";
const TWO_PI=2*Math.PI;
const ivory="#fff5dc",gold="#deb781",rose="#ed9784",berry="#bf8875",aqua="#81c9bd",mint="#accd89",violet="#91b6d1";
const nearWhite="#fff9ea",wood="#ba9d7c",metal="#96a89d";
export const summerMonth=period=>/^\d{4}-0[678]$/.test(period);
const originalParkCatalog={
  flowers:[
    ["duck-pool","小鸭水池"],["sunflowers","向日葵圃"],["parasol","彩伞小憩"],["topiary","圆树花园"],
    ["balloon-bunch","彩球花束"],["pinwheel-bed","纸风车花圃"],["star-bench","星灯长椅"],["fountain","双层小喷泉"]
  ],
  wood:[["popcorn-cart","爆米花推车"],["lemon-stall","鲜柠汽水屋"],["icecream-stand","甜筒冰屋"],["bear-prizes","小熊领奖台"]],
  trees:[["wheel","摩天轮"],["carousel","旋转木马"],["teacups","转转茶杯"],["tethered-balloon","系留热气球"],["steam-train","游园小火车"]]
};
export const parkCatalog={
  flowers:originalParkCatalog.flowers,
  wood:[...originalParkCatalog.wood,["candy-floss","棉花糖摊"],["pearl-shell","贝壳珍珠铺"],["photo-kiosk","即影照相亭"]],
  trees:[...originalParkCatalog.trees,["pirate-ship","海盗船"],["swan-boat","天鹅游船"],["coaster","迷你过山车"]]
};
// A larger shuffle would also change old dates with no manual selection.
// Offer all pieces in the picker, and expand the automatic draw next summer.
export const parkRotation=month=>month<"2027-06"?originalParkCatalog:parkCatalog;
// Existing per-date choices keep the corresponding place in the new collection.
export const retiredParkAssets=new Map([
  ["sweet-stall","popcorn-cart"],["little-tent","icecream-stand"],["ring-stall","bear-prizes"],
  ["swings","tethered-balloon"],["big-top","steam-train"]
]);
const around=(x,y,z,r,a)=>[x+r*Math.cos(a),y,z+r*Math.sin(a)];
function canopy(m,x,z,r,y,h,tones,n=12){
  lathe(m,x,z,[[.96*r,y],[r,y+.025],[r*.66,y+h*.40],[r*.29,y+h*.70],[r*.07,y+h]],n,
    (i,k)=>k===0?tones[i%tones.length]:tones[i%tones.length],1,Math.PI/n);
  for(let i=0;i<n;i++){
    const a=(i+.5)*TWO_PI/n,b=(i+1.5)*TWO_PI/n,mid=(a+b)/2;
    m.tri(around(x,y+.012,z,.96*r,a),around(x,y+.012,z,.96*r,b),around(x,y-.045,z,.97*r,mid),tones[i%tones.length],true);
  }
  oval(m,x,y+h+.02,z,.028,.029,.028,gold,8);
}
function hedges(m,x,z,s=1){
  for(const [dx,dz,sz] of [[-.19,.04,.67],[.03,-.055,1],[.22,.025,.72]]){
    const cx=x+dx*s,cz=z+dz*s;
    rod(m,[cx,.018,cz],[cx,.22*s*sz,cz],.022*s,wood);
    oval(m,cx,.22*s*sz,cz,.14*s*sz,.16*s*sz,.13*s*sz,"#7bbe90",8);
    oval(m,cx-.022*s,.29*s*sz,cz,.101*s*sz,.103*s*sz,.094*s*sz,"#bedb94",8);
  }
}
function pool(m){
  const shore=[],shallows=[],lake=[];
  for(let i=0;i<28;i++){
    const a=i*TWO_PI/28;
    const r=1+.052*Math.cos(3*a+.25)-.04*Math.sin(2*a);
    const x=.46*r*Math.cos(a),z=.33*r*Math.sin(a);
    shore.push([x,.034,z]);
    shallows.push([x*.945,.040,z*.94]);
    lake.push([x*.84+.016,.041,z*.80-.012]);
  }
  for(let i=0;i<shore.length;i++){
    const j=(i+1)%shore.length,a=shore[i],b=shore[j];
    quad(m,[a[0],.005,a[2]],a,b,[b[0],.005,b[2]],"#cdc0a0");
    quad(m,a,shallows[i],shallows[j],b,"#e7dec1");
    quad(m,shallows[i],lake[i],lake[j],shallows[j],"#bce4cf");
    m.tri([.018,.041,-.013],lake[j],lake[i],"#87d2c5");
  }
  function ripple(x,z,r){
    const arc=Array.from({length:9},(_,i)=>{
      const a=.48+i*.31;
      return [x+r*Math.cos(a),.046,z+r*.52*Math.sin(a)];
    });
    m.tube(arc,[.002,.005,.006,.008,.008,.007,.006,.004,.002],"#e5f6e8",5);
  }
  for(const [x,z,s,coat,wing] of [
    [-.15,.070,1.14,"#fff2c5","#efd398"],
    [.156,-.075,.81,"#ffdb78","#f2c16a"]
  ]){
    const y=.046;
    oval(m,x,y+.066*s,z,.127*s,.068*s,.082*s,coat,12);
    oval(m,x+.071*s,y+.157*s,z,.063*s,.065*s,.057*s,coat);
    oval(m,x-.027*s,y+.076*s,z+.054*s,.071*s,.036*s,.033*s,wing);
    oval(m,x+.127*s,y+.144*s,z+.009*s,.042*s,.018*s,.032*s,"#e99a62",8);
    oval(m,x+.091*s,y+.177*s,z+.048*s,.011*s,.012*s,.008*s,"#5d6252",7);
    ripple(x-.019*s,z+.035*s,.162*s);
  }
  for(const [x,z,h,lean] of [[-.30,-.112,.130,-.052],[-.255,-.148,.192,-.021],[-.209,-.155,.135,.033]]){
    m.blade([x,.043,z],[x+lean*.25,h*.86,z],[x+lean,h+.025,z-.012],.016,"#aacb8c","#81af85");
  }
}
function flowerbed(m){
  block(m,0,.026,0,.80,.052,.45,"#c89785");block(m,0,.064,0,.77,.028,.42,"#aec485");
  for(let i=0;i<7;i++){
    const x=-.32+(i%4)*.19+(i>3?.055:0),z=i<4?-.10:.09,h=.21+.074*(i%3);
    rod(m,[x,.075,z],[x+.018,h,z],.012,"#7ca060",5);
    m.blade([x,.12,z],[x-.055,.19,z+.026],[x-.09,.19,z+.04],.023,"#abc07b","#88ab6f");
    const xx=x+.018;
    for(let j=0;j<8;j++){
      const a=j*TWO_PI/8,dx=Math.cos(a),dy=Math.sin(a);
      const root=[xx+.023*dx,h+.023*dy,z+.012],tip=[xx+.071*dx,h+.071*dy,z+.008];
      const left=[xx+.047*dx-.019*dy,h+.047*dy+.019*dx,z+.014],right=[xx+.047*dx+.019*dy,h+.047*dy-.019*dx,z+.014];
      quad(m,root,left,tip,right,j%2?"#ffda6c":"#f4c353",true);
    }
    oval(m,xx,h,z+.027,.036,.036,.017,"#b47c51",8);
  }
}
function parasol(m){
  disc(m,0,0,0,.23,.036,"#ebc8a7");rod(m,[0,.02,0],[0,.52,0],.022,ivory);
  canopy(m,0,0,.343,.46,.23,[aqua,ivory,"#f1ba7a",ivory],12);
  for(const x of [-.27,.24]){block(m,x,.10,.18,.19,.036,.16,"#dea989");for(const k of [-1,1])rod(m,[x+k*.055,.015,.18],[x+k*.055,.095,.18],.014,metal);}
  disc(m,-.014,.19,.17,.125,.024,"#f5ddac");rod(m,[-.014,.035,.17],[-.014,.19,.17],.017,wood);
}
function topiary(m){
  lathe(m,0,0,[[.36,.002],[.40,.03],[.40,.075],[.36,.079]],14,"#e1b09e",.68);
  disc(m,0,.077,0,.355,.010,"#c1d495",16,.67);hedges(m,0,-.01,1.12);
  for(const [x,z] of [[-.22,.13],[.06,.14],[.24,.094]])oval(m,x,.105,z,.035,.032,.035,"#ebaeae",7);
}
function balloonBunch(m){
  const tie=[.008,.16,.05];
  lathe(m,0,.05,[[.10,.012],[.145,.043],[.115,.122],[.048,.150]],12,"#e9b99e",.82);
  for(const [x,y,z,r,color] of [
    [-.190,.53,-.015,.137,"#f5a288"],[.164,.617,-.070,.141,"#87d1bf"],
    [-.020,.770,-.105,.153,"#f8d17c"],[.030,.505,.14,.135,"#ed9fba"]
  ]){
    const knot=y-r*1.30;
    const stem=[tie,[x*.43-.022,(knot+.16)/2,z*.44+.022],[x,knot,z]];
    m.tube(stem,[.008,.008,.007],"#ba9586",5);
    lathe(m,x,z,[[.026,knot-.012],[.011,knot+.019],[r*.51,y-r*.78],
      [r*.91,y-r*.36],[r,y+.019],[r*.82,y+r*.72],[r*.46,y+r*1.02],[.014,y+r*1.13]],12,color,.91);
    oval(m,x-r*.45,y+r*.49,z+r*.68,r*.125,r*.20,r*.052,ivory,7);
  }
  for(const side of [-1,1]){
    m.blade(tie,[side*.13,.211,.074],[side*.098,.166,.093],.033,"#eaabae","#ce7f8f");
    m.blade(tie,[side*.046,.116,.093],[side*.087,.088,.101],.023,"#eaabae","#ce7f8f");
  }
}
function pinwheelBed(m){
  lathe(m,0,0,[[.282,.005],[.327,.034],[.323,.093],[.287,.110]],14,
    (_,band)=>band===2?"#d2dba7":"#daaf92",.62);
  for(const [x,y,z,r,turn] of [[-.133,.499,.033,.194,.20],[.165,.359,-.070,.134,.82]]){
    rod(m,[x-.046,.094,z],[x,y,z],.013,wood,6);
    for(let i=0;i<4;i++){
      const a=turn+i*Math.PI/2;
      const point=(u,v,depth)=>[x+r*(u*Math.cos(a)-v*Math.sin(a)),y+r*(u*Math.sin(a)+v*Math.cos(a)),z+depth];
      const center=point(0,0,.024),fold=point(.47,.23,.074),outer=point(1,.39,0),ear=point(.67,-.39,.012);
      const face=["#f49a85","#f8cc67","#77c5c7","#caa1d0"][i];
      m.tri(center,fold,outer,face,true);
      m.tri(center,ear,fold,face,true);
      m.tri(fold,ear,outer,"#f8e1b7",true);
    }
    oval(m,x,y,z+.063,.035,.035,.026,"#dea963",8);
  }
  for(const [x,z] of [[-.20,.044],[-.023,.109],[.143,.082]]){
    m.blade([x,.083,z],[x-.026,.143,z],[x-.065,.153,z+.020],.022,"#b5cc95","#8baf83");
    oval(m,x,.129,z,.032,.029,.032,"#f2b5a6",7);
  }
}
function starBench(m){
  const frame="#ad8876",slat="#9dd3bd";
  for(const x of [-.273,.136]){
    for(const z of [-.088,.099])rod(m,[x,.018,z],[x,.184,z],.021,frame,6);
    rod(m,[x,.17,-.096],[x,.378,-.134],.017,frame,6);
  }
  for(const z of [-.071,.012,.095])block(m,-.064,.183,z,.561,.033,.070,slat);
  block(m,-.064,.278,-.117,.566,.058,.038,slat);
  block(m,-.064,.357,-.135,.566,.061,.038,"#79bdae");
  // A straw hat resting on one end of the seat.
  disc(m,-.230,.201,.043,.091,.009,"#eecd8b",12,.84);
  lathe(m,-.230,.043,[[.057,.211],[.054,.238],[.045,.254],[.022,.259]],12,
    (_,band)=>band===0?"#da978b":"#f4d295",.87);
  const x=.286,z=-.066;
  lathe(m,x,z,[[.076,.008],[.079,.031],[.046,.078],[.028,.111]],10,gold);
  rod(m,[x,.105,z],[x,.582,z],.019,"#c09a77",7);
  const lamp=[x,.690,z],rim=Array.from({length:10},(_,i)=>{
    const a=Math.PI*.5+i*Math.PI/5,r=i%2?.070:.144;
    return [lamp[0]+r*Math.cos(a),lamp[1]+r*Math.sin(a),z];
  });
  for(let i=0;i<rim.length;i++){
    const next=rim[(i+1)%rim.length];
    m.tri([x,lamp[1],z+.046],rim[i],next,i%2?"#ffe7ac":"#ffd070",true);
    m.tri([x,lamp[1],z-.040],next,rim[i],"#edbf7a",true);
  }
}
function fountain(m){
  const stone="#f0d2ac",trim="#e7ba96",water="#8adadd";
  lathe(m,0,0,[[.342,.009],[.38,.030],[.406,.090],[.399,.117],[.351,.116]],22,
    (_,band)=>band===2?stone:trim,.84);
  disc(m,0,.102,0,.351,.010,water,22,.84);
  for(const [x,z,r] of [[-.168,.149,.071],[-.248,.090,.044]]){
    disc(m,x,.116,z,r,.005,"#95bfa5",10,.72);
  }
  for(let i=0;i<5;i++){
    const a=TWO_PI*i/5;
    oval(m,-.168+.027*Math.cos(a),.142,.149+.023*Math.sin(a),.025,.020,.020,"#f7b4c7",6);
  }
  oval(m,-.168,.151,.149,.018,.018,.018,"#f7d794",6);
  lathe(m,0,0,[[.134,.111],[.103,.153],[.057,.230],[.071,.296],[.116,.317]],12,stone);
  lathe(m,0,0,[[.072,.293],[.140,.311],[.193,.352],[.200,.379],[.170,.385]],18,stone);
  disc(m,0,.377,0,.168,.008,"#83d3d3",18);
  m.tube([[0,.383,0],[.009,.455,0],[.021,.529,-.01],[.026,.575,-.013]],[.041,.029,.023,.006],water,8);
  oval(m,.030,.611,-.013,.022,.034,.022,"#cde9e1",8);
  for(let i=0;i<5;i++){
    const a=TWO_PI*i/5+.26;
    const arc=[[.161,.382],[.206,.405],[.236,.370],[.263,.290],[.289,.187],[.305,.118]]
      .map(([r,y])=>around(0,y,0,r,a));
    m.tube(arc,[.014,.014,.013,.012,.011,.009],i%2?"#a9dae0":"#c2e6e2",6);
    const [x,,z]=arc.at(-1);
    oval(m,x,.118,z,.041,.011,.029,"#d9eee6",7);
  }
}
// Each concession has its own silhouette: a corn popper, a lemon, a soft-serve
// cone and an open prize counter. The merchandise is readable from above.
function popcornCart(m){
  const coral="#e98879",cream="#ffeecc",corn="#f7ca81";
  block(m,.018,.263,0,.50,.243,.297,coral);
  for(let i=0;i<5;i++)block(m,-.18+i*.093,.258,.150,.045,.209,.012,cream);
  for(const side of [-1,1]){
    const z=side*.171;
    rod(m,[.123,.166,z],[.123,.166,z+side*.029],.139,"#c67c7a",14);
    rod(m,[.123,.166,z+side*.031],[.123,.166,z+side*.039],.110,"#f8dcad",14);
    for(let j=0;j<4;j++){
      const dx=.093*Math.cos(j*Math.PI/4),dy=.093*Math.sin(j*Math.PI/4);
      rod(m,[.123-dx,.166-dy,z+side*.042],[.123+dx,.166+dy,z+side*.042],.009,coral,5);
    }
    rod(m,[.123,.166,z+side*.041],[.123,.166,z+side*.054],.028,gold,8);
  }
  rod(m,[-.186,.055,0],[-.186,.164,0],.026,wood);
  block(m,0,.391,0,.534,.041,.335,cream);
  for(const x of [-.205,.205])for(const z of [-.108,.108])rod(m,[x,.408,z],[x,.615,z],.015,gold,6);
  block(m,0,.63,-.012,.491,.046,.325,"#d48e80");
  for(const [x,y,z,s] of [[-.145,.665,.02,1],[-.055,.732,-.024,1.08],[.065,.697,.0,1.04],[.15,.675,.025,.80],[-.034,.679,.064,.72],[-.036,.793,-.026,.53]]){
    oval(m,x,y,z,.085*s,.077*s,.085*s,corn,8);
    oval(m,x-.023*s,y+.019*s,z+.013*s,.064*s,.068*s,.068*s,cream,8);
  }
  for(const side of [-1,1]){
    const z=side*.14;
    rod(m,[-.22,.314,z],[-.377,.389,z],.015,gold,6);
  }
  rod(m,[-.377,.389,-.14],[-.377,.389,.14],.020,wood,6);
}
function lemonade(m){
  const peel="#f5ce63",leaf="#7eb389";
  lathe(m,0,0,[[.26,.022],[.291,.075],[.30,.157]],16,"#d3ad82",.79);
  oval(m,0,.360,-.020,.336,.283,.225,peel,16);
  oval(m,.293,.352,-.018,.079,.067,.088,peel);
  oval(m,-.284,.351,-.019,.083,.079,.092,peel);
  // The serving hatch follows the near face of the fruit.
  block(m,-.017,.338,.185,.34,.154,.022,"#9e8d70");
  block(m,-.017,.418,.190,.376,.027,.039,"#fff1b5");
  for(const x of [-.190,.155])block(m,x,.338,.188,.018,.147,.028,"#f7e09b");
  block(m,-.017,.262,.211,.401,.029,.100,"#fae8ae");
  for(const [x,h] of [[-.098,.060],[.045,.075]]){
    lathe(m,x,.221,[[.025,.277],[.032,.277+h]],8,"#edbb70");
    rod(m,[x,.277+h,.221],[x+.013,.305+h,.218],.005,"#af7b6b",4);
  }
  rod(m,[.059,.599,-.041],[.093,.714,-.059],.018,"#a28561");
  m.blade([.075,.662,-.052],[-.003,.739,.017],[-.170,.739,.067],.079,"#adcb8c",leaf);
  m.blade([.093,.697,-.06],[.171,.771,-.043],[.231,.764,-.039],.049,"#c4d68e",leaf);
}
function icecreamStand(m){
  const cone="#dfa478",biscuit="#f8d195",scoop="#ffaba5";
  lathe(m,0,0,[[.194,.014],[.204,.062],[.233,.352],[.244,.395]],16,cone,.87);
  for(let i=0;i<12;i++){
    for(const dir of [-1,1]){
      const a=i*TWO_PI/12;
      const line=[[.205,.070,0],[.219,.206,.22],[.234,.342,.45]].map(([r,y,t])=>[r*Math.cos(a+t*dir),y,.87*r*Math.sin(a+t*dir)]);
      m.tube(line,[.006,.007,.006],biscuit,4);
    }
  }
  block(m,0,.218,.192,.222,.12,.018,"#9c827c");
  block(m,0,.157,.206,.271,.022,.087,"#fadfb3");
  lathe(m,0,0,[[.234,.354],[.265,.386],[.262,.409]],16,biscuit,.89);
  const swirl=[],radii=[];
  for(let i=0;i<=51;i++){
    const t=i/51,a=t*TWO_PI*2.45+.52,r=.164*(1-t)**.76;
    swirl.push([r*Math.cos(a)-.042*t**5,.447+.302*t+.066*t**4,r*.91*Math.sin(a)]);
    radii.push(.123*(1-t)**.61+.004);
  }
  m.tube(swirl,radii,scoop,9);
  const wafer=[[.126,.53,-.075],[.229,.813,-.073]];
  rod(m,...wafer,.032,biscuit,8);
  for(let i=1;i<=3;i++){
    const t=i*.21;
    rod(m,[.126+.103*t,.53+.283*t,-.073],[.126+.103*(t+.06),.53+.283*(t+.06),-.073],.033,"#c59073",8);
  }
}
function bearPrizeCounter(m){
  const fur="#d29a74",honey="#f0c597",teal="#78c3b2";
  block(m,0,.056,0,.584,.092,.304,"#ddb793");
  block(m,0,.185,.01,.518,.177,.260,teal);
  block(m,0,.282,.012,.585,.038,.321,"#ffe5b8");
  for(const x of [-.203,-.105,0,.105,.203])oval(m,x,.206,.146,.020,.020,.010,honey,7);
  oval(m,0,.406,-.041,.130,.142,.088,fur);
  for(const x of [-.16,.157])oval(m,x,.418,-.020,.069,.071,.059,fur);
  oval(m,0,.591,-.036,.187,.152,.128,fur,14);
  for(const x of [-.145,.145]){
    oval(m,x,.695,-.033,.072,.069,.059,fur);
    oval(m,x,.702,.008,.040,.039,.023,honey);
  }
  oval(m,0,.557,.078,.091,.064,.049,honey);
  oval(m,0,.573,.125,.027,.019,.017,"#765954",8);
  for(const x of [-.069,.069])oval(m,x,.62,.070,.016,.018,.011,"#675454",8);
  for(const x of [-.039,.039])oval(m,x,.447,.052,.047,.034,.020,"#ce7e7c",8);
  for(const [x,c] of [[-.213,"#eca79d"],[.213,"#edd394"]]){
    oval(m,x,.331,.077,.038,.041,.034,c,8);
    disc(m,x,.304,.077,.046,.014,honey,8);
  }
  for(const [x,z,size,wrap] of [[.316,.10,.131,"#e1a8ae"],[.322,-.032,.095,"#edce90"]]){
    block(m,x,size/2,z,size,size,size,wrap);
    block(m,x,size/2+.002,z,size*.24,size+.004,size+.004,ivory);
    block(m,x,size+.003,z,size+.002,.007,size*.19,ivory);
  }
}
function candyFloss(m){
  block(m,0,.207,0,.47,.257,.279,"#92d2c0");
  block(m,0,.345,0,.526,.030,.316,ivory);
  for(const x of [-.159,-.082,0,.082,.159])block(m,x,.225,.142,.037,.109,.008,"#c9ecd8");
  for(const x of [-.16,.16]){
    rod(m,[x,.105,.125],[x,.105,.168],.088,rose,12);
    rod(m,[x,.105,.167],[x,.105,.177],.043,ivory,10);
    rod(m,[x,.105,-.12],[x,.105,-.148],.080,wood,10);
  }
  // The open spun-sugar bowl and the two paper sticks read as separate silhouettes.
  lathe(m,-.050,.016,[[.084,.359],[.132,.381],[.166,.443],[.168,.456],[.139,.457],[.096,.412]],16,
    (_,band)=>band===3?nearWhite:band>3?"#a4c0bd":"#bbd7d1",.86);
  oval(m,-.046,.421,.027,.060,.025,.051,"#f9c1bb",8);
  for(const [x,z,y,lean,s,tint,light] of [
    [-.09,-.047,.703,-.08,1,"#f3a4b1","#ffd0ca"],
    [.15,-.054,.567,.078,.78,"#a8daca","#cdf0d9"]
  ]){
    rod(m,[x-lean,.345,z],[x,y-.042*s,z],.011,ivory,6);
    lathe(m,x,z,[[.025*s,y-.154*s],[.110*s,y-.119*s],[.143*s,y-.030*s],
      [.139*s,y+.070*s],[.096*s,y+.133*s],[.034*s,y+.166*s]],12,tint,.87);
    for(const [dx,dy,dz,r] of [[-.083,-.028,.021,.081],[.073,-.034,.019,.081],[-.060,.047,.049,.084],
      [.060,.069,.034,.087],[-.014,.114,.016,.078]]){
      oval(m,x+dx*s,y+dy*s,z+dz*s,r*s,r*s,r*s*.86,light,10);
    }
  }
}

function pearlShell(m){
  const peach="#f1a99c",blush="#ffcbb3",lilac="#c4b4d6";
  lathe(m,0,0,[[.225,.012],[.256,.050],[.232,.162],[.272,.205]],16,aqua,.70);
  const hinge=[0,.205,-.074];
  const rays=Array.from({length:25},(_,i)=>{
    const a=(i/24-.5)*2.72;
    const scallop=i%2?.97:1.02;
    return [Math.sin(a)*.364*scallop,.254+Math.cos(a)*.470*scallop,-.077-Math.cos(a)*.100+(i%2)*.031];
  });
  for(let i=0;i<rays.length-1;i++){
    m.tri(hinge,rays[i],rays[i+1],[peach,blush,blush,peach][i%4],true);
    if(i%4===2)rod(m,hinge,rays[i],.008,"#ffe1c1",5);
  }
  m.tube(rays,rays.map(()=>.009),blush,5);
  lathe(m,0,.04,[[.102,.161],[.254,.184],[.317,.235],[.309,.258],[.275,.250],[.172,.216]],20,
    (_,band)=>band<2?peach:band===2?blush:lilac,.75);
  oval(m,.006,.294,.071,.088,.084,.080,"#fff1d8",12);
  oval(m,-.018,.333,.113,.028,.022,.018,nearWhite,8);
  for(let i=0;i<7;i++){
    const a=.03+i*.43;
    oval(m,.19*Math.cos(a),.250,.061+.112*Math.sin(a),.021,.023,.020,ivory,7);
  }
}

function photoKiosk(m){
  const enamel="#83c6ba",cream="#fff1cd",ink="#526d76";
  block(m,0,.060,0,.636,.096,.338,wood);
  block(m,0,.179,-.015,.563,.153,.296,enamel);
  block(m,0,.366,-.037,.647,.235,.286,cream);
  block(m,0,.486,-.038,.609,.032,.271,enamel);
  block(m,-.207,.542,-.042,.156,.089,.131,"#f3c779");
  block(m,-.207,.548,.029,.115,.047,.015,nearWhite);
  disc(m,.145,.501,-.025,.041,.017,rose,9);
  m.tube([[.316,.424,-.085],[.376,.402,-.086],[.398,.327,-.050],[.395,.212,.015],[.354,.168,.052],[.316,.202,.038]],
    [.009,.012,.012,.012,.012,.009],wood,6);
  block(m,.173,.422,.109,.093,.050,.016,ink);
  for(const [i,color] of [rose,gold,aqua].entries())block(m,.179+i*.025,.320,.110,.025,.104,.017,color);
  rod(m,[-.07,.372,.088],[-.07,.372,.175],.127,ink,16);
  rod(m,[-.07,.372,.172],[-.07,.372,.191],.107,gold,16);
  rod(m,[-.07,.372,.191],[-.07,.372,.205],.091,"#507d86",14);
  oval(m,-.094,.404,.207,.026,.018,.008,"#d6eee3",8);
  block(m,.012,.179,.136,.343,.035,.020,ink);
  // A little landscape print emerging from the slot, with its broad white border.
  const print=(u,v,lift=0)=>[u,.18-.072*v+lift,.148+.197*v];
  quad(m,print(-.116,0),print(.116,0),print(.116,1),print(-.116,1),nearWhite,true);
  quad(m,print(-.097,.08,.004),print(.097,.08,.004),print(.097,.74,.004),print(-.097,.74,.004),aqua,true);
  m.tri(print(-.096,.73,.006),print(-.012,.24,.006),print(.075,.73,.006),mint,true);
}

function teacups(m){
  disc(m,0,0,0,.475,.052,"#dbb2ae",24,.91);disc(m,0,.052,0,.445,.016,"#afdad5",24,.91);
  for(let i=0;i<3;i++){
    const a=i*TWO_PI/3+.44,x=.245*Math.cos(a),z=.245*Math.sin(a);
    disc(m,x,.075,z,.154,.019,"#e9cfc2",14);
    const c=[rose,violet,"#7fbdc7"][i];
    lathe(m,x,z,[[.064,.098],[.12,.124],[.141,.233],[.147,.251],[.123,.254],[.112,.226],[.068,.144]],14,
      (_,j)=>j===3?nearWhite:j>=4?"#e2c7c4":j===1?c:"#e9b4bb");
    const pts=[];for(let j=0;j<=8;j++){const t=(j/8-.5)*Math.PI;pts.push([x+Math.cos(a)*(.12+.069*Math.cos(t)),.195+.049*Math.sin(t),z+Math.sin(a)*(.12+.069*Math.cos(t))]);}
    m.tube(pts,pts.map(()=>.013),c,6);
    for(let j=0;j<4;j++){const t=j*Math.PI/2+.15;oval(m,x+.136*Math.cos(t),.201,z+.136*Math.sin(t),.015,.017,.015,ivory,6);}
  }
  oval(m,0,.18,0,.094,.081,.094,"#f0d49d",10);oval(m,0,.249,0,.043,.022,.043,gold,8);
}
function ferris(m){
  const cy=.869,r=.574;
  // Rotate the wheel plane a little about y so the double rim and upright cabins read in perspective.
  const theta=-.28;
  const p=(u,y,d)=>[u*Math.cos(theta)+d*Math.sin(theta),y,-u*Math.sin(theta)+d*Math.cos(theta)];
  const tracked=(rr,y,z,colour,n=36)=>{const ps=Array.from({length:n+1},(_,i)=>p(rr*Math.cos(i*TWO_PI/n),y+rr*Math.sin(i*TWO_PI/n),z));m.tube(ps,ps.map(()=>.020),colour,6);};
  block(m,0,.032,0,.91,.064,.46,"#e2ccb0");
  for(const d of [-.16,.16]){
    for(const sign of [-1,1])rod(m,p(sign*.365,.055,d),p(0,cy,d*.61),.030,"#83aa9d",7);
    rod(m,p(-.36,.085,d),p(.36,.085,d),.021,"#b7cab0",6);
  }
  tracked(r,cy,-.062,"#e8c59e");tracked(r,cy,.062,"#cb917b");
  for(let j=0;j<10;j++){
    const a=j*TWO_PI/10+.16,u=r*Math.cos(a),y=cy+r*Math.sin(a);
    rod(m,p(0,cy,.040),p(u,y,.060),.0105,"#d8c2a7",5);
    rod(m,p(u,y,-.075),p(u,y,.14),.013,gold,5);
    const [x,,z]=p(u,y,.133);
    for(const dx of [-.049,.049])rod(m,[x+dx,y-.125,z+.012],[x+dx,y-.022,z],.008,berry,4);
    const c=[aqua,rose,gold,violet,mint][j%5];
    lathe(m,x,z,[[.054,y-.177],[.078,y-.143],[.076,y-.096],[.065,y-.090]],8,(_,k)=>k===2?ivory:c,.78);
    lathe(m,x,z,[[.081,y-.030],[.067,y-.011],[.016,y+.006]],8,c,.78);
  }
  for(const u of [-.07,0,.07]){const [sx,,sz]=p(u,0,.22);block(m,sx,.070,sz,.047,.013,.045,ivory);}
  rod(m,p(0,cy,-.18),p(0,cy,.18),.061,gold,10);
  const [hx,,hz]=p(0,cy,.185);oval(m,hx,cy,hz,.043,.044,.027,rose,8);
}
// Shape a carved part along its side profile. Each station is x, y, thickness
// in the profile plane and half-width towards the viewer.
function carving(m, stations, z, color, sides=10){
  const rings=stations.map(([x,y,r,w],i)=>{
    const before=stations[Math.max(0,i-1)],after=stations[Math.min(stations.length-1,i+1)];
    const dx=after[0]-before[0],dy=after[1]-before[1],len=Math.hypot(dx,dy);
    return Array.from({length:sides},(_,k)=>{
      const angle=TWO_PI*k/sides,bend=r*Math.cos(angle)/len;
      return [x-dy*bend,y+dx*bend,z+w*Math.sin(angle)];
    });
  });
  for(let k=0;k<sides;k++){
    const j=(k+1)%sides;
    m.tri([...stations[0].slice(0,2),z],rings[0][j],rings[0][k],color);
    for(let i=1;i<rings.length;i++)quad(m,rings[i-1][k],rings[i-1][j],rings[i][j],rings[i][k],color);
    m.tri([...stations.at(-1).slice(0,2),z],rings.at(-1)[k],rings.at(-1)[j],color);
  }
}
function carouselHorse(m){
  const coat="#ffe3b9",mane="#cd818a",hoof="#af6f5c",saddle="#51a99f";
  lathe(m,0,0,[[.29,.005],[.321,.022],[.321,.050],[.301,.068],[.271,.077]],20,
    (_,band)=>band===1?"#d49584":band===2?gold:"#f8e1b0",.68);
  rod(m,[.055,.075,-.025],[.055,1.105,-.025],.027,"#daa55f",9);
  const twist=Array.from({length:28},(_,i)=>{
    const a=i*.80;
    return [.055+.027*Math.cos(a),.099+i*.036,-.025+.027*Math.sin(a)];
  });
  m.tube(twist,twist.map(()=>.0075),"#ffedb1",5);
  oval(m,.055,1.126,-.025,.045,.054,.045,"#efc97c");
  // Legs are paired in different phases of the gallop. The near foreleg
  // folds at the knee, leaving visible daylight between the leg and belly.
  function leg(points,z,far){
    carving(m,points,z,far?"#e4bc86":coat,8);
    const [x,y]=points.at(-1);
    carving(m,[[x+.018,y+.015,.030,.027],[x,y,.034,.028],[x-.024,y-.011,.018,.024]],z,hoof,8);
  }
  leg([[.19,.49,.077,.060],[.27,.38,.054,.042],[.31,.31,.035,.031],[.37,.205,.025,.027]],-.085,true);
  leg([[-.19,.53,.065,.060],[-.23,.41,.047,.039],[-.24,.32,.032,.029],[-.32,.22,.025,.027]],-.083,true);
  carving(m,[[.335,.53,.022,.044],[.27,.56,.134,.125],[.16,.55,.166,.150],[.02,.54,.14,.138],[-.12,.55,.147,.133],[-.219,.59,.121,.110],[-.247,.64,.076,.083]],0,coat,12);
  leg([[.197,.504,.076,.060],[.13,.39,.059,.049],[.145,.335,.040,.035],[.255,.292,.026,.027]],.082,false);
  leg([[-.169,.545,.069,.061],[-.26,.48,.059,.045],[-.351,.455,.044,.037],[-.355,.397,.033,.031],[-.322,.327,.025,.027]],.083,false);
  carving(m,[[-.165,.566,.103,.105],[-.198,.673,.128,.112],[-.222,.762,.119,.102],[-.263,.834,.09,.078],[-.312,.875,.060,.058]],0,coat,12);
  carving(m,[[-.259,.854,.066,.074],[-.312,.872,.096,.093],[-.372,.836,.086,.081],[-.433,.779,.064,.066],[-.493,.756,.046,.057],[-.508,.766,.026,.044]],0,coat,12);
  for(const z of [-.045,.045]){
    carving(m,[[-.29,.921,.034,.026],[-.272,.975,.026,.020],[-.258,1.017,.006,.006]],z,coat,8);
  }
  // Solid pink mane and tail with a lighter carved ridge.
  carving(m,[[-.342,.933,.014,.027],[-.287,.951,.046,.068],[-.216,.897,.058,.080],[-.166,.819,.061,.074],[-.125,.759,.047,.064],[-.075,.738,.015,.038]],-.009,mane);
  carving(m,[[-.273,.937,.015,.016],[-.208,.885,.021,.020],[-.172,.817,.025,.020],[-.119,.783,.009,.013]],.050,"#e89d9d",7);
  carving(m,[[-.327,.938,.035,.042],[-.364,.917,.035,.043],[-.386,.874,.012,.025]],.026,mane);
  carving(m,[[.266,.610,.040,.056],[.347,.633,.060,.067],[.414,.599,.061,.064],[.46,.53,.055,.060],[.508,.495,.042,.042],[.538,.512,.009,.017]],-.005,mane);
  carving(m,[[.319,.643,.010,.021],[.386,.626,.020,.024],[.44,.571,.021,.023],[.483,.535,.008,.010]],.044,"#efaca3",7);
  oval(m,-.353,.858,.078,.017,.019,.010,"#654d50",8);
  oval(m,-.485,.772,.054,.011,.009,.006,"#ae7b75",7);
  m.tube([[-.438,.811,.050],[-.445,.790,.066],[-.46,.756,.050]],[.012,.012,.012],"#c68f5d",6);
  // The turquoise saddlecloth hangs down the flank; its gold edging remains
  // visible on a phone even when the small bridle details drop out.
  for(const side of [-1,1]){
    const rim=[[.124,.667,.100],[-.082,.677,.100],[-.075,.554,.149],[.039,.492,.146],[.137,.558,.145]];
    const center=[.029,.596,side*.153];
    for(let i=0;i<rim.length;i++){
      const face=p=>[p[0],p[1],side*p[2]];
      m.tri(center,face(rim[i]),face(rim[(i+1)%rim.length]),saddle,true);
    }
    const edge=rim.slice(2).map(([x,y,z])=>[x,y,side*(z+.002)]);
    m.tube(edge,edge.map(()=>.012),gold,6);
  }
  oval(m,.022,.686,0,.108,.042,.125,"#b37d6c");
}
function tetheredBalloon(m){
  const colors=["#f39c86","#f9d19c","#7fcabf","#fae1b1"];
  for(const [x,z] of [[-.10,-.072],[.10,-.072],[-.10,.072],[.10,.072]]){
    rod(m,[x,.26,z],[x*1.86,.615,z*1.86],.011,"#b5865f",5);
  }
  lathe(m,0,0,[[.113,.092],[.148,.112],[.153,.255],[.162,.263],[.158,.284]],10,
    (_,band)=>band===2?gold:"#bf8b61",.76);
  for(const y of [.135,.18,.226])disc(m,0,y,0,.152,.009,"#e0b17a",10,.76);
  lathe(m,0,0,[[.092,.485],[.121,.529],[.244,.628],[.333,.778],[.362,.924],[.319,1.05],[.222,1.132],[.100,1.173],[.034,1.180]],16,
    (i,band)=>band===0?"#daa971":colors[Math.floor(i/2)%4],.91,Math.PI/16);
  for(let i=0;i<8;i++){
    const angle=TWO_PI*i/8+Math.PI/16;
    const points=[[.123,.53],[.245,.63],[.334,.779],[.363,.924],[.32,1.05],[.224,1.133],[.1,1.174]].map(([r,y])=>[r*Math.cos(angle),y,.91*r*Math.sin(angle)]);
    m.tube(points,points.map(()=>.005),"#fbe7b7",4);
  }
  oval(m,0,1.181,0,.043,.024,.040,gold,8);
}
function steamTrain(m){
  const enamel="#66b9aa",trim="#ecc27d",red="#cb7d72",iron="#80727e",cab="#eab984";
  block(m,0,.169,0,.81,.095,.291,red);
  for(const x of [-.267,-.06,.215]){
    for(const side of [-1,1]){
      const r=x===.215?.132:.103,z=side*.161;
      rod(m,[x,.144,z-side*.018],[x,.144,z+side*.025],r,red,12);
      for(let i=0;i<3;i++){
        const a=i*Math.PI/3,dx=Math.cos(a)*r*.79,dy=Math.sin(a)*r*.79;
        rod(m,[x-dx,.144-dy,z+side*.029],[x+dx,.144+dy,z+side*.029],.010,trim,5);
      }
      rod(m,[x,.144,z+side*.024],[x,.144,z+side*.039],.032,trim,8);
    }
  }
  rod(m,[-.39,.344,0],[.097,.344,0],.147,enamel,14);
  for(const x of [-.366,-.163,.032])rod(m,[x,.344,0],[x+.019,.344,0],.149,trim,14);
  rod(m,[-.404,.344,0],[-.389,.344,0],.118,iron,12);
  lathe(m,-.268,0,[[.076,.459],[.058,.49],[.063,.624],[.108,.699],[.104,.72]],12,
    (_,band)=>band===3?trim:iron);
  oval(m,-.068,.505,0,.073,.069,.073,trim,10);
  block(m,.235,.325,0,.278,.23,.310,cab);
  for(const x of [.103,.362])for(const z of [-.135,.135])block(m,x,.514,z,.048,.29,.044,cab);
  block(m,.361,.519,0,.041,.236,.251,enamel);
  lathe(m,.232,0,[[.230,.650],[.247,.680],[.224,.715],[.110,.742]],12,enamel,.86);
  block(m,-.424,.173,0,.094,.068,.37,trim);

}
function pirateShip(m){
  const timber="#ca936d",hull="#df876f",frame="#6cb4aa",trim="#f4ca80";
  block(m,0,.038,0,.814,.066,.480,"#d8bd95");
  const axleY=.856;
  for(const z of [-.196,.190]){
    for(const sign of [-1,1])rod(m,[sign*.344,.062,z],[.015,axleY,z],.023,frame,7);
  }
  rod(m,[.015,axleY,-.222],[.015,axleY,.218],.034,trim,9);
  const tip=[.015,.941,-.058];
  rod(m,[.015,axleY,-.058],tip,.011,wood,5);
  m.tri(tip,[.163,.909,-.048],[.015,.877,-.058],rose,true);
  // The rising bow and stern curve up from a deeper hull at the waterline.
  const stations=[[-.443,.427,.553,.013],[-.351,.268,.433,.082],[-.171,.190,.368,.130],
    [.028,.202,.382,.140],[.220,.277,.453,.113],[.362,.405,.577,.069],[.427,.527,.648,.010]];
  for(let i=1;i<stations.length;i++){
    const [a,b]=stations.slice(i-1,i+1);
    const point=([x,k,r,w],side,t)=>[x,k+(r-k)*t,side*w*(.30+.7*t)];
    for(const side of [-1,1]){
      quad(m,point(a,side,0),point(a,side,.74),point(b,side,.74),point(b,side,0),hull,true);
      quad(m,point(a,side,.74),point(a,side,1),point(b,side,1),point(b,side,.74),trim,true);
    }
    quad(m,point(a,-1,.84),point(b,-1,.84),point(b,1,.84),point(a,1,.84),timber,true);
  }
  for(const x of [-.19,-.035,.13])block(m,x,.399+x*.15,0,.050,.048,.201,ivory);
  for(const [x,y,z] of [[-.185,.314,.106],[.015,.308,.119],[.185,.360,.111]]){
    rod(m,[x,y,z],[x,y,z+.012],.020,ivory,8);
  }
  for(const [x,y] of [[-.317,.425],[.29,.520]]){
    for(const z of [-.079,.079])rod(m,[x,y,z],[.015,axleY,z*.55],.012,timber,6);
  }
  oval(m,.424,.645,0,.026,.032,.021,trim,8);
}

function swanBoat(m){
  disc(m,0,.003,0,.408,.021,"#b6e4dd",22,.73);
  lathe(m,.038,0,[[.156,.040],[.249,.072],[.294,.139],[.289,.207],[.260,.228],[.204,.213],[.175,.158]],18,
    (_,band)=>band<2?"#f2cfaa":band<5?nearWhite:"#78bfb5",.61);
  for(const x of [-.043,.085])block(m,x,.181,0,.045,.052,.171,"#efad93");
  carving(m,[[-.169,.160,.073,.060],[-.246,.232,.063,.057],[-.263,.329,.037,.042],
    [-.232,.424,.037,.040],[-.234,.504,.046,.046],[-.280,.553,.056,.058],[-.341,.540,.041,.047]],0,nearWhite);
  carving(m,[[-.326,.540,.032,.046],[-.369,.526,.027,.034],[-.405,.498,.012,.015]],0,"#efa765",8);
  oval(m,-.321,.553,.044,.012,.013,.007,"#52605d",7);
  for(const side of [-1,1]){
    const z=side*.144;
    carving(m,[[-.133,.151,.018,.023],[-.079,.178,.038,.038],[.048,.208,.056,.044],
      [.169,.231,.046,.039],[.257,.267,.030,.026],[.327,.316,.008,.010]],z,"#fff2d9",10);
    carving(m,[[-.061,.164,.010,.009],[.052,.184,.012,.014],[.163,.213,.010,.012],
      [.265,.258,.004,.006]],z+side*.032,"#e7d1b0",6);
  }
  const wake=[[-.114,.033,.218],[.028,.033,.247],[.178,.033,.222],[.284,.033,.172]];
  m.tube(wake,[.003,.007,.006,.003],nearWhite,5);
}

function miniCoaster(m){
  const rail="#e99878",support="#78b9ac";
  const stations=[];
  // Each station stores the track center and the horizontal direction across the rails.
  function add(x,y,z,sx=0,sz=1){stations.push({x,y,z,sx,sz});}
  const deck=.142,start=-.405,end=.395,front=.084,back=-.144,turn=(front-back)/2;
  for(let i=0;i<=9;i++){
    const t=i/9;
    add(start+.348*t,deck+.238*(1+Math.cos(Math.PI*t))/2,front);
  }
  const loopStart=stations.length-1;
  for(let i=1;i<=32;i++){
    const t=i/32,a=TWO_PI*t;
    add(-.057+.197*Math.sin(a)+.047*t,deck+.294*(1-Math.cos(a)),front-.100*t);
  }
  const hillStart=stations.length-1;
  for(let i=1;i<=16;i++){
    const t=i/16;
    add(-.010+(end+.010)*t,deck+.137*(1-Math.cos(TWO_PI*t)),front-.100*(1-t));
  }
  const rightEnd=stations.length-1;
  for(let i=1;i<=8;i++){
    const a=Math.PI*i/8;
    add(end+turn*Math.sin(a),deck,(back+front)/2+turn*Math.cos(a),Math.sin(a),Math.cos(a));
  }
  for(let i=1;i<=14;i++){
    const t=i/14;
    add(end+(start-end)*t,deck+.238*(1-Math.cos(Math.PI*t))/2,back,0,-1);
  }
  for(let i=1;i<=8;i++){
    const a=Math.PI*i/8;
    add(start-turn*Math.sin(a),deck+.238,(back+front)/2-turn*Math.cos(a),-Math.sin(a),-Math.cos(a));
  }
  const edge=(p,offset)=>[p.x+offset*p.sx,p.y,p.z+offset*p.sz];
  for(const side of [-1,1]){
    const line=stations.map(p=>edge(p,.032*side));
    m.tube(line,line.map(()=>.012),rail,6);
  }
  for(let i=0;i<stations.length-1;i+=3){
    rod(m,edge(stations[i],-.040),edge(stations[i],.040),.008,gold,5);
  }
  // Side piers carry the loop without filling its opening.
  for(const i of [0,5,loopStart+8,loopStart+24,hillStart+8,rightEnd+4,rightEnd+15,rightEnd+21]){
    const {x,y,z}=stations[i];
    block(m,x,.020,z,.067,.032,.064,"#e5c9a3");
    rod(m,[x,.036,z],[x,y-.011,z],.016,support,6);
  }
  for(const [index,paint] of [[hillStart+6,"#ed9985"],[hillStart+10,"#81bdc8"]]){
    const p=stations[index],prev=stations[index-1],next=stations[index+1];
    const frame=(u,v,h)=>{
      const dx=next.x-prev.x,dy=next.y-prev.y,dz=next.z-prev.z;
      const length=Math.hypot(dx,dy,dz),horizontal=Math.hypot(dx,dz);
      const forward=(u*horizontal-h*dy)/length;
      return [p.x+(forward*dx-v*dz)/horizontal,p.y+(u*dy+h*horizontal)/length,p.z+(forward*dz+v*dx)/horizontal];
    };
    const ends=[[-.052,-.041],[.058,-.041],[.058,.041],[-.052,.041]];
    const bottom=ends.map(([u,v])=>frame(u*.78,v,.018));
    const lip=ends.map(([u,v])=>frame(u,v*1.16,u>0?.091:.072));
    for(let k=0;k<4;k++)quad(m,bottom[k],lip[k],lip[(k+1)%4],bottom[(k+1)%4],paint,true);
    quad(m,...bottom,ivory,true);
    rod(m,frame(-.025,-.045,.077),frame(-.025,.045,.077),.017,ivory,7);
  }
}

const designs={
  "duck-pool":pool, sunflowers:flowerbed, parasol, topiary,
  "balloon-bunch":balloonBunch, "pinwheel-bed":pinwheelBed, "star-bench":starBench, fountain,
  "popcorn-cart":popcornCart, "lemon-stall":lemonade, "icecream-stand":icecreamStand, "bear-prizes":bearPrizeCounter,
  "candy-floss":candyFloss, "pearl-shell":pearlShell, "photo-kiosk":photoKiosk,
  wheel:ferris, carousel:carouselHorse, teacups, "tethered-balloon":tetheredBalloon, "steam-train":steamTrain,
  "pirate-ship":pirateShip, "swan-boat":swanBoat, coaster:miniCoaster
};
export const isParkAsset=id=>Object.hasOwn(designs,id);
const meshes=new Map();
export function parkMesh(id){
  if(!Object.hasOwn(designs,id))return null;
  if(!meshes.has(id)){const form=makeForm();designs[id](form);meshes.set(id,form.faces);}
  return meshes.get(id);
}

const paving=["#f2e3d7","#e4eae2","#f5ebce","#deebe0","#e1eef0","#f3e6d5","#e6ead3","#f0e3dc"];
export const parkPaving=date=>paving[seedOf(date+"tile")%paving.length];

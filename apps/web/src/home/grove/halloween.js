// Static hand-built Halloween miniatures. The board and SVG swatches use these same faces.
import {seedOf} from "./calendar.js";
import {makeForm} from "./woodland.js";
import {quad,rod,block,lathe,disc,oval} from "./miniatures.js";
const tau=2*Math.PI;
const orange="#f59a46",amber="#ffd079",gold="#e6b46b",cream="#fff0d3";
const plum="#714477",berry="#aa6093",ink="#423144",lilac="#c39acc",leaf="#839980",wood="#926a58";

export const halloweenCatalog={
  flowers:[["wrapped-toffee","蝴蝶结糖"],["candy-corn","三色玉米糖"],["maple-acorn","枫叶橡果"],["witch-hat","星扣巫帽"],["potion-vial","星尘药瓶"],["caramel-apple","焦糖苹果"],["ghost-biscuit","幽灵饼干"],["candle-lantern","琥珀提灯"]],
  wood:[["jack-lantern","笑脸南瓜灯"],["little-ghost","小幽灵"],["black-kitten","围巾小黑猫"],["candy-bat","抱糖蝙蝠"],["bubble-pot","莓紫坩埚"],["owl-post","猫头鹰邮差"],["trick-pail","讨糖手提桶"],["straw-keeper","南瓜稻草人"]],
  trees:[["pumpkin-coach","南瓜马车"],["ghost-cottage","幽灵糖果屋"],["moon-cat","月牙猫座"],["lantern-tree","枯树灯会"],["spell-library","巫师书塔"],["ghost-music-box","幽灵音乐盒"],["clock-tower","星夜钟楼"],["candy-wagon","月光糖果摊"]]
};
const pavers=["#f6d8ae","#efcba7","#e6cee3","#f5e2bd","#decfe6","#ebced6","#f2d5bb","#e2d5c5"];
export const halloweenPaving=date=>pavers[seedOf(date+"halloween")%pavers.length];

function star(m,x,y,z,r,col=gold){
  const rim=Array.from({length:10},(_,i)=>{
    const a=Math.PI/2+i*tau/10,s=i%2?r*.45:r;
    return [x+s*Math.cos(a),y+s*Math.sin(a),z];
  });
  rim.forEach((p,i)=>m.tri([x,y,z+r*.14],p,rim[(i+1)%10],col,true));
}
function pumpkin(m,x,base,z,r,face=true){
  const h=r*.89,cy=base+h;
  const bands=[-.97,-.83,-.52,-.12,.33,.68,.89,.98],n=32;
  const rings=bands.map(t=>Array.from({length:n},(_,i)=>{
    const a=tau*i/n,rr=r*Math.sqrt(1-t*t)*(.95+.05*Math.cos(8*a));
    return [x+rr*Math.cos(a),cy+h*t,z+rr*.88*Math.sin(a)];
  }));
  const shades=["#ffad54","#f69a46","#e98c44","#f59b49"];
  for(let i=0;i<n;i++){
    const j=(i+1)%n;
    for(let k=1;k<rings.length;k++)quad(m,rings[k-1][i],rings[k][i],rings[k][j],rings[k-1][j],shades[i%4]);
    m.tri([x,cy+h,z],rings.at(-1)[j],rings.at(-1)[i],orange);
  }
  m.tube([[x,cy+h*.85,z],[x+.033*r,cy+1.08*h,z],[x-.14*r,cy+1.23*h,z-.04*r]],[.15*r,.11*r,.065*r],"#778159",7);
  m.blade([x,cy+h*.96,z],[x+.24*r,cy+h*1.11,z+.08*r],[x+.45*r,cy+h*.94,z+.15*r],r*.095,"#a0ac70",leaf);
  if(!face)return;
  // Turn the carved face toward the elevated camera so the smile is visible
  // even at one phone-cell wide. The inset gold sits inside a burnt-orange rim.
  const front=(u,v,glow=0)=>{
    const w=.048+glow+Math.sqrt(Math.max(.04,1-u*u-v*v));
    const up=.88*v+.475*w,forward=.88*w-.475*v;
    return [x+r*(.985*u-.172*forward),cy+h*up,z+r*.88*(.172*u+.985*forward)];
  };
  for(const side of [-1,1]){
    m.tri(front(side*.43-.18,.10),front(side*.42,.48),front(side*.43+.18,.10),"#864e39",true);
    m.tri(front(side*.43-.12,.13,.01),front(side*.42,.38,.01),front(side*.43+.12,.13,.01),"#ffe4a0",true);
  }
  m.tri(front(-.091,-.025),front(0,.15),front(.09,-.025),"#945032",true);
  const mouth=[[-.58,-.10,-.22],[-.39,-.20,-.38],[-.22,-.22,-.46],[-.19,-.32,-.47],[-.045,-.33,-.49],[0,-.21,-.49],[.21,-.18,-.44],[.38,-.13,-.34],[.55,-.046,-.16]];
  for(let i=1;i<mouth.length;i++){
    const [a,b]=mouth.slice(i-1,i+1);
    quad(m,front(a[0],a[1]),front(b[0],b[1]),front(b[0],b[2]),front(a[0],a[2]),"#975033",true);
    quad(m,front(a[0],a[1]-.027,.012),front(b[0],b[1]-.027,.012),front(b[0],b[2]+.026,.012),front(a[0],a[2]+.026,.012),"#ffe398",true);
  }
}
function ghost(m,x,y,z,s){
  const levels=[[.205,.048],[.185,.127],[.154,.33],[.157,.448],[.122,.545],[.062,.597],[.012,.608]];
  const n=20,rings=levels.map(([r,h],j)=>Array.from({length:n},(_,i)=>{
    const a=i*tau/n,w=j<2?Math.cos(a*5):0;
    return [x+s*((r+.017*w)*Math.cos(a)+.035*h),y+s*(h+.041*w*(j===0?1:.24)),z+s*(r+.012*w)*.85*Math.sin(a)];
  }));
  for(let i=0;i<n;i++)for(let j=1;j<rings.length;j++){
    const k=(i+1)%n;
    quad(m,rings[j-1][i],rings[j][i],rings[j][k],rings[j-1][k],j===1?"#eedde7":"#fff3e3");
  }
  for(const k of [-1,1]){
    m.tube([[x+k*.137*s,y+.288*s,z],[x+k*.198*s,y+.333*s,z+.011*s],[x+k*.232*s,y+(.36+.02*k)*s,z+.029*s]],[.056*s,.044*s,.019*s],cream,8);
    oval(m,x+(.018+k*.061)*s,y+.426*s,z+.117*s,.025*s,.033*s,.015*s,ink,8);
    oval(m,x+(.016+k*.102)*s,y+.366*s,z+.096*s,.028*s,.011*s,.011*s,"#eda4a6",7);
  }
  oval(m,x+.016*s,y+.370*s,z+.132*s,.014*s,.019*s,.011*s,plum,7);
}
function hat(m,x,b,z,s){
  const n=20;
  const levels=[[.314,.040,0],[.291,.074,0],[.168,.09,0],[.132,.253,0],[.090,.387,.021],[.058,.478,.074],[.037,.487,.136],[.012,.425,.186]];
  const rings=levels.map(([r,y,dx],k)=>Array.from({length:n},(_,i)=>{
    const a=tau*i/n;
    return [x+s*(dx+r*Math.cos(a)),b+s*(y+(k<2?.022*Math.sin(2*a+.2):0)),z+r*s*.82*Math.sin(a)];
  }));
  for(let i=0;i<n;i++)for(let k=1;k<rings.length;k++){
    const j=(i+1)%n;quad(m,rings[k-1][i],rings[k][i],rings[k][j],rings[k-1][j],k<3?"#826090":"#735185");
  }
  lathe(m,x,z,[[.165*s,b+.111*s],[.15*s,b+.179*s]],18,"#bb7655",.82);
  block(m,x,b+.146*s,z+.131*s,.078*s,.060*s,.014*s,gold);
  block(m,x,b+.146*s,z+.141*s,.040*s,.028*s,.009*s,plum);
  star(m,x+.05*s,b+.258*s,z+.099*s,.036*s,amber);
}
function sweet(m,x,y,z,s,color){
  oval(m,x,y,z,.121*s,.082*s,.079*s,color,10);
  for(const side of [-1,1]){
    const u=x+side*.11*s;
    m.tube([[u,y,z],[u+side*.037*s,y,z],[u+side*.102*s,y+.017*s,z]],[.042*s,.024*s,.079*s],color,5);
    rod(m,[u+side*.014*s,y,z],[u+side*.028*s,y,z],.040*s,gold,6);
  }
  for(const dx of [-.037,.014]){
    const curve=[[dx-.022,.069,.013],[dx,.054,.058],[dx+.024,.013,.080],[dx+.029,-.032,.070]].map(([a,b,c])=>[x+a*s,y+b*s,z+c*s]);
    m.tube(curve,[.009,.011,.012,.008].map(v=>v*s),cream,5);
  }
}
function corn(m,x,y,z,s){
  lathe(m,x,z,[[.109*s,y],[.133*s,y+.028*s],[.107*s,y+.106*s],[.065*s,y+.191*s],[.029*s,y+.248*s],[.012*s,y+.260*s]],8,
    (_,band)=>band<2?"#ffd16c":band===2?orange:cream,.72);
}
function maple(m,x,y,z,s,turn,color){
  const rim=[[-.04,-.35],[-.33,-.32],[-.22,-.21],[-.48,-.10],[-.39,-.06],[-.46,.16],[-.27,.10],[-.28,.28],[-.16,.19],[-.12,.42],[-.04,.34],[.06,.58],[.13,.32],[.20,.39],[.21,.16],[.34,.28],[.31,.10],[.48,.14],[.40,-.04],[.46,-.10],[.21,-.24],[.29,-.31],[.03,-.34]];
  const point=([u,v],lift=0)=>[x+s*(u*Math.cos(turn)-v*Math.sin(turn)),y+s*(lift+.15*v),z+s*(u*Math.sin(turn)+v*Math.cos(turn))];
  rim.forEach((p,i)=>m.tri(point([0,-.10],.08),point(p),point(rim[(i+1)%rim.length]),color,true));
  rod(m,point([0,-.51]),point([.03,.37],.067),s*.012,"#ce854e",5);
}
function potion(m,x,b,z,s){
  const colors=["#84659e","#9590c8","#c5adce"];
  lathe(m,x,z,[[.095*s,b+.012*s],[.158*s,b+.060*s],[.179*s,b+.174*s],[.151*s,b+.235*s],[.064*s,b+.281*s],[.060*s,b+.352*s],[.077*s,b+.367*s]],14,
    (_,k)=>colors[k<3?0:k===3?1:2],.84);
  rod(m,[x,b+.363*s,z],[x,b+.417*s,z],.065*s,wood,9);
  oval(m,x,b+.168*s,z+.145*s,.078*s,.060*s,.015*s,cream,9);
  star(m,x,b+.171*s,z+.162*s,.037*s,plum);
}
function bat(m,x,b,z,s){
  for(const k of [-1,1]){
    const outline=[[.05,.36],[.151,.46],[.265,.513],[.398,.564],[.407,.375],[.466,.314],[.376,.312],[.329,.211],[.248,.258],[.177,.163],[.137,.239],[.057,.238]];
    const pt=(u,v,d)=>[x+k*s*u,b+s*v,z+d*s];
    for(let i=0;i<outline.length;i++)m.tri(pt(.169,.325,.039),pt(...outline[i],0),pt(...outline[(i+1)%outline.length],0),i>5?"#9a749f":"#755783",true);
    for(const [u,v] of [[.329,.211],[.177,.163]])rod(m,pt(.151,.451,.012),pt(u,v,.010),.008*s,"#b18bb4",5);
  }
  oval(m,x,b+.251*s,z+.017*s,.111*s,.145*s,.079*s,ink,10);
  oval(m,x,b+.382*s,z+.027*s,.128*s,.104*s,.092*s,plum,10);
  for(const k of [-1,1]){
    m.tri([x+k*.107*s,b+.420*s,z+.058*s],[x+k*.047*s,b+.454*s,z+.075*s],[x+k*.116*s,b+.567*s,z],plum,true);
    oval(m,x+k*.049*s,b+.386*s,z+.112*s,.019*s,.022*s,.008*s,amber,7);
  }
  sweet(m,x,b+.165*s,z+.081*s,.48*s,orange);
}
function cauldron(m){
  for(const x of [-.13,.13])oval(m,x,.053,.079,.057,.049,.052,ink,8);
  lathe(m,0,0,[[.118,.053],[.201,.085],[.247,.211],[.216,.318],[.233,.336],[.236,.365],[.193,.375]],16,
    (_,k)=>k>3?berry:plum,.91);
  disc(m,0,.368,0,.193,.006,"#a7cf97",16,.91);
  for(const [x,y,z,s] of [[-.08,.393,.025,.044],[.057,.421,-.017,.073],[.103,.510,-.009,.032],[-.053,.546,0,.023]])
    oval(m,x,y,z,s,s,s,"#b8d995",8);
  rod(m,[.096,.367,-.047],[.218,.598,-.085],.019,wood,7);
  for(const k of [-1,1]){
    const arc=Array.from({length:9},(_,i)=>[k*(.195+.090*Math.sin(Math.PI*i/8)),.249+.068*Math.cos(Math.PI*i/8),0]);
    m.tube(arc,arc.map(()=>.017),gold,6);
  }
}
function cottage(m){
  block(m,0,.267,0,.450,.489,.320,"#edbd83");
  for(const k of [-1,1]){
    quad(m,[0,.824,-.215],[k*.308,.504,-.215],[k*.308,.504,.215],[0,.824,.215],k<0?plum:"#916698",true);
    m.tri([k*.227,.508,.162],[0,.795,.162],[0,.508,.162],"#edbd83",true);
    block(m,k*.172,.284,.167,.068,.094,.019,amber);
  }
  block(m,-.164,.702,-.080,.075,.242,.093,berry);
  block(m,-.028,.182,.169,.140,.280,.022,plum);
  rod(m,[0,.570,.163],[0,.570,.191],.046,plum,10);
  rod(m,[0,.570,.192],[0,.570,.198],.031,amber,10);
  for(const x of [-.116,.061]){
    const striped=Array.from({length:6},(_,i)=>[x,i*.050+.026,.186]);
    for(let i=1;i<striped.length;i++)rod(m,striped[i-1],striped[i],.013,i%2?cream:orange,7);
  }
  oval(m,.012,.183,.190,.013,.013,.010,gold,7);
  for(let i=0;i<9;i++)oval(m,(i-4)*.058,.503,.213,.027,.034,.023,i%2?cream:orange,7);
  pumpkin(m,.245,.019,.170,.104);ghost(m,-.258,.017,.074,.48);
}
function coach(m){
  const finial="#f3cc86",vine="#c18b60",velvet="#986395",seat="#ae759d";
  const cx=.046,cy=.450,rx=.307,ry=.249,rz=.221,doorAngle=tau*3/32;
  // Front-facing gores are absent within the arch, revealing a seat, curtains
  // and a rear wall. The gold piping follows the actual edge of the opening.
  function shell(a,h,trim=0){
    const rib=.918+.082*Math.cos(8*a),radius=Math.sqrt(Math.max(0,1-h*h));
    return [cx+(rx+trim)*radius*rib*Math.sin(a),cy+ry*h,(rz+trim)*radius*rib*Math.cos(a)];
  }
  function arch(a){
    const u=Math.min(1,Math.abs(a)/doorAngle);
    return .27+.39*Math.sqrt(1-u*u);
  }
  const rings=Array.from({length:33},(_,i)=>{
    const a=(i-16)*tau/32,top=arch(a);
    return [-.987,-.88,-.64,-.25,.09,top,.80,.93,.995].map(h=>shell(a,h));
  });
  const pigment=["#f59647","#ffb462","#ffac54","#e98946"];
  for(let i=0;i<32;i++){
    for(let j=1;j<rings[i].length;j++){
      if(i>=13&&i<19&&j>=3&&j<=5)continue;
      quad(m,rings[i][j-1],rings[i+1][j-1],rings[i+1][j],rings[i][j],pigment[i%4],true);
    }
  }
  const frame=[shell(-doorAngle,-.64,.008),shell(-doorAngle,-.20,.008),shell(-doorAngle,.27,.008)];
  for(let i=1;i<=12;i++){
    const a=doorAngle*(i/6-1);frame.push(shell(a,arch(a),.008));
  }
  frame.push(shell(doorAngle,-.20,.008),shell(doorAngle,-.64,.008));
  for(let i=1;i<=8;i++)frame.push(shell(doorAngle*(1-i/4),-.64,.008));
  m.tube(frame,frame.map(()=>.011),finial,7);
  oval(m,cx,.459,-.085,.166,.159,.041,"#664566",12);
  oval(m,cx,.337,.030,.135,.027,.073,seat,10);
  for(const k of [-1,1]){
    const a=shell(k*doorAngle*.80,.49),b=shell(k*doorAngle*.14,.61);
    const knot=shell(k*doorAngle*.78,-.033);
    m.tri(a,b,knot,velvet,true);
    m.tri(knot,shell(k*doorAngle*.9,-.49),shell(k*doorAngle*.70,-.42),velvet,true);
    oval(m,...knot,.018,.014,.015,gold,7);
  }
  // A scalloped crown, curled pumpkin stem, and an upholstered driver's box.
  lathe(m,cx,0,[[.095,.682],[.104,.702],[.086,.713]],16,finial,.80);
  for(let i=0;i<8;i++){const a=i*tau/8;oval(m,cx+.091*Math.cos(a),.718,.073*Math.sin(a),.014,.025,.013,finial,7);}
  m.tube([[cx,.699,0],[cx-.023,.762,-.006],[cx+.012,.803,-.013],[cx+.064,.799,-.013],[cx+.078,.765,-.002]],
    [.035,.031,.023,.016,.006],"#84916d",8);
  m.blade([cx-.003,.730,0],[cx+.064,.757,.049],[cx+.125,.717,.069],.035,"#abc18b","#8eab84");
  block(m,.004,.256,0,.565,.040,.164,vine);
  block(m,cx,.235,.223,.188,.024,.077,finial);
  for(const z of [-.166,.166]){
    const spring=[[-.242,.128,z],[-.195,.150,z],[-.147,.215,z],[-.088,.269,z],
      [.023,.278,z],[.139,.266,z],[.206,.201,z],[.263,.162,z]];
    m.tube(spring,[.015,.019,.020,.020,.018,.019,.019,.016],"#bb895e",7);
  }
  for(const sign of [-1,1]){
    const pane=Array.from({length:13},(_,i)=>shell(sign*.99+.150*Math.cos(i*tau/12),.151+.245*Math.sin(i*tau/12),.013));
    const center=shell(sign*.99,.151,.019);
    for(let i=0;i<12;i++)m.tri(center,pane[i],pane[i+1],"#bb8b99",true);
    m.tube(pane,pane.map(()=>.007),finial,5);
    rod(m,shell(sign*.99,-.060,.022),shell(sign*.99,.364,.022),.005,finial,5);
  }
  for(const z of [-.086,.086]){
    m.tube([[-.082,.228,z],[-.203,.256,z],[-.285,.342,z],[-.355,.363,z]],[.015,.017,.016,.012],vine,6);
  }
  block(m,-.322,.374,0,.122,.033,.193,finial);
  block(m,-.322,.398,.004,.113,.026,.175,velvet);
  block(m,-.270,.419,.004,.022,.063,.168,velvet);
  rod(m,[-.283,.247,0],[-.438,.212,0],.016,vine);
  for(const [x,r] of [[-.242,.110],[.263,.147]]){
    rod(m,[x,r+.015,-.190],[x,r+.015,.204],.020,vine,7);
    for(const side of [-1,1]){
      const z=side*.187,y=r+.015;
      const ring=Array.from({length:21},(_,i)=>[x+r*Math.cos(i*tau/20),y+r*Math.sin(i*tau/20),z]);
      m.tube(ring,ring.map(()=>.015),vine,7);
      if(side>0){
        const rim=ring.map(([a,b,c])=>[a,b,c+.009]);
        m.tube(rim,rim.map(()=>.008),finial,5);
      }
      const count=side>0?6:4;
      for(let k=0;k<count;k++){
        const a=k*tau/count;
        const spoke=[[.12,0],[.40,.22],[.68,.24],[.95,0]].map(([reach,bend])=>[x+r*reach*Math.cos(a+bend),y+r*reach*Math.sin(a+bend),z]);
        m.tube(spoke,[.009,.009,.008,.007],finial,5);
      }
      oval(m,x,y,z+side*.014,.028,.028,.017,velvet,8);
    }
  }
  rod(m,[-.213,.370,.112],[-.244,.550,.112],.010,vine,6);
  lathe(m,-.245,.111,[[.024,.452],[.038,.465],[.045,.517],[.036,.540],[.011,.558]],6,
    (_,band)=>band===2?"#ffe39a":vine);
}
// A seated cat seen from behind. Cross sections tilt back from the haunches
// towards the shoulders; the near contour is one continuous line of fur.
function furVolume(m,levels,coat,sides=24){
  const rings=levels.map(([height,rx,rz,cz])=>Array.from({length:sides},(_,i)=>{
    const a=tau*i/sides;
    return [rx*Math.cos(a),height,cz+rz*Math.sin(a)];
  }));
  for(let i=0;i<sides;i++){
    const j=(i+1)%sides;
    for(let k=1;k<rings.length;k++)quad(m,rings[k-1][i],rings[k][i],rings[k][j],rings[k-1][j],coat);
    const base=levels[0],top=levels.at(-1);
    m.tri([0,base[0],base[3]],rings[0][i],rings[0][j],coat);
    m.tri([0,top[0],top[3]],rings.at(-1)[j],rings.at(-1)[i],coat);
  }
}
function seatedCat(m,onMoon=false){
  const model=makeForm(),head=makeForm();
  const fur=onMoon?"#494657":"#484552",lit=onMoon?"#5d596d":"#595462";
  furVolume(model,[
    [.010,.091,.097,.052],[.021,.143,.129,.056],[.050,.167,.148,.056],
    [.103,.182,.158,.050],[.164,.176,.160,.034],[.222,.155,.144,.011],
    [.285,.133,.128,-.014],[.347,.114,.111,-.036],[.400,.103,.101,-.055],
    [.448,.092,.087,-.075],[.466,.078,.078,-.082]
  ],fur);
  for(const side of [-1,1])oval(model,side*.104,.108,.062,.084,.094,.106,fur,13);
  // Far paws tuck under the chest; there are no dangling forelegs.
  for(const side of [-1,1])oval(model,side*.083,.032,-.116,.045,.029,.058,fur,10);
  const tail=onMoon?
    [[-.102,.088,.088],[-.168,.079,.125],[-.202,.052,.166],[-.205,.006,.190],[-.197,-.062,.213],[-.216,-.109,.228],[-.269,-.127,.228],[-.306,-.095,.208]]:
    [[.107,.080,.095],[.176,.064,.115],[.217,.048,.140],[.216,.039,.191],[.168,.040,.229],[.096,.042,.244],[.026,.046,.237],[-.031,.064,.222],[-.048,.089,.204]];
  const radii=onMoon?[.047,.052,.051,.047,.041,.033,.021,.008]:[.045,.051,.052,.050,.045,.037,.030,.021,.009];
  let curve=tail.map((p,i)=>[...p,radii[i]]);
  for(let pass=0;pass<2;pass++){
    const next=[curve[0]];
    for(let i=1;i<curve.length;i++)for(const t of [.25,.75])next.push(curve[i].map((v,j)=>curve[i-1][j]*(1-t)+v*t));
    next.push(curve.at(-1));curve=next;
  }
  model.tube(curve.map(p=>p.slice(0,3)),curve.map(p=>p[3]),lit,9);

  furVolume(head,[
    [-.103,.064,.065,.014],[-.077,.105,.095,.004],[-.045,.139,.114,0],
    [.006,.145,.121,-.009],[.050,.137,.112,-.012],[.081,.112,.094,-.008],
    [.104,.074,.067,0],[.113,.020,.022,.002]
  ],fur);
  for(const side of [-1,1]){
    // Broad folded bases taper to slightly asymmetric ear tips. Only the thin
    // far rim catches the warm light; the near surface is the back of the ear.
    const lift=side<0?.006:-.005;
    const rim=[[.031,.055,.004],[.071,.119,.015],[.137,.219+lift,-.033],[.147,.218+lift,-.033],
      [.156,.165,-.016],[.157,.109,.014],[.138,.050,.022]];
    const contour=rim.map(([x,y,z])=>[side*x,y,z]);
    const ridge=[side*.114,.100,.054],far=[side*.118,.102,-.048];
    for(let i=0;i<contour.length;i++){
      const a=contour[i],b=contour[(i+1)%contour.length];
      head.tri(ridge,a,b,i<3?lit:fur,true);
      head.tri(far,b,a,i===3?"#ad8390":fur,true);
    }
    // A small cheek ruff breaks the otherwise round silhouette.
    head.tri([side*.129,-.006,.027],[side*.154,-.026,-.009],[side*.103,-.061,.022],lit,true);
  }
  const turn=onMoon?-.22:.025,tilt=onMoon?.15:.04,lean=onMoon?-.058:-.035;
  function positionHead([x,y,z]){
    const px=x*Math.cos(lean)-y*Math.sin(lean),py=x*Math.sin(lean)+y*Math.cos(lean);
    const h=py*Math.cos(tilt)-z*Math.sin(tilt),d=py*Math.sin(tilt)+z*Math.cos(tilt);
    return [px*Math.cos(turn)+d*Math.sin(turn),.490+h,-.094+d*Math.cos(turn)-px*Math.sin(turn)];
  }
  for(const [a,b,c,col] of head.faces)model.tri(positionHead(a),positionHead(b),positionHead(c),col);
  if(!onMoon){
    lathe(model,0,-.054,[[.103,.374],[.109,.388],[.102,.409]],18,"#df9768",.98);
    const knot=[-.090,.387,-.003];
    oval(model,...knot,.030,.026,.027,"#eaa775",9);
    for(const [x,y,z] of [[-.146,.287,.045],[-.084,.258,.099]]){
      model.blade(knot,[(knot[0]+x)/2-.013,.342,(knot[2]+z)/2+.013],[x,y,z],.027,"#f4bd7d","#ca835c");
    }
  }
  // Keep the whole body in a rear three-quarter pose, not just the ears.
  const yaw=onMoon?-.20:-.19,size=onMoon?.82:1.08;
  const offset=onMoon?[.078,.142,.052]:[-.038,.004,0];
  function place([x,y,z]){
    return [offset[0]+size*(x*Math.cos(yaw)+z*Math.sin(yaw)),offset[1]+size*y,offset[2]+size*(z*Math.cos(yaw)-x*Math.sin(yaw))];
  }
  for(const [a,b,c,col] of model.faces)m.tri(place(a),place(b),place(c),col);
}

function moonCat(m){
  const moon="#ffd58a",edge="#d79e65";
  const cx=-.012,cy=.427,r=.390,inner=.353,shiftX=.155,shiftY=.063;
  const separation=Math.hypot(shiftX,shiftY),axis=Math.atan2(shiftY,shiftX);
  const halfArc=Math.acos((r*r+separation**2-inner**2)/(2*r*separation));
  const a0=axis+halfArc,a1=axis+tau-halfArc;
  const innerAngle=a=>Math.atan2(r*Math.sin(a)-shiftY,r*Math.cos(a)-shiftX);
  let b0=innerAngle(a0),b1=innerAngle(a1);if(b1<b0)b1+=tau;
  const band=[];
  for(let i=0;i<=30;i++){
    const t=i/30,a=a0+(a1-a0)*t,b=b0+(b1-b0)*t;
    const left=[cx+r*Math.cos(a),cy+r*Math.sin(a)],right=[cx+shiftX+inner*Math.cos(b),cy+shiftY+inner*Math.sin(b)];
    band.push([[...left,-.098],[...left,-.035],[(left[0]+right[0])/2,(left[1]+right[1])/2,-.012],[...right,-.035],[...right,-.098]]);
  }
  for(let i=1;i<band.length;i++)for(let j=0;j<5;j++){
    const k=(j+1)%5;
    quad(m,band[i-1][j],band[i][j],band[i][k],band[i-1][k],j===1?"#ffdfa0":j===2?moon:edge,true);
  }
  lathe(m,-.012,0,[[.246,.010],[.278,.029],[.266,.074],[.227,.085]],18,(_,j)=>j===1?plum:gold,.68);
  const tip=band[3][1];
  rod(m,tip,[tip[0],tip[1]-.122,tip[2]],.0065,gold,5);
  star(m,tip[0],tip[1]-.150,tip[2],.047,amber);
  oval(m,.072,.114,.044,.144,.039,.098,"#9b779b",12);
  seatedCat(m,true);
}
function lanternTree(m){
  const trunk=[[0,.012,0],[-.031,.235,-.018],[.025,.416,0],[-.053,.665,-.014],[.012,.880,-.020]];
  m.tube(trunk,[.093,.070,.056,.035,.012],wood,8);
  const arms=[[[.013,.354,0],[-.151,.493,0],[-.237,.649,.020],[-.335,.689,.016]],
    [[-.028,.526,0],[.126,.617,.013],[.188,.760,.01],[.293,.817,0]],
    [[-.054,.639,-.018],[-.154,.726,-.058],[-.186,.847,-.083]]];
  for(const arm of arms)m.tube(arm,arm.map((_,i)=>.041-i*.011),wood,7);
  for(const [x,y,z] of [[-.302,.680,.02],[.261,.8,0]]){
    rod(m,[x,y,z],[x,y-.085,z],.008,gold,5);pumpkin(m,x,y-.221,z,.070);
  }
  for(const [x,y,z,a] of [[-.243,.664,.019,-.5],[.186,.759,.014,.3],[-.173,.817,-.074,1],[.006,.853,-.018,.4]]){
    maple(m,x,y,z,.140,a,orange);
  }
  ghost(m,.108,.012,.119,.56);maple(m,-.155,.026,.138,.28,.80,gold);
}
function library(m){
  for(const [x,y,z,w,h,d,c] of [[-.023,.072,.028,.429,.114,.274,plum],[.026,.180,0,.402,.102,.269,"#84988c"],[-.021,.278,-.014,.367,.086,.254,berry]]){
    block(m,x,y,z,w-.024,h-.024,d-.012,"#e9cfaa");
    for(const k of [-1,1])block(m,x,y+k*h*.48,z,w,.016,d,c);
    block(m,x-w*.47,y,z,.027,h,d,c);
  }
  hat(m,-.036,.319,-.035,.90);potion(m,.218,.009,.108,.59);
}
function caramelApple(m){
  const apple="#e97b55",caramel="#cb8050";
  lathe(m,-.035,0,[[.045,.018],[.113,.033],[.157,.091],[.162,.172],[.130,.237],[.081,.253],[.030,.232]],16,apple,.92);
  const edge=Array.from({length:25},(_,i)=>{
    const a=tau*i/24,h=.164+.027*Math.cos(a*3)+.026*Math.sin(a*5);
    return [-.035+.162*Math.cos(a),h,.151*Math.sin(a)];
  });
  const cap=edge.map((_,i)=>[-.035+.112*Math.cos(i*tau/24),.242,.103*Math.sin(i*tau/24)]);
  for(let i=0;i<24;i++){
    quad(m,edge[i],cap[i],cap[i+1],edge[i+1],caramel,true);
    m.tri(cap[i],[-.035,.241,0],cap[i+1],caramel,true);
  }
  rod(m,[-.043,.229,0],[-.082,.464,-.020],.016,"#ddae78",7);
  for(const side of [-1,1]){
    const bow=[-.062,.354,-.010];
    m.blade(bow,[-.062+side*.083,.399,.012],[-.062+side*.076,.349,.014],.030,"#c789ba",berry);
  }
  for(const [x,z] of [[.074,.086],[-.111,.090],[.067,-.070],[-.030,.103]])oval(m,x,.236,z,.012,.009,.012,cream,6);
}
function ghostBiscuit(m){
  // Ice the same scalloped ghost shape inside a visible baked edge.
  const outline=[[-.19,-.12],[-.16,-.20],[-.08,-.24],[.01,-.25],[.10,-.21],[.16,-.14],[.17,-.047],
    [.23,.009],[.231,.060],[.184,.069],[.151,.052],[.154,.183],[.109,.223],[.057,.180],[.010,.216],[-.045,.171],[-.102,.204],
    [-.158,.164],[-.151,.059],[-.207,.079],[-.249,.052],[-.235,.006],[-.181,-.036]];
  function layer(scale,lift){
    return outline.map(([x,z])=>[x*scale,.108-.34*z*scale+lift,z*scale]);
  }
  const base=layer(1,-.032),rim=layer(1,0),icing=layer(.87,.009);
  for(let i=0;i<rim.length;i++){
    const j=(i+1)%rim.length;
    quad(m,base[i],rim[i],rim[j],base[j],"#c48b5b",true);
    quad(m,rim[i],icing[i],icing[j],rim[j],"#efc28b",true);
    m.tri([0,.118,0],icing[i],icing[j],cream,true);
  }
  for(const x of [-.049,.052])oval(m,x,.146,-.062,.018,.010,.023,ink,7);
  oval(m,.002,.134,-.025,.010,.009,.013,ink,7);
  for(const side of [-1,1])oval(m,side*.082,.136,-.029,.020,.009,.010,"#eba2aa",7);
}
function candleLantern(m){
  const brass="#bd915d",glass="#ffd378";
  lathe(m,0,0,[[.128,.010],[.147,.044],[.116,.070]],6,brass,.93);
  lathe(m,0,0,[[.095,.068],[.119,.272],[.109,.288]],6,
    i=>i%3===1?"#ffdc92":glass,.93);
  for(let i=0;i<6;i++){
    const a=i*tau/6;rod(m,[.103*Math.cos(a),.059,.096*Math.sin(a)],[.128*Math.cos(a),.281,.119*Math.sin(a)],.010,brass,5);
  }
  lathe(m,0,0,[[.143,.280],[.143,.300],[.070,.344],[.029,.373]],6,plum,.94);
  const loop=Array.from({length:13},(_,i)=>[.059*Math.cos(i*tau/12),.420+.061*Math.sin(i*tau/12),0]);
  m.tube(loop,loop.map(()=>.010),brass,6);
  oval(m,0,.166,.102,.020,.052,.009,"#fff1ba",7);
}
function owlPost(m){
  const feathers="#ae7567",mask="#f6cea2";
  for(const x of [-.073,.073])oval(m,x,.038,.072,.051,.030,.040,gold,7);
  oval(m,0,.203,0,.167,.182,.118,feathers,12);
  for(const side of [-1,1]){
    oval(m,side*.125,.205,.009,.060,.140,.083,"#995f67",10);
    m.tri([side*.149,.392,.013],[side*.043,.402,.027],[side*.163,.521,-.016],feathers,true);
  }
  oval(m,0,.364,0,.173,.127,.116,feathers,14);
  for(const side of [-1,1]){
    oval(m,side*.067,.370,.091,.072,.068,.038,mask,11);
    oval(m,side*.063,.382,.127,.033,.035,.013,ink,9);
    oval(m,side*.063-.008,.393,.139,.009,.009,.004,cream,7);
  }
  m.tri([-.026,.354,.130],[.026,.354,.130],[0,.314,.145],gold,true);
  block(m,.004,.175,.117,.189,.101,.020,cream);
  m.tri([-.088,.223,.130],[.095,.223,.130],[.005,.165,.132],"#e9c89c",true);
  oval(m,.006,.167,.136,.020,.020,.009,"#d78372",7);
}
function trickPail(m){
  lathe(m,0,0,[[.142,.014],[.168,.039],[.204,.245],[.211,.268],[.183,.270],[.172,.206]],16,
    (_,band)=>band===2?gold:band>2?"#634e69":"#886087",.83);
  const handle=Array.from({length:15},(_,i)=>{
    const a=i*Math.PI/14;return [.192*Math.cos(a),.236+.245*Math.sin(a),-.034];
  });
  m.tube(handle,handle.map(()=>.016),gold,7);
  for(const side of [-1,1])oval(m,side*.185,.244,-.034,.027,.026,.022,gold,8);
  corn(m,-.083,.189,.025,.69);sweet(m,.056,.280,.027,.55,"#f09373");
  rod(m,[.071,.251,-.057],[.113,.398,-.073],.009,cream,6);
  oval(m,.121,.425,-.075,.052,.053,.026,lilac,10);
  for(const side of [-1,1])m.tri([side*.054-.022,.159,.155],[side*.054+.022,.159,.155],[side*.055,.192,.155],amber,true);
  m.tri([-.061,.131,.154],[.061,.131,.154],[.005,.093,.153],amber,true);
}
function scarecrow(m){
  const twig="#a17957";
  rod(m,[-.018,.014,0],[.01,.655,-.010],.025,twig,7);
  rod(m,[-.278,.379,0],[.261,.410,-.012],.021,twig,7);
  lathe(m,0,0,[[.149,.211],[.105,.279],[.116,.399],[.070,.433]],8,"#899e89",.66);
  for(const side of [-1,1]){
    m.tube([[side*.067,.397,0],[side*.154,.375,0],[side*.212,.398,0]],[.047,.051,.042],"#97aa8a",7);
    for(const dy of [-.015,.013])rod(m,[side*.203,.399,0],[side*.285,.396+dy,.020],.008,"#eac17b",5);
  }
  for(const h of [.302,.367])oval(m,0,h,.076,.015,.015,.007,gold,7);
  pumpkin(m,0,.416,-.004,.139);
  lathe(m,-.012,-.004,[[.174,.642],[.178,.655],[.103,.673],[.087,.753],[.052,.764]],12,
    (_,band)=>band===2?"#c69062":"#e9c487",.85);
  maple(m,-.108,.029,.071,.222,.45,"#e68b4d");
}
function musicBox(m){
  lathe(m,0,0,[[.225,.015],[.262,.062],[.244,.199],[.265,.213],[.266,.238],[.231,.250]],14,
    (_,band)=>band===1?"#8e668b":band===3?plum:gold,.76);
  disc(m,0,.250,0,.225,.013,"#d7b0c4",18,.75);
  rod(m,[.220,.137,0],[.318,.137,0],.015,gold,7);
  for(const side of [-1,1]){
    const loop=Array.from({length:11},(_,i)=>[.337+.029*Math.cos(i*tau/10),.137+.041*side+.036*Math.sin(i*tau/10),0]);
    m.tube(loop,loop.map(()=>.008),gold,5);
  }
  ghost(m,-.038,.274,.018,.76);
  rod(m,[.129,.490,-.069],[.129,.759,-.069],.013,plum,7);
  m.tube([[.129,.750,-.069],[.213,.777,-.070],[.221,.717,-.069]],[.019,.019,.012],berry,6);
  oval(m,.098,.488,-.067,.046,.033,.030,berry,9);
}
function clockTower(m){
  const wall="#eac49b",roof="#785381";
  block(m,0,.052,0,.367,.083,.279,"#c99a77");
  block(m,0,.335,0,.282,.502,.210,wall);
  for(const x of [-.135,.135])block(m,x,.333,.105,.022,.493,.031,"#ba8c72");
  block(m,0,.614,0,.351,.208,.249,wall);
  block(m,0,.511,0,.378,.034,.268,gold);
  rod(m,[0,.622,.118],[0,.622,.139],.089,roof,14);
  rod(m,[0,.622,.139],[0,.622,.146],.076,cream,14);
  rod(m,[0,.622,.149],[-.037,.661,.149],.006,plum,5);rod(m,[0,.622,.151],[.036,.626,.151],.008,plum,5);
  for(const x of [-.063,.063])block(m,x,.333,.112,.042,.106,.014,plum);
  const eaves=[[-.212,.719,-.156],[.212,.719,-.156],[.212,.719,.156],[-.212,.719,.156]];
  eaves.forEach((p,i)=>m.tri(p,eaves[(i+1)%4],[.036,.940,-.023],i%2?roof:"#9b77a2",true));
  star(m,.036,.956,-.023,.036,gold);
  pumpkin(m,-.202,.015,.087,.087,false);
}
function candyWagon(m){
  const mint="#91b6a7",canopy="#a571a1";
  block(m,0,.179,0,.491,.160,.249,"#d4ac89");
  block(m,0,.266,0,.531,.031,.290,cream);
  for(const x of [-.158,.158]){
    for(const z of [-.132,.134])rod(m,[x,.103,z-.012],[x,.103,z+.012],.085,plum,12);
    rod(m,[x,.103,.145],[x,.103,.154],.046,gold,10);
  }
  for(const x of [-.216,.216])rod(m,[x,.267,-.084],[x,.610,-.084],.016,mint,7);
  for(let i=0;i<7;i++){
    const l=-.289+i*.082,r=l+.082,c=i%2?cream:canopy;
    quad(m,[l,.608,-.149],[r,.608,-.149],[r,.543,.151],[l,.543,.151],c,true);
    m.tri([l,.543,.151],[r,.543,.151],[(l+r)/2,.504,.162],c,true);
  }
  for(const [x,color] of [[-.124,"#eba283"],[.012,"#b38eb6"],[.132,"#9fcbb8"]]){
    lathe(m,x,.029,[[.048,.284],[.054,.310],[.053,.382],[.039,.398]],10,color);
    disc(m,x,.399,.029,.043,.013,gold,9);
  }
  star(m,0,.184,.130,.051,cream);
  rod(m,[.249,.203,0],[.345,.249,0],.015,wood,6);
}

const designs={
  "caramel-apple":caramelApple,"ghost-biscuit":ghostBiscuit,"candle-lantern":candleLantern,
  "owl-post":owlPost,"trick-pail":trickPail,"straw-keeper":scarecrow,
  "ghost-music-box":musicBox,"clock-tower":clockTower,"candy-wagon":candyWagon,
  "wrapped-toffee":m=>{sweet(m,-.02,.120,-.036,1.15,berry);sweet(m,.135,.069,.156,.69,orange);},
  "candy-corn":m=>{corn(m,-.104,.015,0,1.23);corn(m,.113,.017,.049,.88);corn(m,.055,.014,-.107,.70);},
  "maple-acorn":m=>{maple(m,-.055,.082,0,.62,.50,orange);maple(m,.120,.050,.045,.41,-.82,gold);oval(m,-.142,.119,.106,.068,.089,.064,wood);oval(m,-.142,.177,.106,.077,.040,.070,"#a57b56");},
  "witch-hat":m=>hat(m,0,0,0,1.10),"potion-vial":m=>potion(m,0,0,0,1.23),
  "jack-lantern":m=>pumpkin(m,0,.013,0,.285),"little-ghost":m=>ghost(m,0,.018,0,1.05),
  "black-kitten":m=>seatedCat(m),"candy-bat":m=>bat(m,0,0,0,.93),"bubble-pot":cauldron,
  "pumpkin-coach":coach,"ghost-cottage":cottage,"moon-cat":moonCat,"lantern-tree":lanternTree,"spell-library":library
};
const cache=new Map();
export function halloweenMesh(id){
  if(!Object.hasOwn(designs,id))return null;
  if(!cache.has(id)){const model=makeForm();designs[id](model);cache.set(id,model.faces);}
  return cache.get(id);
}

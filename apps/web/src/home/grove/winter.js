// First Snow Christmas. Geometry is cached; the ornaments never need a particle loop.
import {paintedDeer} from "./reindeer-relief.js";
import {makeForm} from "./woodland.js";
import {seedOf} from "./calendar.js";
import {quad,rod,block,lathe,disc,oval} from "./miniatures.js";
export const winterCatalog={
  flowers:[["peppermint-cane","薄荷拐杖糖"],["mistletoe-bow","槲寄生红结"],["santa-cap","绒球圣诞帽"],["ribbon-gifts","丝带礼盒"],["twin-bells","金铃对曲"],["icing-star","雪糖星饼"],["pine-cone","覆雪松果"],
    ["frost-grass","霜尖细草"],["snowdrops","垂铃雪滴花"],["holly-sprig","冬青红果枝"],["christmas-rose","白色圣诞玫瑰"]],
  wood:[["bell-deer","铃铛麋鹿"],["scarf-snowman","红围巾雪人"],["lantern-penguin","提灯企鹅"],["nutcracker","胡桃夹子"],["sweet-stocking","糖果圣诞袜"],["winter-cocoa","棉花糖可可"],["ginger-friend","姜饼小人"]],
  trees:[["christmas-fir","初雪圣诞树"],["gift-sleigh","满载礼物雪橇"],["ginger-lodge","糖霜姜饼屋"],["santa-workshop","圣诞老人送礼"],["alpine-chapel","雪村钟楼"],["snow-post","北极邮局"],["skating-pond","企鹅溜冰场"]]
};
const tiles=["#e0ece8","#f4e4d6","#e5edf3","#efe4de","#e7ebd8","#e8e6ee","#d6e7e3","#f5ead6"];
export const winterPaving=date=>tiles[seedOf(date+"/first-snow")%tiles.length];
const spruceGreen="#517e69",mist="#91b7a6",ribbon="#bd554e",berryRed="#d37264",ivory="#fff5e5",powder="#d7e5e2",honey="#dfb675",biscuit="#b7825d",charcoal="#454954";
const tau=Math.PI*2;
function place(m,draw,x,y,z,scale=1,yaw=0){
  const local=makeForm();draw(local);
  const c=Math.cos(yaw),s=Math.sin(yaw);
  const point=p=>[x+scale*(p[0]*c+p[2]*s),y+scale*p[1],z+scale*(p[2]*c-p[0]*s)];
  for(const [a,b,d,col] of local.faces)m.tri(point(a),point(b),point(d),col);
}
// One continuous surface, with a movable center at each height. This keeps
// soft wool, fur and porcelain readable without drawing lots of separate balls.
function loft(m,sections,color,sides=18){
  const rings=sections.map(([y,rx,rz,x=0,z=0])=>Array.from({length:sides},(_,i)=>[x+rx*Math.cos(i*tau/sides),y,z+rz*Math.sin(i*tau/sides)]));
  const pigment=k=>typeof color==="function"?color(k):color;
  for(let i=0;i<sides;i++){
    const j=(i+1)%sides;
    for(let k=1;k<rings.length;k++)quad(m,rings[k-1][i],rings[k][i],rings[k][j],rings[k-1][j],pigment(k-1));
    const bottom=rings[0],top=rings.at(-1);
    if(i>0&&j!==0){m.tri(bottom[0],bottom[i],bottom[j],pigment(0));m.tri(top[0],top[j],top[i],pigment(rings.length-2));}
  }
}
function softBox(m,x,base,z,w,h,d,c){
  const bevel=Math.min(.018,w*.09,h*.16,d*.13);
  const rings=[[base,bevel],[base+bevel,0],[base+h-bevel,0],[base+h,bevel]].map(([y,inset])=>{
    const a=w/2-inset,b=d/2-inset,r=bevel;
    return [[a,-b+r],[a,b-r],[a-r,b],[-a+r,b],[-a,b-r],[-a,-b+r],[-a+r,-b],[a-r,-b]].map(([u,v])=>[x+u,y,z+v]);
  });
  for(let i=0;i<8;i++){
    const j=(i+1)%8;
    for(let k=1;k<4;k++)quad(m,rings[k-1][i],rings[k][i],rings[k][j],rings[k-1][j],c);
    m.tri([x,base+h,z],rings[3][j],rings[3][i],c);
  }
}
function tie(m,x,y,z,s,col=ribbon){
  // Broad folded loops have a single near/far crease, visible in the picker.
  for(const side of [-1,1]){
    const p=(u,v,d)=>[x+side*u*s,y+v*s,z+d*s];
    const knot=p(.012,0,0),tip=p(.126,.042,.002),outer=p(.113,.080,-.009);
    const lower=p(.097,-.012,.009),fold=p(.068,.022,.029);
    m.tri(knot,outer,fold,col,true);m.tri(outer,tip,fold,col,true);
    m.tri(tip,lower,fold,col,true);m.tri(lower,knot,fold,col,true);
    const bend=p(.038,-.043,.015);
    quad(m,p(.008,0,.008),p(.032,0,.009),p(.060,-.050,.021),bend,col,true);
    m.tri(bend,p(.060,-.050,.021),p(.078,-.087,.019),col,true);
  }
  oval(m,x,y+.004*s,z+.021*s,.024*s,.021*s,.021*s,col,8);
}
function boxGift(m,x,base,z,w,h,d,paper,band,knot=true){
  softBox(m,x,base,z,w,h,d,paper);
  block(m,x,base+h/2+.001,z,w*.15,h+.004,d+.004,band);
  block(m,x,base+h+.004,z,w-.012,.008,d*.13,band);
  if(knot)tie(m,x,base+h+.019,z,w*2,band);
}
function goldStar(m,x,y,z,r,col=honey){
  const outline=Array.from({length:10},(_,i)=>{const a=Math.PI/2+i*tau/10,k=i%2?.47:1;return [x+k*r*Math.cos(a),y+k*r*Math.sin(a),z];});
  outline.forEach((p,i)=>m.tri([x,y,z+r*.25],p,outline[(i+1)%10],col,true));
}
function handbell(m,x,y,z,r){
  lathe(m,x,z,[[r*.94,y],[r,y+r*.12],[r*.87,y+r*.23],[r*.74,y+r*.37],[r*.64,y+r*.83],[r*.46,y+r*1.10],[r*.19,y+r*1.17]],14,
    (_,j)=>j===0?"#f6d798":honey,.94);
  oval(m,x,y-r*.07,z+r*.07,r*.21,r*.22,r*.20,biscuit,8);
}
function snowCap(m){
  loft(m,[[.035,.156,.125],[.10,.157,.124],[.186,.136,.107,.012],[.261,.101,.079,.044],
    [.304,.071,.053,.087,-.007],[.309,.041,.039,.139],[.273,.024,.023,.175],[.240,.011,.013,.180]],ribbon,18);
  lathe(m,0,0,[[.151,.017],[.176,.036],[.179,.073],[.166,.101],[.151,.106]],18,ivory,.81);
  oval(m,.181,.217,.002,.047,.048,.043,ivory,11);
}
function candyCrook(m){
  const spine=[[-.105,.013,0],[-.090,.087,0],[-.075,.159,0],[-.061,.231,0],[-.046,.305,0],[-.031,.378,0]];
  for(let i=1;i<=12;i++){const a=Math.PI-i*Math.PI/12;spine.push([.057+.088*Math.cos(a),.378+.090*Math.sin(a),0]);}
  spine.push([.144,.337,0]);
  // Stripes share cross-sections, keeping the outline continuous along the bend.
  const rings=spine.map(([x,y,z],i)=>{
    const a=spine[Math.max(0,i-1)],b=spine[Math.min(spine.length-1,i+1)],dx=b[0]-a[0],dy=b[1]-a[1],l=Math.hypot(dx,dy);
    return Array.from({length:10},(_,k)=>{const t=k*tau/10,r=.030;return [x-dy/l*r*Math.cos(t),y+dx/l*r*Math.cos(t),z+r*Math.sin(t)];});
  });
  for(let i=0;i<10;i++){
    const j=(i+1)%10;
    for(let k=1;k<rings.length;k++){
      const stripe=k<=5?k%2:Math.floor((k-6)/3)%2;
      quad(m,rings[k-1][i],rings[k-1][j],rings[k][j],rings[k][i],stripe?ribbon:ivory,true);
    }
  }
  oval(m,...spine[0],.031,.030,.031,ribbon,8);oval(m,...spine.at(-1),.030,.030,.030,ivory,8);
}

function blade(m,root,bend,tip,width,color=spruceGreen){
  m.blade(root,bend,tip,width,color,"#799581");
}
function berries(m,x,y,z,s){
  for(const [dx,dy,dz,r,c] of [[-.030,.005,.009,.041,ribbon],[.032,.014,0,.042,berryRed],[.004,-.037,.031,.036,ribbon]]){
    oval(m,x+s*dx,y+s*dy,z+s*dz,s*r,s*r,s*r,c,10);
  }
}
function stem(m,points,radii,col=spruceGreen){m.tube(points,radii,col,6);}
function ellipticalLeaf(m,root,tip,width,color){
  const [x,y,z]=root,[a,b,c]=tip,dx=a-x,dz=c-z,l=Math.hypot(dx,dz)||1;
  const sections=[0,.23,.52,.76,1].map(t=>{
    const w=width*Math.sin(Math.PI*t),u=x+t*dx,v=y+(b-y)*t+.018*Math.sin(Math.PI*t),d=z+t*dz;
    return [[u-dz*w/l,v,d+dx*w/l],[u,v+w*.34,d],[u+dz*w/l,v,d-dx*w/l]];
  });
  for(let k=1;k<sections.length;k++)for(let j=0;j<2;j++)quad(m,sections[k-1][j],sections[k-1][j+1],sections[k][j+1],sections[k][j],j?color:mist,true);
}
function mistletoe(m){
  const knot=[.015,.035,.079];
  for(const [x,y,z] of [[-.205,.253,-.036],[-.043,.349,-.069],[.178,.263,-.038]]){
    const b=[x*.45,y*.54,z+.049];
    stem(m,[knot,b,[x,y,z]],[.014,.011,.005],"#9a9670");
    ellipticalLeaf(m,b,[x-.070,y-.020,z+.014],.041,mist);
    ellipticalLeaf(m,b,[x+.086,y-.045,z+.060],.044,"#779b83");
    oval(m,x,y-.016,z,.034,.034,.034,"#fcf0ce",10);
    oval(m,x+.028,y-.045,z+.026,.027,.027,.027,ivory,9);
  }
  tie(m,.018,.091,.092,.59,ribbon);
}
function frostGrass(m){
  // The same low–high–low rhythm as the spring meadow, with broader,
  // blue-green winter blades and a few pale tips along one side.
  for(const [x,z,s] of [[-.155,.027,.72],[.008,-.061,1],[.166,.073,.63]]){
    for(const [i,[dx,h,dz]] of [[-.155,.267,.030],[-.036,.419,-.042],[.132,.350,.012],[.208,.220,.090]].entries()){
      const root=[x,.012,z],bend=[x+dx*s*.30,h*s*.92,z+dz*s*.35],end=[x+dx*s,h*s,z+dz*s];
      blade(m,root,bend,end,.035*s,i%2?mist:spruceGreen);
      if(i===1){
        const frost=bend.map((v,k)=>v*.35+end[k]*.65);
        stem(m,[frost,end],[.007*s,.002*s],powder);
      }
    }
  }
}
function snowdrops(m){
  for(const [x,y,z] of [[-.146,.284,.033],[.005,.385,-.068],[.164,.306,.031]]){
    const hook=[x-.022,y,z];stem(m,[[x*.22,.012,.027],[x-.042,y*.68,z-.024],hook,[x+.023,y-.028,z+.019]],[.009,.009,.008,.006]);
    oval(m,x+.022,y-.035,z+.017,.025,.027,.021,mist,8);
    for(const k of [-1,0,1]){
      const p=[x+.022+k*.020,y-.091,z+.026-Math.abs(k)*.009];
      oval(m,...p,.024,.051,.021,ivory,11);
    }
    blade(m,[x*.27,.012,.044],[x+.046,.131,z+.033],[x+.094,y*.68,z+.060],.022);
  }
}
function holly(m){
  const root=[.003,.026,.045];
  for(const [x,y,z] of [[-.245,.143,.013],[.073,.225,-.119],[.228,.143,.092]]){
    const mid=[x*.54,y*.67,z*.55];stem(m,[root,mid,[x,y,z]],[.013,.011,.003]);
    const tip=[x+.021,y+.032,z-.010],across=[-z,0,x],l=Math.hypot(across[0],across[2])||1;
    const rim=[[0,0],[.20,.71],[.25,.49],[.50,1],[.56,.66],[.76,.77],[.79,.43],[1,0],[.73,-.65],[.59,-.44],[.46,-.91],[.29,-.48],[.21,-.68]];
    const leaf=rim.map(([t,w])=>[root[0]+(tip[0]-root[0])*t+across[0]/l*w*.068,.022+(tip[1]-.022)*t,root[2]+(tip[2]-root[2])*t+across[2]/l*w*.068]);
    leaf.forEach((p,i)=>m.tri([x*.49,y*.64+.017,z*.5+.025],p,leaf[(i+1)%leaf.length],i<8?spruceGreen:"#668976",true));
  }
  berries(m,-.016,.154,.060,1.24);
}
function christmasRose(m){
  const heads=[[-.15,.209,.065],[.081,.296,-.049],[.173,.148,.089]];
  heads.forEach(([x,y,z],i)=>{
    stem(m,[[x*.18,.011,.031],[x*.63,y*.66,z-.014],[x,y,z]],[.011,.009,.007]);
    if(i===2){oval(m,x,y,z,.041,.059,.038,"#d5dfc5",11);return;}
    for(let j=0;j<5;j++){
      const a=j*tau/5+i*.34,dx=Math.cos(a),up=Math.sin(a);
      const p=(r,w,lift)=>[x+1.13*(r*dx-w*up),y+.70*(r*up+w*dx)+lift,z-.78*(r*up+w*dx)+lift*.45];
      const edge=[p(.010,0,.007),p(.049,-.040,.016),p(.082,-.041,.021),p(.099,0,.016),p(.081,.042,.020),p(.048,.040,.015)];
      edge.forEach((q,k)=>m.tri(p(.048,0,.025),q,edge[(k+1)%edge.length],ivory,true));
    }
    oval(m,x,y+.024,z,.026,.017,.024,honey,8);
  });
  for(const x of [-.136,.116])ellipticalLeaf(m,[0,.016,.034],[x,.104,.134],.039,spruceGreen);
}

function candySet(m){
  // Three hooks tie at one waist. Their tips fan apart; their stems stay together.
  for(const [angle,size,mirror,depth] of [[.48,.82,-1,-.028],[.07,1.06,1,-.052],[-.54,.85,1,.031]]){
    const candy=makeForm();candyCrook(candy);
    const transform=([x,y,z])=>{
      const u=(x+.060)*mirror*size,v=(y-.216)*size;
      return [u*Math.cos(angle)-v*Math.sin(angle),.207+u*Math.sin(angle)+v*Math.cos(angle),z+depth];
    };
    for(const [a,b,c,col] of candy.faces)m.tri(transform(a),transform(b),transform(c),col);
  }
  tie(m,.002,.199,.053,.67,spruceGreen);
}
function mitten(m){
  loft(m,[[.016,.059,.093,0,.003],[.035,.076,.112,0,-.006],[.068,.070,.107,0,-.013],[.087,.038,.081,0,-.019]],mist,14);
  oval(m,-.063,.048,-.021,.035,.032,.051,mist,10);
  softBox(m,0,.013,.098,.116,.053,.046,ivory);
}
function hatSet(m){
  place(m,snowCap,-.097,.003,-.061,1.18,-.18);
  place(m,mitten,.048,.005,.130,1.03,-.63);
  place(m,mitten,.181,.010,.168,.96,-.29);
}
function gifts(m){
  boxGift(m,-.083,.008,-.046,.339,.145,.246,"#96bca7",ivory,false);
  boxGift(m,-.066,.157,-.064,.225,.148,.190,ribbon,honey,true);
  boxGift(m,.181,.009,.043,.146,.095,.129,"#f0dbb3",ribbon,false);
}
function bells(m){
  handbell(m,-.118,.064,.006,.108);handbell(m,.116,.057,.038,.096);handbell(m,.003,.145,-.102,.079);
  const knot=[-.009,.280,-.026];
  for(const [x,y,z] of [[-.118,.187,.006],[.116,.166,.038],[.003,.235,-.102]])rod(m,knot,[x,y,z],.010,honey,6);
  tie(m,...knot,.89,ribbon);
}
function starBiscuit(m,glaze){
  const pts=Array.from({length:10},(_,i)=>{const a=Math.PI/2+i*tau/10,r=i%2?.092:.178;return [r*Math.cos(a),r*Math.sin(a)];});
  const ring=(s,h)=>pts.map(([x,z])=>[x*s,.050+h-z*.14,z*s]);
  const sole=ring(.99,-.026),rim=ring(1,0),ice=ring(.84,.008);
  for(let i=0;i<10;i++){
    const j=(i+1)%10;quad(m,sole[i],rim[i],rim[j],sole[j],biscuit,true);
    quad(m,rim[i],ice[i],ice[j],rim[j],"#e2bd91",true);
    m.tri([0,.062,0],ice[i],ice[j],glaze,true);
  }
}
function biscuitSet(m){
  place(m,f=>starBiscuit(f,"#dcad79"),-.144,.010,-.065,1.03,-.29);
  place(m,f=>starBiscuit(f,"#a9c7b7"),.121,.022,-.046,.98,.23);
  place(m,f=>starBiscuit(f,ivory),-.006,.058,.094,1.06,-.11);
}
function cone(m){
  loft(m,[[.014,.037,.036],[.053,.073,.067],[.122,.090,.081],[.184,.081,.074],[.239,.051,.047],[.270,.015,.017]],biscuit,12);
  for(let row=0;row<3;row++)for(let i=0;i<5;i++){
    const a=tau*(i+row*.43)/5,y=.07+.067*row,r=.081-row*.012;
    const pt=(rad,dy,turn)=>[rad*Math.cos(a+turn),y+dy,rad*.92*Math.sin(a+turn)];
    const l=pt(r,.038,-.56),u=pt(r,.038,.56),ridge=pt(r+.031,.012,0),tip=pt(r+.022,-.039,0);
    m.tri(l,ridge,tip,"#bf936d",true);m.tri(ridge,u,tip,biscuit,true);
    m.tri(l,u,ridge,row===2?ivory:"#dcc19f",true);
  }
}
function coneSet(m){
  place(m,cone,-.111,.002,-.057,1.15,-.25);place(m,cone,.094,.002,-.077,.98,.49);
  place(m,cone,.063,.003,.109,.79,-.80);
}

function snowman(m){
  loft(m,[[.012,.101,.090],[.041,.167,.147],[.115,.192,.167],[.198,.179,.154],
    [.261,.137,.120],[.291,.098,.089]],ivory,20);
  oval(m,-.019,.394,-.006,.136,.124,.124,ivory,18);
  for(const side of [-1,1])oval(m,-.024+side*.053,.421,.095,.014,.015,.009,charcoal,9);
  m.tube([[-.025,.393,.103],[-.040,.390,.156],[-.070,.390,.202]],[.024,.016,.003],"#df9367",8);
  lathe(m,-.006,0,[[.105,.269],[.131,.289],[.123,.321],[.106,.327]],16,ribbon,.89);
  quad(m,[.038,.291,.100],[.091,.288,.090],[.126,.175,.113],[.083,.152,.139],berryRed,true);
  place(m,snowCap,-.031,.478,-.015,.76,-.25);
  const arm=[[.127,.220,-.002],[.201,.271,.005],[.242,.331,.019]];
  m.tube(arm,[.016,.011,.005],biscuit,7);rod(m,arm[1],[.244,.288,.022],.007,biscuit,5);
  oval(m,0,.173,.157,.018,.017,.009,charcoal,7);
}
function lamp(m,x,y,z,r){
  lathe(m,x,z,[[r*.78,y],[r,y+.014],[r*.71,y+.031],[r*.85,y+r*1.77],[r,y+r*1.85],[r*.33,y+r*2.33]],
    6,(_,j)=>j===2?"#ffdfa0":honey);
  const loop=Array.from({length:11},(_,i)=>[x+r*.49*Math.cos(tau*i/10),y+r*(2.58+.51*Math.sin(tau*i/10)),z]);
  m.tube(loop,loop.map(()=>r*.092),honey,5);
}
function penguinBody(m){
  const coat="#465b65";
  loft(m,[[.031,.073,.072],[.070,.134,.119],[.150,.157,.131],[.235,.144,.126,0,-.005],
    [.299,.120,.106,0,-.016],[.359,.115,.104,-.008,-.016],[.419,.094,.086,-.013,-.017],[.454,.038,.038,-.017,-.018]],coat,18);
  oval(m,-.004,.196,.077,.104,.130,.059,ivory,14);
  for(const side of [-1,1]){
    oval(m,-.012+side*.038,.352,.070,.046,.043,.027,ivory,10);
    oval(m,-.015+side*.036,.369,.091,.011,.013,.007,charcoal,7);
    oval(m,side*.068,.028,.056,.051,.026,.065,"#deac76",9);
  }
  m.tri([-.044,.349,.097],[.019,.349,.102],[-.020,.322,.136],honey,true);
  lathe(m,0,-.012,[[.117,.271],[.127,.289],[.116,.309]],14,spruceGreen,.89);
}
function penguin(m){
  penguinBody(m);
  m.tube([[-.114,.248,0],[-.158,.185,.005],[-.154,.114,.028]],[.041,.038,.012],"#465b65",9);
  m.tube([[.112,.257,0],[.165,.237,.015],[.187,.232,.044]],[.050,.032,.013],"#465b65",9);
  lamp(m,.196,.035,.052,.068);
}
function soldier(m){
  for(const x of [-.066,.066]){
    softBox(m,x,.015,.018,.110,.047,.131,charcoal);
    lathe(m,x,0,[[.042,.043],[.039,.116],[.037,.216]],10,(_,j)=>j===0?charcoal:"#708795");
  }
  loft(m,[[.188,.093,.068],[.217,.119,.080],[.272,.105,.080],[.391,.102,.081],[.420,.125,.085],[.436,.104,.067]],ribbon,14);
  lathe(m,0,0,[[.105,.259],[.105,.279]],12,charcoal,.78);
  for(const k of [-1,1]){
    m.tube([[k*.102,.397,0],[k*.139,.349,0],[k*.144,.272,.012]],[.038,.033,.029],ribbon,9);
    oval(m,k*.143,.251,.012,.031,.030,.031,ivory,8);
    oval(m,k*.114,.409,0,.043,.025,.046,honey,8);
  }
  block(m,0,.319,.082,.106,.010,.012,honey);block(m,0,.361,.083,.107,.010,.011,honey);
  loft(m,[[.416,.071,.058],[.462,.087,.071],[.549,.088,.074],[.573,.074,.061]],"#ebbf9e",14);
  for(const k of [-1,1]){
    oval(m,k*.035,.522,.065,.010,.013,.009,charcoal,7);
    oval(m,k*.022,.480,.074,.030,.010,.008,charcoal,8);
  }
  lathe(m,0,0,[[.102,.558],[.114,.576],[.103,.603],[.100,.715],[.085,.733]],14,(_,j)=>j===0?honey:spruceGreen,.90);
  goldStar(m,0,.648,.097,.040,honey);
}
function stocking(m){
  loft(m,[[.020,.075,.054,-.088,0],[.042,.123,.069,-.077,0],[.080,.142,.079,-.059,0],[.123,.124,.076,-.046,0],
    [.158,.079,.074,.002,0],[.202,.071,.070,.028,0],[.309,.079,.073,.035,0],[.419,.083,.077,.040,0]],ribbon,16);
  lathe(m,.040,0,[[.089,.376],[.100,.394],[.103,.451],[.092,.466]],14,ivory,.87);
  const loop=Array.from({length:13},(_,i)=>[.097+.030*Math.cos(tau*i/12),.477+.051*Math.sin(tau*i/12),-.021]);
  m.tube(loop,loop.map(()=>.008),spruceGreen,6);
  place(m,candyCrook,-.004,.398,.001,.47,-.17);
  goldStar(m,.029,.260,.078,.044,ivory);
}
function cocoa(m){
  lathe(m,-.015,0,[[.085,.013],[.110,.026],[.149,.074],[.159,.162],[.154,.234],[.149,.253],[.131,.256],[.127,.233]],18,
    (_,j)=>j===5?ivory:spruceGreen,.96);
  disc(m,-.015,.230,0,.127,.008,"#8b6451",18,.96);
  const handle=Array.from({length:14},(_,i)=>{const a=i*Math.PI/13;return [.116+.104*Math.sin(a),.140+.073*Math.cos(a),-.006];});
  m.tube(handle,handle.map(()=>.023),spruceGreen,9);
  softBox(m,-.040,.242,.021,.070,.035,.057,ivory);
  softBox(m,.021,.246,-.016,.052,.031,.048,"#f5e4c8");
  place(m,candyCrook,-.036,.214,-.052,.47,-.62);
}
function biscuitPerson(m){
  // One biscuit with a bevelled, continuous gingerbread outline.
  const half=[[0,.598],[.062,.581],[.105,.544],[.121,.501],[.115,.452],[.085,.409],[.057,.390],[.109,.368],
    [.152,.385],[.196,.392],[.222,.376],[.227,.349],[.210,.324],[.147,.289],[.095,.278],[.085,.219],
    [.097,.156],[.140,.078],[.141,.050],[.121,.031],[.088,.026],[.064,.042],[.021,.107],[0,.117]];
  const outline=[...half,...half.slice(1,-1).reverse().map(([x,y])=>[-x,y])];
  const ring=(z,f)=>outline.map(([x,y])=>[x*f,(y-.296)*f+.296,z-(y-.30)*.15]);
  const back=ring(-.048,.98),rim=ring(.019,1),face=ring(.046,.94);
  for(let i=0;i<rim.length;i++){
    const j=(i+1)%rim.length;quad(m,back[i],back[j],rim[j],rim[i],biscuit,true);
    quad(m,rim[i],rim[j],face[j],face[i],"#d5a67c",true);
    m.tri([0,.292,.049],face[i],face[j],"#d2a077",true);
  }
  for(const k of [-1,1])oval(m,k*.039,.503,.023,.011,.012,.006,charcoal,7);
  const smile=[[-.035,.465,.025],[-.014,.451,.029],[.016,.451,.029],[.036,.465,.025]];
  m.tube(smile,[.005,.006,.006,.005],ivory,5);
  tie(m,0,.371,.044,.58,ribbon);
  for(const y of [.247,.296])oval(m,0,y,.055,.013,.013,.006,ivory,7);
}

function fir(m,festive=true){
  rod(m,[0,.008,0],[0,.221,0],.049,biscuit,10);
  const tiers=[[.312,.103,.377],[.246,.287,.328],[.163,.463,.278],[.101,.612,.207]];
  tiers.forEach(([r,base,h],layer)=>{
    const n=28,phase=layer*.61;
    function ring(t,snowLine=false){
      return Array.from({length:n},(_,i)=>{
        const a=tau*i/n+phase,scallop=.5+.5*Math.cos(7*a+phase),v=snowLine?.31+.17*scallop:t;
        const radius=r*(1-v)**.87*(.92+.08*scallop)+(snowLine?.003:0);
        return [radius*Math.cos(a)-.018*layer*v/3,base+h*v+.028*(1-v)**3*(1-scallop),radius*.94*Math.sin(a)];
      });
    }
    const rings=[ring(0),ring(.12),ring(0,true),ring(.68),ring(.98)];
    for(let i=0;i<n;i++){const j=(i+1)%n;
      for(let k=1;k<rings.length;k++)quad(m,rings[k-1][i],rings[k][i],rings[k][j],rings[k-1][j],k<3?(layer%2?"#719783":spruceGreen):"#edf0e6",true);
    }
  });
  if(festive){
    goldStar(m,-.018,.834,0,.060,honey);
    for(const [x,y,z] of [[-.149,.210,.170],[.132,.348,.121],[-.056,.534,.123]])oval(m,x,y,z,.032,.034,.030,berryRed,9);
  }
}
function tree(m){fir(m);}
function sleighRunner(m,z){
  const outer="#c99567";
  // A broad bentwood blade with bevelled gold edges and an inward spiral.
  const path=[[-.461,.103,.013],[-.449,.084,.019],[-.408,.058,.020],[-.341,.036,.022],
    [-.229,.030,.021],[.226,.030,.021],[.304,.039,.023],[.370,.062,.024],[.419,.097,.025],
    [.450,.140,.024],[.459,.183,.022],[.453,.216,.022],[.432,.242,.020],
    [.405,.249,.018],[.381,.243,.017],[.364,.225,.017],[.362,.208,.014],
    [.374,.193,.012],[.389,.192,.009],[.398,.201,.005]];
  const bevel=[[1,-.65],[.72,-1],[-.72,-1],[-1,-.65],[-1,.65],[-.72,1],[.72,1],[1,.65]];
  const rings=path.map(([x,y,r],i)=>{
    const a=path[Math.max(0,i-1)],b=path[Math.min(path.length-1,i+1)];
    const dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);
    return bevel.map(([v,w])=>[x-dy/len*r*v,y+dx/len*r*v,z+w*.015]);
  });
  for(let i=1;i<rings.length;i++)for(let k=0;k<8;k++){
    const n=(k+1)%8;quad(m,rings[i-1][k],rings[i][k],rings[i][n],rings[i-1][n],k===1||k===5?outer:honey,true);
  }
}
function sleighBear(m,x,y,z){
  const fur="#d6a478",cream="#f7dbb4";
  oval(m,x,y,z,.082,.074,.068,fur,14);
  for(const k of [-1,1]){
    oval(m,x+k*.063,y+.054,z-.004,.030,.030,.021,fur,9);
    oval(m,x+k*.063,y+.055,z+.012,.018,.018,.010,cream,8);
    oval(m,x+k*.030,y+.016,z+.059,.008,.010,.005,charcoal,7);
  }
  oval(m,x,y-.016,z+.064,.037,.024,.015,cream,10);
  oval(m,x,y-.008,z+.079,.015,.010,.006,"#6b5045",8);
  for(const k of [-1,1])oval(m,x+k*.046,y-.062,z+.026,.025,.024,.029,fur,8);
}
function sleighBench(m){
  // One softly padded L-shaped bench, from its rolled top down to the footwell.
  const profile=[[-.087,.339,.115],[-.076,.350,.122],[-.068,.345,.131],
    [-.056,.311,.136],[-.041,.270,.139],[-.022,.245,.140],[.010,.237,.142],
    [.116,.238,.142],[.152,.237,.138],[.168,.230,.130],[.171,.218,.125]];
  const rows=profile.map(([x,y,w])=>[-1,-.84,0,.84,1].map(t=>[x,y+.007*(1-t*t),w*t]));
  for(let i=1;i<rows.length;i++){
    const a=rows[i-1],b=rows[i];
    for(let j=0;j<4;j++)quad(m,a[j],a[j+1],b[j+1],b[j],"#83a894",true);
    for(const j of [0,4]){
      const bottom=([x,y,z])=>[x-.010,y-.016,z*.99];
      quad(m,a[j],b[j],bottom(b[j]),bottom(a[j]),"#749785",true);
    }
  }
}
function sleigh(m){
  const body="#c8615b",golden="#e8ba7d",inner="#ae8067";
  for(const side of [-1,1]){
    const z=side*.156;sleighRunner(m,z);
    for(const [foot,top] of [[-.286,-.235],[.216,.162]]){
      m.tube([[foot,.042,z],[foot*.65+top*.35,.084,z],[top,.175,z*.93]],
        [.018,.022,.026],golden,8);
    }
  }
  for(const x of [-.236,.163])rod(m,[x,.163,-.167],[x,.163,.167],.019,inner,8);

  // Curved sill, deep seat pocket, high back and upturned nose. A real inner
  // wall meets the floor, so the rim stays rounded at the oblique calendar angle.
  const sections=[[-.423,.296,.501,.092],[-.410,.225,.551,.143],[-.374,.183,.570,.172],
    [-.326,.161,.542,.187],[-.286,.153,.477,.190],[-.249,.150,.402,.192],
    [-.200,.148,.346,.193],[-.145,.145,.306,.194],[-.062,.144,.279,.194],
    [.039,.145,.261,.195],[.131,.148,.265,.194],[.208,.159,.286,.191],
    [.264,.177,.321,.179],[.311,.204,.360,.153],[.339,.243,.385,.118],[.349,.294,.392,.081]];
  const point=([x,low,high,w],side,t,inset=0)=>[x,low+(high-low)*t,side*(w*(.78+.22*t)-inset)];
  for(let i=1;i<sections.length;i++){
    const a=sections[i-1],b=sections[i];
    for(const k of [-1,1]){
      quad(m,point(a,k,0),point(a,k,.12),point(b,k,.12),point(b,k,0),inner,true);
      quad(m,point(a,k,.12),point(a,k,1),point(b,k,1),point(b,k,.12),body,true);
      quad(m,point(a,k,.19,.018),point(a,k,1,.018),point(b,k,1,.018),point(b,k,.19,.018),inner,true);
    }
    quad(m,point(a,-1,.19,.016),point(b,-1,.19,.016),point(b,1,.19,.016),point(a,1,.19,.016),"#c8976e",true);
  }
  for(const s of [sections[0],sections.at(-1)]){
    quad(m,point(s,-1,0),point(s,1,0),point(s,1,1),point(s,-1,1),body,true);
    rod(m,point(s,-1,1,.006),point(s,1,1,.006),.019,golden,9);
  }
  for(const k of [-1,1]){
    const lip=sections.map(s=>point(s,k,1,.007));
    m.tube(lip,lip.map(()=>.017),golden,9);
  }
  // A rounded upholstered bench leaves a footwell, with one toy peeking
  // over the gathered sack behind it.
  sleighBench(m);
  loft(m,[[.191,.088,.080,-.222,-.012],[.220,.135,.114,-.219,-.012],
    [.308,.150,.121,-.222,-.018],[.384,.136,.110,-.225,-.020],[.424,.086,.078,-.227,-.017],
    [.465,.121,.094,-.230,-.014]],"#d5b48d",17);
  boxGift(m,-.266,.439,-.057,.121,.139,.098,"#aac9af",ribbon);
  sleighBear(m,-.199,.536,.030);
  tie(m,-.225,.428,.097,.65,ribbon);
  // Holly inlay is flush to the side; a single bell hangs from the prow.
  const stem=[[-.183,.266,.184],[-.118,.244,.188],[-.039,.227,.190],[.045,.226,.191],[.106,.236,.192]];
  m.tube(stem,stem.map(()=>.005),golden,5);
  for(const [x,y,dir] of [[-.134,.248,-1],[-.081,.235,1],[.019,.228,-1],[.071,.231,1]]){
    m.blade([x,y,.191],[x+.021,y+.015*dir,.197],[x+.046,y+.029*dir,.194],.012,mist,spruceGreen);
  }
  for(const [x,y] of [[-.053,.244],[-.033,.237]])oval(m,x,y,.199,.012,.012,.008,"#e68d79",7);
  rod(m,[.337,.391,.062],[.365,.378,.063],.009,golden,6);
  rod(m,[.365,.378,.063],[.365,.342,.063],.006,golden,5);
  handbell(m,.365,.303,.063,.035);
}
function gable(m,x,z,w,d,eave,peak,wall,roofColor,dx=0){
  const ridge=x+dx;
  for(const k of [-1,1]){
    const edge=x+k*w/2;
    m.tri([x+k*w*.43,eave-.010,z+d*.441],[ridge,peak-.024,z+d*.441],[x,eave-.010,z+d*.441],wall,true);
    quad(m,[edge,eave,z-d/2],[ridge,peak,z-d/2],[ridge,peak,z+d/2],[edge,eave,z+d/2],roofColor,true);
    quad(m,[edge-k*.008,eave+.021,z-d/2],[ridge,peak+.021,z-d/2],[ridge,peak+.021,z+d/2],[edge-k*.008,eave+.021,z+d/2],ivory,true);
    quad(m,[edge,eave,z+d/2],[ridge,peak,z+d/2],[ridge,peak+.021,z+d/2],[edge-k*.008,eave+.021,z+d/2],"#f1e3d0",true);
  }
}
function archWindow(m,x,base,z,w,h,rim,light){
  for(const [inset,depth,col] of [[0,0,rim],[.011,.004,light]]){
    const r=w/2-inset,b=base+inset,shoulder=base+h-w/2;
    const outline=[[x-r,b,z+depth],[x+r,b,z+depth],...Array.from({length:11},(_,i)=>[x+r*Math.cos(i*Math.PI/10),shoulder+r*Math.sin(i*Math.PI/10),z+depth])];
    outline.forEach((p,i)=>m.tri([x,shoulder-.010,z+depth],p,outline[(i+1)%outline.length],col,true));
  }
}
function lodge(m){
  softBox(m,0,.012,0,.431,.355,.292,"#ca946e");
  gable(m,0,-.004,.524,.361,.356,.640,"#d8a582","#bd886a",-.041);
  softBox(m,.142,.475,-.075,.073,.142,.081,"#b78468");
  softBox(m,.142,.610,-.075,.096,.024,.099,ivory);
  archWindow(m,-.079,.014,.148,.118,.202,"#ab765b",ribbon);
  oval(m,-.050,.093,.156,.011,.012,.006,honey,7);
  archWindow(m,.104,.142,.149,.113,.138,ivory,"#f0c486");
  block(m,.104,.205,.157,.010,.112,.007,ivory);
  rod(m,[-.036,.436,.157],[-.036,.436,.169],.041,ivory,12);rod(m,[-.036,.436,.170],[-.036,.436,.174],.029,spruceGreen,12);
  for(const k of [-1,1]){
    const points=Array.from({length:11},(_,i)=>{const t=i/10;return [-.041+(k*.257+.041)*t,.647-(.647-.359)*t-.013*Math.abs(Math.sin(t*3*Math.PI)),.181];});
    m.tube(points,points.map(()=>.010),ivory,6);
  }
}
function santa(m){
  for(const k of [-1,1])oval(m,k*.085,.040,.052,.068,.037,.080,charcoal,11);
  loft(m,[[.061,.131,.114],[.087,.169,.136],[.116,.178,.143],[.193,.184,.147],
    [.270,.159,.140,-.008],[.351,.126,.110,-.024],[.393,.090,.081,-.025]],
    k=>k<2?ivory:ribbon,18);
  oval(m,-.035,.480,0,.123,.115,.103,"#efc19f",14);
  // The beard is a single tapered mass, with a small moustache under the nose.
  loft(m,[[.322,.016,.012,-.052,.085],[.358,.064,.032,-.045,.088],[.405,.091,.041,-.040,.088],[.450,.097,.032,-.036,.078]],ivory,15);
  oval(m,-.045,.457,.109,.029,.023,.022,"#e7a78c",9);
  for(const k of [-1,1]){
    oval(m,-.039+k*.040,.498,.090,.012,.012,.007,charcoal,8);
    oval(m,-.042+k*.030,.440,.111,.037,.014,.012,ivory,8);
    m.tube([[k*.113,.320,.003],[k*.153,.272,.038],[k*.149,.305,.123]],
      [.049,.047,.038],berryRed,10);
    oval(m,k*.143,.305,.138,.038,.032,.035,"#e7d6b6",9);
  }
  place(m,snowCap,-.033,.537,-.012,.82,-.42);
  boxGift(m,-.003,.265,.155,.228,.134,.140,mist,honey);
}
function chapel(m){
  softBox(m,.072,.014,-.022,.310,.296,.286,"#e8d7bd");
  gable(m,.072,-.022,.387,.353,.302,.510,"#e7d3b5","#77909a");
  softBox(m,-.132,.014,.067,.170,.463,.176,"#dfcbb0");
  softBox(m,-.132,.468,.067,.200,.025,.202,ivory);
  for(const x of [-.199,-.065])for(const z of [.001,.133]){
    block(m,x,.543,z,.023,.108,.024,"#a3937d");
  }
  handbell(m,-.132,.504,.069,.039);
  const eaves=[[-.248,.604,-.046],[-.016,.604,-.046],[-.016,.604,.180],[-.248,.604,.180]];
  eaves.forEach((p,i)=>m.tri(p,eaves[(i+1)%4],[-.132,.860,.070],i%2?"#afc6c9":powder,true));
  oval(m,-.132,.859,.070,.021,.022,.021,honey,8);
  archWindow(m,-.132,.019,.158,.077,.176,biscuit,spruceGreen);
  for(const x of [.038,.148])archWindow(m,x,.124,.123,.061,.113,"#ae977a","#f7cf91");
}
function mailbox(m){
  const c="#bb5751";
  lathe(m,0,0,[[.136,.011],[.153,.035],[.141,.063],[.114,.086],[.114,.336],[.122,.373],[.117,.414]],16,
    (_,j)=>j<3?spruceGreen:c,.88);
  lathe(m,0,0,[[.145,.402],[.151,.424],[.139,.452],[.099,.490],[.038,.507]],16,
    (_,j)=>j<1?c:ivory,.89);
  softBox(m,0,.328,.108,.154,.038,.024,charcoal);
  softBox(m,0,.365,.120,.168,.014,.037,c);
  // A single pale envelope with a red seal is enough to read as a postbox.
  block(m,0,.211,.106,.126,.082,.013,"#f0e0bf");
  m.tri([-.059,.247,.116],[.059,.247,.116],[0,.210,.118],ivory,true);
  oval(m,0,.210,.121,.014,.014,.006,ribbon,7);
  rod(m,[.084,.357,-.018],[.144,.523,-.019],.010,honey,6);
  quad(m,[.140,.502,-.02],[.222,.507,-.016],[.222,.551,-.016],[.149,.548,-.02],ribbon,true);
}
function icePond(m){
  lathe(m,0,0,[[.307,.010],[.360,.028],[.368,.047],[.341,.060]],24,ivory,.70);
  disc(m,0,.051,0,.333,.009,"#aed6dc",22,.69);
  const skater=makeForm();penguinBody(skater);
  for(const side of [-1,1]){
    skater.tube([[side*.105,.254,0],[side*.169,.287,.010],[side*.218,.323,-.008]],[.040,.027,.009],"#465b65",9);
    block(skater,side*.068,.007,.052,.027,.014,.109,"#8a9da5");
  }
  const yaw=-.57,c=Math.cos(yaw),s=Math.sin(yaw);
  const pt=([x,y,z])=>[-.051+.87*(x*c+z*s)+.091*y,.059+.87*y,-.021+.87*(z*c-x*s)];
  for(const [a,b,d,col] of skater.faces)m.tri(pt(a),pt(b),pt(d),col);
  const glide=Array.from({length:16},(_,i)=>{const a=-.49+i*.152;return [.203*Math.cos(a),.065,.143*Math.sin(a)];});
  m.tube(glide,glide.map((_,i)=>.002+.005*Math.sin(i*Math.PI/15)),ivory,5);
}

const designs={
  "peppermint-cane":candySet,"mistletoe-bow":mistletoe,"santa-cap":hatSet,"ribbon-gifts":gifts,
  "twin-bells":bells,"icing-star":biscuitSet,"pine-cone":coneSet,
  "frost-grass":frostGrass,snowdrops,"holly-sprig":holly,"christmas-rose":christmasRose,
  "bell-deer":paintedDeer,"scarf-snowman":snowman,"lantern-penguin":penguin,nutcracker:soldier,
  "sweet-stocking":stocking,"winter-cocoa":cocoa,"ginger-friend":biscuitPerson,
  "christmas-fir":tree,"gift-sleigh":sleigh,"ginger-lodge":lodge,"santa-workshop":santa,
  "alpine-chapel":chapel,"snow-post":mailbox,"skating-pond":icePond
};
const cache=new Map();
export function winterMesh(id){
  if(!Object.hasOwn(designs,id))return null;
  if(!cache.has(id)){const f=makeForm();designs[id](f);cache.set(id,f.faces);}
  return cache.get(id);
}

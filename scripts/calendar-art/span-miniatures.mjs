// Offline models for the two-day miniatures and repeatable five-day landscapes.
// X follows the calendar row, Y is height, Z comes towards the viewer.
import fs from 'node:fs';
import {makeForm} from '../../apps/web/src/home/grove/woodland.js';
import {block,disc,lathe,oval,quad,rod} from '../../apps/web/src/home/grove/miniatures.js';
import {ShapeUtils,Vector2} from '../../apps/web/src/home/grove/v1/three.module.min.js';
import {spanViews} from '../../apps/web/src/home/grove/spring-spans.js';
import {winterPlates} from '../../apps/web/src/home/grove/winter-plates.js';

const tau=Math.PI*2;
const samples=(n,f)=>Array.from({length:n+1},(_,i)=>f(i/n));
const tube=(m,points,r,color,sides=9)=>m.tube(points,points.map(()=>r),color,sides);
const ochre='#d4a86c',brass='#efc989',cream='#ffedca',mint='#85c7b6',teal='#5d9f9c',red='#d68373',dark='#657a73',snow='#f9f9ef';
function extrude(m,profile,near,far,point,face,edge=face){
  const A=profile.map(([u,v])=>point(u,v,near)),B=profile.map(([u,v])=>point(u,v,far));
  for(const [i,j,k] of ShapeUtils.triangulateShape(profile.map(p=>new Vector2(...p)),[])){
    m.tri(A[i],A[j],A[k],face,true);m.tri(B[k],B[j],B[i],face,true);
  }
  for(let i=0;i<A.length;i++){const j=(i+1)%A.length;quad(m,A[i],B[i],B[j],A[j],edge,true);}
}
const xy=(x,y,z)=>[x,y,z];
function wheel(m,x,y,z,r){
  const side=Math.sign(z),shell=(at,thick,radius,color)=>rod(m,[x,y,at],[x,y,at+side*thick],radius,color,18);
  shell(z,3.4,r,dark);shell(z+side*3.4,1.3,r*.78,ochre);shell(z+side*4.7,.5,r*.56,'#9b8265');
  const front=z+side*5.4;
  for(let j=0;j<6;j++){const a=j*tau/6;rod(m,[x,y,front],[x+.59*r*Math.cos(a),y+.59*r*Math.sin(a),front],.76,brass);}
  shell(front,.9,r*.22,cream);
}
function canopy(m,x0,x1,y,depth,colors,n){
  // Barrel-vaulted roof: real thickness along both eaves and a broad, lit crown.
  const section=[[-depth,-2.3],[-depth,1],[-depth*.65,4.1],[0,5.1],[depth*.65,4.1],[depth,1],[depth,-2.3],[0,.4]];
  for(let i=0;i<n;i++)extrude(m,section,x0+(x1-x0)*i/n,x0+(x1-x0)*(i+1)/n,(z,h,x)=>[x,y+h,z],colors[i%colors.length]);
  for(const z of [-depth,depth])rod(m,[x0,y-.7,z],[x1,y-.7,z],1.4,brass,10);
}
function train(){
  const m=makeForm();
  for(let x=27;x<214;x+=14)block(m,x,.75,0,5,1.8,35,'#c5a786');
  for(const z of [-13,13])rod(m,[22,2.7,z],[216,2.7,z],1.45,'#8c9d91',9);
  block(m,75,15,0,85,5.8,31,'#bb8568');block(m,75,18.5,0,83,2,32,brass);
  for(const z of [-13,13])for(const [x,r] of [[45,7],[65,10],[87,10],[105,8]])wheel(m,x,r+3,z,r);
  rod(m,[65,12,19.8],[105,10.7,19.8],1.85,'#e5a485');
  m.tube([[38,28,0],[41,28,0],[83,28,0],[88,28,0]],[9.5,12.2,12.9,10.7],mint,18);
  for(const x of [44,68,80])rod(m,[x,28,0],[x+2.2,28,0],12.9,x===44?teal:brass,18);
  rod(m,[36,28,0],[39,28,0],9.0,teal,16);oval(m,35,28,0,2.3,5.5,5.5,cream,12);
  lathe(m,56,0,[[6,37],[4.6,39],[4.6,46],[7.5,48.5],[7.5,51],[6,52.3]],14,'#608985');disc(m,56,52.1,0,5.1,.65,'#596f6a',14);
  oval(m,74,39,0,5.4,4.2,5.2,brass,12);
  block(m,99,26,0,25,15,27,teal);
  for(const x of [86,111])for(const z of [-12.8,12.8])block(m,x,40,z,3.7,20,3.9,teal);
  for(const z of [-13,13])block(m,99,33,z,26,2,3,brass);
  block(m,104,34,0,8,3,20,'#d99179');
  canopy(m,80,119,50,17.5,[red],1);
  for(const z of [-14,14]){
    block(m,101,26,z,14,7,1.2,'#93c6b8');
    rod(m,[95,28,z+Math.sign(z)],[107,28,z+Math.sign(z)],.65,cream);
  }
  oval(m,82,39,-2,3.4,5.6,3.4,brass,10);
  rod(m,[115,12,0],[135,12,0],2.4,'#8b8777');
  // Open passenger compartment, slats, brass rail and striped canopy.
  block(m,170,13,0,69,5.2,30,'#a88262');block(m,170,16.8,0,70,2.8,33,mint);
  for(const x of [145,194])for(const z of [-13,13])wheel(m,x,10,z,7.1);
  for(const x of [142,198])for(const z of [-12.5,12.5])block(m,x,31,z,3.4,28,3.4,ochre);
  for(const x of [151,181]){block(m,x,21,0,12,4.7,22,red);block(m,x+5,25,0,3.6,9,22,'#d88a77');}
  for(const z of [-15,15]){block(m,169,19.8,z,67,5,2.4,teal);rod(m,[136,23,z],[202,23,z],1.25,brass);}
  canopy(m,131,207,43,18.3,[cream,'#e6a18b'],8);
  oval(m,51,56,-1,4,2.7,3.4,'#f6edd8');oval(m,45,59,-1,5,2.9,3.8,'#fbf2de');
  return m;
}
function coaster(){
  const m=makeForm(),knots=[[-8,13],[12,13],[105,44],[205,11],[295,34],[385,12],[478,43],[588,13],[608,13]];
  function height(x){
    const i=knots.findIndex(p=>p[0]>=x);
    if(i<=0)return i===0?knots[0][1]:knots.at(-1)[1];
    const [a,h]=knots[i-1],[b,k]=knots[i],t=(x-a)/(b-a);
    return h+(k-h)*(.5-.5*Math.cos(Math.PI*t));
  }
  const mid=x=>3.5*Math.sin(x*tau/600);
  const rail=(x,side,dy=0)=>[x,height(x)+dy,mid(x)+12.8*side];
  for(const side of [-1,1]){
    let prev;
    for(const x of [10,48,88,128,167,207,248,291,335,378,420,462,505,548,590]){
      const z=mid(x)+side*12.8,h=height(x);
      block(m,x,1.4,z,8,2.8,8,'#c8b796');
      rod(m,[x,1,z],[x,h-2,z],2.7,side<0?'#9fb4a8':'#7da99e',8);
      if(prev&&Math.max(h,height(prev))>20)rod(m,[prev,4,mid(prev)+side*12.8],[x,h-5,z],1.55,'#c1aa88',7);
      prev=x;
    }
    tube(m,samples(110,t=>rail(-8+t*616,side)),2.65,side<0?'#e3a58d':'#de8d75',11);
    tube(m,samples(110,t=>rail(-8+t*616,side,-4.3)),1.5,'#ba886d',8);
  }
  for(let x=5;x<600;x+=10)rod(m,rail(x,-1,-2.7),rail(x,1,-2.7),1.65,brass);
  for(const [x,color] of [[80,red],[103,'#76b8ac'],[126,'#e5b864']]){
    const car=makeForm();
    block(car,0,9,0,19,4.5,21,color);
    for(const side of [-1,1])extrude(car,[[-10,8],[-9,16],[-6,16],[-3,12],[4,12],[7,16],[10,16],[9,8]],side*9,side*11,xy,color);
    block(car,2,11.5,0,6,3,14,'#edc6a0');block(car,5,13.5,0,2.3,5,14,'#bd8977');
    for(const axle of [-6,6])for(const side of [-1,1])rod(car,[axle,5.3,side*11],[axle,5.3,side*14],2.9,dark);
    const slope=(height(x+6)-height(x-6))/12,angle=Math.atan(slope);
    const turn=(mid(x+6)-mid(x-6))/12;
    const place=([u,v,w])=>[x+u*Math.cos(angle)-v*Math.sin(angle),height(x)+u*Math.sin(angle)+v*Math.cos(angle),mid(x)+w+u*turn];
    for(const [a,b,c,paint] of car.faces)m.tri(place(a),place(b),place(c),paint);
  }
  return m;
}
function sparkle(m,x,y,z,r){
  const rim=[[0,1],[.16,.19],[.8,0],[.15,-.16],[0,-1],[-.16,-.18],[-.8,0],[-.15,.17]];
  for(let j=0;j<rim.length;j++){
    const point=([u,v])=>[x+r*u,y+r*v,z];
    m.tri([x,y,z+r*.16],point(rim[j]),point(rim[(j+1)%rim.length]),j%3?'#e2b768':'#f5d492',true);
  }
}
function broom(){
  const m=makeForm(),colors=['#d6a45f','#e5b974','#c8975b','#ddae67','#c28d58'];
  // A bound sheaf tapers along its axis. Thick bundles overlap in depth.
  for(let j=0;j<18;j++){
    const a=tau*j/18,c=Math.cos(a),s=Math.sin(a),tip=29+3.4*Math.sin(j*2.7);
    m.tube([[tip,11+7.2*c,14*s],[48,15+7.6*c,15*s],[67,19+7*c,14*s],[85,23+4.4*c,8.3*s],[100,26,0]],
      [1.1,4.4,5.8,4.4,2.3],colors[j%5],9);
  }
  m.tube([[34,12,0],[55,16,0],[77,21,0],[94,24,0],[101,26,0]],[4,10,10,6.4,3.6],'#d1a060',12);
  for(const x of [87,94]){
    const t=(x-87)/7;
    tube(m,samples(26,f=>[x-1.8*Math.cos(tau*f),23.9+2*t+(7.1-t)*Math.cos(tau*f),(11-2.8*t)*Math.sin(tau*f)]),1.65,t?'#dfb878':'#a36761',8);
  }
  m.tube([[94,25,0],[110,26.5,0],[134,28,-1],[151,31,-1.4],[178,40,-.6],[195,42,0],[208,39,1]],
    [4.5,4.5,4.1,3.7,3.55,3.4,2.4],'#a67a56',12);
  // Off-centre crown and a rolled, undulating brim with a visible underside.
  const cx=131,cy=30,n=32;
  const brim=(r,y)=>samples(n,t=>{const a=t*tau;return [cx+r*26*Math.cos(a),cy+y+r*(1.7*Math.sin(2*a)+1.4*Math.cos(3*a)),r*17.4*Math.sin(a)];});
  const rings=[brim(.40,-2),brim(.99,-1.9),brim(1,.5),brim(.68,1.1),brim(.40,1.4)];
  for(let k=1;k<rings.length;k++)for(let j=0;j<n;j++)quad(m,rings[k-1][j],rings[k][j],rings[k][j+1],rings[k-1][j+1],['#614862','#755472','#94709a','#9876a2'][k-1],true);
  const crown=[[0,0,13.6],[.4,4,13],[2.5,12,8.9],[7,20,5.4],[13,23,3.4],[19,22,2],[23,19,.45]].map(([dx,dy,r])=>samples(22,t=>[cx+dx+r*Math.cos(t*tau),cy+dy,r*.84*Math.sin(t*tau)]));
  for(let k=1;k<crown.length;k++)for(let j=0;j<22;j++)quad(m,crown[k-1][j],crown[k][j],crown[k][j+1],crown[k-1][j+1],k===1?'#c38e73':'#85628f',true);
  for(let k=0;k<7;k++){
    const z=(k-3)*3.2;
    const y0=16+.8*Math.sqrt(Math.max(0,45-z*z*.3));
    tube(m,[[33+k*1.5,12+Math.sqrt(60-z*z*.4),z],[55,y0+4,z+.6],[76,25+.45*Math.sqrt(60-z*z*.4),z*.8],[86,27.5,z*.60]],.58,k%2?'#c99a5b':'#edc67e',6);
  }
  sparkle(m,176,29,2.5,3.7);sparkle(m,166,21,1.8,2.2);
  block(m,cx-1,cy+2.7,11.2,6.6,4.7,1.5,brass);block(m,cx-1,cy+2.7,12.1,3.2,2,.6,'#87625f');
  return m;
}

function paving(m,x,y,z,rx,rz,h,color,phase){
  const rings=[[.88,0],[1,h*.24],[.95,h*.65],[.74,h]].map(([r,dy])=>samples(9,t=>{
    const a=phase+t*tau,variation=1+.075*Math.sin(3*a+.45);
    return [x+rx*r*Math.cos(a)*variation,y+dy,z+rz*r*Math.sin(a)*variation];
  }));
  for(let j=0;j<9;j++){
    for(let k=1;k<rings.length;k++)quad(m,rings[k-1][j],rings[k][j],rings[k][j+1],rings[k-1][j+1],color,true);
    m.tri([x,y+h,z],rings[3][j],rings[3][j+1],color,true);
  }
}
function pumpkin(m,x,base,z,r,face=true){
  const n=64,c=r*.90+base;
  const shape=(theta,phi)=>{
    const lobe=1+.068*Math.cos(8*theta),radius=r*Math.cos(phi)*lobe;
    return [x+radius*Math.cos(theta),c+r*.88*Math.sin(phi),z+radius*.84*Math.sin(theta)];
  };
  const rings=samples(12,t=>samples(n,u=>shape(u*tau,(t-.5)*Math.PI)));
  const flesh=['#f2ac5b','#eca255','#de964d','#d68b48','#d98f4b','#e69b50','#eba254','#f1ac59'];
  for(let i=0;i<12;i++)for(let j=0;j<n;j++)quad(m,rings[i][j],rings[i][j+1],rings[i+1][j+1],rings[i+1][j],flesh[j%8],true);
  m.tube([[x,c+r*.72,z],[x+.03*r,c+r*.97,z],[x+.30*r,c+r*1.14,z-.08*r]],[r*.17,r*.13,r*.082],'#81905c',8);
  m.blade([x,c+r*.84,z],[x-.32*r,c+r*.94,z+.1*r],[x-.52*r,c+r*.78,z+.13*r],r*.16,'#9dab69','#899967');
  if(face){
    // Carved features follow the front lobe. The small amber inner faces catch candlelight.
    const front=(u,v)=>{
      const w=Math.sqrt(Math.max(.01,1-u*u-v*v));
      const vy=.929*v+.370*w,vz=.929*w-.370*v;
      const pt=shape(Math.atan2(.966*vz+.259*u,.966*u-.259*vz),Math.asin(vy));
      return [pt[0]-.018*r,pt[1]+.047*r,pt[2]+.125*r];
    };
    for(const [u,v] of [[-.34,.13],[.32,.16]])m.tri(front(u-.155,v-.10),front(u+.015,v+.175),front(u+.15,v-.075),'#78543e',true);
    const smile=[[-.41,-.12],[-.19,-.20],[-.05,-.16],[.04,-.23],[.23,-.18],[.41,-.10],[.28,-.35],[.01,-.41],[-.25,-.33]];
    for(const [i,j,k] of ShapeUtils.triangulateShape(smile.map(p=>new Vector2(...p)),[]))m.tri(front(...smile[i]),front(...smile[j]),front(...smile[k]),'#885841',true);
  }
}
function lantern(m,x,y,z,s,post=true){
  if(post){
    m.tube([[x,y,z],[x,y+22*s,z],[x+1*s,y+29*s,z],[x+5*s,y+31*s,z],[x+8*s,y+29*s,z],[x+8*s,y+26*s,z]],
      [1.65,1.4,1.25,1.15,1.0,.9].map(v=>v*s),'#7c7066',8);
    x+=8*s;y+=16*s;
  }
  const levels=(rows,color)=>lathe(m,x,z,rows.map(([rr,h])=>[rr*s,y+h*s]),6,color,1,.3);
  levels([[2,0],[4,1.8],[3.8,3]],'#8d795d');levels([[2.6,2],[3.8,8.8]],'#ffcf7c');levels([[4.7,8.7],[4.9,9.7],[1.1,13]],'#927763');
  for(let j=0;j<6;j++){const a=.3+j*tau/6;rod(m,[x+2.8*s*Math.cos(a),y+2*s,z+2.8*s*Math.sin(a)],[x+3.9*s*Math.cos(a),y+9*s,z+3.9*s*Math.sin(a)],.46*s,'#a28967');}
}
function walk(){
  const m=makeForm(),spine=x=>8*Math.sin(x*tau/300)+3*Math.sin(x*tau/150);
  const stones=['#d6b8a3','#dfc9b6','#c8b4b8','#d0b9ad','#e5d2bb','#cfb9a5'];
  for(let row=-1;row<=1;row++){
    for(let i=0;i<32;i++){
      const x=(i+.48)*18.75+(row===0?5:0)+1.4*Math.sin(i*2.1+row);
      const z=spine(x)+row*8.7+1.4*Math.sin(i*2.6+row);
      paving(m,x,.06,z,7.4+1.1*Math.cos(i+row),3.7+.45*Math.sin(i*.7),.92,stones[(i*5+row+7)%6],i*.93+row);
    }
  }
  for(const [i,[x,r]] of [[39,13.6],[115,8.2],[216,10.8],[307,15.8],[425,8.9],[531,12.5]].entries()){
    const side=i%2?1:-1,z=spine(x)+side*(15+r*.60);
    pumpkin(m,x,.1,z,r);
    if(i===0||i===3||i===5)pumpkin(m,x+r+6,.1,z+side*2,i===3?7.5:5.1,false);
    if(i===2||i===5)lantern(m,x-15,.2,z+side*2,.80);
    for(let j=0;j<3;j++){
      const xx=x-9-j*5,zz=z-side*(3+j*1.2);
      m.blade([xx,.35,zz],[xx+2,1.3,zz-2.4],[xx+6,.5,zz-3.8],2.1,j%2?'#cc9657':'#cb8854','#a9744e');
    }
  }
  return m;
}
function gift(m,x,y,z,w,h,d,paper,ribbon){
  block(m,x,y+h/2,z,w,h,d,paper);block(m,x,y+h,z,w+1.3,2.2,d+1.3,paper);
  block(m,x,y+h/2,z,w*.19,h+2.6,d+1.5,ribbon);block(m,x,y+h/2,z,w+1.6,h+2.7,d*.15,ribbon);
  for(const sign of [-1,1])m.tube([[x,y+h+2,z],[x+sign*w*.24,y+h+6.5,z-.8],[x+sign*w*.32,y+h+5.8,z-.2],[x+sign*w*.25,y+h+3,z+.9],[x,y+h+2,z]],
      [1,1.3,1.3,1.1,.8],ribbon,7);
}
function sleigh(){
  const m=makeForm(),wine='#ac615b',lacquer='#c77768';
  for(const z of [-14,14]){
    tube(m,[[115,11,z],[116,6,z],[119,4,z],[127,3,z],[194,3,z],[202,4,z],[209,9,z],[211,13,z]],2.6,ochre,12);
    for(const x of [140,181])rod(m,[x-4,4,z],[x,14,z],2.7,brass);
  }
  block(m,162,14,0,59,6,28,wine);block(m,164,18,0,53,4,28,'#b68b69');
  const side=[[118,31],[119,35],[123,36],[128,31],[129,26],[133,24],[144,22],[171,23],[178,26],[184,34],[188,42],[194,45],[199,43],[196,40],[194,38],[195,26],[192,18],[186,14],[175,12],[141,12],[132,16],[126,22],[122,30]];
  for(const z of [-16,16]){
    extrude(m,side,z-2.1,z+2.1,xy,lacquer,wine);
    tube(m,side.slice(0,15).map(([x,y])=>[x,y+.2,z]),1.25,brass,9);
    tube(m,[[134,17,z+1.8],[146,14.4,z+1.8],[173,14.5,z+1.8],[184,17,z+1.8]],1.05,'#e5b782',8);
  }
  block(m,181,25,0,6,12,26,wine);
  gift(m,158,20.6,-6,19,15,16,'#94b394','#dfb877');gift(m,178,21,4,16,20,17,'#e1bd93','#c07165');gift(m,155,36.6,-5,12,9,11,'#c98173','#f0c88b');
  for(const [i,z] of [11,6].entries())tube(m,[[51,27-i*2,z],[75,19-i,10],[99,15-i,10],[119,16-i,12],[135,21-i,15]],i?.75:1.05,i?'#d3ab84':'#a5795b');
  return m;
}
function fir(m,x,y,z,h){
  block(m,x,y+h*.13,z,h*.1,h*.26,h*.1,'#988770');
  for(let i=0;i<3;i++){
    const base=y+h*(.13+i*.21),r=h*(.29-i*.055),tip=base+h*(.48-i*.018);
    lathe(m,x,z,[[r*.81,base],[r,base+h*.035],[r*.10,tip]],9,['#83a796','#759987','#739181'][i],1,.25*i);
    lathe(m,x,z,[[r*.74,base+h*.13],[r*.76,base+h*.154],[r*.09,tip+h*.025]],9,'#eef4ea',1,.25*i);
  }
}
function cottage(m,x,z,s,wall,trim,withTower,yBase,zYaw){
  const point=(xx,yy,zz)=>[x+s*(xx-zYaw*zz),yBase+s*yy,z+s*(zz+zYaw*xx)];
  const house=(profile,front,back,paint,edge=paint)=>extrude(m,profile,front,back,point,paint,edge);
  house([[-19,1],[18,1],[18,21],[-2,36],[-19,20]],-14,14,wall);
  for(const profile of [[[-23,18],[-2,39],[0,36],[-20,17]],[[-2,39],[23,21],[22,18],[-2,35]]]){
    house(profile,-18,18,trim);house(profile.map(([a,b])=>[a,b+2.5]),-18.8,19.1,snow,'#d4dfe0');
  }
  house([[6,28],[12,28],[12,45],[6,45]],-7,-2,trim);house([[4.8,43],[13.3,43],[13.3,46],[4.8,46]],-8.3,-.8,snow);
  function panel(left,bottom,w,h,paint){
    house([[left,bottom],[left+w,bottom],[left+w,bottom+h],[left,bottom+h]],14.2,15.7,paint);
  }
  panel(-16,9,7.4,8.6,trim);panel(3.4,9,8.2,8.8,trim);
  for(const pos of [-15.2,4.3]){
    const a=point(pos,10,15.9),b=point(pos+5.7,16.5,15.9);
    quad(m,a,point(pos+5.7,10,15.9),b,point(pos,16.5,15.9),'#ffd98f',true);
    rod(m,point(pos+2.7,10,16),point(pos+2.7,16.5,16),.44*s,trim,6);
    rod(m,point(pos-.5,9,16.5),point(pos+6.1,9,16.5),1.1*s,snow,8);
  }
  panel(-6,1,7,12,trim);
  // The left wall has a recessed window and its own sill in the returning plane.
  function sideWindow(x,depth,width,bottom,height,paint){
    const z1=depth-width/2,z2=depth+width/2;
    quad(m,point(x,bottom,z1),point(x,bottom,z2),point(x,bottom+height,z2),point(x,bottom+height,z1),paint,true);
  }
  sideWindow(-19.15,-1,9,7,9,trim);sideWindow(-19.35,-1,6.6,8,6.9,'#f6cc87');
  rod(m,point(-19.55,8,-1),point(-19.55,15,-1),s*.42,trim,6);
  rod(m,point(-19.7,7,-5.8),point(-19.7,7,3.8),s*.8,snow,8);
  if(withTower){
    const [tx,,tz]=point(18,0,-2);
    block(m,tx,yBase+14*s,tz,8*s,28*s,9*s,'#d5bda3');
    lathe(m,tx,tz,[[8.2*s,yBase+28*s],[8.3*s,yBase+30*s],[.6*s,yBase+47*s]],4,'#8998a5',1,.78);
    lathe(m,tx,tz,[[6.2*s,yBase+34*s],[.4*s,yBase+48*s]],4,snow,1,.78);
  }
}
function village(){
  const m=makeForm();
  const cottages=[[48,-14,1.00,4.3,-.24],[153,15,.77,3.0,.26],
    [269,-14,1.03,6.4,-.37],[410,11,.87,3.6,.17],[537,-8,.97,5.2,-.15]];
  for(const [i,[x,z,s,rise,turn]] of cottages.entries()){
    const wall=['#cfb194','#d6a28a','#c5b69b','#cfa79a','#c8b596'][i];
    const trim=i%2?'#aa766b':'#8c9aa5';
    // Irregular drifts sit on the calendar's existing wind-carved snow surface.
    oval(m,x,.30,z,30*s,rise+1.3,21*s,'#e4ecec',18);
    oval(m,x-8,rise*.56,z+4,20*s,rise*.63,12*s,'#f5f7ee',15);
    cottage(m,x,z,s,wall,trim,i===2||i===4,rise,turn);
    const side=i%2?-1:1;
    fir(m,x+22,.7,z-side*11,i%2?18:25);
    if(i!==1)fir(m,x+45,.5,z+side*6,i%2?16:21);
    if(i%2===0){
      const px=x-25,pz=z+12;rod(m,[px,.5,pz],[px,13,pz],1.2,'#92978b',7);lantern(m,px,12,pz,.66,false);
    }
    for(let j=0;j<5;j++){
      const xx=x+(i%2?-1:1)*(4+j*3.3),zz=z+17+j*1.4+(j%2?1.6:-1.6);
      oval(m,xx,.45,zz,1.7,.32,1.15,'#c7d5db',8);
    }
  }
  return m;
}
const scenes={'park-train':train,coaster,'witch-broom':broom,'pumpkin-walk':walk,'reindeer-sleigh':sleigh,'snow-village':village};
const [name,file]=process.argv.slice(2),form=scenes[name]();
let overlay='';
if(name==='reindeer-sleigh'){
  const deer=winterPlates.match(/<symbol id="art-bell-deer"[\s\S]*?<\/symbol>/)[0];
  overlay='<defs>'+deer+'</defs><use href="#art-bell-deer" x="22" y="-60" width="78" height="70"/>';
}
fs.writeFileSync(file,JSON.stringify({faces:form.faces,overlay,view:spanViews[name]}));

import {groundCover,drawGroundCover} from "./ground-cover.js";
import {clearDateInk,projectedModel,swatchFractions,mainOrigin} from "./miniature-layout.js";
import {weekdayDateGap} from "./april-design.js";
import {collectionFor,companionIndex} from "./seasons.js";
import {drawSnow,snowfield} from "./snowfield.js";
import {accessoryMesh,accessoryCorner,scatterAccents} from "./accessories.js";
import {woodlandMesh} from "./woodland.js";
import {
  WebGLRenderer, Scene, OrthographicCamera, Mesh, MeshBasicMaterial, BufferGeometry,
  BufferAttribute, Float32BufferAttribute, Vector3, BoxGeometry, CylinderGeometry, IcosahedronGeometry,
  DodecahedronGeometry, Color, Euler, Matrix4, Matrix3, Quaternion, Raycaster, Vector2
} from "./v1/three.module.min.js";
import {spanPlacement} from "./spring-spans.js";
import {seedOf,seeded,tier,firstTreeCount} from "./calendar.js";
import {companionBeds} from "./art.js";

const primitives = {
  cube:new BoxGeometry(1,1,1),
  trunk:new CylinderGeometry(.83,1,1,9), pole:new CylinderGeometry(1,1,1,10),
  cone:new CylinderGeometry(0,1,1,7), frond:new CylinderGeometry(0,1,1,3),
  crown:new IcosahedronGeometry(1,0), leaf:new DodecahedronGeometry(1,0)
};
for (const key of Object.keys(primitives)) {
  const original=primitives[key];
  if(original.index) {primitives[key]=original.toNonIndexed();original.dispose();}
}
const tintCache=new Map(), axis=new Vector3(0,1,0);
const light=new Vector3(.62,1,-.46).normalize();
// The sun remains directional, with the broad fill of a bright spring sky.
const daylight=n=>.68+.38*Math.max(0,n.dot(light))+.045*n.y;

// Bake the facets and their daylight colour once per month. All plots share one mesh.
class PlotMesh {
  constructor(){
    this.position=[];this.color=[];this.day=[];this.layer=[];this.center=[];
    this.base=0;this.verts=[new Vector3(),new Vector3(),new Vector3()];
    this.leafMatrix=new Matrix3();this.leafNormal=new Vector3();this.matrix=new Matrix4();this.pos=new Vector3();this.scale=new Vector3();
    this.rot=new Quaternion();this.euler=new Euler();this.edge=new Vector3();this.normal=new Vector3();
  }
  plot(day,x,z,layer=0){this.id=day;this.cx=x;this.cz=z;this.kind=layer;}
  part(type,x,y,z,sx,sy,sz,hex,rx=0,ry=0,rz=0,quaternion=null){
    this.pos.set(this.cx+x,this.base+y,this.cz+z);this.scale.set(sx,sy,sz);
    this.matrix.compose(this.pos,quaternion||this.rot.setFromEuler(this.euler.set(rx,ry,rz)),this.scale);
    const points=primitives[type].attributes.position;
    const foliage=type==="leaf"||type==="crown";
    if(foliage)this.leafMatrix.getNormalMatrix(this.matrix);
    if(!tintCache.has(hex))tintCache.set(hex,new Color(hex));
    const col=tintCache.get(hex);
    for(let i=0;i<points.count;i+=3){
      for(let j=0;j<3;j++)this.verts[j].fromBufferAttribute(points,i+j).applyMatrix4(this.matrix);
      const [a,b,c]=this.verts;
      this.normal.subVectors(b,a).cross(this.edge.subVectors(c,a)).normalize();
      const faceLight=daylight(this.normal);
      for(let j=0;j<3;j++){
        const v=this.verts[j];
        // A little curved light across each facet gives the foliage a softer volume.
        let f=faceLight;
        if(foliage){
          this.leafNormal.fromBufferAttribute(points,i+j).applyMatrix3(this.leafMatrix).normalize();
          f=.52*faceLight+.48*daylight(this.leafNormal);
        }
        this.position.push(v.x,v.y,v.z);this.color.push(col.r*f,col.g*f,col.b*f);
        this.day.push(this.id);this.layer.push(this.kind);this.center.push(this.cx,this.cz);
      }
    }
  }
  groundShadow(rootX,rootZ,reach,halfWidth,grass){
    // One feathered patch per planted plot. Its edge has exactly the sunlit
    // turf colour, and its centre sits just down-sun of the root.
    const direction=new Vector2(-light.x,-light.z).normalize();
    const turf=new Color(grass).multiplyScalar(daylight(axis));
    const profile=[[0,.65],[.38,.73],[.74,.92],[1,1]];
    const rings=profile.map(([radius,brightness])=>{
      const ring=[];
      for(let i=0;i<18;i++){
        const angle=-i*Math.PI*2/18;
        const along=reach*(.40+radius*Math.cos(angle));
        const across=halfWidth*radius*Math.sin(angle);
        ring.push([this.cx+rootX+along*direction.x-across*direction.y,
          this.base+.003,this.cz+rootZ+along*direction.y+across*direction.x,brightness]);
      }
      return ring;
    });
    const emit=v=>{
      this.position.push(v[0],v[1],v[2]);this.color.push(turf.r*v[3],turf.g*v[3],turf.b*v[3]);
      this.day.push(this.id);this.layer.push(2);this.center.push(this.cx+rootX,this.cz+rootZ);
    };
    for(let r=1;r<rings.length;r++){
      const inner=rings[r-1],outer=rings[r];
      for(let i=0;i<outer.length;i++){
        const j=(i+1)%outer.length;
        emit(inner[i]);emit(outer[i]);emit(outer[j]);
        if(r>1){emit(inner[i]);emit(outer[j]);emit(inner[j]);}
      }
    }
  }
  surface(a,b,c,hex,topFace=false){
    // The stump has hand-shaped cross sections; keep its bark open to the light.
    const v=this.verts;
    v[0].fromArray(a);v[1].fromArray(b);v[2].fromArray(c);
    const normal=this.normal.subVectors(v[1],v[0]).cross(this.edge.subVectors(v[2],v[0])).normalize();
    const order=topFace&&normal.y<0?[0,2,1]:[0,1,2],triangle=[a,b,c];
    if(order[1]===2)normal.multiplyScalar(-1);
    // Watercolor reliefs carry daylight pigments at their vertices. The same
    // GPU vertex-color interpolation shades them in the existing draw call.
    const painted=Array.isArray(hex),shade=painted?1:daylight(normal);
    for(const i of order){
      const [px,py,pz]=triangle[i],pigment=painted?hex[i]:hex;
      if(!tintCache.has(pigment))tintCache.set(pigment,new Color(pigment));
      const color=tintCache.get(pigment);
      this.position.push(this.cx+px,this.base+py,this.cz+pz);this.color.push(color.r*shade,color.g*shade,color.b*shade);
      this.day.push(this.id);this.layer.push(this.kind);this.center.push(this.cx,this.cz);
    }
  }
  branch(a,b,r,color){
    const delta=new Vector3(b[0]-a[0],b[1]-a[1],b[2]-a[2]);
    const len=delta.length(),q=new Quaternion().setFromUnitVectors(axis,delta.normalize());
    this.part("trunk",(a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2,r,len,r,color,0,0,0,q);
  }
  geometry(){
    const g=new BufferGeometry();
    for(const [name,values,size] of [["position",this.position,3],["color",this.color,3],["aDay",this.day,1],["aLayer",this.layer,1],["aCenter",this.center,2]]){
      g.setAttribute(name,new Float32BufferAttribute(values,size));
    }
    g.computeBoundingSphere();return g;
  }
}

const turfs=["#bad280","#a7c67c","#a7c989","#bbcf88","#a8c680","#bdd695","#b3ce8a"];
const bark="#8b6950", barkLight="#bb9268";
const top=.174;
function plotLayers(day,collection){
  return collection?[
    [.061,.119,.064,collection.base],[.121,.031,.042,collection.rim],[.151,.046,.031,collection.paving(day.date)]
  ]:[
    [.060,.118,.067,"#b29b75"],[.123,.037,.040,"#a5b474"],[.153,.042,.031,turfs[seedOf(day.date)%turfs.length]]
  ];
}
function buildPlotBase(builder,day,width,depth,collection){
  builder.base=0;builder.kind=0;
  for(const [y,h,inset,paint] of plotLayers(day,collection)){
    builder.part("cube",0,y,0,width-inset,h,depth-inset,paint);
  }
  const season=collection?.name??"spring";
  if(season!=="winter"){
    builder.base=top;
    drawGroundCover(builder,groundCover(day,width,depth,season));
    builder.base=0;
  }
}

// The SVG renderer uses the very same three layers and daylight as the mesh.
export function plotBaseSvg(world,day){
  const right=(world.collection?.yaw??-.15)>0;
  const sideNormal=new Vector3(right?1:-1,0,0),frontNormal=new Vector3(0,0,1);
  const face=(points,paint,normal)=>{
    const d="M"+points.map(p=>p.map(v=>v.toFixed(2)).join(" ")).join("L")+"Z";
    const fill=new Color(paint).multiplyScalar(daylight(normal)).getStyle();
    return `<path d="${d}" fill="${fill}"/>`;
  };
  return plotLayers(day,world.collection).map(([y,h,inset,paint])=>{
    const margin=(inset+.018)/2;
    const lo=world.points(day,y-h/2,margin),hi=world.points(day,y+h/2,margin);
    const [a,b]=right?[1,2]:[0,3];
    return face([lo[a],lo[b],hi[b],hi[a]],paint,sideNormal)+face([lo[3],lo[2],hi[2],hi[3]],paint,frontNormal)+face(hi,paint,axis);
  }).join("");
}
function miniaturePlot(b,d,depth,width,id,collection,pose){
  const col=collection.paving(d.date);
  if(id||d.spans)buildPlotBase(b,d,width,depth,collection);
  b.base=top;
  if(pose.snow)drawSnow(b,pose.snow);
  if(id){
    const {x,z,scale}=pose.parts[0];
    if(!pose.snow&&scale){
      const large=tier(d.memoryCount)==="trees";
      b.groundShadow(x,z,(large?.43:.32)*scale,(large?.26:.19)*scale,col);
    }
  }
  b.base=id||d.spans?top:0;b.kind=id||d.spans?1:3;
  for(const part of pose.parts){
    if(!part.scale)continue;
    const point=([x,y,z])=>[part.x+x*part.scale,part.y+y*part.scale,part.z+z*part.scale];
    for(const [a,c,e,colour] of part.mesh)b.surface(point(a),point(c),point(e),colour);
  }
}
function field(b,d,depth,width,id,bedIndex,collection,pose){
  if(collection){miniaturePlot(b,d,depth,width,id,collection,pose);return;}
  const rand=seeded(seedOf(d.date+id));
  const choose=items=>items[Math.floor(rand()*items.length)];
  const grass=turfs[seedOf(d.date)%turfs.length];
  const x=.14, z=depth*.025;
  if(id||d.spans)buildPlotBase(b,d,width,depth,null);
  b.base=id||d.spans?top:0;b.kind=id||d.spans?1:3;
  function tuft(px,pz,s){
    for(let j=0;j<5;j++){
      const dir=j*1.27+.14;
      b.part("frond",px+Math.cos(dir)*s*.18,s*.45,pz+Math.sin(dir)*s*.18,s*.13,s*(.8+.38*rand()),s*.14,choose(["#69934e","#8ea953","#aec96f","#6f9c60"]),Math.sin(dir)*.42,dir,Math.cos(dir)*.43);
    }
  }
  if(id||d.spans)for(let j=0;j<6;j++)tuft((rand()-.43)*(width-.28),(rand()-.5)*(depth-.28),.065+.067*rand());
  b.figureStart=b.day.length;
  function flowers(px,pz,scale,mode,count=5,random=rand){
    for(let j=0;j<5;j++){
      const dx=px+(random()-.5)*.24*scale,dz=pz+(random()-.5)*.24*scale;
      const height=(.12+random()*.19)*scale,drift=(random()-.5)*.063*scale;
      // A stable set of five planting positions keeps the tree's seeded shape
      // independent of which flowers occupy them.
      if(j>=count)continue;
      const h=height*(mode==="tulip"?1.42:mode==="forget"?.80:1),xx=dx+drift;
      b.branch([dx,0,dz],[xx,h,dz],.011*scale,"#698a56");
      if(mode==="clover"){
        for(let k=0;k<3;k++){
          const a=k*2.094+j*.9,ex=dx+Math.cos(a)*.054*scale,ez=dz+Math.sin(a)*.054*scale;
          for(const side of [-1,1])b.part("leaf",ex+Math.sin(a)*side*.013*scale,h*.42,ez-Math.cos(a)*side*.013*scale,.069*scale,.021*scale,.042*scale,k===1?"#a6bd84":"#7fa77a",0,-a,side*.13);
        }
        b.part("leaf",xx,h,dz,.054*scale,.066*scale,.050*scale,"#ce96a6",0,j*.7,0);
        for(let k=0;k<7;k++){
          const a=k*2.4,r=.034*scale*Math.sqrt(k/7);
          b.part("crown",xx+Math.cos(a)*r,h+(.035-k*.007)*scale,dz+Math.sin(a)*r,.025*scale,.034*scale,.023*scale,["#ecbdc4","#dba2b3","#e4b2bd"][k%3],0,a,.22);
        }
        continue;
      }
      b.part("leaf",dx-.024,h*.46,dz,.037*scale,.018*scale,.067*scale,"#7aa260",.46,.92,0);
      if(mode==="tulip"){
        b.part("leaf",dx+.037*scale,h*.39,dz,.040*scale,h*.38,.023*scale,"#8fac80",-.17,0,-.34);
        for(let k=0;k<5;k++){
          const a=k*1.257+j*.41;
          b.part("leaf",xx+Math.cos(a)*.031*scale,h+.025*scale,dz+Math.sin(a)*.031*scale,.048*scale,.088*scale,.031*scale,["#e3a18b","#edb795","#f0c5a4"][k%3],-.22*Math.sin(a),-a,.26*Math.cos(a));
        }
      }else if(mode==="bells"){
        for(let k=0;k<3;k++)b.part("trunk",xx+.027*k,h-.04*k,dz+.014*k,.038*scale,.074*scale,.039*scale,k===1?"#c6bddc":"#a6a2ce",0,0,.13);
      }else{
        const color={daisy:"#fff6d9",butter:"#f3cb59",poppy:"#e69684",forget:"#91b5d5"}[mode];
        const petals=mode==="poppy"?4:mode==="forget"?5:6;
        for(let k=0;k<petals;k++){const a=k*2*Math.PI/petals,r=.033*scale;
          b.part("crown",xx+Math.cos(a)*r,h+.011*scale,dz+Math.sin(a)*r,.038*scale,(mode==="poppy"?.033:.021)*scale,.032*scale,color,.16,a,0);}
        b.part("crown",xx,h+.026*scale,dz,.023*scale,.021*scale,.023*scale,mode==="poppy"?"#836849":"#dbb65a");
        if(mode==="forget")b.part("crown",xx+.051*scale,h-.038*scale,dz+.024*scale,.024*scale,.032*scale,.022*scale,"#acbcd1",0,.2,.28);
      }
    }
  }
  const bed=companionBeds[bedIndex];
  const type=tier(d.memoryCount),isTree=type==="trees";
  if(bed||isTree){
    // Preserve the approved tree's random sequence even on an undecorated day.
    // The smaller main models use a separate stream for optional flowers.
    const random=isTree?rand:seeded(seedOf(d.date+"/flower-bed")),spread=bed?bedIndex%3:0;
    flowers(x-(id ? .39 : .21),z+.08+.05*spread,bed?.a??1,bed?.left,bed?.countA??0,random);
    flowers(x+.25+.025*spread,z+.23-.05*spread,bed?.b??1,bed?.right,bed?.countB??0,random);
  }
  if(!id)return;
  const model=woodlandMesh(id);
  if(model){
    b.groundShadow(x,z,type==="flowers"?.26:.32,type==="flowers"?.15:.19,grass);
    for(const [a,c,e,color] of model){
      b.surface([x+a[0],a[1],z+a[2]],[x+c[0],c[1],z+c[2]],[x+e[0],e[1],z+e[2]],color);
    }
    return;
  }
  if(type==="flowers"){
    b.groundShadow(x,z,.24,.15,grass);
    if(id==="clover"||id==="tulip"){
      const n=id==="tulip"?2:3;
      flowers(x-.19,z-.02,1.31,id,n);flowers(x+.18,z-.13,1.14,id,n);flowers(x+.07,z+.24,.86,id,2);
    }else{flowers(x-.16,z+.02,1.20,id);flowers(x+.20,z-.10,1.13,id);flowers(x+.05,z+.22,.79,id);}
    return;
  }
  function log(px,pz,len,rad,angle,surface="moss"){
    const birch=surface==="birch",classic=surface==="classic";
    const cy=rad,dx=Math.cos(angle),dz=Math.sin(angle);
    const q=new Quaternion().setFromUnitVectors(axis,new Vector3(dx,0,dz));
    b.part("pole",px,cy,pz,rad,len,rad,birch?"#ded5b8":classic?"#99744e":"#987452",0,0,0,q);
    const rings=classic?[[.88,.002,"#e5bc83"],[.59,.006,"#b28b59"],[.42,.009,"#e0bf87"],[.16,.012,"#ae8053"]]:
      [[.89,.003,"#e4be8a"],[.66,.006,"#b18b60"],[.55,.010,"#efd1a1"],[.30,.014,"#bc976d"],[.19,.018,"#e4c391"]];
    for(const sign of [-1,1]){
      for(const [ratio,off,col] of rings){
        const a=sign*(len*.5+off);
        b.part("pole",px+dx*a,cy,pz+dz*a,rad*ratio,.004,rad*ratio,col,0,0,0,q);
      }
    }
    if(classic){
      b.part("leaf",px-.05,cy+rad*.8,pz,rad*1.25,rad*.36,rad*.67,"#8aa05c",0,angle,0);
    }else if(birch){
      for(let j=0;j<8;j++){const pos=(rand()-.5)*len*.8,ang=rand()*2.65;const sx=Math.cos(ang)*rad*.94;
        b.part("leaf",px+dx*pos-dz*sx,cy+Math.sin(ang)*rad,pz+dz*pos+dx*sx,rad*.40,.009,rad*.13,"#767566",0,-angle+.2,0);}
    }else{for(let j=0;j<4;j++){const off=-.13+j*.06;b.part("leaf",px+dx*off,cy+rad*.93,pz+dz*off,.09,.027,.067,choose(["#9fa86b","#84985d","#a2b575"]),0,-angle,0);}}
  }
  if(type==="wood"){
    b.groundShadow(x,z,.30,.17,grass);
    if(id==="sproutlog"){
      log(x,z,.70,.146,.72,"classic");
      b.branch([x+.027,.21,z],[x-.08,.41,z-.025],.044,"#9a7651");
      b.branch([x-.07,.38,z-.02],[x+.04,.48,z-.055],.021,"#a08454");
      b.part("leaf",x-.109,.447,z-.018,.103,.033,.055,"#91b56c",.16,-.43,-.48);
      b.part("leaf",x+.068,.485,z-.056,.085,.029,.048,"#abc77d",.12,.44,.32);
      b.part("crown",x-.080,.461,z-.024,.028,.044,.023,"#bdcc86",.13,0,.12);
    }else if(id==="shortlog"){
      log(x,z,.56,.128,.78,"classic");
      b.branch([x,.17,z],[x+.12,.36,z-.03],.042,"#926e4d");
    }else if(id==="logpair"){
      log(x,z,.56,.115,.67,"classic");
      log(x+.13,z-.19,.46,.085,.68,"classic");
    }else if(id==="stump"){
      const count=18, angles=Array.from({length:count},(_,i)=>(i+.11*Math.sin(i*2.1))*Math.PI*2/count);
      const radius=angles.map(a=>.237+.017*Math.sin(a*3+.7)+.012*Math.cos(a*5));
      const saw=(px,pz)=>.373+.11*(px-x)-.21*(pz-z);
      const rim=angles.map((a,i)=>{const xx=x+radius[i]*Math.cos(a),zz=z+.94*radius[i]*Math.sin(a);return [xx,saw(xx,zz),zz];});
      const waist=angles.map((a,i)=>[x+radius[i]*1.02*Math.cos(a),.125+.02*Math.sin(a*2),z+.96*radius[i]*Math.sin(a)]);
      const roots=angles.map((a,i)=>{const r=radius[i]*(i%3===0?1.69:1.13);return [x+Math.cos(a)*r,.01,z+Math.sin(a)*r*.95];});
      const wood=["#997856","#83664e","#a17e58","#a68662","#806650","#a1815e"];
      for(let i=0;i<count;i++){const j=(i+1)%count,col=wood[i%wood.length];
        b.surface(roots[i],waist[i],waist[j],col);b.surface(roots[i],waist[j],roots[j],col);
        b.surface(waist[i],rim[i],rim[j],col);b.surface(waist[i],rim[j],waist[j],col);}
      let previous=rim;
      for(const [f,col] of [[.91,"#785f49"],[.80,"#e4be89"],[.76,"#b78e62"],[.56,"#edcf9c"],[.52,"#c6a071"],[.29,"#e9c893"],[.25,"#ba9366"],[0,"#e4c18a"]]){
        const next=rim.map(([px,,pz])=>{const xx=x-.035+(px-x+.035)*f,zz=z+.018+(pz-z-.018)*f;return [xx,saw(xx,zz),zz];});
        for(let i=0;i<count;i++){const j=(i+1)%count;b.surface(previous[i],previous[j],next[j],col,true);if(f)b.surface(previous[i],next[j],next[i],col,true);}
        previous=next;
      }
      // A split in the cut surface and a moss-covered buttress break the circular silhouette.
      const crack=(dx,dz)=>[x+dx,saw(x+dx,z+dz)+.002,z+dz];
      b.surface(crack(.017,.028),crack(.204,.115),crack(.142,.064),"#866a4f",true);
      for(const [dx,dz,rad] of [[-.16,.09,.10],[-.20,.14,.084],[-.23,.18,.064]])b.part("leaf",x+dx,.072,z+dz,rad,.042,rad*.85,"#81965c",0,.3,0);
      b.branch([x+.14,.17,z-.09],[x+.29,.39,z-.14],.045,bark);
      b.part("leaf",x+.28,.415,z-.13,.066,.032,.044,"#a0b970",0,-.3,-.38);
    }else{
      log(x,z,.77,.162,.69,id==="birchlog"?"birch":"moss");
      b.branch([x,.20,z],[x-.11,.41,z-.05],.049,id==="birchlog"?"#d1c8ac":bark);
      if(id==="mosslog")tuft(x-.11,z+.21,.18);
    }
    return;
  }
  // Tree silhouettes and branch structures differ by species. All foliage is geometry.
  const s=(.99+rand()*.14+.031*Math.min(6,d.memoryCount-firstTreeCount));
  const P=(dx,h,dz)=>[x+dx*s,h*s,z+dz*s];
  const limb=(a,c,r,col=bark)=>b.branch(P(...a),P(...c),r*s,col);
  function crown(dx,h,dz,rx,ry,rz,color,rotation=0){
    b.part("leaf",...P(dx,h,dz),rx*s,ry*s,rz*s,color,rand()*.27,rand()*6,rotation+rand()*.18);
  }
  b.groundShadow(x,z,.41*s,.23*s,grass);
  if(id==="fir"){
    for(const [tx,tz,ts] of [[0,0,1],[-.25,.10,.63]]){
      limb([tx,0,tz],[tx,.72*ts,tz],.069*ts,"#8b7250");
      for(let j=0;j<3;j++){
        const radius=(.30-.058*j)*ts*s;
        b.part("cone",...P(tx,(.55+j*.22)*ts,tz),radius,(.66-j*.055)*s*ts,radius,choose(["#487959","#60916a","#6e9e69"]),0,.16+j*.47,0);
      }
    }
  }else if(id==="birches"){
    for(const [ox,oz,hs] of [[-.10,-.04,1.04],[.17,.07,.77]]){
      limb([ox,0,oz],[ox+.04,.87*hs,oz],.049,"#e3daca");
      for(let j=0;j<3;j++)b.part("cube",...P(ox+.014*j,(.14+.14*j)*hs,oz+.035),.052*s,.02*s,.024*s,"#7d8072",0,.11,0);
      crown(ox+.03,.89*hs,oz,.245*hs,.46*hs,.21*hs,"#8fb163");
      crown(ox-.055,.98*hs,oz,.16*hs,.28*hs,.15*hs,"#b2c778");
    }
  }else if(id==="cypress"){
    for(const [dx,dz,size] of [[-.19,.08,.68],[.08,-.10,1],[.23,.12,.70]]){
      limb([dx,0,dz],[dx,.94*size,dz],.042*size);
      crown(dx,.63*size,dz,.155*size,.44*size,.15*size,"#739477");
      crown(dx-.012,.94*size,dz,.13*size,.31*size,.13*size,"#8ea67b");
      crown(dx-.035,1.13*size,dz,.084*size,.18*size,.082*size,"#a2b58a");
    }
  }else if(id==="pine"){
    limb([-.06,0,0],[.025,.46,.025],.077);limb([.025,.46,.025],[-.035,.78,0],.06);limb([-.035,.78,0],[.12,1.12,-.08],.043);
    for(const [dx,dy,dz,w] of [[-.25,.63,.07,.26],[.24,.83,.045,.27],[-.16,.98,-.05,.23],[.14,1.16,-.08,.24]]){
      limb([.007,dy-.20,0],[dx,dy,dz],.032);
      crown(dx,dy,dz,w,.16,w*.80,"#739477");
      crown(dx-.055,dy+.072,dz,w*.78,.116,w*.66,"#98b080");
      crown(dx+w*.55,dy+.045,dz+.03,w*.49,.086,w*.47,"#8ba67a");
    }
  }else if(id==="magnolia"){
    // The earlier magnolia used two slender petals per bud and its own two-angle pose.
    const petal=(dx,h,dz,rx,ry,rz,color,tilt)=>b.part("leaf",...P(dx,h,dz),rx*s,ry*s,rz*s,color,rand()*.21,rand()*4,tilt);
    limb([0,0,0],[-.035,.78,-.01],.068);
    for(let j=0;j<10;j++){const a=j*2.40,h=.64+rand()*.50, rr=.19+rand()*.17,dx=Math.cos(a)*rr,dz=Math.sin(a)*rr;
      limb([-.012,.34+rand()*.22,0],[dx*.72,h-.16,dz*.72],.031);
      limb([dx*.72,h-.16,dz*.72],[dx,h,dz],.020);
      for(let k=0;k<3;k++){const xx=dx+(rand()-.5)*.11,yy=h+(rand()-.5)*.12,zz=dz+(rand()-.5)*.10;
        petal(xx-.018,yy,zz,.046,.084,.049,"#d8a9a8",-.38);petal(xx+.019,yy+.015,zz,.039,.088,.045,"#efc9bd",.34);}
    }
  }else if(id==="ginkgo"){
    limb([0,0,0],[.01,1.02,0],.064);
    for(let j=0;j<10;j++){const a=j*2.4,h=.61+j*.055,rr=.32-(j/10)*.16,dx=Math.cos(a)*rr,dz=Math.sin(a)*rr;
      limb([0,h-.28,0],[dx,h,dz],.025);
      crown(dx,h,dz,.158,.131,.14,choose(["#a0b769","#b3c67c","#bfc883"]));
      for(let k=0;k<3;k++)crown(dx+(rand()-.5)*.18,h+.062+rand()*.045,dz+(rand()-.5)*.16,.078,.053,.074,choose(["#b3c477","#c3cd88","#ccd598"]));
    }
  }else{
    const blossom=id==="cherry";
    const palette=blossom?["#d8a9a5","#edc4bd","#f0d3be","#e0b0aa","#f2d8ca"]:
      id==="lime"?["#749954","#91af60","#a8c477","#85a85c","#afc77f"]:
      id==="willow"?["#92a766","#abc078","#bfd18a","#96b175","#c4cf92"]:
      ["#527e59","#6a965e","#8cac67","#5e8c5a","#94ad6d"];
    const wood=blossom?"#80634f":"#8d7050";
    limb([0,0,0],[-.028,.72,0],.08,wood);
    limb([-.01,.34,0],[-.21,.68,.04],.047,wood);
    limb([-.018,.48,0],[.22,.81,-.025],.042,wood);
    for(const [a,h,k,w,hh,col] of [[-.19,.73,.035,.26,.23,0],[.185,.84,-.03,.27,.26,1],[-.045,1.01,-.05,.30,.28,2],[.015,.76,.13,.27,.22,3],[-.19,.94,.04,.20,.21,4]])
      crown(a,h,k,w,hh,w*.89,palette[col]);
    // Small terminal sprays separate the silhouette of each crown into branches.
    for(const [dx,dy,dz,ss,ci] of [[-.31,.78,.13,.12,1],[.29,.91,.10,.14,4],[-.12,1.16,-.02,.13,4],[.14,1.06,.07,.15,2],[-.09,.85,.27,.13,1]]){
      crown(dx,dy,dz,ss,ss*.87,ss*.90,palette[ci]);
    }
    if(blossom)for(let j=0;j<11;j++)b.part("crown",...P((rand()-.5)*.62,.84+rand()*.25,.13+rand()*.11),.036,.029,.032,"#fff0d8");
    if(id==="willow"){
      for(let j=0;j<16;j++){
        const a=j*Math.PI/8,dx=Math.cos(a)*.29,dz=Math.sin(a)*.26;
        crown(dx,.66+rand()*.13,dz,.054,.18+rand()*.07,.053,choose(palette),.06*Math.cos(a));
      }
    }
  }
}

// One depth-tested WebGL pass for all weeks. Give the weeks disjoint vertical
// bands in its drawing buffer; SVG then composites each band at its natural Y.
function installWeekProjection(shader,atlas){
  shader.uniforms.uWeekOffset=atlas.offsets;
  shader.uniforms.uWeekSize=atlas.size;
  shader.vertexShader=
    'uniform float uWeekOffset[31]; uniform vec2 uWeekSize;\n'+shader.vertexShader.replace(
      '#include <logdepthbuf_vertex>',
      `float originalY=(1.0-gl_Position.y/gl_Position.w)*0.5*uWeekSize.x;
       float atlasY=originalY+uWeekOffset[int(aDay+0.5)];
       gl_Position.y=(1.0-2.0*atlasY/uWeekSize.y)*gl_Position.w;
       #include <logdepthbuf_vertex>`);
}

function mountWeekRows(world,board,layout){
  if(!world.renderer)return;
  const ratio=world.renderer.getPixelRatio(),originalHeight=Math.floor(world.height*ratio);
  const pixelsPerPoint=originalHeight/world.height;
  const bounds=Array.from({length:layout.rows},()=>[Infinity,-Infinity]);
  const include=(row,y)=>{bounds[row][0]=Math.min(bounds[row][0],y);bounds[row][1]=Math.max(bounds[row][1],y);};
  const geometryByDay=new Map();
  for(const geometry of world.cache.values()){
    geometryByDay.set(geometry.getAttribute('aDay').getX(0)+1,geometry);
  }
  for(const day of layout.days){
    const label=board.querySelector('.cell[data-date="'+day.date+'"] .day-number').getBBox();
    include(day.row,label.y);include(day.row,label.y+label.height);
    const [x,z]=world.cell(day.col,day.row);
    let left=x-world.pitch/2,right=x+world.pitch/2,back=z-world.depth/2,front=z+world.depth/2,top=.20,bottom=0;
    const geometry=geometryByDay.get(day.number);
    if(geometry){
      if(!geometry.boundingBox)geometry.computeBoundingBox();
      const {min,max}=geometry.boundingBox;
      left=Math.min(left,min.x);right=Math.max(right,max.x);
      back=Math.min(back,min.z);front=Math.max(front,max.z);
      top=Math.max(top,max.y);bottom=Math.min(bottom,min.y);
    }
    for(const xx of [left,right])for(const zz of [back,front])for(const y of [bottom,top]){
      include(day.row,world.project(xx,y,zz)[1]);
    }
  }
  let atlasHeight=0;
  const nextBands=[];
  for(const group of board.querySelectorAll('g[data-week-row]')){
    const row=Number(group.dataset.weekRow),[low,high]=bounds[row];
    if(!Number.isFinite(low))continue;
    const rawTop=Math.floor(low*pixelsPerPoint)-3,rawBottom=Math.ceil(high*pixelsPerPoint)+3;
    const top=Math.max(0,rawTop),bottom=Math.min(originalHeight,rawBottom),height=bottom-top;
    if(height<=0)continue;
    const output=world.weekCanvases[row]??document.createElement('canvas');
    world.weekCanvases[row]=output;
    const slot=group.querySelector('.native-week');
    slot.setAttribute('y',top/pixelsPerPoint);slot.setAttribute('height',height/pixelsPerPoint);
    slot.setAttribute('width',world.width);slot.appendChild(output);
    output.style.cssText='display:block;width:100%;height:100%;pointer-events:none';
    const width=Math.floor(world.width*ratio);
    if(output.width!==width)output.width=width;
    if(output.height!==height)output.height=height;
    const ctx=output.getContext('2d');
    ctx.globalCompositeOperation='copy';
    const start=atlasHeight+2;
    nextBands.push({row,start:start+top-rawTop,height,ctx});
    for(const day of layout.days)if(day.row===row)world.atlas.offsets.value[day.number-1]=start-rawTop;
    atlasHeight=start+rawBottom-rawTop+2;
  }
  if(!atlasHeight){world.weekBands=null;return;}
  if(world.canvas.width!==Math.floor(world.width*ratio)||world.canvas.height!==atlasHeight){
    world.renderer.setSize(world.width,(atlasHeight+.01)/ratio,false);
  }
  world.atlas.size.value.set(originalHeight,world.canvas.height);
  world.weekBands=nextBands;
}

export class Grove {
  mountWeeks(board,layout){mountWeekRows(this,board,layout);}
  constructor(canvas){
    this.canvas=canvas;this.scene=new Scene();this.camera=new OrthographicCamera(-1,1,1,-1,.1,100);
    this.clock={value:10};this.starts={value:new Float32Array(31)};this.cache=new Map();this.frame=0;
    this.ray=new Raycaster();this.pointer=new Vector2();
    try{this.renderer=new WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:"low-power"});}
    catch{this.renderer=null;return;}
    this.renderer.setClearColor(0,0);
    this.atlas={offsets:{value:new Float32Array(31)},size:{value:new Vector2(1,1)}};
    this.weekCanvases=[];this.weekBands=null;
    this.material=new MeshBasicMaterial({vertexColors:true});
    this.material.onBeforeCompile=shader=>{
      shader.uniforms.uTime=this.clock;shader.uniforms.uStart=this.starts;
      shader.vertexShader=`uniform float uTime; uniform float uStart[31];
        attribute float aDay; attribute float aLayer; attribute vec2 aCenter;
      `+shader.vertexShader.replace("#include <begin_vertex>",`
        float elapsed=uTime-uStart[int(aDay+0.5)];
        float rise=smoothstep(0.0,0.36,elapsed);
        float growth=smoothstep(0.17,0.72,elapsed);
        vec3 transformed=position;
        if(aLayer>2.5){
          // A diary/star alone grows its ornament on the flat calendar paper.
          transformed.xz=aCenter+(position.xz-aCenter)*(0.68+0.32*growth);
          transformed.y=position.y*growth;
        }else if(aLayer>1.5){
          transformed.xz=aCenter+(position.xz-aCenter)*growth;
          transformed.y=${top}*rise+(position.y-${top});
        }else if(aLayer>0.5){
          transformed.xz=aCenter+(position.xz-aCenter)*(0.68+0.32*growth);
          transformed.y=${top}*rise+(position.y-${top})*growth;
        }else{transformed.y=position.y*rise;}
        if(elapsed<=0.0 || (aLayer>0.5 && growth<=0.0))transformed=vec3(10000.0);
      `);
      installWeekProjection(shader,this.atlas);
    };
    this.plotMaterials=[this.material,this.material];
    canvas.addEventListener("webglcontextlost",e=>{e.preventDefault();this.stop();});
    canvas.addEventListener("webglcontextrestored",()=>this.finish());
  }
  layout(w,h,layout,ids,period,mobile,companions,metrics=null){
    this.stop();this.width=w;this.height=h;this.rows=layout.rows;this.collection=collectionFor(period);
    const month=Number(period.slice(5));
    const springSpacing=month===3||month===5?(layout.rows===6?.985:1.01):1;
    this.depth=(mobile?1.82:1.61)*springSpacing;this.pitch=mobile?1.26:1.75;
    const yaw=this.collection?.yaw??-.15;
    const cam=this.camera;
    cam.position.set(yaw*13,mobile?13.1:10.65,13);cam.lookAt(0,0,0);cam.updateMatrixWorld();
    cam.left=-1;cam.right=1;cam.top=1;cam.bottom=-1;cam.updateProjectionMatrix();
    const corners=[];
    for(const x of [-3.5*this.pitch,3.5*this.pitch]){
      for(const z of [-this.rows*this.depth/2,this.rows*this.depth/2])corners.push(new Vector3(x,0,z).project(cam));
      corners.push(new Vector3(x,0,-this.rows*this.depth/2-1.15).project(cam));
      corners.push(new Vector3(x,1.63,-(this.rows-1)*this.depth/2-.1).project(cam));
    }
    if(mobile){
      // Include the rotated weekday pieces when fitting the narrow canvas.
      // Otherwise edge clamping would detach Sun or Sat from its column.
      const span=new Vector3(this.pitch,0,0).project(cam).x-new Vector3(0,0,0).project(cam).x;
      layout.columnRanges.forEach(({firstRow},col)=>{
        const p=new Vector3(...this.labelPoint({col,row:firstRow})).project(cam);
        corners.push(new Vector3(p.x-span*.60,p.y,0),new Vector3(p.x+span*.60,p.y,0));
      });
    }
    const ax=corners.map(p=>p.x),ay=corners.map(p=>p.y);
    const minX=Math.min(...ax),maxX=Math.max(...ax),minY=Math.min(...ay),maxY=Math.max(...ay);
    const margin=mobile?5:10,scale=Math.min((w-margin*2)/(maxX-minX),(h-margin*2)/(maxY-minY));
    const cx=(minX+maxX)/2,cy=(minY+maxY)/2;
    cam.left=cx-w/2/scale;cam.right=cx+w/2/scale;cam.top=cy+h/2/scale;cam.bottom=cy-h/2/scale;cam.updateProjectionMatrix();
    this.mobile=mobile;this.screenScale=scale;this.poses=new Map();
    this.dateObstacles=null;
    if(this.collection?.keepDatesClear&&metrics){
      const pad=2; // CSS pixels, including the antialiased edge of the glyph.
      this.dateObstacles=layout.days.map(day=>{
        const [x,y]=this.dateAnchor(day),[l,t,r,b]=metrics[day.number];
        return {day,box:[x+l-pad,y+t-pad,x+r+pad,y+b+pad]};
      });
    }
    if(this.renderer){
      const ratio=Math.min(devicePixelRatio||1,1.8);
      if(this.renderer.getPixelRatio()!==ratio)this.renderer.setPixelRatio(ratio);
      this.rebuild(layout,ids,companions);
    }
    this.finish();
  }
  cell(col,row){return [(col-3)*this.pitch,(row-(this.rows-1)/2)*this.depth];}
  dateAnchor(day){
    const pos=this.label(day);
    if(this.collection){
      const hit=this.points(day),back=(hit[0][1]+hit[1][1])/2,front=(hit[2][1]+hit[3][1])/2;
      const inset=weekdayDateGap(this.width,this.mobile)-this.width*(this.mobile?43/430:57/1070);
      pos[1]=back+Math.min(inset,(front-back)*.80);
    }
    return pos;
  }
  miniaturePose(day,id,bed){
    const key=[id,day.memoryCount,bed].join("/"),cached=this.poses.get(day.date);
    if(cached?.key===key)return cached;
    const w=this.pitch-.018,d=this.depth-.018,c=this.collection;
    const part=(id,mesh,[x,z])=>({id,mesh,x,z,scale:1,y:0});
    const origin=mainOrigin(id,d),parts=id?[part(id,c.mesh(id),origin)]:[];
    const choice=c.accessories[bed];
    const companion=choice&&part(choice.id,accessoryMesh(choice),id?accessoryCorner(w,d,c,day.date,id):[0,0]);
    if(companion)parts.push(companion);
    if(id||day.spans)parts.push(...scatterAccents(c,day,id,w,d,companion));
    if(day.spans){
      const {dx,dz,scale}=spanPlacement(day,this.pitch,this.depth);
      for(const part of parts){
        if(part.accent)continue;
        part.x=part.x*scale+dx;part.z=part.z*scale+dz;
        part.y*=scale;part.scale*=scale;
      }
    }
    const raised=!!(id||day.spans);
    if(this.dateObstacles){
      const [cx,cz]=this.cell(day.col,day.row),[ox,oy]=this.project(cx,raised?top:0,cz),k=this.screenScale;
      const near=this.dateObstacles.filter(({day:other})=>Math.abs(day.col-other.col)<=2&&day.row===other.row)
        .map(({box:[l,t,r,b]})=>[(l-ox)/k,(t-oy)/k,(r-ox)/k,(b-oy)/k]);
      clearDateInk(parts,near,w,d,c,this.mobile,raised?-this.offsetY()/k*.55:0);
    }
    const main=id?parts[0]:null;
    const snow=raised&&c.name==="winter"?snowfield(day.date,w,d,main?[main.x,main.z]:null,id,tier(day.memoryCount)==="trees"):null;
    const pose={key,parts,snow};
    this.poses.set(day.date,pose);return pose;
  }
  spriteBox(day,part){
    const [cx,cz]=this.cell(day.col,day.row),px=this.screenScale*part.scale;
    const [ox,oy]=this.project(cx+part.x,(day.memoryCount||day.spans?top:0)+part.y,cz+part.z);
    const b=projectedModel(part.mesh,this.collection,this.mobile),w=(b.right-b.left)*px,h=(b.bottom-b.top)*px;
    // The icon baker fits the ink into 88% x 82% and rests its foot at 90%.
    // Contain the swatch within the same model rectangle as WebGL.
    const [inkWidth,inkHeight]=swatchFractions(part.mesh);
    const size=Math.min(w/inkWidth,h/inkHeight);
    return [ox+(b.left+b.right)*px/2-size/2,oy+b.bottom*px-.90*size,size];
  }
  rebuild(layout,ids,companions){
    this.weekBands=null;this.dayRows=layout.days.map(d=>d.row);
    const active=new Set(),geos=[];
    for(const day of layout.days){
      const id=ids.get(day.date);
      if(!id&&!day.hasEntry&&!day.spans)continue;
      const bed=day.hasEntry?companionIndex(day.date,id,companions,this.collection):-1;
      const pose=this.collection?this.miniaturePose(day,id,bed):null;
      const placement=this.dateObstacles?pose.parts.map(p=>[p.x,p.z,p.scale].join(",")).join(";"):"";
      const key=[day.date,day.memoryCount,id,bed,this.pitch,this.rows,this.depth,placement,day.spans?(day.bridges.length?"bridge":"fence"):""].join("/");
      active.add(key);
      if(!this.cache.has(key)){
        const b=new PlotMesh(),[x,z]=this.cell(day.col,day.row);
        b.plot(day.number-1,x,z);field(b,day,this.depth-.018,this.pitch-.018,id,bed,this.collection,pose);
        if(day.spans&&!this.collection){
          const {dx,dz,scale}=spanPlacement(day,this.pitch,this.depth);
          for(let i=b.figureStart*3;i<b.position.length;i+=3){
            b.position[i]=x+(b.position[i]-x)*scale+dx;
            b.position[i+1]=top+(b.position[i+1]-top)*scale;
            b.position[i+2]=z+(b.position[i+2]-z)*scale+dz;
          }
          for(let i=b.figureStart*2;i<b.center.length;i+=2){
            b.center[i]=x+(b.center[i]-x)*scale+dx;
            b.center[i+1]=z+(b.center[i+1]-z)*scale+dz;
          }
        }
        this.cache.set(key,b.geometry());
      }
      const part=this.cache.get(key);
      geos.push(part);
    }
    for(const [key,g] of this.cache){if(!active.has(key)){g.dispose();this.cache.delete(key);}}
    if(this.mesh){this.scene.remove(this.mesh);this.mesh.geometry.dispose();this.mesh=null;}
    if(!geos.length)return;
    const geometry=new BufferGeometry();
    for(const name of Object.keys(geos[0].attributes)){
      const attrs=geos.map(g=>g.getAttribute(name)),size=attrs.reduce((sum,attr)=>sum+attr.array.length,0);
      const array=new Float32Array(size);let offset=0;
      for(const attr of attrs){array.set(attr.array,offset);offset+=attr.array.length;}
      geometry.setAttribute(name,new Float32BufferAttribute(array,attrs[0].itemSize));
    }
    // Keep floors and figures in separate index groups for figure picking.
    const layers=geometry.getAttribute("aLayer").array;
    let floorCount=0;
    for(let i=0;i<layers.length;i+=3)if(layers[i]===0||layers[i]===2)floorCount+=3;
    const order=layers.length>65535?new Uint32Array(layers.length):new Uint16Array(layers.length);
    let floor=0,figure=floorCount;
    for(let i=0;i<layers.length;i+=3){
      const isFigure=layers[i]===1||layers[i]===3;
      const offset=isFigure?figure:floor;
      order[offset]=i;order[offset+1]=i+1;order[offset+2]=i+2;
      if(isFigure)figure+=3;else floor+=3;
    }
    geometry.setIndex(new BufferAttribute(order,1));
    geometry.addGroup(0,floorCount,0);geometry.addGroup(floorCount,figure-floorCount,1);
    geometry.computeBoundingSphere();this.mesh=new Mesh(geometry,this.plotMaterials);this.scene.add(this.mesh);
  }
  project(x,y,z){const v=new Vector3(x,y,z).project(this.camera);return [(v.x+1)*this.width/2,(1-v.y)*this.height/2];}
  points(d,y=0,inset=0){
    const [x,z]=this.cell(d.col,d.row),a=this.pitch/2-inset,b=this.depth/2-inset;
    return [[-a,-b],[a,-b],[a,b],[-a,b]].map(([dx,dz])=>this.project(x+dx,y,z+dz));
  }
  labelPoint(d){const [x,z]=this.cell(d.col,d.row);return [x-this.pitch*.30,top+.025,z+this.depth*.30];}
  label(d){return this.project(...this.labelPoint(d));}
  offsetY(){return this.project(0,top,0)[1]-this.project(0,0,0)[1];}
  pick(x,y,figureOnly=false,minRow=-1){
    if(!this.renderer||!this.mesh||this.frame)return null;
    const box=this.canvas.getBoundingClientRect();
    this.pointer.set((x-box.left)/box.width*2-1,1-(y-box.top)/box.height*2);
    this.ray.setFromCamera(this.pointer,this.camera);
    const hits=this.ray.intersectObject(this.mesh,false);
    const days=this.mesh.geometry.getAttribute("aDay");
    let hit=null,nearestRow=-1;
    for(const candidate of hits){
      const row=this.dayRows[days.getX(candidate.face.a)];
      // Rays are already near-to-far within any one week.
      if(row>=(figureOnly?minRow+1:minRow)&&row>nearestRow){hit=candidate;nearestRow=row;}
    }
    if(!hit||(figureOnly&&hit.face.materialIndex!==1))return null;
    return this.mesh.geometry.getAttribute("aDay").getX(hit.face.a)+1;
  }
  play(delays){
    if(!this.renderer||!delays.size)return;
    this.stop();this.starts.value.fill(-10);
    for(const [date,delay] of delays)this.starts.value[Number(date.slice(-2))-1]=delay/1000;
    const end=Math.max(...this.starts.value)+.74,start=performance.now();
    const step=now=>{this.clock.value=Math.min((now-start)/1000,end);this.draw();this.frame=this.clock.value<end?requestAnimationFrame(step):0;};
    step(start);
  }
  stop(){if(this.frame)cancelAnimationFrame(this.frame);this.frame=0;}
  finish(){this.stop();this.starts.value.fill(-10);this.clock.value=10;this.draw();}
  draw(){
    if(!this.weekBands||!this.renderer||this.renderer.getContext().isContextLost())return;
    this.renderer.render(this.scene,this.camera);
    for(const {start,height,ctx} of this.weekBands){
      ctx.drawImage(this.canvas,0,start,this.canvas.width,height,0,0,this.canvas.width,height);
    }
  }
}

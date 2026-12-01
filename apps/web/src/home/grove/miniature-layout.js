// Cached screen bounds for the SVG representation of each seasonal mesh.
const footprints=new WeakMap();
export function mainOrigin(id,depth){return [id==="wheel"?.02:.08,-depth*.045];}

function project(x,y,z,yaw,elevation){
  const az=Math.hypot(1,yaw),el=Math.hypot(az,elevation);
  return [(x-yaw*z)/az,(z+yaw*x)*elevation/(az*el)-y*az/el];
}
function bounds(mesh,yaw,elevation){
  let record=footprints.get(mesh);
  if(!record){record=new Map();footprints.set(mesh,record);}
  const key=yaw+'/'+elevation;
  if(record.has(key))return record.get(key);
  const box={left:Infinity,right:-Infinity,top:Infinity,bottom:-Infinity,flatTop:Infinity,flatBottom:-Infinity,minX:Infinity,maxX:-Infinity,minZ:Infinity,maxZ:-Infinity};
  const flatFactor=elevation/(Math.hypot(1,yaw)*Math.hypot(1,yaw,elevation));
  for(const face of mesh)for(let i=0;i<3;i++){
    const [x,y,z]=face[i],[u,v]=project(x,y,z,yaw,elevation);
    const flat=(z+yaw*x)*flatFactor;
    box.flatTop=Math.min(box.flatTop,flat);box.flatBottom=Math.max(box.flatBottom,flat);
    box.minX=Math.min(box.minX,x);box.maxX=Math.max(box.maxX,x);
    box.minZ=Math.min(box.minZ,z);box.maxZ=Math.max(box.maxZ,z);
    box.left=Math.min(box.left,u);box.right=Math.max(box.right,u);
    box.top=Math.min(box.top,v);box.bottom=Math.max(box.bottom,v);
  }
  record.set(key,box);return box;
}
export function projectedModel(mesh,collection,mobile){return bounds(mesh,collection.yaw,mobile?13.1/13:10.65/13);}
export function swatchFractions(mesh){
  const b=bounds(mesh,.18,.78),w=b.right-b.left,h=b.bottom-b.top;
  const canvas=Math.max(w/.88,h/.82);
  return [w/canvas,h/canvas];
}

// Work in the orthographic camera plane, in plot units. Bound the trajectory
// from the first visible growth frame through the final model at full height.
function projectedFootprint(part,x,z,scale,box,yaw,elevation,rise){
  const [u,v]=project(x,part.y,z,yaw,elevation);
  const left=u+scale*box.left,right=u+scale*box.right;
  const top=v+scale*box.top,bottom=v+scale*box.bottom;
  const flatTop=.68*(v+scale*box.flatTop),flatBottom=.68*(v+scale*box.flatBottom)+rise;
  return [Math.min(left,.68*left),Math.min(top,flatTop),Math.max(right,.68*right),Math.max(bottom,flatBottom)];
}
function intersects(a,b){
  return a[0]<b[2]&&b[0]<a[2]&&a[1]<b[3]&&b[1]<a[3];
}
function coveredFraction(box,placed){
  const area=(box[2]-box[0])*(box[3]-box[1]);
  let covered=0;
  for(const p of placed){
    const w=Math.max(0,Math.min(box[2],p[2])-Math.max(box[0],p[0]));
    const h=Math.max(0,Math.min(box[3],p[3])-Math.max(box[1],p[1]));
    covered=Math.max(covered,w*h/area);
  }
  return covered;
}
const grid=[-.40,-.30,-.20,-.10,0,.10,.20,.30,.40];
export function clearDateInk(parts,labels,width,depth,collection,mobile,rise){
  const placed=[],yaw=collection.yaw,elevation=mobile?13.1/13:10.65/13;
  for(const part of parts){
    const shape=projectedModel(part.mesh,collection,mobile);
    const outline=(x,z,s)=>projectedFootprint(part,x,z,s,shape,yaw,elevation,rise);
    const initial=outline(part.x,part.z,part.scale);
    if(!labels.some(r=>intersects(initial,r))&&coveredFraction(initial,placed)<.42){
      placed.push(initial);continue;
    }
    let best=null;
    for(const ratio of [1,.90,.80,.69,.58,.46,.34,.22,.12]){
      const s=part.scale*ratio,cost=(1-ratio)*1.25;
      if(best&&best.score<=cost)break;
      const check=(x,z)=>{
        const distance=Math.hypot((x-part.x)/width,(z-part.z)/depth);
        if(best&&best.score<=cost+distance)return;
        const box=outline(x,z,s);
        if(labels.some(r=>intersects(box,r)))return;
        const score=distance+cost+.7*coveredFraction(box,placed);
        if(!best||score<best.score)best={x,z,scale:s,box,score};
      };
      check(part.x,part.z);
      for(const u of grid)for(const v of grid){
        const x=u*width,z=v*depth;
        // Feet and small companion pieces stay on their own tile.
        if(x+s*shape.minX<-.50*width||x+s*shape.maxX>.50*width||
           z+s*shape.minZ<-.50*depth||z+s*shape.maxZ>.50*depth)continue;
        check(x,z);
      }
    }
    if(best){part.x=best.x;part.z=best.z;part.scale=best.scale;placed.push(best.box);}
    else part.scale=0; // No free pixel at this size (e.g. a collapsed embedded view).
  }
}

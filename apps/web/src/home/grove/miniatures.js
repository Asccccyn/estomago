// Shared geometry for seasonal miniatures, in plot units with y up.
const TWO_PI=2*Math.PI;
export function quad(m,a,b,c,d,col,both=false){m.tri(a,b,c,col,both);m.tri(a,c,d,col,both);}
export function rod(m,a,b,r,c,segments=6){m.tube([a,b],[r,r],c,segments);}
export function block(m,x,y,z,w,h,d,col){
  const pts=[];
  for(const yy of [-1,1])for(const zz of [-1,1])for(const xx of [-1,1])pts.push([x+xx*w/2,y+yy*h/2,z+zz*d/2]);
  for(const ids of [[0,1,3,2],[4,6,7,5],[0,4,5,1],[2,3,7,6],[0,2,6,4],[1,5,7,3]])quad(m,...ids.map(i=>pts[i]),col);
}
// Repeated radius/height levels form rims, platforms, pots and canvas canopies.
export function lathe(m,x,z,levels,sides,colour,stretch=1,phase=0){
  const rings=levels.map(([r,y])=>Array.from({length:sides},(_,i)=>[x+r*Math.cos(phase+TWO_PI*i/sides),y,z+stretch*r*Math.sin(phase+TWO_PI*i/sides)]));
  const get=(i,j)=>typeof colour==="function"?colour(i,j):colour;
  for(let i=0;i<sides;i++){
    const j=(i+1)%sides;
    for(let k=1;k<rings.length;k++)quad(m,rings[k-1][i],rings[k][i],rings[k][j],rings[k-1][j],get(i,k-1));
    m.tri([x,levels[0][1],z],rings[0][i],rings[0][j],get(i,0));
    m.tri([x,levels.at(-1)[1],z],rings.at(-1)[j],rings.at(-1)[i],get(i,levels.length-1));
  }
}
export function disc(m,x,y,z,r,h,c,n=18,stretch=1){lathe(m,x,z,[[r*.95,y],[r,y+.005],[r,y+h],[r*.95,y+h+.005]],n,c,stretch);}
export function oval(m,x,y,z,rx,ry,rz,c,n=10){
  const l=[-1,-.72,-.20,.36,.81,1].map(t=>[Math.sqrt(Math.max(0,1-t*t))*rx,y+t*ry]);lathe(m,x,z,l,n,c,rz/rx,.17);
}

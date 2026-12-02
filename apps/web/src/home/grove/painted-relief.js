// Decode the compact offline painting mesh only once, when its model is requested.
export function drawRelief(m,vertices,triangles,boundary,edgeColor){
  const points=[],colors=[];
  for(let i=0;i<vertices.length;i+=4){
    points.push([vertices[i]/10000,vertices[i+1]/10000,vertices[i+2]/10000]);
    colors.push("#"+vertices[i+3].toString(16).padStart(6,"0"));
  }
  for(let i=0;i<triangles.length;i+=3){
    const a=triangles[i],b=triangles[i+2],c=triangles[i+1];
    m.tri(points[a],points[b],points[c],[colors[a],colors[b],colors[c]]);
  }
  function back([x,y,z]){return [x-.002,y,z-.025];}
  for(let i=0;i<boundary.length;i+=2){
    const a=points[boundary[i]],b=points[boundary[i+1]],c=back(b),d=back(a);
    m.tri(a,b,c,edgeColor);m.tri(a,c,d,edgeColor);
  }
}

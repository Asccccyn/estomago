import {BufferGeometry,Float32BufferAttribute,Mesh,MeshBasicMaterial,DoubleSide,EqualStencilFunc} from "./v1/three.module.min.js";
import {inkEm,digits} from "./date-outlines.js";

// Measure once per lettering style. The SVG advance and baseline come from
// the same engine as the visible date. The outlines give the actual ink.
const letteringCache=new Map();
const digitBoxes=digits.map(([points])=>{
  const xs=[],ys=[];
  for(let i=0;i<points.length;i+=2){xs.push(points[i]);ys.push(points[i+1]);}
  return [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
});
export function dateInkBounds(board){
  const ns=board.namespaceURI,group=document.createElementNS(ns,"g");
  group.setAttribute("class","cell");group.setAttribute("visibility","hidden");
  const sample=document.createElementNS(ns,"text");
  sample.setAttribute("class","day-number");sample.setAttribute("text-anchor","middle");
  sample.setAttribute("dominant-baseline","central");sample.textContent="1";
  group.append(sample);board.append(group);
  const style=getComputedStyle(sample),unit=parseFloat(style.fontSize)/inkEm;
  const ready=document.fonts.check('16px "Calendar Ink"');
  const key=[style.fontFamily,style.fontSize,style.letterSpacing,ready].join("/");
  if(!letteringCache.has(key)){
    const probe=sample.cloneNode(true);probe.setAttribute("dominant-baseline","alphabetic");
    const labels=Array.from({length:31},(_,i)=>{
      const label=sample.cloneNode(true);label.textContent=String(i+1);return label;
    });
    group.replaceChildren(probe,...labels);
    const alphaTop=probe.getBBox().y;
    const boxes=labels.map(label=>{
      const rect=label.getBBox();
      if(!ready)return [rect.x,rect.y,rect.x+rect.width,rect.y+rect.height];
      const baseline=rect.y-alphaTop,box=[Infinity,Infinity,-Infinity,-Infinity];
      [...label.textContent].forEach((ch,i)=>{
        const [l,b,r,t]=digitBoxes[Number(ch)],x=label.getStartPositionOfChar(i).x;
        box[0]=Math.min(box[0],x+l*unit);box[1]=Math.min(box[1],baseline-t*unit);
        box[2]=Math.max(box[2],x+r*unit);box[3]=Math.max(box[3],baseline-b*unit);
      });
      return box;
    });
    letteringCache.set(key,[null,...boxes]);
  }
  group.remove();return letteringCache.get(key);
}

// A foreground fragment that passed the ordinary depth test marks the stencil.
// The printed numerals can then fill every other pixel, even on a rising tile.
export function createDateInk(){
  const material=new MeshBasicMaterial({side:DoubleSide,depthTest:false,depthWrite:false,
    stencilWrite:true,stencilWriteMask:0,stencilFunc:EqualStencilFunc,stencilRef:0});
  material.onBeforeCompile=shader=>{
    shader.vertexShader=shader.vertexShader.replace("#include <project_vertex>","gl_Position=vec4(position.xy,0.0,1.0);");
  };
  const mesh=new Mesh(new BufferGeometry(),material);
  mesh.renderOrder=1;mesh.frustumCulled=false;mesh.visible=false;
  return mesh;
}
export function setDateInk(mesh,board,width,height){
  const labels=board.querySelectorAll(".day-number");
  if(!labels.length){mesh.visible=false;return;}
  const sample=labels[0],style=getComputedStyle(sample),unit=parseFloat(style.fontSize)/inkEm;
  // SVG central and alphabetic baselines differ. Measure that font offset in
  // this engine and use its actual character origins, including kerning.
  const probe=sample.cloneNode(true);
  probe.setAttribute("dominant-baseline","alphabetic");probe.setAttribute("y","0");
  sample.parentNode.append(probe);
  const alphaTop=probe.getBBox().y;probe.remove();
  const positions=[],indices=[];
  for(const label of labels){
    const baseline=label.getBBox().y-alphaTop;
    for(let i=0;i<label.textContent.length;i++){
      const x=label.getStartPositionOfChar(i).x,[outline,triangles]=digits[Number(label.textContent[i])];
      const base=positions.length/3;
      for(let j=0;j<outline.length;j+=2){
        const px=x+outline[j]*unit,py=baseline-outline[j+1]*unit;
        positions.push(2*px/width-1,1-2*py/height,0);
      }
      for(const index of triangles)indices.push(base+index);
    }
  }
  mesh.geometry.dispose();mesh.geometry=new BufferGeometry();
  mesh.geometry.setAttribute("position",new Float32BufferAttribute(positions,3));
  mesh.geometry.setIndex(indices);mesh.material.color.set(style.fill);mesh.visible=true;
}

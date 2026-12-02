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

// Small groups share their meshes between the month and the static SVG fallback.
// Dimensions are in the same ground units as the main miniature.
import {makeForm} from "./woodland.js";
import {quad,oval,lathe} from "./miniatures.js";
const tau=Math.PI*2;

function snowyPine(m){
  const stem=[[-.145,.021,.081],[-.063,.036,.034],[.020,.052,-.018],[.120,.071,-.082]];
  m.tube(stem,[.008,.007,.006,.003],"#94755b",6);
  for(let i=0;i<7;i++){
    const t=i/8,x=-.115+.23*t,z=.062-.139*t,y=.027+.046*t;
    for(const k of [-1,1]){
      const end=[x+.052+k*.037,y+.046,z-.037+k*.065];
      m.blade([x,y,z],[x+.030+k*.024,y+.036,z-.025+k*.035],end,.021,"#86ad99","#497767");
      if(i%3===0)m.blade([x+.013,y+.026,z],[x+.032+k*.020,y+.043,z-.022+k*.030],end,.016,"#fffaf1","#dae7e7");
    }
  }
  for(const [x,z,r] of [[-.055,.056,.029],[-.017,.068,.025],[-.031,.033,.026]])oval(m,x,.055,z,r,r,r,"#cf756c",8);
}
function pawTrail(m){
  for(const [x,z,s,turn] of [[-.128,.065,1,-.23],[-.042,.003,.92,-.52],[.048,-.010,.77,-.24],[.132,-.079,.65,-.37]]){
    const at=(u,v)=>[x+s*(u*Math.cos(turn)-v*Math.sin(turn)),z+s*(u*Math.sin(turn)+v*Math.cos(turn))];
    for(const [u,v,rx,rz] of [[0,.018,.024,.019],[-.025,-.005,.009,.013],[-.007,-.023,.010,.014],[.013,-.018,.010,.013]]){
      const [a,b]=at(u,v);
      for(let i=0;i<9;i++){
        const edge=k=>[a+rx*s*Math.cos(k*tau/9),.012,b+rz*s*Math.sin(k*tau/9)];
        m.tri([a,.010,b],edge(i+1),edge(i),i<4?"#a5bdca":"#bacdd6");
      }
    }
  }
}
function iceStars(m){
  for(const [x,z,r,phase] of [[-.06,.027,.084,.18],[.089,-.044,.055,.62]]){
    for(let i=0;i<6;i++){
      const angle=phase+tau*i/6;
      const at=(u,v,h)=>[x+u*r*Math.cos(angle)-v*r*Math.sin(angle),h,z+u*r*Math.sin(angle)+v*r*Math.cos(angle)];
      quad(m,at(0,-.065,.014),at(.94,-.039,.014),at(1,0,.017),at(0,.070,.015),"#a7c4cf",true);
      for(const side of [-1,1])m.tri(at(.46,0,.016),at(.69,side*.32,.019),at(.64,0,.021),"#c3d8dd",true);
    }
    oval(m,x,.018,z,.016,.009,.016,"#fffdf3",7);
  }
}
function powderPuffs(m){
  for(const [x,z,r,h] of [[-.068,.017,.090,.055],[.040,-.023,.078,.070],[.123,.028,.045,.031],[-.150,.071,.033,.023]]){
    lathe(m,x,z,[[r*.83,.003],[r,.013],[r*.85,h*.59],[r*.53,h*.91],[r*.11,h]],12,(_,i)=>["#b9cdd8","#d9e6eb","#eff4f3","#fffbf2","#fffbf2"][i],.80);
  }
}

export const winterAccents=[
  {id:"snow-pine",draw:snowyPine},{id:"snow-prints",draw:pawTrail},
  {id:"snow-ice",draw:iceStars},{id:"snow-puffs",draw:powderPuffs}
];

// The same three headings are baked into the lightweight SVG fallback.
const views=new Map();
export function accentViews(choice){
  if(!views.has(choice.id)){
    const direction=(angle,id)=>({id,draw:m=>{
      const form=makeForm();choice.draw(form);
      const c=Math.cos(angle),s=Math.sin(angle);
      const rotate=([x,y,z])=>[x*c+z*s,y,z*c-x*s];
      for(const [a,b,d,col] of form.faces)m.tri(rotate(a),rotate(b),rotate(d),col);
    }});
    views.set(choice.id,[choice,direction(-.96,choice.id+"-left"),direction(.96,choice.id+"-right")]);
  }
  return views.get(choice.id);
}

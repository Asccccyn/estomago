// Seasonal surfaces in plot space. A date yields the same mesh and SVG ribbons.
import {seeded,seedOf} from './calendar.js';

const clamp=x=>Math.max(0,Math.min(1,x));
const pick=(options,rng)=>options[Math.floor(rng()*options.length)];

export function groundCover(day,width,depth,season){
  if(season==='winter')return [];
  const rng=seeded(seedOf(day.date+'/'+season+'/ground')),pieces=[];
  const dayIndex=Date.parse(day.date+'T00:00:00Z')/86400000;
  const phase=(u,w,offset=0)=>Math.sin((dayIndex+u)*w+offset);
  // Each successive spring meadow gathers on the opposite side of its tile.
  const forward=season==='spring'&&dayIndex%2===0?-1:1;
  const point=(u,v,h)=>[(clamp(u)-.5)*(width-.031),h,forward*(clamp(v)-.5)*(depth-.031)];
  function band(edgeA,edgeB,h,paint,start=0,end=1,count=18){
    const a=[],b=[];
    for(let i=0;i<=count;i++){
      const u=start+(end-start)*i/count;
      a.push(point(u,edgeA(u),h));b.push(point(u,edgeB(u),h));
    }
    pieces.push({a,b,paint});
  }
  function patch(vertices,paint){
    pieces.push({loop:vertices.map(([u,v,h])=>point(u,v,h)),paint});
  }
  function lens(x,z,rx,rz,skew,h,paint){
    const a=[],b=[];
    for(let k=0;k<=7;k++){
      const t=k/7,u=x+rx*(2*t-1),mid=z+skew*(2*t-1),bulge=rz*4*t*(1-t);
      a.push(point(u,mid-bulge,h));b.push(point(u,mid+.76*bulge,h));
    }
    pieces.push({a,b,paint});
  }
  function ridge(x,z,rx,rz,bow,h,colors){
    const rails=[-1,-.47,-.08,.25,.60,1],relief=[0,.002,.010,.016,.008,0];
    const rows=rails.map((v,j)=>Array.from({length:13},(_,i)=>{
      const t=i/6-1,taper=1-t*t;
      return point(x+t*rx,z+bow*taper+v*rz*taper,h+taper*relief[j]);
    }));
    for(let j=1;j<rows.length;j++)pieces.push({a:rows[j-1],b:rows[j],paint:colors[j-1]});
  }
  if(season==='spring'){
    const lip=u=>.66+.072*phase(u,2.5)+.046*phase(u,6.2,1)+.015*phase(u,18.3);
    // A scalloped moss bank, with a sunny grassy shoulder and shallow swales.
    band(()=>0,u=>lip(u)+.021,.004,'#89ab72');
    band(()=>0,lip,.007,'#a1c080');
    band(()=>0,u=>lip(u)-.056-.021*phase(u,10),.009,'#aeca85');
    band(()=>0,u=>lip(u)-.18-.045*phase(u,5.2),.011,'#a7c286');
    band(()=>0,u=>lip(u)-.38+.04*phase(u,6.4),.012,'#9bb980');
    for(let i=0;i<6;i++){
      const x=.08+(i+.4*rng())*.15,z=.12+rng()*.36;
      lens(x,z,.06+rng()*.09,.013+rng()*.021,.024*(rng()-.5),.014,pick(['#98b679','#b1cf87','#b8d190','#a4c184'],rng));
    }
    ridge(.31,.29+.05*phase(.31,3),.24,.040,-.030,.015,['#9bb883','#a9c68b','#bdd396','#adc98b','#98b478']);
    ridge(.75,lip(.75)-.13,.15,.031,.019,.015,['#a5c184','#b8cf8a','#bbd28d','#abc386','#9ab57a']);
    for(let i=0;i<10;i++){
      const x=.06+rng()*.88,z=.12+rng()*(lip(x)-.17);
      for(let j=0;j<4;j++){
        const u=x+j*.012,v=z+(rng()-.5)*.025,s=.034+.040*rng();
        patch([[u-.010,v,.014],[u+.010,v,.014],[u+s*.50,v-.012,.017+s*.72]],pick(['#7c9f66','#8bad6f','#a5c178'],rng));
      }
    }
  }else if(season==='summer'){
    const mid=u=>.54+.088*phase(u,2.3,.46)+.028*phase(u,5.1);
    const inner=u=>mid(u)-.245-.019*phase(u,3.1),outer=u=>mid(u)+.206+.016*phase(u,3.4,1);
    const across=(u,t)=>inner(u)+t*(outer(u)-inner(u));
    // An enamel-and-cream promenade, like a carousel floor. The fans are
    // coloured paving laid into one continuous path, drawn level with its surface.
    band(()=>0,u=>outer(u)+.032,.004,'#a2c6b5');
    band(()=>0,u=>inner(u)-.029,.006,'#acd2bb');
    band(()=>0,u=>.099+.026*phase(u,4),.007,'#bbdbc4');
    band(u=>inner(u)-.029,u=>outer(u)+.019,.008,'#ddbd8a');
    band(u=>inner(u)-.011,u=>outer(u)+.004,.009,'#fff1cf');
    band(inner,outer,.010,'#f1dfbc');
    band(u=>across(u,.050),u=>across(u,.94),.011,'#f8e6d3');
    band(u=>across(u,.84),u=>across(u,.93),.012,'#f2d1c4');
    band(u=>inner(u)-.045,u=>inner(u)-.029,.009,'#d4e1be');
    const glazes=[
      ['#e4acc1','#f9ddc0','#b4cfd7','#f5d1be','#ccc0d8'],
      ['#b2d5c9','#f8d4ba','#e4b1cb','#f4ddb9','#b9c6de']
    ];
    for(const [c,radius,reach,colors] of [[.275,.275,.74,glazes[0]],[.775,.225,.57,glazes[1]]]){
      const fanPoint=(angle,r,h)=>{
        const u=c-radius*r*Math.cos(angle);
        return [u,across(u,.073+reach*r*Math.sin(angle)),h];
      };
      const pearl=['#f0cccb','#f9ead4','#d4e2e3','#fae1cd','#e3d5e7'];
      const mintPearl=['#d9e8d7','#fae1c9','#edd1e0','#f9eacb','#d7e1ec'];
      const sheen=colors===glazes[0]?pearl:mintPearl;
      for(let wedge=0;wedge<5;wedge++){
        const start=wedge*Math.PI/5,stop=(wedge+1)*Math.PI/5,hub=fanPoint(0,0,.014);
        for(let k=0;k<4;k++){
          const a=start+(stop-start)*k/4,b=start+(stop-start)*(k+1)/4;
          patch([hub,fanPoint(a,1,.014),fanPoint(b,1,.014)],colors[wedge]);
          patch([fanPoint(a,.78,.0145),fanPoint(a,.945,.0145),fanPoint(b,.945,.0145),fanPoint(b,.78,.0145)],sheen[wedge]);
          patch([fanPoint(a,.953,.015),fanPoint(a,1,.015),fanPoint(b,1,.015),fanPoint(b,.953,.015)],'#f7e4c3');
        }
        if(wedge)patch([hub,fanPoint(start-.014,.95,.0155),fanPoint(start+.014,.95,.0155)],'#fbebd1');
      }
      lens(c,across(c,.073),.019,.008,0,.016,'#cda56f');
    }
    // Mother-of-pearl glints set flush into the border, below the scenery.
    for(const [i,u] of [.15,.51,.90].entries()){
      const z=across(u,.886),r=i===1?.038:.024;
      const rim=[[0,-1],[.19,-.20],[1,0],[.19,.20],[0,1],[-.19,.20],[-1,0],[-.19,-.20]];
      for(let k=0;k<8;k++){
        const at=([x,y])=>[u+x*r,z+y*r*.80,.016];
        patch([[u,z,.016],at(rim[k]),at(rim[(k+1)%8])],k<4?'#fff9de':'#c99c65');
      }
    }
    ridge(.39,inner(.39)-.067,.20,.023,-.018,.012,['#a6c9ae','#b6d3b7','#c5ddbc','#b6d3b7','#a6c6a9']);
  }else{
    const lip=u=>.65+.075*phase(u,2.6)+.05*phase(u,6,.9)+.017*phase(u,15.7);
    // The leaves overlap a continuous litter bed and gather along its leading edge.
    band(()=>0,u=>lip(u)+.014,.004,'#b96750');
    band(()=>0,lip,.007,'#d77f55');
    band(()=>0,u=>lip(u)-.095-.027*phase(u,9),.009,'#e39a63');
    band(()=>0,u=>.24+.055*phase(u,4,1),.010,'#d77c54');
    band(()=>0,u=>.10+.067*phase(u,2.8,.6)+.025*phase(u,7.4),.0107,'#cf7058');
    ridge(.23,lip(.23)-.11,.19,.058,.032,.011,['#d88355','#e6985d','#f1b266','#e49054','#c97047']);
    ridge(.72,.16+.04*phase(.72,3),.24,.048,-.026,.011,['#cb7150','#df8656','#e9a761','#dd8454','#cf754e']);
    // Each leaf keeps its own sunlit and folded colour, including the red ones.
    const tones=[['#c65848','#b64e41'],['#d7654a','#c35843'],['#e17d48','#cf6e41'],
      ['#ec904f','#d87743'],['#e8a94f','#cf9243'],['#f0b961','#db9f4d'],['#ce6049','#be5144']];
    for(let i=0;i<55;i++){
      const x=(i+.45+rng()*.2)/55;
      const z=i%3===0?lip(x)-.045+rng()*.067:i%3===1?.17+.065*phase(x,7.3)+rng()*.08:.03+rng()*(lip(x)-.10);
      const rx=.036+.055*rng(),rz=rx*(.56+.36*rng()),angle=(rng()-.5)*1.7;
      const cast=(a,b,h)=>[x+(a*Math.cos(angle)-b*Math.sin(angle))*rx,z+(a*Math.sin(angle)+b*Math.cos(angle))*rz,h];
      const [pigment,fold]=pick(tones,rng),h=.017+i*.00021;
      if(i%3===0){
        const rim=[[-.9,.16],[-.72,-.17],[-.94,-.57],[-.37,-.48],[-.29,-.90],[.02,-.56],[.73,-.96],[.57,-.28],[1.05,-.1],[.56,.20],[.70,.64],[.12,.48],[-.25,.84],[-.28,.45]];
        const center=cast(0,0,h+.004);
        for(let j=0;j<rim.length;j++)patch([center,cast(...rim[j],h),cast(...rim[(j+1)%rim.length],h)],j<5?fold:pigment);
      }else{
        patch([cast(-1,0,h),cast(-.33,-.62,h),cast(.34,-.48,h),cast(1,.07,h),cast(0,.12,h+.004)],pigment);
        patch([cast(-1,0,h),cast(0,.12,h+.004),cast(1,.07,h),cast(.21,.51,h),cast(-.47,.39,h)],fold);
      }
    }
  }
  return pieces;
}

export function drawGroundCover(builder,pieces){
  for(const {a,b,loop,paint} of pieces){
    if(loop){
      for(let i=1;i<loop.length-1;i++)builder.surface(loop[0],loop[i],loop[i+1],paint,true);
    }else for(let i=1;i<a.length;i++){
      builder.surface(a[i-1],b[i-1],b[i],paint,true);
      builder.surface(a[i-1],b[i],a[i],paint,true);
    }
  }
}
export function groundCoverSvg(world,day,pieces){
  const [cx,cz]=world.cell(day.col,day.row);
  const xy=([x,h,z])=>world.project(cx+x,.174+h,cz+z).map(v=>v.toFixed(2)).join(' ');
  return '<g data-ground-cover="'+(world.collection?.name??'spring')+'">'+pieces.map(({a,b,loop,paint})=>
    '<path d="M'+(loop??a.concat([...b].reverse())).map(xy).join('L')+'Z" fill="'+paint+'"/>').join('')+'</g>';
}

import {summerMonth,parkCatalog,parkRotation,parkMesh,parkPaving,retiredParkAssets} from "./park.js";
import {halloweenCatalog,halloweenMesh,halloweenPaving} from "./halloween.js";
import {winterCatalog,winterMesh,winterPaving} from "./winter.js";
import {summerAccessories,autumnAccessories,winterAccessories} from "./accessories.js";
import {companionIndex as springFlowerIndex} from "./art.js";
import {seedOf} from "./calendar.js";

const summer={
  name:"summer",keepDatesClear:true,yaw:.20,catalog:parkCatalog,rotation:parkRotation,mesh:parkMesh,paving:parkPaving,
  labels:{flowers:"园景",wood:"摊亭",trees:"设施"},base:"#ded3ba",rim:"#f0e5ce",
  landmark:"wheel",retired:retiredParkAssets,accessories:summerAccessories
};
const autumn={
  name:"autumn",keepDatesClear:true,yaw:-.25,catalog:halloweenCatalog,mesh:halloweenMesh,paving:halloweenPaving,
  labels:{flowers:"小物",wood:"摆件",trees:"场景"},base:"#d6ae94",rim:"#f2d5b4",accessories:autumnAccessories
};

const winter={
  name:"winter",yaw:.17,catalog:winterCatalog,mesh:winterMesh,paving:winterPaving,
  labels:{flowers:"小物",wood:"摆件",trees:"场景"},base:"#c7d5d7",rim:"#f8f5ec",accessories:winterAccessories
};
export function collectionFor(period){
  if(/^\d{4}-(12|01|02)$/.test(period))return winter;
  if(summerMonth(period))return summer;
  return /^\d{4}-(09|10|11)$/.test(period)?autumn:null;
}

export function companionIndex(date,id,preferences,collection){
  if(!collection)return springFlowerIndex(date,id,preferences);
  const options=collection.accessories;
  const saved=options.findIndex(option=>option.id===preferences?.[date]);
  if(saved>=0)return saved;
  const matches=options.filter(option=>option.matches.includes(id));
  // Empty match lists designate options reserved for manual replacement.
  const pool=matches.length?matches:options.filter(option=>option.matches.length);
  return options.indexOf(pool[seedOf(date+"/"+id)%pool.length]);
}

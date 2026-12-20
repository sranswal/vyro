import {aurelia,coastAt,heightAt,junctions,locationAt,nearbyRoad,type Point} from './aurelia.ts';

export const terrainTileSize=176;
export const worldRandom=(seed:number)=>((Math.sin(seed*127.1)*43758.5453)%1+1)%1;
export function landscapeProps(tx:number,tz:number){
  return Array.from({length:42},(_,index)=>{
    const seed=tx*131+tz*713+index*2.321;
    const x=(tx+worldRandom(seed+12))*terrainTileSize,z=(tz+worldRandom(seed+5))*terrainTileSize;
    const cluster=Math.sin(x*.019+Math.cos(z*.016)*2.1)+Math.cos(z*.022-x*.008);
    if(coastAt(z)-x<21||nearbyRoad(x,z).distance<13||locationAt(x,z)||(cluster<-.56&&index%3!==0))return;
    return {kind:index%4===0?'rock':'tree',x,z,scale:.48+worldRandom(seed+3)*1.5,seed} as const;
  }).filter(point=>point!==undefined);
}

export const guardrails=aurelia.roads.flatMap((road,index)=>road.segments.flatMap((segment,i)=>{
  if(index!==2&&(index!==0||segment.a.x<440))return [];
  if(i<3||i>=road.segments.length-3||junctions.some(point=>Math.hypot(point.x-segment.a.x,point.z-segment.a.z)<18))return [];
  const offset=road.width/2+.85;
  const dx=segment.dz*offset/segment.size,dz=-segment.dx*offset/segment.size;
  return [{a:{x:segment.a.x+dx,z:segment.a.z+dz},b:{x:segment.b.x+dx,z:segment.b.z+dz}}];
}));

export const parkedCars=aurelia.places.flatMap(place=>[0,1].map((i)=>({x:place.x-11+i*5,z:place.z-11,yaw:Math.PI/2,
  paint:i===0?0x536873:0xc3a98a})));
export const streetlights=aurelia.roads.flatMap((road,index)=>road.segments.flatMap((segment,i)=>{
  if((index!==0&&index!==4)||i%19!==9)return [];
  const side=i%2===0?1:-1,offset=(road.width/2+1.6)*side;
  return [{x:segment.a.x+segment.dz*offset/segment.size,z:segment.a.z-segment.dx*offset/segment.size,
    yaw:Math.atan2(segment.dx,segment.dz)+(side<0?Math.PI:0)}];
}));
export const parkingBays=aurelia.places.map(place=>({id:place.id,name:place.name,x:place.x+2,z:place.z-11,yaw:Math.PI/2}));
export const villageBuildings=Array.from({length:8},(_,index)=>{
  const x=-231+(index%4)*16,z=267+Math.floor(index/4)*18;
  return {x,z,width:10+index%3,depth:9,height:4.4+index%3*.85,paint:[0xbaad96,0xa8b2a2,0xd3c7ac,0xab826c][index%4]};
}).filter(place=>nearbyRoad(place.x,place.z).distance>13);

type Obstacle={kind:string; center:Point; radius:number; end?:Point};
const tileObstacles=new Map<string,Obstacle[]>();
function obstacles(tx:number,tz:number){
  const key=tx+','+tz;
  const known=tileObstacles.get(key);
  if(known)return known;
  const items:Obstacle[]=landscapeProps(tx,tz).map(point=>({kind:point.kind,center:point,radius:point.scale*(point.kind==='tree'?.26:1.22)}));
  const pad=(point:Point)=>Math.floor(point.x/terrainTileSize)===tx&&Math.floor(point.z/terrainTileSize)===tz;
  for(const rail of guardrails)if(pad(rail.a))items.push({kind:'guardrail',center:rail.a,end:rail.b,radius:.14});
  for(const car of parkedCars)if(pad(car))items.push({kind:'parked vehicle',center:{x:car.x-1.38,z:car.z},end:{x:car.x+1.38,z:car.z},radius:.89});
  for(const light of streetlights)if(pad(light))items.push({kind:'streetlight',center:light,radius:.18});
  for(const house of villageBuildings)if(pad(house))items.push({kind:'building',center:house,radius:Math.min(house.width,house.depth)*.52});
  for(const place of aurelia.places){
    const z=place.z+30, lighthouse=place.id==='lighthouse';
    for(const offset of lighthouse?[0]:[-7,0,7]){
      const center={x:place.x-11+offset,z};
      if(pad(center))items.push({kind:'building',center,radius:lighthouse?4.1:6.1});
    }
    for(const offset of [-17.5,-12.5]){
      const center={x:place.x+offset,z:place.z-9};
      if(pad(center))items.push({kind:'signpost',center,radius:.15});
    }
  }
  tileObstacles.set(key,items);
  return items;
}

export function obstacleContact(x:number,z:number,yaw:number,length:number,width:number){
  const tx=Math.floor(x/terrainTileSize),tz=Math.floor(z/terrainTileSize);
  const radius=width*.46;
  const extent=Math.max(0,length*.5-radius*.9);
  const sin=Math.sin(yaw),cos=Math.cos(yaw);
  let hit:{nx:number;nz:number;depth:number;kind:string}|undefined;
  for(let col=tx-1;col<=tx+1;col++)for(let row=tz-1;row<=tz+1;row++){
    for(const item of obstacles(col,row)){
      if(Math.abs(item.center.x-x)>15||Math.abs(item.center.z-z)>15)continue;
      for(const offset of [-extent,0,extent]){
        const px=x+sin*offset,pz=z+cos*offset;
        let {x:ax,z:az}=item.center;
        if(item.end){
          const sx=item.end.x-ax,sz=item.end.z-az;
          const t=Math.max(0,Math.min(1,((px-ax)*sx+(pz-az)*sz)/(sx*sx+sz*sz)));
          ax+=sx*t;az+=sz*t;
        }
        const dx=px-ax,dz=pz-az,distance=Math.hypot(dx,dz);
        const depth=radius+item.radius-distance;
        if(depth>0&&depth>(hit?.depth??0))hit={nx:distance>1e-5?dx/distance:-sin,nz:distance>1e-5?dz/distance:-cos,depth,kind:item.kind};
      }
    }
  }
  return hit;
}

export const surfaceProperties={
  Asphalt:{grip:1,resistance:0},Gravel:{grip:.69,resistance:1.45},Grass:{grip:.59,resistance:2.4},
  Sand:{grip:.42,resistance:4},Water:{grip:.25,resistance:9},Curb:{grip:.79,resistance:1.1},
} as const;
export type Surface=keyof typeof surfaceProperties;
export function surfaceAt(x:number,z:number):Surface{
  if(coastAt(z)-x<4||heightAt(x,z)<-1)return 'Water';
  const road=nearbyRoad(x,z);
  if(road.road){
    const edge=road.road.width*.5;
    if(road.distance<=edge)return 'Asphalt';
    if(road.distance<edge+.5&&road.road.name!=='Coast Road')return 'Curb';
    if(road.distance<edge+2.6)return 'Gravel';
  }
  if(locationAt(x,z))return 'Gravel';
  return coastAt(z)-x<28?'Sand':'Grass';
}

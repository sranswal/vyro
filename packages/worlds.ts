import {aurelia,coastAt,createRoadQueries,curve,findJunctions,heightAt,junctions,locationAt,nearbyRoad,routeTo,solidGround,
  type Point,type RoadSeed,type RoadWorld} from './aurelia.ts';
import {obstacleContact,parkingBays,parkedCars,surfaceAt} from './aurelia-props.ts';

export const neonEdge=279;
const grid=[-250,-150,-50,50,150,250];
const avenues=['Foundry Avenue','Canal Street','Lantern Boulevard','Arcade Street','Copper Lane','East Loop'];
const streets=['West Quay','Depot Road','Juniper Street','Switchback Avenue','East Market Road','River End'];
const seeds:RoadSeed[]=[
  ...grid.map((z,index):RoadSeed=>({name:avenues[index],widths:index===2?13:10,points:grid.map(x=>[x,z]),straight:true})),
  ...grid.map((x,index):RoadSeed=>({name:streets[index],widths:index===3?13:10,points:grid.map(z=>[x,z]),straight:true})),
];
export const neon:RoadWorld={
  id:'neon',name:'Neon District',region:'The Afterhours Grid',
  description:'Run the market loop, cut through the rowhouses, or take a fare across twelve connected streets.',
  spawn:{x:-218,z:-152.45,yaw:Math.PI/2},
  roads:seeds.map(curve),sky:{horizon:0x9a8594,upper:0x31425e},
  traffic:{min:5,max:16},ambience:{breeze:.78,surf:0},
  places:[
    {id:'depot',name:'Midnight Terminal',x:-199,z:-139,yaw:Math.PI/2,radius:22,pit:true,caption:'The night shift starts under the terminal canopy.'},
    {id:'market',name:'Lantern Market',x:-106,z:-39,yaw:Math.PI/2,radius:22,pit:true,caption:'Late-night stalls line the old commercial strip.'},
    {id:'arcade',name:'Voltage Arcade',x:98,z:61,yaw:Math.PI/2,radius:22,pit:true,caption:'An old cinema with a new after-hours crowd.'},
    {id:'row',name:'Copper Row',x:194,z:161,yaw:Math.PI/2,radius:22,pit:true,caption:'Brick terraces and quiet corners above the market.'},
  ],
};
export type WorldId='aurelia'|'neon';
export const worlds={aurelia,neon} as const;
export const neonJunctions=findJunctions(seeds);
const cityRoads=createRoadQueries(neon.roads);
const cityBays=neon.places.map(place=>({id:place.id,name:place.name,x:place.x,z:place.z,yaw:place.yaw}));
const cityParked=neon.places.flatMap(place=>[-9,9].map((offset,i)=>({x:place.x+offset,z:place.z,yaw:place.yaw,paint:i?0x9a634d:0x526379})));

export const cityBuildings=grid.slice(0,-1).flatMap((gx,col)=>grid.slice(0,-1).flatMap((gz,row)=>
  [[29,29],[72,28],[28,73],[72,72]].flatMap(([dx,dz],slot)=>{
    const x=gx+dx,z=gz+dz;
    const commercial=row===1||row===2;
    const width=commercial?26:25,depth=commercial?24:22;
    if(neon.places.some(place=>Math.abs(x-place.x)<width/2+12&&Math.abs(z-place.z)<depth/2+12))return [];
    const style=(col*3+row+slot)%5;
    return [{x,z,width,depth,height:commercial?13+style*4:7+style*1.45,style,commercial}];
  })));

function cityContact(x:number,z:number,yaw:number,length:number,width:number){
  const radius=width*.46,extent=Math.max(0,length*.5-radius*.9),sin=Math.sin(yaw),cos=Math.cos(yaw);
  let hit:ReturnType<typeof obstacleContact>;
  const test=(center:Point,w:number,d:number,kind:string)=>{
    if(Math.abs(x-center.x)>w*.5+4||Math.abs(z-center.z)>d*.5+4)return;
    for(const offset of [-extent,0,extent]){
      const dx=x+sin*offset-center.x,dz=z+cos*offset-center.z;
      const qx=Math.max(-w/2,Math.min(w/2,dx)),qz=Math.max(-d/2,Math.min(d/2,dz));
      const distance=Math.hypot(dx-qx,dz-qz);
      let depth=radius-distance,nx=(dx-qx)/distance,nz=(dz-qz)/distance;
      if(!distance){
        const edgeX=w/2-Math.abs(dx),edgeZ=d/2-Math.abs(dz);
        depth=radius+Math.min(edgeX,edgeZ);
        nx=edgeX<edgeZ?Math.sign(dx)||1:0;
        nz=edgeX<edgeZ?0:Math.sign(dz)||1;
      }
      if(depth>(hit?.depth??0))hit={nx,nz,depth,kind};
    }
  };
  for(const building of cityBuildings)test(building,building.width,building.depth,'building');
  for(const car of cityParked)test(car,4.3,1.9,'parked vehicle');
  return hit;
}

const coastal={heightAt,solidGround,surfaceAt,locationAt,nearbyRoad,routeTo,obstacleContact,parkingBays,parkedCars,junctions};
const urban:typeof coastal={
  ...cityRoads,heightAt:()=>0,solidGround:(x,z)=>Math.abs(x)<neonEdge&&Math.abs(z)<neonEdge,
  surfaceAt:(x,z)=>{
    const {distance,road}=cityRoads.nearbyRoad(x,z);
    const edge=(road?.width??10)/2;
    return distance<=edge?'Asphalt':distance<=edge+2?'Curb':'Asphalt';
  },
  locationAt:(x,z)=>neon.places.find(place=>Math.hypot(x-place.x,z-place.z)<=place.radius),
  obstacleContact:cityContact,parkingBays:cityBays,parkedCars:cityParked,junctions:neonJunctions,
};
const neonPerimeter:Point[]=[{x:-neonEdge,z:-neonEdge},{x:neonEdge,z:-neonEdge},{x:neonEdge,z:neonEdge},{x:-neonEdge,z:neonEdge},{x:-neonEdge,z:-neonEdge}];
const coastalLandEdge:Point[]=[{x:coastAt(-690)-3,z:-690},{x:-675,z:-690},{x:-675,z:725},{x:coastAt(725)-3,z:725}];
const shoreline:Point[]=Array.from({length:41},(_,index)=>{
  const z=725-index*1415/40;
  return {x:coastAt(z)-3,z};
});
export function playAreaBoundary(id:string){
  return id==='neon'?{barrier:neonPerimeter,outline:neonPerimeter}:
    {barrier:coastalLandEdge,outline:[...coastalLandEdge,...shoreline]};
}
export function nearPlayAreaEdge(id:string,x:number,z:number){
  const distance=id==='neon'?neonEdge-Math.max(Math.abs(x),Math.abs(z)):
    Math.min(x+675,z+690,725-z,coastAt(z)-3-x);
  return distance<24;
}
export function worldGeometry(id:string){return id==='neon'?urban:coastal;}

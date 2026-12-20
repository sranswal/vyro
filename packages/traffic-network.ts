import {aurelia,junctions,sampleRoad,type Point,type RoadWorld} from './aurelia.ts';

export const trafficProfiles={
  scenic:{title:'Scenic',population:24,gap:15,nearby:4},
  standard:{title:'Standard',population:38,gap:12,nearby:6},
  dynamic:{title:'Dynamic',population:54,gap:11,nearby:9},
} as const;
export type TrafficProfile=keyof typeof trafficProfiles;
export const trafficClasses={
  hatchback:{asset:'hatchback',length:3.9,width:1.77,height:1.48,mass:1240,accel:2.8,brake:7.1,pace:1.02},
  sedan:{asset:'sedan',length:4.55,width:1.83,height:1.49,mass:1450,accel:2.45,brake:7,pace:1},
  coupe:{asset:'sports_car',length:4.43,width:1.92,height:1.22,mass:1420,accel:3.4,brake:7.8,pace:1.13},
  suv:{asset:'suv',length:4.68,width:1.98,height:1.79,mass:2070,accel:2.1,brake:6.45,pace:.98},
  pickup:{asset:'pickup',length:5.05,width:2.1,height:1.82,mass:2260,accel:1.9,brake:6.1,pace:.92},
  van:{asset:'van',length:5.12,width:2.04,height:2.02,mass:2450,accel:1.8,brake:5.9,pace:.88},
  truck:{asset:'box_truck',length:6.95,width:2.35,height:3.17,mass:4900,accel:1.12,brake:5.2,pace:.77},
  bus:{asset:'bus',length:8.1,width:2.43,height:3.06,mass:6980,accel:1.05,brake:5,pace:.75},
} as const;
export type TrafficClass=keyof typeof trafficClasses;
export type TrafficLeg={road:number;from:number;to:number;start:string;end:string;direction:number};
export type TrafficPose=Point&{yaw:number};
type Turn={start:TrafficPose;finish:TrafficPose;distance:number;length:number;exit:TrafficLeg;nextTravel:number;junction:string};
export type TrafficRoute={leg:TrafficLeg;seed:number;turn?:Turn;waiting:number};

const pointKey=(point:Point)=>`${point.x},${point.z}`;
export function createTrafficNetwork(world:RoadWorld,nodes:Point[]){
  const sharedNodes=new Set(nodes.map(pointKey));
  const trafficLegs:TrafficLeg[]=world.roads.flatMap((road,index)=>{
    const marks=road.segments.flatMap((segment,i)=>i===0||sharedNodes.has(pointKey(segment.a))
      ?[{at:segment.distance,key:pointKey(segment.a)}]:[]);
    marks.push({at:road.length,key:pointKey(road.path.at(-1)!)});
    return marks.slice(1).flatMap((mark,i)=>{
      const previous=marks[i];
      return [
        {road:index,from:previous.at,to:mark.at,start:previous.key,end:mark.key,direction:1},
        {road:index,from:mark.at,to:previous.at,start:mark.key,end:previous.key,direction:-1},
      ];
    });
  });
  const exits=new Map<string,TrafficLeg[]>();
  for(const leg of trafficLegs){
    const list=exits.get(leg.start)??[];
    list.push(leg);
    exits.set(leg.start,list);
  }
  function trafficPose(road:number,travel:number,direction:number,lane:number):TrafficPose{
    const route=world.roads[road];
    const pose=sampleRoad(route,route.loop?travel:Math.min(route.length-.001,Math.max(0,travel)));
    const yaw=pose.yaw+(direction<0?Math.PI:0);
    return {x:pose.x+Math.cos(yaw)*lane,z:pose.z-Math.sin(yaw)*lane,yaw};
  }

  function junctionExit(route:TrafficRoute){
    const candidates=exits.get(route.leg.end)??[];
    const forward=candidates.filter(leg=>leg.road!==route.leg.road||leg.direction===route.leg.direction);
    const choices=forward.length?forward:candidates;
    const nextSeed=Math.imul(route.seed,1664525)+1013904223>>>0;
    return {leg:choices[Math.floor(nextSeed/4294967296*choices.length)],seed:nextSeed};
  }

  function beginTurn(route:TrafficRoute,travel:number,lane:number):Turn|undefined{
    const choice=junctionExit(route);
    if(!choice.leg)return;
    route.seed=choice.seed;
    const exit=choice.leg;
    const nextTravel=exit.from+exit.direction*8;
    const start=trafficPose(route.leg.road,travel,route.leg.direction,lane);
    const finish=trafficPose(exit.road,nextTravel,exit.direction,lane);
    return {start,finish,distance:0,length:Math.max(10,Math.hypot(start.x-finish.x,start.z-finish.z)),
      exit,nextTravel,junction:route.leg.end};
  }

  const spawnSites=trafficLegs.flatMap(leg=>{
    const sites=[];
    const span=Math.abs(leg.to-leg.from);
    for(let d=23;d<span-20;d+=39){
      const travel=leg.from+d*leg.direction;
      sites.push({leg,travel,...trafficPose(leg.road,travel,leg.direction,2.45)});
    }
    return sites;
  });
  return {trafficLegs,trafficPose,junctionExit,beginTurn,spawnSites};
  }
  export function turnPose(turn:Turn):TrafficPose{
    const t=Math.min(1,turn.distance/turn.length), u=1-t;
    const a=turn.start,d=turn.finish;
    const b={x:a.x+Math.sin(a.yaw)*6,z:a.z+Math.cos(a.yaw)*6};
    const c={x:d.x-Math.sin(d.yaw)*6,z:d.z-Math.cos(d.yaw)*6};
    return {
      x:u**3*a.x+3*u*u*t*b.x+3*u*t*t*c.x+t**3*d.x,
      z:u**3*a.z+3*u*u*t*b.z+3*u*t*t*c.z+t**3*d.z,
      yaw:Math.atan2(u*u*(b.x-a.x)+2*u*t*(c.x-b.x)+t*t*(d.x-c.x),
        u*u*(b.z-a.z)+2*u*t*(c.z-b.z)+t*t*(d.z-c.z)),
    };
}

export const {trafficLegs,trafficPose,junctionExit,beginTurn,spawnSites}=createTrafficNetwork(aurelia,junctions);

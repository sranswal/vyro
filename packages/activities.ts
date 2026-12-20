import type {Place} from './aurelia.ts';

export type RewardKind='exploration'|'taxi'|'flow'|'delivery'|'parking';
export type Reward={kind:RewardKind;credit:number;seconds?:number;landmark?:string};
type Run={kind:'taxi'|'flow';stops:Place[];index:number;started:number;held:number;rough:number;faults:number;recoveries:number;result?:string};
type DrivingSnapshot={x:number;z:number;speed:number;seconds:number;collisions:number;resets:number;braking:number};

export class Activities {
  current?:Run;
  get target(){const run=this.current;return run&&!run.result?run.stops[run.index]:undefined;}
  start(kind:Run['kind'],stops:Place[],drive:DrivingSnapshot){
    if(stops.length<2||new Set(stops.map(stop=>stop.id)).size!==stops.length)return;
    this.current={kind,stops,index:0,started:drive.seconds,held:0,rough:0,faults:drive.collisions,recoveries:drive.resets};
  }
  update(drive:DrivingSnapshot,dt:number,parkedAt?:string):Reward|undefined {
    const run=this.current,stop=this.target;
    if(!run||!stop)return;
    if(drive.resets>run.recoveries||(run.kind==='flow'&&drive.collisions>run.faults)){
      run.result=run.kind==='taxi'?'Fare ended · vehicle recovered':'Traffic Flow ended · contact or recovery';
      return;
    }
    if(run.kind==='flow'&&(drive.speed>15||(drive.braking>.86&&Math.abs(drive.speed)>7)))run.rough+=dt;
    const near=Math.hypot(stop.x-drive.x,stop.z-drive.z)<20;
    const reached=run.kind==='taxi'?parkedAt===stop.id:near&&drive.speed>2&&drive.speed<=15;
    run.held=reached?run.held+dt:0;
    if(run.held<(run.kind==='taxi'?1:.18))return;
    run.held=0;
    run.index++;
    if(run.index<run.stops.length)return;
    const seconds=drive.seconds-run.started;
    const credit=run.kind==='taxi'?35:Math.max(15,40-Math.floor(run.rough*5));
    run.result=(run.kind==='taxi'?'Fare complete':'Traffic Flow complete')+' · +'+credit+' credits';
    return {kind:run.kind,credit,seconds};
  }
}

export type DriverLog={credits:number;landmarks:string[];times:Partial<Record<RewardKind,number>>;runs:Partial<Record<RewardKind,number>>};
export const emptyLog:DriverLog={credits:0,landmarks:[],times:{},runs:{}};
const kinds:RewardKind[]=['exploration','taxi','flow','delivery','parking'];
export const cosmetic={name:'Shift Copper',color:0xaa6548,unlocksAt:40};
export function parseDriverLog(raw:string|null):DriverLog{
  try{
    const log=JSON.parse(raw??'null');
    if(!log||!Number.isSafeInteger(log.credits)||log.credits<0||!Array.isArray(log.landmarks))return emptyLog;
    const clean=(source:unknown,integer=false)=>Object.fromEntries(kinds.flatMap(kind=>{
      const value=(source as Partial<Record<RewardKind,number>>|null)?.[kind];
      return typeof value==='number'&&Number.isFinite(value)&&value>=0&&(!integer||Number.isSafeInteger(value))?[[kind,value]]:[];
    }));
    return {credits:log.credits,landmarks:[...new Set<string>(log.landmarks.filter((id:unknown)=>typeof id==='string'))],
      times:clean(log.times),runs:clean(log.runs,true)};
  }catch{return emptyLog;}
}
export function creditRewards(log:DriverLog,rewards:Reward[]):DriverLog{
  return rewards.reduce((current,reward)=>{
    if(reward.landmark&&current.landmarks.includes(reward.landmark))return current;
    const times={...current.times};
    if(reward.seconds!==undefined)times[reward.kind]=Math.min(times[reward.kind]??Infinity,reward.seconds);
    return {credits:Math.min(Number.MAX_SAFE_INTEGER,current.credits+reward.credit),times,runs:{...current.runs,[reward.kind]:Math.min(Number.MAX_SAFE_INTEGER,(current.runs[reward.kind]??0)+1)},
      landmarks:reward.landmark?[...current.landmarks,reward.landmark]:current.landmarks};
  },log);
}

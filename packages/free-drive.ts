import {Activities,type Reward} from './activities.ts';
import { aurelia, type Place, type RoadWorld } from './aurelia.ts';
import {parkingBays,surfaceProperties,type Surface} from './aurelia-props.ts';
import {neon,worldGeometry} from './worlds.ts';
import { Drive, type TrafficCar } from './game-engine.ts';
import { clamp, type DriveInput } from './protocol.ts';
import { vehicles, type Vehicle } from './vehicles.ts';
import { standardGap, type SpacingDecision } from './adaptive-engine.ts';
import {createTrafficNetwork,beginTurn,junctionExit,spawnSites,trafficPose,trafficClasses,trafficProfiles,turnPose,type TrafficClass,type TrafficProfile,type TrafficRoute} from './traffic-network.ts';

type RoamingCar = TrafficCar & { x: number; yaw: number; road: number; travel: number; direction: number; cruise?:number;
  kind?:TrafficClass; route?:TrafficRoute; distance?:number; brake?:number; lateralOffset?:number; frontDamage?:number; rearDamage?:number };
type TrafficSettings={profile:TrafficProfile;intensity:number};
type TrafficSpacing = {gap:number;decision?:SpacingDecision};
type SpacingReceipt = SpacingDecision & {appliedAt:number;before:number;after:number; effect?:{at:number;gap:number;speedDelta:number}};
type Delivery = {destination:Place;departure:number;started:number;collisions:number;recoveries:number;result?:{contacts:number;rating:number}};
const angle = (value: number) => Math.atan2(Math.sin(value), Math.cos(value));

const coastTraffic={beginTurn,junctionExit,spawnSites,trafficPose};
const cityTraffic=createTrafficNetwork(neon,worldGeometry('neon').junctions);
export class FreeDrive extends Drive {
  override traffic: RoamingCar[] = [];
  distance = 0;
  surface:Surface='Asphalt';
  rpm=0;
  slip=0;
  bodyPitch=0;
  impactStrength=0;
  frontDamage=0;
  rearDamage=0;
  lastImpact='';
  impactApproach=0;
  parked=new Set<string>();
  private parkingSince=0;
  private parkingBay?:string;
  delivery?:Delivery;
  readonly activities=new Activities();
  readonly rewards:Reward[]=[];
  readonly journeySpeed:number[]=[];
  readonly journeyRewards:Reward[]=[];
  private journeyEvery=.5;
  private nextJourneySample=0;
  discovered = new Set<string>();
  pitVisits = new Set<string>();
  roadsideBreaks = 0;
  trafficTarget=0;
  spawnInterval=0;
  spacingGap=standardGap;
  spacingReceipt?:SpacingReceipt;
  lastSpacingEffect?:SpacingReceipt;
  spacingEvents=0;
  trafficStats={seeded:0,spawned:0,despawned:0,routeFailures:0,junctionPasses:0,waiting:0,longestWait:0,nearby:0,
    encounters:0,oncoming:0,ahead:0};
  private encountered=new Set<RoamingCar>();
  leadDistance=Infinity;
  leadSpeed=0;
  braking=0;
  events: string[] = [];
  nearby?: Place;
  resets = 0;
  private spawnTimer = 0;
  private trafficSeq = 0;
  private reverseHold = 0;
  private shiftHold=0;
  private velocityX = 0;
  private velocityZ = 0;
  readonly vehicle: Vehicle;
  readonly paint: number;
  readonly geometry:ReturnType<typeof worldGeometry>;
  private readonly network:typeof coastTraffic;

  readonly world:RoadWorld;
  constructor(vehicle: Vehicle = vehicles.strix, paint: number = vehicle.paints[0].color, world:RoadWorld=aurelia) {
    super();
    this.world=world;
    this.vehicle=vehicle;
    this.paint=paint;
    this.geometry=worldGeometry(world.id);
    this.network=world.id==='neon'?cityTraffic:coastTraffic;
    this.positionAt(world.spawn);
  }

  startDelivery(destination:Place){
    this.delivery={destination,departure:this.distance,started:this.seconds,collisions:this.collisions,recoveries:this.resets};
    this.parkingSince=0;
  }

  cancelDelivery(){
    this.delivery=undefined;
  }

  parkingGuidance(bay:typeof parkingBays[number]){
    const centered=Math.abs(this.x-bay.x)<.75&&Math.abs(this.z-bay.z)<.55;
    const aligned=Math.abs(Math.sin(this.yaw-bay.yaw))<.2;
    return {centered,aligned,stationary:Math.abs(this.speed)<.35,
      progress:this.parkingBay===bay.id?Math.min(1,this.parkingSince/1.2):0};
  }

  private positionAt(point: { x: number; z: number; yaw: number }) {
    this.x = point.x;
    this.z = point.z;
    this.yaw = point.yaw;
    this.speed = 0;
    this.steering = 0;
    this.gear = 1;
    this.shiftHold=0;
    this.reverseHold = 0;
    this.velocityX = 0;
    this.velocityZ = 0;
  }

  resetVehicle() {
    this.positionAt(this.nearby ?? this.world.spawn);
    this.resets++;
    this.addEvent('Vehicle reset');
  }

  stopVehicle() {
    this.velocityX = 0;
    this.velocityZ = 0;
    this.speed = 0;
    this.reverseHold = 0;
  }

  addEvent(message: string) {
    if (this.events.length >= 30) this.events.shift();
    this.events.push(message);
  }

  override step(input: DriveInput, dt: number, density: number|TrafficProfile|TrafficSettings, spacing?: TrafficSpacing) {
    dt = clamp(dt, 0, 0.04);
    if (dt === 0) return;
    const profile = this.vehicle;
    this.braking+=(input.brake-this.braking)*(1-Math.exp(-dt*11));
    this.seconds += dt;
    this.hit = Math.max(0, this.hit - dt);
    this.nearby = this.geometry.locationAt(this.x, this.z);
    this.surface=this.geometry.surfaceAt(this.x,this.z);
    const sin=Math.sin(this.yaw),cos=Math.cos(this.yaw);
    const terrain=[];
    for(const longitudinal of [-profile.wheelbase/2,profile.wheelbase/2]){
      for(const lateral of [-profile.width*.43,profile.width*.43]){
        terrain.push(surfaceProperties[this.geometry.surfaceAt(this.x+sin*longitudinal+cos*lateral,this.z+cos*longitudinal-sin*lateral)]);
      }
    }
    const offroadSupport=profile.id==='nomad'?.16:0;
    const grip=terrain.reduce((sum,wheel)=>sum+wheel.grip+(1-wheel.grip)*offroadSupport,0)/4;
    const surfaceResistance=terrain.reduce((sum,wheel)=>sum+wheel.resistance,0)/4;
    const grade=(this.geometry.heightAt(this.x+sin*1.5,this.z+cos*1.5)-this.geometry.heightAt(this.x-sin*1.5,this.z-cos*1.5))/3;
    this.bodyPitch+=(Math.atan(grade)-this.bodyPitch)*(1-Math.exp(-dt*6));
    this.steering += (input.steering - this.steering) * (1 - Math.exp(-dt * (6 + profile.steering * 3)));
    const speed = this.speed;
    if (input.brake > 0.45 && input.throttle < 0.06 && speed < 0.42) this.reverseHold += dt;
    else this.reverseHold = 0;
    const reverse = (this.reverseHold > 0.42 || (this.gear === 0 && speed < -0.05)) && input.throttle < 0.06;
    this.shiftHold=Math.max(0,this.shiftHold-dt);
    const wheelRpm=Math.abs(speed)*60/(Math.PI*2*profile.wheels);
    const previousGear=this.gear;
    this.gear=reverse?0:Math.max(1,this.gear);
    if(this.gear>0&&this.shiftHold===0){
      const coupled=wheelRpm*profile.finalDrive*profile.ratios[this.gear-1];
      if(coupled>profile.redline*(.82+input.throttle*.09)&&this.gear<profile.ratios.length)this.gear++;
      else if(coupled<profile.redline*.39&&this.gear>1)this.gear--;
      if(this.gear!==previousGear)this.shiftHold=.21;
    }
    const ratio=profile.ratios[Math.max(0,this.gear-1)];
    const targetRpm=clamp(wheelRpm*profile.finalDrive*ratio,profile.idle+input.throttle*630,profile.redline);
    this.rpm+=(targetRpm-this.rpm)*(1-Math.exp(-dt*10));
    const torque=.86+.17*Math.sin(Math.PI*this.rpm/profile.redline);
    const power=profile.acceleration*torque*(1620/profile.mass)**.23*(.58+.42*ratio/profile.ratios[0]);
    const thrust=reverse?-this.braking*power*.56:input.throttle*power*(1-Math.max(0,speed)/(profile.top*1.22))*(this.shiftHold>0?.74:1);
    const resistance=.30+Math.abs(speed)*.029+speed**2*.00032+surfaceResistance;
    const braking=(reverse?0:this.braking*profile.brake*grip)+(input.handbrake?profile.brake*.7:0);
    const gravity=Math.abs(speed)<.06&&Math.abs(grade)<.11&&input.throttle<.02?0:9.81*grade;
    const applied=speed+(thrust-gravity)*dt+(speed<0&&!reverse?braking*dt:0);
    const drag = (resistance + (speed >= 0 ? braking : 0)) * dt;
    this.speed = clamp(Math.sign(applied) * Math.max(0, Math.abs(applied) - drag), -9, profile.top);
    const speedFactor=this.speed/(5.8+Math.abs(this.speed));
    const cornering=1/(1+Math.abs(this.speed)*.032+this.speed**2*Math.abs(this.steering)*.00055);
    this.yaw=angle(this.yaw+this.steering*speedFactor*profile.steering*grip*1.38*cornering*(input.handbrake?1.26:1)*dt);
    const traction=1-Math.exp(-profile.grip*grip*(input.handbrake?.37:1)*dt);
    this.velocityX += (Math.sin(this.yaw) * this.speed - this.velocityX) * traction;
    this.velocityZ += (Math.cos(this.yaw) * this.speed - this.velocityZ) * traction;
    this.slip=clamp(Math.abs(this.velocityX*Math.cos(this.yaw)-this.velocityZ*Math.sin(this.yaw))*.2,0,1);
    const substeps=Math.max(1,Math.ceil(Math.hypot(this.velocityX,this.velocityZ)*dt/.32));
    for(let index=0;index<substeps;index++){
      const x=this.x+this.velocityX*dt/substeps,z=this.z+this.velocityZ*dt/substeps;
      const obstacle=this.geometry.obstacleContact(x,z,this.yaw,profile.length,profile.width);
      if(obstacle){
        const closing=-(this.velocityX*obstacle.nx+this.velocityZ*obstacle.nz);
        if(closing>0){
          this.contact(closing,obstacle.kind);
          this.velocityX+=closing*obstacle.nx*1.07;
          this.velocityZ+=closing*obstacle.nz*1.07;
          this.speed=this.velocityX*Math.sin(this.yaw)+this.velocityZ*Math.cos(this.yaw);
        }
        this.x=x+obstacle.nx*(obstacle.depth+.025);
        this.z=z+obstacle.nz*(obstacle.depth+.025);
        break;
      }
      if(!this.geometry.solidGround(x,z)){
        this.contact(Math.abs(this.speed),'terrain boundary');
        this.stopVehicle();
        break;
      }
      this.distance+=Math.hypot(x-this.x,z-this.z);
      this.x=x;this.z=z;
    }
    if (this.nearby && !this.discovered.has(this.nearby.id)) {
      this.discovered.add(this.nearby.id);
      this.addEvent('Discovered ' + this.nearby.name);
      this.rewards.push({kind:'exploration',credit:10,landmark:this.world.id+'/'+this.nearby.id});
    }
    this.topSpeed = Math.max(this.topSpeed, this.speed);
    if(this.seconds>=this.nextJourneySample){
      this.journeySpeed.push(Math.abs(this.speed)*3.6);
      if(this.journeySpeed.length>=480){
        for(let i=0;i<240;i++)this.journeySpeed[i]=this.journeySpeed[i*2];
        this.journeySpeed.length=240;
        this.journeyEvery*=2;
      }
      this.nextJourneySample=this.seconds+this.journeyEvery;
    }
    this.pressure += ((this.surface==='Asphalt'?0:.45)-this.pressure)*dt*.32;
    this.updateTraffic(dt, density, spacing);
    const bay=this.geometry.parkingBays.find(candidate=>{
      const pose=this.parkingGuidance(candidate);
      return pose.centered&&pose.aligned;
    });
    const stoppedInBay=Math.abs(this.speed)<.35?bay?.id:undefined;
    this.parkingSince=stoppedInBay?(this.parkingBay===stoppedInBay?this.parkingSince+dt:dt):0;
    this.parkingBay=stoppedInBay;
    if(bay&&this.parkingSince>1.2&&!this.parked.has(bay.id)){
      this.parked.add(bay.id);
      this.addEvent('Precision parking · '+bay.name);
      this.rewards.push({kind:'parking',credit:5});
    }
    const delivery=this.delivery;
    if(delivery&&!delivery.result&&bay?.id===delivery.destination.id&&this.parkingSince>1.2&&this.distance-delivery.departure>=50){
      const contacts=this.collisions-delivery.collisions;
      delivery.result={contacts,rating:Math.max(1,3-contacts-(this.resets-delivery.recoveries))};
      this.rewards.push({kind:'delivery',credit:15,seconds:this.seconds-delivery.started});
      this.addEvent('Delivery complete · '+delivery.destination.name+' · '+delivery.result.rating+'/3');
    }
    const activity=this.activities.current;
    const previous=activity?.result;
    const target=this.activities.target;
    const taxiStopped=activity?.kind==='taxi'&&target&&Math.abs(this.speed)<.35&&
      Math.abs(this.x-target.x)<1.65&&Math.abs(this.z-target.z)<1.15&&
      Math.abs(Math.sin(this.yaw-target.yaw))<.4?target.id:undefined;
    const reward=this.activities.update(this,dt,taxiStopped);
    if(reward)this.rewards.push(reward);
    if(activity?.result&&activity.result!==previous)this.addEvent(activity.result);
  }

  private contact(impact:number,kind:string) {
    if(this.hit>0||impact<.8)return;
    const resolvedSpeed=this.speed;
    super.impact();
    this.speed=resolvedSpeed;
    this.impactStrength=clamp(impact/22,0,1);
    this.impactApproach=impact;
    this.lastImpact=kind;
    this.addEvent((impact>=12?'Major impact · ':impact>=4?'Impact · ':'Contact · ')+kind);
  }

  private populateTraffic(dt:number,settings:number|TrafficProfile|TrafficSettings){
    const profile=typeof settings==='object'?settings.profile:typeof settings==='string'?settings:'standard';
    const intensity=typeof settings==='object'?settings.intensity:typeof settings==='number'?settings:.56;
    const budget=trafficProfiles[profile];
    const urban=this.world.id==='neon';
    const speedLoad=clamp((Math.abs(this.speed)-11)/22,0,1);
    const desiredNearby=budget.nearby+Math.round(speedLoad*3);
    const target=Math.round((urban?.86:1)*budget.population*(.78+clamp(intensity,0,1)*.4))+Math.round(speedLoad*3);
    const nearby=this.traffic.filter(car=>Math.hypot(car.x-this.x,car.z-this.z)<245).length;
    this.trafficStats.nearby=nearby;
    this.trafficTarget=target;
    this.spawnInterval=.62;
    this.spawnTimer-=dt;
    const initial=this.trafficStats.spawned===0&&this.seconds<=dt;
    if(!initial&&this.spawnTimer>0)return budget.gap;
    this.spawnTimer=this.spawnInterval;
    if(this.traffic.length>=target&&(nearby<desiredNearby||this.traffic.length>target)){
      const index=this.traffic.findIndex(car=>car.route&&!car.route.turn&&Math.hypot(car.x-this.x,car.z-this.z)>(urban?335:535));
      if(index>=0){this.traffic.splice(index,1);this.trafficStats.despawned++;}
    }
    const fill=initial?target-this.traffic.length:Math.min(1,target-this.traffic.length);
    const {spawnSites}=this.network;
    const forwardX=Math.sin(this.yaw),forwardZ=Math.cos(this.yaw);
    for(let index=0;index<fill;index++){
      const sequence=this.trafficSeq++;
      const local=initial?index<desiredNearby:nearby<desiredNearby;
      const offset=(sequence*73)%spawnSites.length;
      for(let attempt=0;attempt<spawnSites.length;attempt++){
        const site=spawnSites[(offset+attempt)%spawnSites.length];
        const dx=site.x-this.x,dz=site.z-this.z;
        const distance=Math.hypot(dx,dz);
        const inView=dx*forwardX+dz*forwardZ>distance*.20;
        if(local?(distance<(initial?51:77)||distance>335||(!initial&&inView&&distance<330)):
          (distance<(urban?(initial?115:220):(initial?175:465))))continue;
        if(this.traffic.some(car=>Math.hypot(car.x-site.x,car.z-site.z)<19))continue;
        const fleet:TrafficClass[]=['sedan','hatchback','suv','coupe','sedan','pickup','hatchback','van','suv','truck','bus','sedan'];
        const chosen=fleet[sequence%fleet.length];
        const freightRoute=urban?[1,2,9,11].includes(site.leg.road):site.leg.road<=1;
        const kind:TrafficClass=!freightRoute&&(chosen==='truck'||chosen==='bus')?'van':chosen;
        const cruise=((urban?8:site.leg.road===0?16:site.leg.road===1?12:9)+(sequence*17%61)/(urban?15:10))*trafficClasses[kind].pace;
        this.traffic.push({x:site.x,z:site.z,yaw:site.yaw,lane:2.45,speed:cruise,cruise,passed:false,paint:sequence%5,
          road:site.leg.road,travel:site.travel,direction:site.leg.direction,kind,distance:0,brake:0,
          route:{leg:site.leg,seed:Math.imul(sequence+1,633910099),waiting:0}});
        this.trafficStats.spawned++;
        if(initial)this.trafficStats.seeded++;
        break;
      }
    }
    return budget.gap;
  }

  private updateTraffic(dt: number, density: number|TrafficProfile|TrafficSettings, spacing?:TrafficSpacing) {
    const {trafficPose,junctionExit,beginTurn}=this.network;
    const ordinaryGap=this.populateTraffic(dt,density);
    const nextGap=Math.round(clamp(ordinaryGap+(spacing?.gap??standardGap)-standardGap,ordinaryGap,ordinaryGap+8)*4)/4;
    const decision=spacing?.decision;
    const before=this.spacingGap;
    this.spacingGap=nextGap;
    if(decision&&nextGap!==before&&this.spacingReceipt?.id!==decision.id)
      this.spacingReceipt={...decision,appliedAt:Date.now(),before,after:nextGap};
    const lanes=new Map<number,RoamingCar[]>();
    const reserved=new Set<string>();
    for(const car of this.traffic){
      const key=car.road*2+Number(car.direction>0);
      const lane=lanes.get(key)??[];
      lane.push(car);
      lanes.set(key,lane);
      if(car.route?.turn)reserved.add(car.route.turn.junction);
    }
    this.trafficStats.waiting=0;
    const speeds=this.traffic.map(car=>{
      if(car.cruise===undefined)return car.speed;
      const specs=trafficClasses[car.kind??'sedan'];
      const route=car.route;
      if(route?.turn)return Math.min(car.speed,7.8);
      const road=this.world.roads[car.road];
      let leader:RoamingCar|undefined, separation=Infinity;
      for(const other of lanes.get(car.road*2+Number(car.direction>0))??[]){
        if(car===other||other.lane!==car.lane||other.route?.turn)continue;
        const forward=(other.travel-car.travel)*car.direction;
        const distance=road.loop&&forward<0?forward+road.length:forward;
        if(distance>=0&&distance<separation){leader=other;separation=distance;}
      }
      const follow=(gap:number)=>{
        const target=leader?clamp(leader.speed+(separation-gap-(specs.length-4.55)*.48)*.7,0,car.cruise!):car.cruise!;
        return car.speed+clamp(target-car.speed,-specs.brake*dt,specs.accel*dt);
      };
      // Headway controls comfort. The bumper clearance is a hard movement limit.
      const leaderLength=leader?trafficClasses[leader.kind??"sedan"].length:0;
      const clearance=(specs.length+leaderLength)*.5+.12;
      let speedLimit=leader?Math.max(0,separation-clearance)/dt:Infinity;
      if(route){
        const remaining=(route.leg.to-car.travel)*car.direction;
        if(remaining<31){
          const junction=trafficPose(car.road,route.leg.to,car.direction,0);
          const playerInJunction=Math.hypot(junction.x-this.x,junction.z-this.z)<9;
          const exit=junctionExit(route).leg;
          const occupiedExit=exit&&(lanes.get(exit.road*2+Number(exit.direction>0))??[]).some(other=>{
            const fromJunction=(other.travel-exit.from)*exit.direction;
            return other!==car&&fromJunction>=0&&fromJunction<15;
          });
          const waiting=reserved.has(route.leg.end)||playerInJunction||occupiedExit;
          if(waiting){
            route.waiting+=dt;
            this.trafficStats.waiting++;
            this.trafficStats.longestWait=Math.max(this.trafficStats.longestWait,route.waiting);
            speedLimit=Math.min(speedLimit,Math.sqrt(Math.max(0,remaining-8.2)*12));
          }else if(remaining<=8.6&&(!leader||separation>=Math.max(8,clearance+.5))){
            route.turn=beginTurn(route,car.travel,car.lane);
            if(route.turn){
              reserved.add(route.turn.junction);
              route.waiting=0;
              return clamp(follow(ordinaryGap),4,7.8);
            }
            this.trafficStats.routeFailures++;
          }
          speedLimit=Math.min(speedLimit,Math.sqrt(7.8**2+Math.max(0,remaining-8)*10));
        }
      }
      const dx=this.x-car.x,dz=this.z-car.z;
      const ahead=dx*Math.sin(car.yaw)+dz*Math.cos(car.yaw);
      const side=dx*Math.cos(car.yaw)-dz*Math.sin(car.yaw);
      if(ahead>0&&ahead<32&&Math.abs(side)<1.7)speedLimit=Math.min(speedLimit,Math.sqrt(Math.max(0,ahead-4.5)*10));
      const speed=Math.min(follow(this.spacingGap),speedLimit);
      const receipt=this.spacingReceipt;
      if(decision&&receipt?.id===decision.id&&!receipt.effect&&this.spacingGap>ordinaryGap){
        const delta=Math.min(follow(ordinaryGap),speedLimit)-speed;
        if(delta>.005){
          receipt.effect={at:Date.now(),gap:separation,speedDelta:delta};
          this.lastSpacingEffect=receipt;
          this.spacingEvents++;
          this.addEvent('Human Sync adjusted traffic spacing');
        }
      }
      return speed;
    });
    const encountered=new Set<RoamingCar>();
    this.trafficStats.ahead=0;
    this.leadDistance=Infinity;
    for (const [index,car] of this.traffic.entries()) {
      car.brake=clamp((car.speed-speeds[index])/Math.max(.001,dt*4),0,1);
      car.speed=speeds[index];
      car.distance=(car.distance??0)+car.speed*dt;
      const route=car.route;
      if(route?.turn){
        const turn=route.turn;
        turn.distance+=car.speed*dt;
        Object.assign(car,turnPose(turn));
        if(turn.distance>=turn.length){
          route.leg=turn.exit;
          car.road=turn.exit.road;
          car.direction=turn.exit.direction;
          car.travel=turn.nextTravel;
          route.turn=undefined;
          this.trafficStats.junctionPasses++;
        }
      }else{
        const road=this.world.roads[car.road];
        car.travel+=car.speed*car.direction*dt;
        if(car.travel<0||car.travel>=road.length){
          if(road.loop)car.travel=(car.travel+road.length)%road.length;
          else{car.travel=clamp(car.travel,0,road.length-.01);car.direction*=-1;}
        }
        car.lateralOffset=(car.lateralOffset??0)*Math.exp(-dt*2);
        Object.assign(car,trafficPose(car.road,car.travel,car.direction,car.lane+car.lateralOffset));
      }
      const dx = car.x - this.x, dz = car.z - this.z;
      const longitudinal = dx * Math.sin(this.yaw) + dz * Math.cos(this.yaw);
      const lateral = dx * Math.cos(this.yaw) - dz * Math.sin(this.yaw);
      const relative=car.yaw-this.yaw;
      const sameDirection=Math.cos(relative)>.6;
      if(longitudinal>1&&longitudinal<95&&sameDirection&&Math.abs(lateral)<2.3){
        this.trafficStats.ahead++;
        if(longitudinal<this.leadDistance){
          this.leadDistance=longitudinal;
          this.leadSpeed=car.speed;
        }
      }
      if(Math.hypot(dx,dz)<53&&Math.abs(lateral)<11){
        encountered.add(car);
        if(!this.encountered.has(car)){
          this.trafficStats.encounters++;
          if(Math.cos(relative)<-.6)this.trafficStats.oncoming++;
        }
      }
      const specs=trafficClasses[car.kind??'sedan'];
      const fullLength=this.vehicle.length*.46+Math.abs(Math.cos(relative))*specs.length*.46+Math.abs(Math.sin(relative))*specs.width*.46;
      const fullWidth=this.vehicle.width*.45+Math.abs(Math.sin(relative))*specs.length*.46+Math.abs(Math.cos(relative))*specs.width*.46;
      const lengthOverlap=fullLength-Math.abs(longitudinal),widthOverlap=fullWidth-Math.abs(lateral);
      if(lengthOverlap>0&&widthOverlap>0){
        const endHit=lengthOverlap<widthOverlap,sign=Math.sign(endHit?longitudinal:lateral)||1;
        const nx=sign*(endHit?Math.sin(this.yaw):Math.cos(this.yaw)),nz=sign*(endHit?Math.cos(this.yaw):-Math.sin(this.yaw));
        const carX=Math.sin(car.yaw),carZ=Math.cos(car.yaw);
        const closing=(this.velocityX-carX*car.speed)*nx+(this.velocityZ-carZ*car.speed)*nz;
        const correction=Math.min(.72,lengthOverlap,widthOverlap)*.83+.025;
        if(this.geometry.solidGround(this.x-nx*correction,this.z-nz*correction)){
          this.x-=nx*correction;this.z-=nz*correction;
        }
        if(closing>0){
          const otherMass=specs.mass;
          const impulse=closing*1.10/(1/this.vehicle.mass+1/otherMass);
          this.velocityX-=nx*impulse/this.vehicle.mass;
          this.velocityZ-=nz*impulse/this.vehicle.mass;
          this.speed=this.velocityX*Math.sin(this.yaw)+this.velocityZ*Math.cos(this.yaw);
          car.speed=clamp(car.speed+(nx*carX+nz*carZ)*impulse/otherMass,0,(car.cruise??22)+6);
          car.lateralOffset=clamp((car.lateralOffset??0)+(nx*carZ-nz*carX)*impulse/otherMass*.06,-.7,.7);
          if(closing>=4){
            const damage=clamp((closing-3)/21,0,1);
            const carEnd=nx*carX+nz*carZ>.15?'rearDamage':'frontDamage';
            const playerEnd=longitudinal>=0?'frontDamage':'rearDamage';
            car[carEnd]=Math.max(car[carEnd]??0,damage);
            this[playerEnd]=Math.max(this[playerEnd],damage);
          }
          this.contact(closing,'moving vehicle');
        }
      }
    }
    this.encountered=encountered;
  }
}

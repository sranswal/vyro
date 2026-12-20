import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aurelia, locationAt, nearbyRoad, sampleRoad, solidGround } from '../packages/aurelia.ts';
import { FreeDrive } from '../packages/free-drive.ts';
import { clamp, neutral } from '../packages/protocol.ts';
import { vehicles } from '../packages/vehicles.ts';

test('Aurelia shares connected road samples with physics and offers physical PitStops', () => {
  const [coast, juniper, lighthouse, terrace, marina] = aurelia.roads;
  for(const [branch,main] of [[juniper,coast],[lighthouse,coast],[terrace,juniper],[marina,coast]]) {
    assert.ok(main.path.some(point=>Math.hypot(point.x-branch.path[0].x,point.z-branch.path[0].z)<.001));
    assert.ok(branch.length>160);
  }
  for (const place of aurelia.places) {
    assert.ok(solidGround(place.x,place.z));
    assert.equal(locationAt(place.x,place.z)?.id,place.id);
    assert.ok(nearbyRoad(place.x,place.z).distance<1);
  }
  assert.equal(solidGround(1300,0),false);
});

test('vehicle profiles affect acceleration and steering, reverse engages, and reset recovers', () => {
  const strix=new FreeDrive(vehicles.strix),nomad=new FreeDrive(vehicles.nomad);
  for(const car of [strix,nomad]) for(let i=0;i<230;i++) car.step({...neutral,throttle:1},.01,.28);
  assert.ok(strix.speed>nomad.speed+5);
  assert.ok(strix.distance>nomad.distance);
  const car=new FreeDrive();
  for(let i=0;i<170;i++) car.step({...neutral,brake:1},.01,.5);
  assert.ok(car.speed < -0.4);
  assert.equal(car.gear,0);
  assert.ok(car.x<aurelia.spawn.x);
  car.resetVehicle();
  assert.equal(car.x,aurelia.spawn.x);
  assert.equal(car.speed,0);
  assert.equal(car.resets,1);
});

test('a drive can exit Coast Road for Marina Approach and reach the parking area', () => {
  const car=new FreeDrive(vehicles.nomad);
  const road=aurelia.roads[4];
  Object.assign(car,sampleRoad(road,0));
  for(let frame=0;frame<5200&&!car.discovered.has('marina');frame++) {
    const projection=road.path.reduce((best,point,index)=>{
      const distance=Math.hypot(point.x-car.x,point.z-car.z);
      return distance<best.distance ? {distance,index} : best;
    },{distance:Infinity,index:0});
    const next=road.path[Math.min(projection.index+4,road.path.length-1)];
    const turn=Math.atan2(next.x-car.x,next.z-car.z)-car.yaw;
    car.step({...neutral,steering:clamp(Math.atan2(Math.sin(turn),Math.cos(turn)), -1,1),
      throttle:car.speed<13?.46:.19},.01,.3);
  }
  assert.ok(car.distance>240);
  assert.ok(car.discovered.has('marina'));
});

test('free-roam traffic flows both ways and collision feedback slows the player', () => {
  const car=new FreeDrive();
  for(let i=0;i<2200;i++) car.step(neutral,.01,.65);
  assert.ok(car.traffic.some(vehicle=>vehicle.direction===1));
  assert.ok(car.traffic.some(vehicle=>vehicle.direction===-1));
  car.speed=9;
  const road=aurelia.roads[0];
  const approaching=car.traffic[0];
  approaching.road=0;approaching.travel=3;approaching.direction=-1;approaching.lane=0;approaching.lateralOffset=0;
  approaching.route=undefined;
  approaching.cruise=undefined;
  approaching.speed=14;
  car.traffic.splice(0,car.traffic.length,approaching);
  Object.assign(car,sampleRoad(road,0));
  car.step(neutral,.01,.65);
  assert.ok(car.hit>0&&car.collisions===1&&car.speed<6);
  assert.ok(approaching.speed<14);
});

test('the parked first-drive car leaves the Marina junction clear',()=>{
  const drive=new FreeDrive();
  let observedTurn=false;
  for(let step=0;step<4500;step++){
    drive.step(neutral,.02,'standard');
    if(!observedTurn)observedTurn=drive.traffic.some(car=>car.route?.turn?.junction==='340,-460');
  }
  assert.ok(observedTurn);
  const junction=drive.traffic.filter(car=>car.route?.leg.end==='340,-460');
  assert.ok(drive.trafficStats.junctionPasses>20);
  assert.ok(junction.every(car=>(car.route?.waiting??0)<10));
});

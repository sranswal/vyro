import {test} from 'node:test';
import assert from 'node:assert/strict';
import {aurelia,sampleRoad,heightAt} from '../packages/aurelia.ts';
import {guardrails,landscapeProps,obstacleContact,parkingBays,surfaceAt} from '../packages/aurelia-props.ts';
import {FreeDrive} from '../packages/free-drive.ts';
import {neutral} from '../packages/protocol.ts';
import {trafficClasses,trafficPose} from '../packages/traffic-network.ts';

test('traffic profiles populate independently and cars turn across Aurelia junctions',()=>{
  const drive=new FreeDrive();
  const road=aurelia.roads[0];
  const kinds=new Set();
  for(let tick=0;tick<2700;tick++){
    Object.assign(drive,sampleRoad(road,160+tick*.04*18));
    drive.step(neutral,.04,{profile:'standard',intensity:.56});
    drive.traffic.forEach(car=>kinds.add(car.kind));
  }
  assert.equal(drive.trafficTarget,38);
  assert.ok(drive.traffic.length>=36);
  assert.ok(drive.trafficStats.junctionPasses>50);
  assert.equal(drive.trafficStats.routeFailures,0);
  assert.equal(kinds.size,8);
  assert.ok(new Set(drive.traffic.map(car=>car.road)).size>=3);
  drive.step(neutral,.04,'scenic');
  assert.equal(drive.trafficTarget,24);
});

test('shared scenery detects contact at actual trees and guardrails',()=>{
  const tree=landscapeProps(1,0).find(point=>point.kind==='tree');
  if(!tree)throw Error('Expected an authored Inland tree');
  assert.equal(obstacleContact(tree.x,tree.z,0,4.5,2)?.kind,'tree');
  const rail=guardrails[0];
  const center={x:(rail.a.x+rail.b.x)/2,z:(rail.a.z+rail.b.z)/2};
  assert.equal(obstacleContact(center.x,center.z,0,4.5,2)?.kind,'guardrail');
  const coast=aurelia.roads[0];
  const road=sampleRoad(coast,113);
  assert.equal(surfaceAt(road.x,road.z),'Asphalt');
  assert.equal(surfaceAt(tree.x,tree.z),'Grass');
  assert.equal(surfaceAt(895,300),'Water');
});

test('a higher-speed strike against the same tree produces a stronger bounded response',()=>{
  const tree=landscapeProps(2,-3).find(point=>point.kind==='tree'&&Math.abs(point.x-365.78)<.03)!;
  const impact=(limit:number)=>{
    const drive=new FreeDrive();
    Object.assign(drive,{x:tree.x-24,z:tree.z,yaw:Math.PI/2,speed:0});
    let approach=0;
    for(let tick=0;tick<1500&&!drive.collisions;tick++){
      approach=drive.speed;
      drive.step({...neutral,throttle:drive.speed<limit?1:0},.01,'scenic');
    }
    assert.equal(drive.lastImpact,'tree');
    assert.equal(drive.collisions,1);
    assert.ok(Math.abs(drive.speed)<approach*.1);
    assert.ok(drive.x<tree.x);
    drive.step(neutral,.01,'scenic');
    assert.equal(drive.gear,1);
    return drive.impactStrength;
  };
  assert.ok(impact(15)>impact(4)*2);
});

test('parking uses bay position, alignment, speed and dwell',()=>{
  const bay=parkingBays.find(candidate=>heightAt(candidate.x,candidate.z)>0)!;
  const drive=new FreeDrive();
  for(let tick=0;tick<50;tick++){
    Object.assign(drive,{x:bay.x,z:bay.z,yaw:0,speed:0});
    drive.step({...neutral,handbrake:true},.04,'scenic');
  }
  assert.equal(drive.parked.has(bay.id),false);
  for(let tick=0;tick<36;tick++){
    Object.assign(drive,{x:bay.x,z:bay.z,yaw:bay.yaw,speed:0});
    drive.step({...neutral,handbrake:true},.04,'scenic');
  }
  assert.equal(drive.parked.has(bay.id),true);
});

test('delivery requires actual travel and parking at the destination, then scores contacts',()=>{
  const [destination,other]=aurelia.places;
  const drive=new FreeDrive();
  drive.startDelivery(destination);
  const park=(id:string)=>{
    const bay=parkingBays.find(candidate=>candidate.id===id)!;
    for(let tick=0;tick<36;tick++){
      Object.assign(drive,{x:bay.x,z:bay.z,yaw:bay.yaw,speed:0});
      drive.step({...neutral,handbrake:true},.04,'scenic');
    }
  };
  park(destination.id);
  assert.equal(drive.delivery?.result,undefined);
  for(let tick=0;tick<225;tick++)drive.step({...neutral,throttle:1},.04,'scenic');
  assert.ok(drive.distance>=50);
  park(other.id);
  assert.equal(drive.delivery?.result,undefined);
  drive.collisions++;
  park(destination.id);
  assert.deepEqual(drive.delivery?.result,{contacts:drive.collisions,rating:Math.max(1,3-drive.collisions)});
  assert.equal(drive.events.filter(event=>event.startsWith('Delivery complete')).length,1);
});

test('rear-ending a stopped queue keeps three distinct vehicle bodies',()=>{
  const drive=new FreeDrive();
  const lane=2.45;
  const make=(travel:number)=>({...trafficPose(0,travel,1,lane),road:0,direction:1,lane,travel,speed:0,cruise:0,passed:false,paint:0,kind:'sedan' as const});
  const queue=[make(184),make(189),make(194)];
  drive.traffic.push(...queue);
  Object.assign(drive,trafficPose(0,176,1,lane));
  drive.speed=25;
  // Seed a moving state so the fixture isolates impact from acceleration.
  Object.assign(drive,{velocityX:Math.sin(drive.yaw)*25,velocityZ:Math.cos(drive.yaw)*25});
  for(let frame=0;frame<80;frame++){
    drive.step({...neutral,throttle:1},.04,'standard');
    for(let i=1;i<queue.length;i++){
      assert.ok(queue[i].travel-queue[i-1].travel>=trafficClasses.sedan.length-1e-6);
    }
  }
  assert.ok(drive.collisions>0);
  assert.ok(drive.frontDamage>0);
  assert.ok((drive.traffic.find(car=>car===queue[0])?.rearDamage??0)>0);
});

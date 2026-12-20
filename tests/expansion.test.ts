import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Activities,creditRewards,emptyLog,parseDriverLog} from '../packages/activities.ts';
import {FreeDrive} from '../packages/free-drive.ts';
import {neon,neonJunctions,worldGeometry} from '../packages/worlds.ts';
import {vehicles} from '../packages/vehicles.ts';

test('Neon District routes between grid streets and boots populated independently of sensing',()=>{
  const geometry=worldGeometry(neon.id);
  assert.equal(neonJunctions.length,36);
  const route=geometry.routeTo(neon.spawn,neon.places[3]);
  assert.ok(route.length>12);
  assert.ok(route.some(point=>Math.abs(point.x+150)<1&&Math.abs(point.z+50)<1)
    ||route.some((point,i)=>i>0&&Math.abs(point.x-route[i-1].x)<.1));
  const drive=new FreeDrive(vehicles.metro,undefined,neon);
  for(let i=0;i<1500;i++)drive.step({steering:0,throttle:0,brake:0},.01,'standard');
  assert.ok(drive.traffic.length>=20);
  assert.ok(new Set(drive.traffic.map(car=>car.direction)).size>1);
  assert.equal(drive.world,neon);
  assert.equal(drive.x,neon.spawn.x);
});

test('RIFT and METRO have different simulated launches, dimensions and engine characteristics',()=>{
  const a=new FreeDrive(vehicles.rift),b=new FreeDrive(vehicles.metro);
  for(let i=0;i<160;i++)for(const drive of [a,b])drive.step({steering:0,throttle:1,brake:0},.01,'scenic');
  assert.ok(a.speed>b.speed+1);
  assert.notEqual(a.vehicle.brake,b.vehicle.brake);
  assert.ok(a.vehicle.length>b.vehicle.length);
  assert.notEqual(a.vehicle.enginePulses,b.vehicle.enginePulses);
});

test('Taxi requires pickup and drop-off in order, while Traffic Flow requires rolling checkpoints without contacts',()=>{
  const activity=new Activities();
  const [pickup,destination,...rest]=neon.places;
  const drive={...pickup,seconds:0,speed:0,braking:0,collisions:0,resets:0};
  activity.start('taxi',[pickup,destination],drive);
  assert.equal(activity.update(drive,1.1,destination.id),undefined);
  assert.equal(activity.target,pickup);
  activity.update(drive,1.1,pickup.id);
  assert.equal(activity.target,destination);
  assert.deepEqual(activity.update({...drive,...destination,seconds:25},1.1,destination.id),{kind:'taxi',credit:35,seconds:25});
  assert.equal(activity.update(drive,1.1,destination.id),undefined);
  activity.start('flow',[destination,...rest],drive);
  activity.update({...drive,...destination,speed:22},.3);
  assert.equal(activity.target,destination);
  activity.update({...drive,...destination,speed:9},.3);
  assert.equal(activity.target,rest[0]);
  assert.equal(activity.update({...drive,collisions:1},.3),undefined);
  assert.match(activity.current!.result!,/contact/);
  activity.start('flow',[destination,...rest],drive);
  const rewards=[destination,...rest].map((stop,i)=>activity.update({...drive,...stop,speed:9,seconds:(i+1)*10},.3));
  assert.deepEqual(rewards[2],{kind:'flow',credit:40,seconds:30});
});

test('Local credits deduplicate landmarks and keep the best time across sessions',()=>{
  const log=creditRewards(emptyLog,[{kind:'exploration',credit:10,landmark:'neon/market'},
    {kind:'exploration',credit:10,landmark:'neon/market'},{kind:'taxi',credit:35,seconds:50},{kind:'taxi',credit:35,seconds:60}]);
  assert.equal(log.credits,80);
  assert.deepEqual(log.landmarks,['neon/market']);
  assert.deepEqual(log.runs,{exploration:1,taxi:2});
  assert.equal(log.times.taxi,50);
  assert.deepEqual(parseDriverLog(JSON.stringify(log)),log);
  assert.deepEqual(parseDriverLog('invalid'),emptyLog);
});

test('Neon Taxi ticks through real FreeDrive parking and rewards a completed fare once',()=>{
  const drive=new FreeDrive(vehicles.metro,undefined,neon);
  const [pickup,dropoff]=neon.places;
  drive.activities.start('taxi',[pickup,dropoff],drive);
  const dwell=(stop:typeof pickup)=>{
    drive.x=stop.x;
    drive.z=stop.z;
    drive.yaw=stop.yaw;
    for(let i=0;i<125;i++)drive.step({steering:0,throttle:0,brake:0},.01,'scenic');
  };
  dwell(pickup);
  assert.equal(drive.activities.target,dropoff);
  dwell(dropoff);
  dwell(dropoff);
  assert.match(drive.activities.current!.result!,/Fare complete/);
  const fares=drive.rewards.filter(reward=>reward.kind==='taxi');
  assert.equal(fares.length,1);
  assert.equal(fares[0].credit,35);
  assert.ok(creditRewards(emptyLog,drive.rewards).credits>=40);
});

test('a reward cannot overflow an imported driver log',()=>{
  const log=parseDriverLog(JSON.stringify({credits:Number.MAX_SAFE_INTEGER,landmarks:[],times:{flow:4.25},runs:{taxi:1.5,flow:Number.MAX_SAFE_INTEGER}}));
  assert.equal(log.runs.taxi,undefined);
  assert.equal(log.times.flow,4.25);
  const earned=creditRewards(log,[{kind:'flow',credit:32,seconds:9}]);
  assert.equal(earned.credits,Number.MAX_SAFE_INTEGER);
  assert.equal(earned.runs.flow,Number.MAX_SAFE_INTEGER);
  assert.equal(parseDriverLog(JSON.stringify(earned)).credits,Number.MAX_SAFE_INTEGER);
});

test('Neon increases its moving traffic budget without a sensing input',()=>{
  const parked=new FreeDrive(undefined,undefined,neon);
  const moving=new FreeDrive(undefined,undefined,neon);
  moving.speed=31;
  parked.step({throttle:0,brake:0,steering:0},.01,'standard');
  moving.step({throttle:0,brake:0,steering:0},.01,'standard');
  assert.ok(parked.traffic.length>0);
  assert.ok(moving.trafficTarget>parked.trafficTarget);
});

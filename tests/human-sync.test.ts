import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { AdaptiveWorld } from '../packages/adaptive-engine.ts';
import { aurelia, routeTo } from '../packages/aurelia.ts';
import { FreeDrive } from '../packages/free-drive.ts';
import { neutral } from '../packages/protocol.ts';
const req=createRequire(import.meta.url);
const { Metrics, decodeMetrics }=req('@smartspectra/node-sdk/messages');
const { ValidationCode, ProcessingStatus }=req('@smartspectra/node-sdk');
const { createAdapter }=req('../apps/desktop/sensing-adapter.cjs');

test('installed SDK protobuf decoder and native adapter gate order, confidence, validity and latency',()=>{
  let now=1_800_000_000_000;
  const events:Array<{type:string;signal?:{value:number;source:string;sampledAt:number}}>=[];
  const adapter=createAdapter({decodeMetrics,codes:ValidationCode,processing:ProcessingStatus,report:(data:typeof events[number])=>events.push(data),clock:()=>now});
  const packet=(timestamp:number,confidence=79)=>Buffer.from(Metrics.encode({cardio:{pulseRate:[{timestamp,value:78,stable:true,confidence}]}}).finish());
  adapter.metrics(packet(now*1000));
  assert.equal(events.length,0);
  adapter.updateValidation(ValidationCode.kOk,0,'Ready');
  adapter.metrics(packet(now*1000-9_000_000));
  adapter.metrics(packet(now*1000,20));
  assert.equal(events.filter(event=>event.type==='signal').length,0);
  adapter.metrics(packet(now*1000-200_000));
  adapter.metrics(packet(now*1000-200_000));
  const accepted=events.filter(event=>event.type==='signal');
  assert.equal(accepted.length,1);
  assert.deepEqual([accepted[0].signal?.source,accepted[0].signal?.sampledAt],['smartspectra-camera',now-200]);
  now+=1000;
  adapter.updateValidation(ValidationCode.kExcessiveMotion,0,'Hold still.');
  adapter.metrics(packet(now*1000));
  assert.equal(events.filter(event=>event.type==='signal').length,1);
});

test('relative packet clocks use the SDK sample age and do not reaccept the same measurement',()=>{
  const events:Array<{type:string;signal?:{sampledAt:number;timestampBasis:string}}>=[];
  const now=1_800_000_000_000;
  const adapter=createAdapter({decodeMetrics:(value:unknown)=>value,codes:ValidationCode,processing:ProcessingStatus,
    report:(data:typeof events[number])=>events.push(data),clock:()=>now});
  adapter.updateValidation(ValidationCode.kOk,0,'Ready');
  const value={breathing:{rate:[{timestamp:4_500_000,value:13,stable:true,confidence:84}]}};
  adapter.metrics(value,5_000_000);
  adapter.metrics(value,5_000_100);
  const samples=events.filter(event=>event.type==='signal');
  assert.equal(samples.length,1);
  assert.deepEqual([samples[0].signal?.sampledAt,samples[0].signal?.timestampBasis],[now-500,'sdk-packet-relative']);
});

test('calibration locks completed tracks and briefly missing measurements cannot raise the pace',()=>{
  let clock=0;
  const engine=new AdaptiveWorld(()=>clock,()=>clock);
  const pulse={kind:'pulse',value:70,stable:true,confidence:.9} as const;
  const breathing={...pulse,kind:'breathing',value:13} as const;
  engine.setValid(true);
  for(let i=0;i<10;i++){
    engine.ingest(pulse,true);
    if(i>=5)engine.ingest(breathing,true);
    clock+=1000;
  }
  engine.sealBaseline();
  for(let i=0;i<10;i++){
    engine.ingest({...pulse,value:87},false);
    engine.ingest(breathing,false);
    engine.observe(1);
    engine.step(1,'adaptive');
    clock+=1000;
  }
  assert.ok(engine.step(0).spacing.gap>12);
  assert.ok(engine.decisions<5);
  assert.equal(engine.readings.find(reading=>reading.kind==='breathing')?.calibrated,false);
  engine.setValid(false);
  const restored=engine.step(20,'adaptive');
  const standard=engine.step(1,'standard');
  assert.ok(restored.spacing.gap-standard.spacing.gap<.001);

});

test('navigation follows connected Aurelia geometry to the harbor',()=>{
  const route=routeTo(aurelia.spawn,aurelia.places[0]);
  assert.ok(route.length>25);
  assert.deepEqual(route.at(-1),{x:641,z:-571});
});

test('baseline retains recent accepted pulse points through brief quality interruptions',()=>{
  let now=0;
  const world=new AdaptiveWorld(()=>now,()=>now);
  const pulse={kind:'pulse',value:72,stable:true,confidence:.9} as const;
  world.setValid(true);
  for(const instant of [0,1000,2000]){
    now=instant;
    assert.equal(world.ingest({...pulse,sampledAt:now},true),true);
  }
  world.setValid(false);
  assert.equal(world.sealBaseline(),false);
  assert.equal(world.readings[0].baselineSamples,3);
  now=6500;
  world.setValid(true);
  assert.equal(world.ingest({...pulse,sampledAt:now},true),true);
  now=7500;
  assert.equal(world.ingest({...pulse,sampledAt:now,confidence:.4},true),false);
  assert.equal(world.readings[0].baselineSamples,4);
  assert.equal(world.ingest({...pulse,sampledAt:now},true),true);
  now=8500;
  assert.equal(world.ingest({...pulse,sampledAt:now},true),true);
  assert.equal(world.progress,1);
  now+=31000;
  assert.equal(world.readings[0].baselineSamples,0);
  assert.equal(world.sealBaseline(),false);
});

test('multiple faces and a prolonged absence require a fresh baseline',()=>{
  let now=0;
  let world=new AdaptiveWorld(()=>now,()=>now);
  const pulse={kind:'pulse',value:72,stable:true,confidence:.9} as const;
  const seal=()=>{
    world.setValid(true);
    for(let index=0;index<9;index++){
      world.ingest({...pulse,sampledAt:now},true);
      now+=1000;
    }
    assert.equal(world.sealBaseline(),true);
  };
  seal();
  world.setValid(false,undefined,'multiple');
  assert.equal(world.readings.length,0);
  world.setValid(true);
  now+=1000;
  world.ingest({...pulse,sampledAt:now},false);
  assert.equal(world.step(1).spacing.gap,12);
  assert.equal(world.available,false);

  world=new AdaptiveWorld(()=>now,()=>now);
  seal();
  world.setValid(false,undefined,'missing');
  now+=2000;
  world.setValid(true);
  world.ingest({...pulse,sampledAt:now},false);
  assert.equal(world.step(1).spacing.gap,12);
  assert.equal(world.available,true);
  world.setValid(false,undefined,'missing');
  now+=9000;
  world.step(1);
  assert.equal(world.readings.length,0);
  world.setValid(true);
  now+=1000;
  world.ingest({...pulse,sampledAt:now},false);
  assert.equal(world.available,false);
  assert.equal(world.sealBaseline(),false);
});

test('simulated SDK packets correlate a sealed baseline with real NPC movement and recover after loss',()=>{
  let now=1_800_000_000_000;
  const world=new AdaptiveWorld(()=>now,()=>now);
  const drive=new FreeDrive();
  const adapter=createAdapter({decodeMetrics,codes:ValidationCode,processing:ProcessingStatus,clock:()=>now,
    report:(event:import('../packages/adaptive-engine.ts').SensingEvent)=>{
      if(event.type==='status')world.setValid(event.valid,event.blocked);
      if(event.type==='signal')world.ingest(event.signal,calibrating);
      if(event.type==='metric-quality'&&event.invalidate)world.invalidateMetric(event.kind);
    }});
  let calibrating=true;
  const send=(value:number,age=0,confidence=87)=>adapter.metrics(Buffer.from(Metrics.encode({cardio:{
    pulseRate:[{value,timestamp:(now-age)*1000,stable:true,confidence}],
  }}).finish()),now*1000);
  adapter.updateValidation(ValidationCode.kOk,now*1000,'Ready');
  send(77,9000);
  send(77,0,54);
  assert.equal(world.acceptedPulse,undefined);
  send(77);
  assert.equal(world.sealBaseline(),false);
  assert.equal(world.step(1).spacing.gap,12);
  for(let i=0;i<9;i++){now+=1000;send(77);}
  assert.equal(world.baselineState,'Baseline ready');
  assert.equal(world.sealBaseline(),true);
  calibrating=false;
  assert.equal(world.baselineState,'Baseline ready');
  const car={x:0,z:0,yaw:0,road:0,lane:2.45,speed:18,cruise:18,passed:false,paint:0,direction:1};
  drive.traffic.push({...car,travel:1516},{...car,travel:1500});
  const [leader,follower]=drive.traffic;
  for(let frame=0;frame<1400;frame++){
    now+=10;
    if(frame%100===0)send(93);
    const result=world.step(.01);
    drive.step(neutral,.01,{profile:"standard",intensity:.5},result.spacing);
  }
  const receipt=drive.lastSpacingEffect;
  assert.ok(receipt?.effect&&receipt.measurementId&&receipt.after>receipt.before&&receipt.effect.speedDelta>0);
  assert.ok(receipt.id.startsWith(receipt.measurementId+'/'));
  assert.ok(leader.travel-follower.travel>16);
  assert.ok(drive.spacingGap<=20);
  assert.equal(drive.speed,0);
  now+=1000;
  send(93,0,53);
  assert.equal(world.baselineState,'Measurement temporarily unavailable');
  assert.equal(world.step(.01).spacing.decision,undefined);
  adapter.updateValidation(ValidationCode.kExcessiveMotion,now*1000,'Hold still');
  assert.equal(world.baselineState,'Measurement temporarily unavailable');
  const restored=world.step(30);
  assert.ok(restored.spacing.gap<12.01);
  assert.equal(restored.spacing.decision,undefined);
  adapter.updateValidation(ValidationCode.kOk,now*1000,'Ready');
  now+=1000;
  send(77);
  assert.equal(world.baselineState,'Live measurement available');
  now+=8100;
  assert.equal(world.step(1).spacing.decision,undefined);
  assert.equal(world.available,false);
  world.stop();
  assert.equal(world.step(1).spacing.decision,undefined);
});

test('no adaptive movement receipt while a player obstruction controls the follower speed',()=>{
  const drive=new FreeDrive();
  const car={x:drive.x,z:drive.z-3,yaw:0,road:0,lane:2.45,speed:18,cruise:18,passed:false,paint:0,direction:1};
  drive.traffic.push({...car,x:0,z:0,travel:1512},{...car,travel:1500});
  const now=Date.now();
  const decision={id:'fixture/1',measurementId:'fixture',sampledAt:now,at:now,target:20};
  drive.step(neutral,.04,'standard',{gap:20,decision});
  assert.ok(drive.spacingReceipt);
  assert.equal(drive.traffic[1].speed,0);
  assert.equal(drive.spacingReceipt.effect,undefined);
});

test('extended observations accept fresh SDK data without becoming driving signals',()=>{
  const now=1_800_000_000_000;
  const observed:Array<{kind:string;value:number}>=[];
  const packet=Metrics.encode({
    cardio:{hrv:[{rmssd:38,sdnn:45,timestamp:now*1000,confidence:85,stable:true}]},
    breathing:{lowerTrace:[{value:.2,timestamp:now*1000,confidence:84,stable:true}]},
    eda:{trace:[{value:.1,timestamp:now*1000,stable:true}]},
    face:{blinking:[{detected:false,timestamp:now*1000-100_000,stable:true},{detected:true,timestamp:now*1000,stable:true}]},
  }).finish();
  const adapter=createAdapter({decodeMetrics,codes:ValidationCode,processing:ProcessingStatus,extended:true,clock:()=>now,
    report:(event:{type:string;kind:string;value:number})=>{
      assert.notEqual(event.type,'signal');
      if(event.type==='observation')observed.push({kind:event.kind,value:event.value});
    }});
  adapter.metrics(packet);
  assert.equal(observed.length,0);
  adapter.updateValidation(ValidationCode.kOk,0,'Ready');
  adapter.metrics(packet);
  adapter.metrics(packet);
  assert.deepEqual(observed.map(e=>e.kind),['rmssd','sdnn','abdomen','eda','blink','blink']);
  assert.equal(observed.filter(e=>e.kind==='blink').reduce((sum,e)=>sum+e.value,0),1);
});

test('extended observations accept HRV >= 50%, batched traces and initial blink onset',()=>{
  const now=1_800_000_000_000;
  const observed:Array<{kind:string;value:number}>=[];
  const packet=Metrics.encode({
    cardio:{hrv:[{rmssd:42,sdnn:51,timestamp:now*1000,confidence:50,stable:true}]},
    breathing:{lowerTrace:[{value:.25,timestamp:now*1000-100_000,stable:true},{value:.99,timestamp:now*1000,stable:false}]},
    face:{blinking:[{detected:true,timestamp:now*1000,stable:true}]},
  }).finish();
  const adapter=createAdapter({decodeMetrics,codes:ValidationCode,processing:ProcessingStatus,extended:true,clock:()=>now,
    report:(event:{type:string;kind:string;value:number})=>{
      if(event.type==='observation')observed.push({kind:event.kind,value:event.value});
    }});
  adapter.updateValidation(ValidationCode.kOk,0,'Ready');
  adapter.metrics(packet);
  assert.deepEqual(observed,[{kind:'rmssd',value:42},{kind:'sdnn',value:51},{kind:'abdomen',value:.25},{kind:'blink',value:1}]);
});

test('embedded desktop relay issues rooms and pairs desktop with controller',async ()=>{
  const { startEmbeddedRelay }=req('../apps/desktop/relay.cjs');
  const { WebSocket }=req('ws');
  const desktopOrigin='http://127.0.0.1:4318';
  const relay=await startEmbeddedRelay({distDir:'dist',desktopOrigin,port:0});
  try{
    const health=await fetch(`${relay.relay}/healthz`);
    assert.equal(health.status,204);
    const foreign=await fetch(`${relay.relay}/session`,{method:'POST',headers:{origin:'https://evil.example'}});
    assert.equal(foreign.status,403);
    const created=await fetch(`${relay.relay}/session`,{method:'POST',headers:{origin:desktopOrigin}});
    assert.equal(created.status,201);
    const room=await created.json() as {id:string;hostSecret:string;pairSecret:string};
    const page=await fetch(`${relay.controller}/controller.html`);
    assert.equal(page.status,200);
    const wsUrl=relay.relay.replace(/^http/,'ws')+'/wire';
    const desktop=new WebSocket(wsUrl,{headers:{origin:desktopOrigin}});
    await new Promise<void>(resolve=>desktop.once('open',()=>resolve()));
    desktop.send(JSON.stringify({type:'auth',role:'desktop',id:room.id,secret:room.hostSecret}));
    const controller=new WebSocket(wsUrl,{headers:{origin:new URL(relay.controller).origin}});
    await new Promise<void>(resolve=>controller.once('open',()=>resolve()));
    controller.send(JSON.stringify({type:'auth',role:'controller',id:room.id,secret:room.pairSecret}));
    const received=await new Promise<{steering:number}>(resolve=>{
      desktop.on('message',(raw:Buffer)=>{
        const msg=JSON.parse(raw.toString());
        if(msg.type==='input')resolve(msg);
      });
      controller.on('message',(raw:Buffer)=>{
        const msg=JSON.parse(raw.toString());
        if(msg.type==='ready'&&msg.connected){
          controller.send(JSON.stringify({type:'input',sequence:0,timestamp:Date.now(),steering:0.4,throttle:0.8,brake:0,pause:false}));
        }
      });
    });
    assert.equal(received.steering,0.4);
    desktop.close();
    controller.close();
  }finally{
    relay.close();
  }
});

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { test } from 'node:test';

for(const publicAdmission of [false,true])test(`remote sensing enforces origin, consent and capacity (${publicAdmission?'public':'invite'})`,async ()=>{
  const holder=createServer().listen(0,'127.0.0.1');
  await once(holder,'listening');
  const address=holder.address();
  assert.ok(address&&typeof address!=='string');
  await new Promise<void>(resolve=>holder.close(()=>resolve()));
  const frontend='https://vyro.example.test';
  const invite='a'.repeat(40);
  const child=spawn(process.execPath,['apps/sensing/server.mjs'],{
    env:{...process.env,VYRO_WEB_ORIGIN:frontend,VYRO_SENSING_PORT:String(address.port),
      VYRO_SENSING_PUBLIC:publicAdmission?'1':'0',VYRO_SENSING_INVITE:publicAdmission?'':invite,VYRO_SDK_KEY_FILE:'',SMARTSPECTRA_API_KEY:'fixture-unused'},
    stdio:['ignore','pipe','inherit'],
  });
  try{
    await Promise.race([once(child.stdout,'data'),once(child,'exit').then(()=>{throw Error('Sensing service stopped');})]);
    const post=async (overrides:Record<string,unknown>,origin=frontend)=>{
      const response=await fetch(`http://127.0.0.1:${address.port}/consent`,{
        method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
        body:JSON.stringify({consent:true,expressions:false,waves:false,format:'jpeg',adult:true,uploadConsent:true,invite,...overrides}),
        signal:AbortSignal.timeout(2500),
      });
      if(response.status===201){
        const ticket=await response.json();
        assert.ok(Number.isSafeInteger(ticket.serverTimeMs));
        assert.ok(Math.abs(Date.now()-ticket.serverTimeMs)<2500);
      }else await response.body?.cancel();
      return response.status;
    };
    assert.equal(await post({},'https://another.example.test'),403);
    if(!publicAdmission)assert.equal(await post({invite:'wrong'}),403);
    assert.equal(await post({uploadConsent:false}),403);
    assert.equal(await post({adult:false}),403);
    assert.equal(await post({format:'rgba-loopback'}),403);
    const intent=publicAdmission?{invite:undefined}:{};
    assert.equal(await post(intent),201);
    assert.equal(await post(intent),429);
  }finally{
    child.kill();
    await once(child,'close');
  }
});

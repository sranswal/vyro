import { expect, test } from '@playwright/test';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

test('keyboard drive progresses, pauses, visits PitStop and deletes AfterDrive', async ({ page }) => {
  await page.goto('http://127.0.0.1:4318');
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('Graphics quality').selectOption('low');
  await page.getByLabel('Render resolution').selectOption('0.65');
  await expect.poll(()=>page.locator('.world canvas').evaluate(canvas=>(canvas as HTMLCanvasElement).width / canvas.clientWidth)).toBeCloseTo(.65,2);
  await page.reload();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByLabel('Graphics quality')).toHaveValue('low');
  await expect(page.getByLabel('Render resolution')).toHaveValue('0.65');
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Start drive' }).click();
  await page.getByRole('button', { name: 'Use keyboard' }).click();
  await page.getByRole('button', { name: 'Drive camera-free' }).click();
  await page.getByRole('button', { name: 'Enter Aurelia' }).click();
  await expect(page.getByText('Hold W to get moving.')).toBeVisible();
  await page.keyboard.down('w');
  await expect(page.getByText('Tap A or D to steer.')).toBeVisible();
  await page.keyboard.up('w');
  await page.keyboard.down('d');
  await expect(page.getByText('Press S to slow down.')).toBeVisible();
  await page.keyboard.up('d');
  await page.keyboard.press('s');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Drive paused' })).toBeVisible();
  await page.getByRole('button', { name: 'PitStop' }).click();
  await expect(page.getByRole('heading', { name: 'PitStop' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to drive' }).click();
  await page.getByRole('button', { name: 'Resume' }).click();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('button', { name: 'End drive' }).click();
  await expect(page.getByRole('heading', { name: 'AfterDrive' })).toBeVisible();
  await expect(page.getByText('Top speed')).toBeVisible();
  await page.getByRole('button', { name: 'Delete session' }).click();
  await expect(page.getByRole('button', { name: 'Start drive' })).toBeVisible();
});

test('controller pairs without accounts, reconnects and pauses the drive on loss', async ({ page, browser, request }) => {
  const denied = await request.post('http://127.0.0.1:4319/session', { headers: { Origin: 'https://example.invalid' } });
  expect(denied.status()).toBe(403);
  const roomResponse = page.waitForResponse(response => response.url().endsWith('/session') && response.ok());
  await page.goto('http://127.0.0.1:4318');
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Start drive' }).click();
  const { id, pairSecret } = await (await roomResponse).json();
  await expect(page.getByAltText('Temporary controller pairing QR code')).toBeVisible();
  const phoneContext = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
  await phoneContext.addInitScript(() => {
    Object.defineProperty(window.DeviceOrientationEvent, 'requestPermission', { value: () => Promise.resolve('denied') });
  });
  const phone = await phoneContext.newPage();
  await phone.goto(`http://127.0.0.1:4319/controller.html#id=${id}&pair=${pairSecret}`);
  await expect(phone.getByRole('status')).toContainText('Connected');
  await expect(phone.getByRole('status')).toContainText(/\d+ ms/);
  console.log('Controller loopback RTT:', (await phone.getByRole('status').textContent())?.match(/\d+ ms/)?.[0]);
  await phone.getByRole('button', { name: 'Enable tilt' }).click();
  await expect(phone.getByText('Motion permission is unavailable. Touch steering is ready.')).toBeVisible();
  await expect(page.getByRole('heading',{name:'Let the world respond'})).toBeVisible();
  await expect(page.getByText('Controller connected',{exact:true})).toBeVisible();
  await page.getByRole('button', { name: 'Drive camera-free' }).click();
  await expect(page.getByRole('heading',{name:'Ready to drive'})).toBeVisible();
  await page.getByRole('button', { name: 'Start drive' }).click();
  await expect(page.getByText('Hold Accelerate to get moving.')).toBeVisible();
  await page.keyboard.press('F3');
  const peerTiming=page.getByTestId('controller-peer-rtt');
  await expect(peerTiming).toHaveText(/Desktop ↔ phone RTT \d+ ms/);
  console.log('Desktop–controller loopback:',await peerTiming.textContent());
  await phone.getByRole('button',{name:'Change camera',exact:true}).click();
  await expect(page.locator('.chase-hud')).toBeVisible();
  const pedal = phone.getByRole('button', { name: 'Accelerate' });
  const bounds = (await pedal.boundingBox())!;
  await phone.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await phone.mouse.down();
  await expect(page.getByText('Turn the wheel slightly to steer.')).toBeVisible();
  await phone.mouse.up();
  const touch = await phoneContext.newCDPSession(phone);
  const wheel = (await phone.getByLabel('Touch steering area').boundingBox())!;
  const accelerator = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2, id: 1 };
  const steering = { x: wheel.x + wheel.width * 0.78, y: wheel.y + wheel.height / 2, id: 2 };
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [accelerator] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [accelerator, steering] });
  await expect(page.getByText('Press Brake to slow down.')).toBeVisible();
  await expect(pedal).toHaveAttribute('aria-pressed', 'true');
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await touch.detach();
  await phone.reload();
  await expect(phone.getByRole('status')).toContainText('Connected');
  if (await page.getByRole('button', { name: 'Resume', exact: true }).isVisible()) {
    await page.getByRole('button', { name: 'Resume', exact: true }).click();
  }
  await phoneContext.close();
  await expect(page.getByRole('heading', { name: 'Drive paused' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Controller signal lost' })).toBeVisible();
  const renewed=page.waitForResponse(res=>res.url().endsWith('/session')&&res.status()===201);
  await page.getByRole('button',{name:'Pair phone again'}).click();
  const next=await (await renewed).json();
  await expect(page.getByAltText('New controller pairing QR code')).toBeVisible();
  const replacement=await browser.newPage({viewport:{width:844,height:390}});
  await replacement.goto('http://127.0.0.1:4319/controller.html#id='+next.id+'&pair='+next.pairSecret);
  await expect(replacement.getByRole('status')).toContainText('Connected');
  await expect(page.getByRole('button',{name:'Resume',exact:true})).toBeEnabled();
  await replacement.close();
  await page.getByRole('button', { name: 'Switch to keyboard' }).click();
  await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeEnabled();
});

test('garage paint, world selection, chase camera, reverse, expanded map and explicit export', async ({ page }) => {
  await page.goto('http://127.0.0.1:4318');
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Garage' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'NOMAD SUV' }).click();
  await page.getByRole('button', { name: 'Pine', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pine' })).toHaveAttribute('aria-pressed','true');
  await page.getByRole('button', { name: 'Equip NOMAD' }).click();
  await page.getByRole('button', { name: 'Worlds' }).click();
  await expect(page.getByRole('img', { name: /Map of Aurelia roads(?:, boundaries)? and PitStops/ })).toBeVisible();
  await page.getByRole('button', { name: 'Drive Aurelia' }).click();
  await page.getByRole('button', { name: 'Use keyboard' }).click();
  await page.getByRole('button', { name: 'Drive camera-free' }).click();
  await page.getByRole('button', { name: 'Enter Aurelia' }).click();
  await expect(page.getByRole('img', { name: /Minimap showing your position, heading,?(?: boundaries)? and nearby roads/ })).toBeVisible();
  await page.keyboard.press('c');
  await expect(page.locator('.chase-hud')).toBeVisible();
  await page.keyboard.down('s');
  await expect(page.locator('.gear strong')).toHaveText('R');
  await page.keyboard.up('s');
  await page.keyboard.press('m');
  await page.getByLabel('Destination').selectOption('lighthouse');
  await page.getByRole('button', { name: 'Resume' }).click();
  await expect(page.locator('.route-hud')).toContainText('Meridian Light');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'End drive' }).click();
  await expect(page.getByText('NOMAD · Aurelia')).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export summary' }).click();
  expect((await download).suggestedFilename()).toBe('vyro-afterdrive.json');
});

test('motion mode captures a neutral orientation and recalibrates analog steering', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window.DeviceOrientationEvent, 'requestPermission', { value: () => Promise.resolve('granted') });
  });
  await page.goto('http://127.0.0.1:4319/controller.html');
  await page.getByRole('button', { name: 'Enable tilt' }).click();
  await expect(page.getByText('Motion steering', { exact: true })).toBeVisible();
  await expect(page.getByRole('img',{name:'Tilt steering wheel'})).toBeVisible();
  const tilt = (gamma: number) => page.evaluate(angle => {
    window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { beta: 38, gamma: angle }));
  }, gamma);
  const indicator=page.getByLabel('Live tilt steering indicator').locator('i');
  const position=()=>indicator.evaluate(item=>parseFloat((item as HTMLElement).style.left));
  await tilt(0);
  for(let i=0;i<8;i++){await tilt(32);await page.waitForTimeout(45);}
  await expect.poll(position).toBeGreaterThan(60);
  await page.getByRole('button', { name: 'Recalibrate' }).click();
  await tilt(32);
  await expect.poll(position).toBeCloseTo(50,0);
});

function canvasCameraFixture(){
  const state=window as unknown as {cameraRequests:number};
  state.cameraRequests=0;
  navigator.mediaDevices.getUserMedia=async ()=>{
    state.cameraRequests++;
    const canvas=document.createElement('canvas');
    canvas.width=640;canvas.height=480;
    const drawing=canvas.getContext('2d')!;
    let frame=0;
    const render=()=>{
      drawing.fillStyle=frame++%2?'#647588':'#627687';
      drawing.fillRect(0,0,canvas.width,canvas.height);
    };
    render();
    const stream=canvas.captureStream(30);
    const interval=window.setInterval(()=>{
      if(stream.getVideoTracks().every(track=>track.readyState==='ended'))clearInterval(interval);
      else render();
    },33);
    return stream;
  };
}

test('LiveSync uses the authorized fixture camera and Private releases its track',async ({ page, context })=>{
  await context.grantPermissions(['camera']);
  await page.addInitScript(canvasCameraFixture);
  const cameraRequests=()=>page.evaluate(()=>(window as unknown as {cameraRequests:number}).cameraRequests);
  await page.goto('http://127.0.0.1:4318');
  await page.getByRole('button',{name:'Start',exact:true}).click();
  await page.getByRole('button',{name:'Start drive',exact:true}).click();
  await page.getByRole('button',{name:'Use keyboard',exact:true}).click();
  await expect(page.getByRole('complementary',{name:'LiveSync'})).toBeHidden();
  await page.getByRole('button',{name:'Facecam only',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Start your camera for this drive?'})).toBeVisible();
  await expect(page.getByLabel('Local webcam preview')).toBeHidden();
  await page.getByRole('button',{name:'Cancel',exact:true}).click();
  await expect(page.getByRole('complementary',{name:'LiveSync'})).toBeHidden();
  expect(await cameraRequests()).toBe(0);
  await page.getByRole('button',{name:'Facecam only',exact:true}).click();
  await page.getByRole('button',{name:'Start camera',exact:true}).click();
  const video=page.getByLabel('Local webcam preview');
  await expect.poll(()=>video.evaluate(v=>(v as HTMLVideoElement).readyState)).toBeGreaterThan(1);
  expect(await cameraRequests()).toBe(1);
  await video.evaluate(v=>{
    const tracks=((v as HTMLVideoElement).srcObject as MediaStream).getTracks();
    Object.assign(window,{vyroTestFixtureTracks:tracks});
  });
  await page.getByRole('button',{name:'LiveSync options'}).click();
  await page.getByRole('combobox',{name:'Display',exact:true}).selectOption('immersive');
  await expect(video).toBeHidden();
  await expect(page.getByText('Camera active',{exact:true})).toBeVisible();
  await page.getByRole('combobox',{name:'Display',exact:true}).selectOption('private');
  await expect(page.getByRole('complementary',{name:'LiveSync'})).toBeHidden();
  expect(await page.evaluate(()=>((window as unknown as {vyroTestFixtureTracks:MediaStreamTrack[]}).vyroTestFixtureTracks)
    .every(track=>track.readyState==='ended'))).toBe(true);
});

test('fixture processor disconnect and Private each release the browser stream',async ({page,context})=>{
  await context.grantPermissions(['camera']);
  await page.addInitScript(canvasCameraFixture);
  let socket:import('@playwright/test').WebSocketRoute|undefined;
  let closed=false;
  let frameBytes=0;
  const workers:string[]=[];
  page.on('worker',worker=>workers.push(worker.url()));
  await page.route('http://127.0.0.1:4328/consent',route=>route.fulfill({
    json:{token:'fixture-only'},
    headers:{'access-control-allow-origin':'http://127.0.0.1:4318',
      'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Content-Type'},
  }));
  await page.routeWebSocket('ws://127.0.0.1:4328/capture',ws=>{
    socket=ws;
    ws.onClose(()=>{closed=true;});
    ws.onMessage(message=>{
      if(typeof message!=='string')frameBytes=message.byteLength;
      ws.send(JSON.stringify({type:message==='fixture-only'?'initialized':'frame-ack'}));
    });
  });
  const open=async()=>{
    await page.goto('http://127.0.0.1:4318');
    for(const name of ['Start','Start drive','Use keyboard','Allow camera','Start camera'])
      await page.getByRole('button',{name,exact:true}).click();
    await expect(page.getByTestId('human-sync-state')).toHaveText('Baseline acquisition');
    await expect.poll(()=>frameBytes).toBe(640*480*4+8);
    expect(workers.some(url=>url.includes('camera-packing.worker'))).toBe(true);
    await expect(page.getByTestId('livesync-pulse')).toBeHidden();
    await expect(page.getByTestId('livesync-breathing')).toBeHidden();
    await page.getByLabel('Local webcam preview').evaluate(video=>{
      Object.assign(window,{fixtureTrack:((video as HTMLVideoElement).srcObject as MediaStream).getVideoTracks()[0]});
    });
  };
  const trackState=()=>page.evaluate(()=>(window as unknown as {fixtureTrack:MediaStreamTrack}).fixtureTrack.readyState);
  await open();
  await socket?.close({code:1011,reason:'Fixture lost'});
  await expect(page.getByTestId('human-sync-state')).toHaveText('Processing disconnected');
  expect(await trackState()).toBe('ended');
  await open();
  closed=false;
  await page.getByRole('button',{name:'LiveSync options'}).click();
  await page.getByRole('combobox',{name:'Display',exact:true}).selectOption('private');
  await expect(page.getByTestId('human-sync-state')).toHaveText('Privacy mode');
  await expect.poll(()=>closed).toBe(true);
  expect(await trackState()).toBe('ended');
});

test('remote pilot requires upload consent, sends JPEG, and can recover camera-free',async ({page,context})=>{
  await context.grantPermissions(['camera']);
  await page.addInitScript(canvasCameraFixture);
  const local='http://127.0.0.1:4318',remote='https://processor.example.test';
  const allow={'access-control-allow-origin':local,'access-control-allow-methods':'POST, OPTIONS',
    'access-control-allow-headers':'Content-Type'};
  let intent:Record<string,unknown>|undefined,wire:import('@playwright/test').WebSocketRoute|undefined;
  let jpegBytes=0;
  await page.route(local+'/',async route=>{
    const response=await route.fetch();
    const headers=response.headers();
    headers['content-security-policy']=headers['content-security-policy'].replace('connect-src ',
      'connect-src https://processor.example.test wss://processor.example.test ');
    await route.fulfill({response,headers});
  });
  await page.route(local+'/vyro-config.json',route=>route.fulfill({
    json:{relay:'http://127.0.0.1:4319',controller:'http://127.0.0.1:4319',capture:remote},
  }));
  await page.route(remote+'/consent',async route=>{
    if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers:allow});
    intent=route.request().postDataJSON();
    return route.fulfill({status:201,headers:allow,json:{token:'remote-fixture-token'}});
  });
  await page.routeWebSocket('wss://processor.example.test/capture',ws=>{
    wire=ws;
    ws.onMessage(message=>{
      if(typeof message==='string'){
        ws.send(JSON.stringify({type:'initialized'}));
      }else{
        if(message[8]===255&&message[9]===216)jpegBytes=message.byteLength;
        ws.send(JSON.stringify({type:'frame-ack'}));
      }
    });
  });
  await page.goto(local);
  for(const name of ['Start','Start drive','Use keyboard','Allow camera'])
    await page.getByRole('button',{name,exact:true}).click();
  expect(intent).toBeUndefined();
  const start=page.getByRole('button',{name:'Start camera'});
  await page.getByLabel('Pilot invitation').fill('a'.repeat(40));
  await expect(start).toBeDisabled();
  await page.getByRole('checkbox',{name:/consent to uploading/}).check();
  await start.click();
  await expect.poll(()=>jpegBytes).toBeGreaterThan(8);
  expect(jpegBytes).toBeLessThanOrEqual(150*1024);
  expect(intent).toMatchObject({adult:true,uploadConsent:true,format:'jpeg'});
  await wire?.close({code:1011,reason:'Fixture ended'});
  await expect(page.getByTestId('human-sync-state')).toHaveText('Processing disconnected');
  await page.getByRole('button',{name:'Continue camera-free',exact:true}).click();
  await page.getByRole('button',{name:'Enter Aurelia'}).click();
  await expect(page.locator('.stage-drive')).toBeVisible();
});

test('browser game and controller can pair from the single-origin deployment entry',async ({page,browser})=>{
  const reservation=createServer();
  const ready=once(reservation,'listening');
  reservation.listen(0,'127.0.0.1');
  await ready;
  const address=reservation.address();
  if(!address||typeof address==='string')throw Error('No test listener');
  const port=address.port, origin='http://127.0.0.1:'+port;
  await new Promise<void>(resolve=>reservation.close(()=>resolve()));
  const relay=spawn(process.execPath,['apps/relay/server.ts'],{env:{...process.env,RELAY_SERVE_GAME:'1',RELAY_PORT:String(port),
    RELAY_HOST:'127.0.0.1',RELAY_PUBLIC_URL:origin,RELAY_DESKTOP_LOOPBACK_PORT:'',RELAY_TLS_CERT:'',RELAY_TLS_KEY:''},
    stdio:['ignore','pipe','inherit']});
  try{
    await Promise.race([once(relay.stdout,'data'),once(relay,'exit').then(()=>{throw Error('Test relay stopped');})]);
    expect((await page.request.get(origin+'/healthz')).status()).toBe(204);
    expect((await page.request.get(origin+'/capture')).status()).toBe(404);
    await page.goto(origin);
    await page.getByRole('button',{name:'Start',exact:true}).click();
    const issued=page.waitForResponse(res=>res.url()===origin+'/session'&&res.status()===201);
    await page.getByRole('button',{name:'Start drive',exact:true}).click();
    const {id,pairSecret}=await (await issued).json();
    const controller=await browser.newPage({viewport:{width:844,height:390}});
    try{
      await controller.goto(`${origin}/controller.html#id=${id}&pair=${pairSecret}`);
      await expect(controller.getByRole('status')).toContainText('Connected');
      const brake=await controller.getByRole('button',{name:'Brake',exact:true}).boundingBox();
      const throttle=await controller.getByRole('button',{name:'Accelerate',exact:true}).boundingBox();
      const wheel=await controller.getByLabel('Touch steering area').boundingBox();
      expect(brake!.x+brake!.width).toBeLessThan(wheel!.x);
      expect(throttle!.x).toBeGreaterThan(wheel!.x+wheel!.width);
      await expect(page.getByRole('heading',{name:'Let the world respond'})).toBeVisible();
    }finally{await controller.close();}
  }finally{relay.kill();}
});

test('controller blocks text selection and adapts to portrait and compact landscape',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto('http://127.0.0.1:4319/controller.html');
  await expect(page.getByRole('heading',{name:'Rotate to landscape'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Brake',exact:true})).toBeHidden();
  await page.setViewportSize({width:600,height:340});
  const brake=page.getByRole('button',{name:'Brake',exact:true});
  const wheel=page.getByRole('slider',{name:'Touch steering area'});
  const accelerator=page.getByRole('button',{name:'Accelerate',exact:true});
  await expect(wheel).toBeVisible();
  await expect(brake).toHaveCSS('user-select','none');
  expect(await brake.evaluate(element=>!element.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true})))).toBe(true);
  expect((await brake.boundingBox())!.x).toBeLessThan((await wheel.boundingBox())!.x);
  expect((await accelerator.boundingBox())!.x).toBeGreaterThan((await wheel.boundingBox())!.x);
  await page.setViewportSize({width:430,height:780});
  await expect(page.getByRole('heading',{name:'Rotate to landscape'})).toBeVisible();
  await expect(wheel).toBeHidden();
});

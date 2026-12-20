import {test,expect} from '@playwright/test';

const start='http://127.0.0.1:4318';
test('fresh keyboard-only setup remains in view when the relay is down',async({page})=>{
  await page.setViewportSize({width:1024,height:600});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.route('**/session',route=>route.abort('connectionrefused'));
  await page.goto(start);
  const keyboard=page.getByRole('button',{name:'Use keyboard',exact:true});
  const privacy=page.getByRole('button',{name:'Drive camera-free',exact:true});
  await expect(page.getByRole('button',{name:'Start',exact:true})).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button',{name:'Start drive'})).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Controller relay unavailable')).toBeVisible();
  await expect(keyboard).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(privacy).toBeFocused();
  await expect(privacy).toBeInViewport();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button',{name:'Enter Aurelia'})).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.stage-drive')).toBeVisible();
  await page.keyboard.down('w');
  await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
  await page.keyboard.up('w');
  await expect(page.getByText('Game window lost focus.')).toBeVisible();
  await page.keyboard.press('Space');
  await expect(page.locator('.stage-drive')).toBeVisible();
  await page.getByRole('button',{name:'Pause',exact:true}).focus();
  await page.keyboard.press('Space');
  await expect(page.getByRole('heading',{name:'Drive paused'})).toBeVisible();
});

test('denied permission has a camera-free escape and denied webcam is never opened',async({page})=>{
  await page.addInitScript(()=>{
    navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('QA denial','NotAllowedError');};
  });
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click();
  await page.goto(start);
  for(const name of ['Start','Start drive','Use keyboard','Facecam only','Start camera'])await click(name);
  await expect(page.getByText('Camera permission was denied.',{exact:true})).toBeVisible();
  await expect(page.getByLabel('Local webcam preview')).toHaveCount(0);
  await click('Continue camera-free');
  await click('Enter Aurelia');
  await expect(page.locator('.stage-drive')).toBeVisible();
});

test('interrupted loading, a missing model and damaged progression recover independently',async({page})=>{
  await page.addInitScript(()=>{
    if(!sessionStorage.getItem('finesse-fixture')){
      localStorage.setItem('vyro-driver-log','{partial');
      localStorage.setItem('vyro-vehicle',JSON.stringify({id:'metro',paint:15441721}));
      localStorage.setItem('vyro-world','neon');
      sessionStorage.setItem('finesse-fixture','1');
    }
  });
  let unblock=()=>{};
  const gate=new Promise<void>(resolve=>{unblock=resolve;});
  await page.route('**/hero-strix.glb',async route=>{await gate;await route.abort('failed').catch(()=>{});});
  const click=(name:string|RegExp)=>page.getByRole('button',{name,exact:typeof name==='string'}).click();
  try{
    await page.goto(start);
    await click('Start');
    await expect(page.locator('.launch-menu .eyebrow')).toHaveText('Neon District · METRO · 0 CR');
    for(const name of ['Start drive','Use keyboard','Drive camera-free'])await click(name);
    await click(/^Enter Neon District/);
    await click('Return to setup');
    await expect(page.getByRole('heading',{name:'Get rolling'})).toBeVisible();
    unblock();
    await expect(page.getByRole('heading',{name:'Get rolling'})).toBeVisible();
    await click(/^Enter Neon District/);
    await expect(page.getByText('Some visual assets were unavailable at launch.')).toBeVisible();
    await expect(page.locator('.cockpit-metro')).toBeVisible();
    await click('Dismiss asset notice');
    await expect(page.getByText('Some visual assets were unavailable at launch.')).toBeHidden();
  }finally{unblock();}
});

test('unpaired phone explains pairing and keeps pedals disabled at a short landscape viewport',async({browser})=>{
  const session=await browser.newContext({viewport:{width:667,height:375},hasTouch:true,isMobile:true});
  try{
    const page=await session.newPage();
    await page.goto('http://127.0.0.1:4319/controller.html');
    await expect(page.getByText('Scan a pairing code',{exact:true})).toBeVisible();
    await expect(page.getByRole('button',{name:'Accelerate',exact:true})).toBeDisabled();
    await expect(page.getByRole('button',{name:'Brake',exact:true})).toBeDisabled();
    const wheel=page.getByRole('slider',{name:'Touch steering area'});
    await expect(wheel).toBeInViewport();
    await wheel.focus();
    await page.keyboard.down('ArrowRight');
    await expect(wheel).toHaveAttribute('aria-valuetext',/right/);
    await page.keyboard.up('ArrowRight');
    await expect(wheel).toHaveAttribute('aria-valuetext','Centered');
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBe(667);
  }finally{await session.close();}
});

test('short desktop settings keep the completion action in view',async({page})=>{
  await page.setViewportSize({width:1024,height:600});
  await page.goto(start);
  await page.getByRole('button',{name:'Start',exact:true}).click();
  await page.getByRole('button',{name:/^Settings/}).click();
  const done=page.getByRole('button',{name:'Done',exact:true});
  await expect(done).toBeInViewport({ratio:1});
  await expect.poll(()=>page.locator('.settings-scroll').evaluate(node=>node.scrollHeight>node.clientHeight)).toBe(true);
  if(process.env.VYRO_FINESSE_EVIDENCE)await page.screenshot({path:'docs/evidence/finesse/after/1024x600-settings.png',animations:'disabled'});
  await done.click();
  await expect(page.getByRole('button',{name:'Start drive'})).toBeVisible();
});

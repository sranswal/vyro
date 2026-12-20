import { test,expect } from '@playwright/test';

test('leaving Aurelia releases terrain and another coastal drive rebuilds a bounded scene',async({page})=>{
  const click=(name:string|RegExp)=>page.getByRole('button',{name,exact:typeof name==='string'}).click();
  const heading=page.getByTestId('render-resources');
  const cdp=await page.context().newCDPSession(page);
  const resources=async()=>{
    await cdp.send('HeapProfiler.collectGarbage');
    const heap=await cdp.send('Runtime.getHeapUsage');
    return {map:await heading.getAttribute('data-map'),tiles:Number(await heading.getAttribute('data-tiles')),
      geometry:Number(await heading.getAttribute('data-geometries')),heapMiB:Math.round(heap.usedSize/10485.76)/100};
  };
  const launch=async(world:string)=>{
    await click(/^Worlds/);
    await click(world);
    await click('Drive '+world);
    await click('Use keyboard');
    await click('Drive camera-free');
    await click(new RegExp('^Enter '+world));
    await click('Dismiss');
  };
  const returnToGarage=async()=>{
    await page.keyboard.press('Escape');
    await click('End drive');
    await click('Return to garage');
  };
  await page.goto('http://127.0.0.1:4318');
  await click('Start');
  await launch('Aurelia');
  await page.keyboard.press('F3');
  await expect(heading).toHaveAttribute('data-map','aurelia');
  await expect.poll(async()=>Number(await heading.getAttribute('data-tiles'))).toBeGreaterThan(0);
  const coastTiles=await heading.getAttribute('data-tiles');
  const firstCoast=await resources();
  expect(firstCoast.geometry).toBeGreaterThan(0);
  await returnToGarage();
  await click(/^METRO/);
  await click('Equip METRO');
  await launch('Neon District');
  await expect(heading).toHaveAttribute('data-map','neon');
  await expect(heading).toHaveAttribute('data-tiles','0');
  const city=await resources();
  await page.keyboard.press('m');
  await click('Start Traffic Flow');
  await page.keyboard.press('m');
  await click('Cancel activity');
  await page.keyboard.press('m');
  await click('Start Traffic Flow');
  await expect(page.getByRole('status').filter({hasText:'Traffic Flow · 1/3'})).toBeVisible();
  await returnToGarage();
  await click(/^STRIX/);
  await click('Equip STRIX');
  await launch('Aurelia');
  await expect(heading).toHaveAttribute('data-map','aurelia');
  await expect(heading).toHaveAttribute('data-tiles',coastTiles!);
  await expect(page.locator('.cockpit-strix')).toBeVisible();
  const secondCoast=await resources();
  expect(secondCoast.geometry).toBeLessThan(firstCoast.geometry+100);
  console.log('REDLINE lifecycle:', JSON.stringify({firstCoast,city,secondCoast}));
});

test('Medium preserves full render scale and High retains the cockpit mirror pass',async({page})=>{
  const click=(name:string|RegExp)=>page.getByRole('button',{name,exact:typeof name==='string'}).click();
  await page.addInitScript(()=>{
    const viewport=WebGL2RenderingContext.prototype.viewport;
    WebGL2RenderingContext.prototype.viewport=function(x,y,width,height){
      if(width===256&&height===80){
        const attachment=this.getParameter(this.FRAMEBUFFER_BINDING);
        if(attachment)document.documentElement.dataset.cockpitMirror='active';
      }
      return viewport.call(this,x,y,width,height);
    };
  });
  await page.goto('http://127.0.0.1:4318');
  await click('Start');
  await click(/^Settings/);
  const preset=page.getByLabel('Graphics quality');
  await preset.selectOption('medium');
  const canvas=page.locator('.world canvas');
  await expect.poll(()=>canvas.evaluate((node:HTMLCanvasElement)=>node.width/node.clientWidth)).toBeCloseTo(1);
  await preset.selectOption('high');
  await click('Done');
  await click('Start drive');
  await click('Use keyboard');
  await click('Drive camera-free');
  await click(/^Enter Aurelia/);
  await expect(page.locator('.cockpit-strix')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-cockpit-mirror','active');
});

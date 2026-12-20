import { test,expect } from '@playwright/test';

test('world lighting persists, headlights respond, and AfterDrive returns to free roam',async({page})=>{
  const click=(name:string|RegExp)=>page.getByRole('button',{name,exact:typeof name==='string'}).click();
  await page.goto('http://127.0.0.1:4318');
  await page.getByRole('button',{name:'Start',exact:true}).focus();
  await page.keyboard.press('Enter');
  await click(/^Garage/);
  await click('Inspect');
  await expect(page.getByRole('button',{name:'Wide view'})).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await click('Back to menu');
  await click(/^Worlds/);
  await click('Neon District');
  await click('Night');
  await expect(page.getByRole('button',{name:'Night',exact:true})).toHaveAttribute('aria-pressed','true');
  await click('Drive Neon District');
  await click('Use keyboard');
  await click('Drive camera-free');
  await click(/^Enter Neon District/);
  await click('Dismiss');
  await page.keyboard.press('F3');
  const render=page.getByTestId('render-resources');
  await expect(render).toHaveAttribute('data-atmosphere','night');
  await expect(render).toHaveAttribute('data-headlights','true');
  await page.keyboard.press('h');
  await page.keyboard.press('h');
  await expect(render).toHaveAttribute('data-headlights','false');
  await page.keyboard.press('Escape');
  const atmosphere=page.getByLabel('Atmosphere');
  const headlights=page.getByLabel('Headlights');
  for(const field of [atmosphere,headlights]){
    await expect(field).toBeVisible();
    const sizing=await field.evaluate(element=>({
      width:element.getBoundingClientRect().width,
      labelWidth:element.parentElement!.getBoundingClientRect().width,
    }));
    expect(sizing.width).toBeGreaterThanOrEqual(sizing.labelWidth-1);
  }
  await headlights.selectOption('on');
  await expect(headlights).toHaveValue('on');
  await atmosphere.selectOption('daylight');
  await expect(atmosphere).toHaveValue('daylight');
  await click('Resume');
  await expect(render).toHaveAttribute('data-atmosphere','daylight');
  await page.keyboard.down('w');
  await page.waitForTimeout(1500);
  await page.keyboard.up('w');
  await page.keyboard.press('Escape');
  await click('End drive');
  await expect(page.getByRole('img',{name:'Sampled speed across the journey'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Discovered locations'})).toBeVisible();
  await expect(page.getByText('Human Sync observations at finish')).toHaveCount(0);
  await click('Another drive');
  await expect(page.getByRole('heading',{name:'Choose your wheel'})).toBeVisible();
  await page.reload();
  await click('Start');
  await click(/^Worlds/);
  await expect(page.getByRole('button',{name:'Daylight',exact:true})).toHaveAttribute('aria-pressed','true');
});

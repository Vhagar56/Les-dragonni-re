const {test,expect}=require('@playwright/test');
const fs=require('node:fs');
const roster=JSON.parse(fs.readFileSync('data/members.json','utf8'));
for(const [width,height] of [[320,844],[390,844],[430,932],[1440,960]]){
 test('Refonte intégrée — '+width+' px',async({page,context},info)=>{
  await context.route('**/*',r=>{
   const url=r.request().url();
   if(url==='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm')return r.fulfill({contentType:'application/javascript',body:`export function createClient(url,key){if(url!=='http://127.0.0.1:8000'||key!=='test-key')throw Error('Configuration de recette invalide');return {from:table=>({select:()=>({order:()=>({limit:async()=>({data:await (await fetch(url+'/rest/v1/'+table)).json(),error:null})})})})}}`});
   return new URL(url).origin==='http://127.0.0.1:8000'?r.continue():r.abort();
  });
  await page.setViewportSize({width,height});
  await page.emulateMedia({reducedMotion:'reduce'});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:8000/');
  await expect(page.locator('#members [data-player]')).toHaveCount(roster.members.length);
  await expect(page.locator('.hero-crest')).toBeVisible();
  expect(await page.locator('.hero').evaluate(e=>getComputedStyle(e).backgroundImage)).toContain('feu-givre-dragonniers.webp');
  const halo=await page.locator('.hero-crest').evaluate(e=>getComputedStyle(e).filter);
  expect(halo.match(/drop-shadow/g)?.length).toBe(3);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBeTruthy();
  await expect(page.locator('#dragon-chat-toggle')).toBeVisible();
  await expect(page.locator('#clan-audio-toggle')).toBeVisible();
  await page.screenshot({path:info.outputPath('accueil-'+width+'.png')});
  const first=page.locator('#members [data-player]').first();
  const name=await first.innerText();
  await page.locator('#search').fill(name);
  await expect(first).toBeVisible();
  await first.click();
  await expect(page.locator('#playerDialog')).toBeVisible();
  await page.locator('#playerDialog form button').click();
  await expect(page.locator('#playerDialog')).toBeHidden();
  await page.locator('#search').fill('');
  await expect(page.locator('#members [data-player]')).toHaveCount(roster.members.length);
  await expect(page.locator('#ranking')).toBeVisible();
  await expect(page.locator('[aria-label="Filtrer la galerie"]')).toBeVisible();
  expect(errors).toEqual([]);
 });
}

// Recette privée : preuve de lecture, pause réelle, reprise et rechargement, sans exception Linux.
const {test,expect}=require('@playwright/test');
for(const [device,viewport] of Object.entries({mobile:{width:390,height:844},desktop:{width:1440,height:900}})){
 test.describe('Musique réelle — '+device,()=>{
  test.use({viewport,proxy:{server:'http://127.0.0.1:9',bypass:'127.0.0.1,localhost'}});
  test('lecture, pause figée, reprise et nouveau document',async({page})=>{
   test.setTimeout(60000);
   await page.addInitScript(()=>{window.__musicDocumentId=crypto.randomUUID()});
   await page.goto('http://127.0.0.1:8000/#membres',{timeout:15000});
   const audio=page.locator('#clan-track'),toggle=page.locator('#clan-audio-toggle');
   const position=()=>audio.evaluate(a=>a.currentTime);
   await expect(audio).toHaveCount(1);
   await expect(audio).toBeHidden();
   await expect(toggle).toBeVisible();
   await expect(page.locator('#members [data-player]').first()).toBeVisible({timeout:15000});
   if(await audio.evaluate(a=>a.paused)) await toggle.click();
   await expect(toggle).toHaveAttribute('aria-pressed','true');
   await expect.poll(position,{timeout:15000}).toBeGreaterThan(.15);
   await toggle.click({timeout:5000});
   await expect(toggle).toHaveAttribute('aria-pressed','false');
   await expect.poll(()=>audio.evaluate(a=>a.paused)).toBe(true);
   const pausedAt=await position();
   await page.waitForTimeout(500);
   expect(Math.abs(await position()-pausedAt)).toBeLessThan(.06);
   await toggle.click({timeout:5000});
   await expect(toggle).toHaveAttribute('aria-pressed','true');
   await expect.poll(position,{timeout:15000}).toBeGreaterThan(pausedAt+.15);
   const previous=await page.evaluate(()=>window.__musicDocumentId);
   const response=await page.reload({timeout:15000,waitUntil:'load'});
   expect(response?.ok()||response?.status()===304).toBeTruthy();
   expect(await page.evaluate(()=>window.__musicDocumentId)).not.toBe(previous);
   await expect(toggle).toBeVisible();
   await expect(page.locator('#members [data-player]').first()).toBeVisible({timeout:15000});
   await expect(audio).toHaveCount(1);
  });
 });
}

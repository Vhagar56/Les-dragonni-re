const {test,expect}=require('@playwright/test');
for(const mobile of [false,true]){
test.describe(mobile?'Musique mobile':'Musique ordinateur',()=>{
test.use({viewport:mobile?{width:390,height:844}:{width:1440,height:900}});
test('Musique : lecture et pause',async({page})=>{
const errors=[],audioRequests=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(new URL(r.url()).pathname.endsWith('/assets/the-descent.mp3'))audioRequests.push(r.url())});
await page.goto('http://127.0.0.1:8000/');
await expect(page.locator('#clan-track')).toHaveCount(1);
await expect(page.locator('#clan-track')).toBeHidden();
await expect(page.locator('#clan-track')).toHaveAttribute('loop','');
const toggle=page.locator('#clan-audio-toggle');
await expect(toggle).toBeVisible();
await page.locator('#search').click();
expect(audioRequests,'aucun chargement avant une action explicite sur le lecteur').toEqual([]);
await toggle.click();
await expect(toggle).toHaveAttribute('aria-pressed','true');
await expect.poll(()=>page.locator('#clan-track').evaluate(a=>a.currentTime),{timeout:15000}).toBeGreaterThan(0);
expect(audioRequests.length,'la lecture manuelle charge bien le fichier audio').toBeGreaterThan(0);
await toggle.click();
await expect(toggle).toHaveAttribute('aria-pressed','false');
expect(await page.locator('#clan-track').evaluate(a=>a.paused)).toBeTruthy();
await page.reload();
await expect(toggle).toBeVisible();
expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBeTruthy();
expect(errors).toEqual([]);
});
});
}

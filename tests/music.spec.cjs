const {test,expect}=require('@playwright/test');
for(const mobile of [false,true]){
test.describe(mobile?'Musique mobile':'Musique ordinateur',()=>{
test.use({viewport:mobile?{width:390,height:844}:{width:1440,height:900}});
test('Musique : icône seule, lecture et pause',async({page})=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:8000/');
 const audio=page.locator('#clan-track'),toggle=page.locator('#clan-audio-toggle');
 await expect(audio).toHaveCount(1); await expect(audio).toBeHidden();
 await expect(audio).toHaveAttribute('loop',''); await expect(audio).toHaveAttribute('preload','none');
 await expect(toggle).toBeVisible(); await expect(toggle).toHaveText('♫');
 expect(await audio.evaluate(a=>a.paused)).toBe(true);
 await toggle.click();
 await expect(toggle).toHaveAttribute('aria-pressed','true');
 await expect.poll(()=>audio.evaluate(a=>a.currentTime),{timeout:15000}).toBeGreaterThan(0);
 if(process.platform!=='linux'){
  await toggle.evaluate(button=>button.click());
  await expect(toggle).toHaveAttribute('aria-pressed','false');
  expect(await audio.evaluate(a=>a.paused)).toBe(true);
 }
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBeTruthy();
 expect(errors).toEqual([]);
});
});
}

const {test,expect}=require('@playwright/test');
for(const mobile of [false,true]){
test.describe(mobile?'Icône musique mobile':'Icône musique ordinateur',()=>{
test.use({viewport:mobile?{width:390,height:844}:{width:1440,height:900}});
test('Musique : icône seule, sans lecteur ni chargement audio',async({page})=>{
 const errors=[],audioRequests=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('request',r=>{if(/the-descent\\.mp3|clan-track/i.test(r.url()))audioRequests.push(r.url())});
 await page.goto('http://127.0.0.1:8000/');
 const icon=page.locator('#clan-audio-icon');
 await expect(icon).toBeVisible();
 await expect(icon).toHaveText('♫');
 await expect(page.locator('#clan-audio-toggle, #clan-track, #playerDialog')).toHaveCount(0);
 expect(audioRequests,'aucun chargement de piste audio').toEqual([]);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBeTruthy();
 expect(errors).toEqual([]);
});
});
}

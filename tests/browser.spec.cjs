const {test,expect}=require('@playwright/test');
for(const mobile of [false,true]){
test.describe(mobile?'Mobile':'Desktop',()=>{
test.use({viewport:mobile?{width:390,height:844}:{width:1440,height:900}});
test('navigation, données et commandes',async({page})=>{
const errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.route('**/data/members.json*',route=>route.fulfill({json:{clan:{members:1,clanLevel:7,clanPoints:1000},members:[{name:'Test Dragon',role:'leader',townHallLevel:15,trophies:1000,donations:10}],updatedAt:'2026-12-10T12:00:00Z'}}));
await page.goto('http://127.0.0.1:8000/');
await expect(page.locator('#members')).toContainText('Test Dragon');
await expect(page.locator('#ranking')).toContainText('Test Dragon');
await page.locator('#search').fill('introuvable');
await expect(page.locator('#members')).not.toContainText('Test Dragon');
await page.locator('#search').fill('');
await expect(page.locator('#members')).toContainText('Test Dragon');
await expect(page.locator('#sound')).toHaveAttribute('aria-pressed','false');
await page.locator('#sound').click();
await expect(page.locator('#sound')).toHaveAttribute('aria-pressed','true');
await page.locator('#sound').click();
await expect(page.locator('#sound')).toHaveAttribute('aria-pressed','false');
expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBeTruthy();
expect(errors).toEqual([]);
});
});
}

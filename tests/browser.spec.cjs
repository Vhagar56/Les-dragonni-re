const {test,expect}=require('@playwright/test');
for(const mobile of [false,true]){
test.describe(mobile?'Mobile':'Desktop',()=>{
test.use({viewport:mobile?{width:390,height:844}:{width:1440,height:900}});
test('navigation, données et commandes',async({page})=>{
const errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.route('**/data/members.json*',route=>route.fulfill({json:{clan:{members:1,clanLevel:7,clanPoints:1000},members:[{name:'Test Dragon',role:'leader',townHallLevel:15,trophies:1000,donations:10}],updatedAt:'2026-12-10T12:00:00Z'}}));
await page.addInitScript(()=>{if(localStorage.getItem('dragon-audio-enabled')===null)localStorage.setItem('dragon-audio-enabled','false')});
await page.goto('http://127.0.0.1:8000/?diagnostic-audio=music-only');
await expect(page.locator('#members')).toContainText('Test Dragon');
await expect(page.locator('#ranking')).toContainText('Test Dragon');
await page.locator('#search').fill('introuvable');
await expect(page.locator('#members')).not.toContainText('Test Dragon');
await page.locator('#search').fill('');
await expect(page.locator('#members')).toContainText('Test Dragon');
await expect(page.locator('#sound')).toHaveAttribute('aria-pressed','false');
await page.locator('#sound').click();
await expect(page.locator('#sound')).toHaveAttribute('aria-pressed','true');
const volume=page.locator('#volume');
await expect(volume).toBeVisible();
await expect(volume).toBeEnabled();
await expect(volume).toHaveValue('35');
for(let i=0;i<5;i++) await volume.press('ArrowRight');
await expect(volume).toHaveValue('40');
await page.locator('#sound').click();
await expect(page.locator('#sound')).toHaveAttribute('aria-pressed','false');
await page.reload();
await expect(page.locator('#volume')).toHaveValue('40');
await expect(page.locator('#sound')).toHaveAttribute('aria-pressed','false');
expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBeTruthy();
expect(errors).toEqual([]);
});
});
}

for(const role of ['member','moderator','owner']){
test('Chat : interface '+role,async({page})=>{
const errors=[];page.on('pageerror',e=>errors.push(e.message));
const uid='11111111-1111-4111-8111-111111111111';
await page.route('**/chat-config.json',r=>r.fulfill({json:{url:'https://example.invalid',publishableKey:'test'}}));
await page.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm',r=>r.fulfill({contentType:'application/javascript',body:`export function createClient(){const uid='${uid}';const role='${role}';return {auth:{getUser:async()=>({data:{user:{id:uid}}})},rpc:async n=>({data:n==='is_chat_member'||(n==='is_chat_admin'&&role==='owner')||(n==='is_chat_moderator'&&role==='moderator')}),from:()=>{const q={select:()=>q,eq:()=>q,order:()=>q,limit:()=>q,maybeSingle:async()=>({data:null}),then:(resolve)=>resolve({data:[]})};return q}}}`}));
await page.goto('http://127.0.0.1:8000/chat.html');
await expect(page.locator('#room')).toBeVisible();
await expect(page.locator('#send')).toBeVisible();
if(role==='member')await expect(page.locator('#admin')).toBeHidden();
else await expect(page.locator('#admin')).toBeVisible();
if(role==='owner')await expect(page.locator('#ownerControls')).toBeVisible();
else await expect(page.locator('#ownerControls')).toBeHidden();
expect(errors).toEqual([]);
});
}

test('Chat : reactivation et retrait avec confirmation serveur',async({page})=>{
const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
await page.route('**/chat-config.json',r=>r.fulfill({json:{url:'https://example.invalid',publishableKey:'test'}}));
await page.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm',r=>r.fulfill({contentType:'application/javascript',body:`export function createClient(){const uid='11111111-1111-4111-8111-111111111111',target='22222222-2222-4222-8222-222222222222';let banned=true,member=true;return {auth:{getUser:async()=>({data:{user:{id:uid}}})},rpc:async n=>({data:n==='is_chat_member'||n==='is_chat_admin'}),from:table=>{let deleting=false;const q={select:()=>q,eq:()=>q,order:()=>q,limit:()=>q,delete:()=>{deleting=true;return q},maybeSingle:async()=>({data:null}),then:resolve=>{let data=[];if(table==='chat_bans'&&banned){data=[{user_id:target}];if(deleting)banned=false}if(table==='chat_members'&&member){data=[{user_id:target}];if(deleting)member=false}return resolve({data})}};return q}}}`}));
await page.goto('http://127.0.0.1:8000/chat.html');
await page.getByRole('button',{name:'Réactiver 22222222'}).click();
await expect(page.locator('#status')).toHaveText('Utilisateur réactivé.');
await expect(page.getByRole('button',{name:'Réactiver 22222222'})).toHaveCount(0);
await page.getByRole('button',{name:'Retirer 22222222-2222-4222-8222-222222222222'}).click();
await expect(page.locator('#status')).toHaveText('Accès retiré.');
await expect(page.locator('#approved button')).toHaveCount(0);
expect(errors).toEqual([]);
});

test('Menu mobile : ouverture et fermeture au clavier',async({page})=>{
await page.setViewportSize({width:390,height:844});
await page.addInitScript(()=>localStorage.setItem('dragon-audio-enabled','false'));
await page.goto('http://127.0.0.1:8000/');
const button=page.locator('#navToggle'),nav=page.locator('#siteNav');
await expect(button).toBeVisible();await expect(nav).toBeHidden();
await button.click();await expect(nav).toBeVisible();await expect(button).toHaveAttribute('aria-expanded','true');
await page.keyboard.press('Escape');await expect(nav).toBeHidden();await expect(button).toBeFocused();
await button.click();await nav.locator('a[href="#membres"]').click();await expect(nav).toBeHidden();
});

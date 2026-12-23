const {test,expect}=require('@playwright/test');
const fs=require('node:fs');
const roster=JSON.parse(fs.readFileSync('data/members.json','utf8'));
for(const width of [390,1440])test('Synchronisation rapide : guerre et effectif, panne/reprise/secours statique, aucune lecture Supabase — '+width+'px',async({page,context})=>{
 test.setTimeout(90000);
 const t0=Date.parse('2026-12-23T09:00:00Z');
 let now=t0,offline=false,fullCalls=0,staticCalls=0,directReads=0;
 const iso=()=>new Date(now).toISOString();
 const makeWar=stars=>({state:'inWar',startTime:'20261223T080000.000Z',endTime:'20261224T080000.000Z',
  clan:{name:'Dragonnière',stars,attacks:stars/3,destructionPercentage:3.33},opponent:{name:'Adversaire fictif',stars:0,attacks:0,destructionPercentage:0}});
 const makeFull=()=>({members:{...structuredClone(roster),updatedAt:iso(),warUpdatedAt:iso(),warStatus:'available',currentWar:makeWar(3)},wars:{},progress:{}});
 let full=makeFull(),war={fullUpdatedAt:iso(),checkedAt:iso(),warUpdatedAt:iso(),warStatus:'available',currentWar:makeWar(3),delta:{}};
 const staticFixture={...structuredClone(roster),updatedAt:new Date(t0-60*60000).toISOString(),warUpdatedAt:new Date(t0-60*60000).toISOString(),warStatus:'available',currentWar:makeWar(1)};
 await context.route('**/*',r=>{
  const u=new URL(r.request().url());
  if(u.pathname==='/chat-config.json')return r.fulfill({json:{url:'https://inspbckspdpgcjgatqls.supabase.co',publishableKey:'test-only-publishable'}});
  if(u.pathname==='/api/clan-live/full'||u.pathname==='/api/clan-live/war'){
   if(offline)return r.fulfill({status:503,body:'Panne simulée'});
   if(u.pathname.endsWith('/full')){fullCalls++;return r.fulfill({json:{updated_at:full.members.updatedAt,payload:full}})}
   return r.fulfill({json:{updated_at:war.checkedAt,payload:war}});
  }
  if(u.pathname==='/data/members.json'){staticCalls++;return r.fulfill({json:staticFixture});}
  if(u.origin==='https://inspbckspdpgcjgatqls.supabase.co'&&u.pathname==='/rest/v1/clan_public_live'){directReads++;return r.abort();}
  if(u.href==='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm')return r.fulfill({contentType:'application/javascript',body:'export function createClient(){return {from:()=>({select:()=>({order:()=>({limit:async()=>({data:[],error:null})})})})}}'});
  return u.origin==='http://127.0.0.1:8000'?r.continue():r.abort();
 });
 await page.clock.install({time:new Date(t0)});
 await page.setViewportSize({width,height:844});await page.goto('http://127.0.0.1:8000/');
 await expect(page.locator('#cc-war-state')).toHaveText('En live');
 await expect(page.locator('#cc-war-own .cc-score')).toHaveText('3 ★');
 await expect(page.locator('#home-roster-count')).toHaveText(roster.members.length+' guerriers');
 expect(fullCalls).toBe(1);
 now+=300001;war={...war,checkedAt:iso(),warUpdatedAt:iso(),currentWar:makeWar(6)};
 await page.clock.fastForward(300001);
 await expect(page.locator('#cc-war-own .cc-score')).toHaveText('6 ★');expect(fullCalls).toBe(1);
 now+=300001;full=makeFull();full.members.members.pop();full.members.clan.members=full.members.members.length;
 war={...war,fullUpdatedAt:iso(),checkedAt:iso(),warUpdatedAt:iso(),currentWar:makeWar(9)};
 await page.clock.fastForward(300001);
 await expect(page.locator('#home-roster-count')).toHaveText(full.members.members.length+' guerriers');
 await expect(page.locator('#cc-war-own .cc-score')).toHaveText('9 ★');expect(fullCalls).toBe(2);
 offline=true;now+=300001;await page.clock.fastForward(300001);
 await expect(page.locator('#cc-war-state')).not.toHaveText('En live');
 await expect(page.locator('#home-roster-count')).toHaveText(full.members.members.length+' guerriers');
 offline=false;now+=300001;war={...war,checkedAt:iso(),warUpdatedAt:iso(),currentWar:makeWar(12)};
 await page.clock.fastForward(300001);
 await expect(page.locator('#cc-war-own .cc-score')).toHaveText('12 ★');
 await expect(page.locator('#cc-war-state')).toHaveText('En live');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBeTruthy();
 expect(staticCalls).toBe(0);offline=true;await page.reload();
 await expect(page.locator('#home-roster-count')).toHaveText(roster.members.length+' guerriers');
 await expect(page.locator('#updated')).toContainText('Relevé de secours');
 await expect(page.locator('#cc-war-state')).not.toHaveText('En live');
 expect(staticCalls).toBeGreaterThan(0);expect(directReads).toBe(0);
});

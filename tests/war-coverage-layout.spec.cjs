const {test,expect}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path');
const src=require('../assets/commandement.js');
const fixture=process.env.STATS_FIXTURE;if(!fixture)throw Error('Verified latest data fixture path required');
const data=JSON.parse(fs.readFileSync(path.join(fixture,'members.json'))),wars=JSON.parse(fs.readFileSync(path.join(fixture,'wars.json'))),progress=JSON.parse(fs.readFileSync(path.join(fixture,'progress.json')));
const base='http://127.0.0.1:8000';
for(const width of [390,1440])test('Résultats V6 par période et archives séparées — '+width+'px',async({page,context},info)=>{
 await page.setViewportSize({width,height:width===390?844:960});
 let servedData=structuredClone(data);
 const errors=[],reader=[];page.on('pageerror',e=>errors.push(e.message));
 page.on('response',r=>{if(r.url().includes('/api/clan-live/full'))reader.push(r.status())});
 await context.route('**/*',route=>{
  const u=new URL(route.request().url());if(u.origin!==base)return route.abort();
  if(u.pathname==='/chat-config.json')return route.fulfill({json:{url:'https://fixture.invalid',publishableKey:'fixture-only',widgetSnapshot:true}});
  if(u.pathname==='/api/clan-live/full')return route.fulfill({json:{updated_at:servedData.updatedAt,payload:{members:servedData,wars,progress}}});
  if(u.pathname==='/api/clan-live/war')return route.fulfill({json:{updated_at:data.warUpdatedAt,payload:{checkedAt:data.updatedAt,fullUpdatedAt:data.updatedAt,warStatus:data.warStatus,warUpdatedAt:data.warUpdatedAt,currentWar:data.currentWar,delta:{}}}});
  if(u.pathname==='/data/members.json')return route.fulfill({json:servedData});
  if(u.pathname==='/data/wars.json')return route.fulfill({json:wars});
  if(u.pathname==='/data/progress.json')return route.fulfill({json:progress});
  return route.continue();
 });
 await page.goto(base+'/');
 await page.locator('#cc-tab-month').click();
 await expect(page.locator('#cc-month-status')).toContainText('Classement');
 const monthBefore=await page.locator('#cc-month-podium').innerText(),rowsBefore=await page.locator('#cc-month-rows').innerText(),statusBefore=await page.locator('#cc-month-status').innerText();
 await page.locator('#cc-tab-war').click();
 await expect(page.locator('#cc-war-official-title')).toHaveText('Résultats officiels du clan');
 await expect(page.locator('#cc-war-detail-title')).toHaveText('Archives détaillées des attaques');
 const metrics=(id)=>page.locator(id+' .cc-value');
 const values=arr=>arr.map(x=>typeof x==='number'?src.nfmt(x):x);
 await expect(metrics('#cc-war-official-kpis')).toHaveText(values([43,34,6,3,1813,3937]));
 await expect(metrics('#cc-war-kpis')).toHaveText(values([7,265,551,193,src.nfmt(674/265,2),src.nfmt(23818/265,1)+' %']));
 await expect(page.locator('#cc-war-official-note')).toContainText('43 / 43');
 await expect(page.locator('#cc-war-official-kpis')).toContainText('79,1 % · depuis la création');
 await expect(page.locator('#cc-war-official-kpis')).toContainText('Depuis la création');
 await expect(page.locator('#cc-war-official-note')).toContainText('dates de fin');
 await expect(page.locator('#cc-war-official-note')).not.toContainText('incomplet');
 await expect(page.locator('#cc-war-period-note')).toContainText('10 décembre 2026');
 await expect(page.locator('#cc-war-period-note')).toContainText('1 guerre en cours');
 await expect(page.locator('#cc-warlog-source')).toContainText('43 guerre(s) terminée(s)');
 await expect(page.locator('#cc-war-list .cc-war-entry').first()).toContainText(data.warLog[0].opponent.name);
 await expect(page.locator('#cc-war-list')).not.toContainText(data.currentWar.opponent.name);
 const box=await page.locator('#cc-view-war').evaluate(e=>{
  const a=e.querySelector('#cc-war-official-kpis').getBoundingClientRect(),b=e.querySelector('#cc-war-kpis').getBoundingClientRect();
  const clipped=[...e.querySelectorAll('.cc-metric')].filter(v=>v.scrollWidth>v.clientWidth+1).length;
  return {ordered:a.bottom<=b.top,clipped,overflow:document.documentElement.scrollWidth>innerWidth+1}
 });
 expect(box).toEqual({ordered:true,clipped:0,overflow:false});
 await page.locator('#cc-view-war').screenshot({path:info.outputPath('global-et-archives-'+width+'.png')});
 for(const days of [7,30]){
  await page.locator('#cc-war-period').selectOption(String(days));const ts=Date.parse(data.updatedAt),accept=k=>Number.isFinite(src.parseWarDate(k))&&ts-src.parseWarDate(k)>=0&&ts-src.parseWarDate(k)<=days*86400000;
  const raw=data.warLog.filter(w=>accept(w.endTime)),d=src.detailedWarSummary(wars,accept),t=d.total;
  await expect(metrics('#cc-war-official-kpis')).toHaveText(values([raw.length,raw.filter(w=>w.result==='win').length,raw.filter(w=>w.result==='lose').length,raw.filter(w=>w.result==='tie').length,raw.reduce((n,w)=>n+w.clan.attacks,0),raw.reduce((n,w)=>n+w.clan.stars,0)]));
  await expect(metrics('#cc-war-kpis')).toHaveText(values([d.count,t.attacks,t.netStars,t.triples,src.nfmt(t.stars/t.attacks,2),src.nfmt(t.destruction/t.destructionCount,1)+' %']));
 }
 await page.locator('#cc-war-period').selectOption('all');
 await page.locator('#cc-tab-month').click();
 expect(await page.locator('#cc-month-podium').innerText()).toBe(monthBefore);expect(await page.locator('#cc-month-rows').innerText()).toBe(rowsBefore);expect(await page.locator('#cc-month-status').innerText()).toBe(statusBefore);
 // Deliberately incomplete journal as a test-only source, while official lifetime counters stay intact.
 servedData={...data,warLog:data.warLog.slice(0,20)};
 await page.reload();await page.locator('#cc-tab-war').click();
 const truncated=servedData.warLog;await expect(metrics('#cc-war-official-kpis')).toHaveText(values([43,34,6,3,truncated.reduce((n,w)=>n+w.clan.attacks,0),truncated.reduce((n,w)=>n+w.clan.stars,0)]));
 await expect(page.locator('#cc-war-official-note')).toContainText('Journal incomplet : 20 / 43 guerres');
 await expect(page.locator('#cc-war-official-kpis')).toContainText('79,1 % · depuis la création');
 await page.locator('#cc-war-period').selectOption('7');const within=truncated.filter(w=>Date.parse(data.updatedAt)-src.parseWarDate(w.endTime)<=7*86400000);
 await expect(metrics('#cc-war-official-kpis')).toHaveText(values([within.length,within.filter(w=>w.result==='win').length,within.filter(w=>w.result==='lose').length,within.filter(w=>w.result==='tie').length,within.reduce((n,w)=>n+w.clan.attacks,0),within.reduce((n,w)=>n+w.clan.stars,0)]));
 expect(reader).toContain(200);expect(errors).toEqual([]);
});

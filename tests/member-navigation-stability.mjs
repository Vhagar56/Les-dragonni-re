import assert from 'node:assert/strict';
import fs from 'node:fs';
import {chromium,webkit} from 'playwright';
const origin='http://127.0.0.1:8000';
const source=fs.readFileSync('chat.html','utf8');
const before=fs.readFileSync(process.env.BASELINE,'utf8');
const sdk=`
const pause=x=>new Promise(r=>setTimeout(()=>r(x),120));
export function createClient(){
 const user={id:'fictitious-member',email_confirmed_at:'confirmed'};
 let active=window.__member;const listeners=[];
 const q={select(){return q},eq(){return q},order(){return q},limit(){return q},maybeSingle(){return pause({data:null,error:null})},then(resolve){return pause({data:[],error:null}).then(resolve)}};
 window.__revoke=()=>{active=false;listeners.forEach(fn=>fn('SIGNED_OUT',null))};
 return {auth:{
 getUser:()=>pause(window.__fail?{data:null,error:{name:'AuthRetryableFetchError'}}:{data:{user:active?user:null},error:null}),
 onAuthStateChange:cb=>{listeners.push(cb);return {data:{subscription:{unsubscribe(){}}}}},
 signOut:async()=>{active=false;listeners.forEach(fn=>fn('SIGNED_OUT',null));return {error:null}},
 getSession:async()=>({data:{session:active?{user,access_token:'fictitious'}:null},error:null})
 },rpc:n=>pause({data:n==='is_chat_member'&&active,error:null}),from:()=>q}
}
`;
const tests=[];
const browserName=process.env.BROWSER||'chromium';
const browser=await ({chromium,webkit})[browserName].launch({headless:true});
try{
 for(const [width,height] of [[1440,960],[390,844]]){
  for(const [variant,html] of [['baseline',before],['candidate',source]]){
   for(const [kind,member,fail] of [['member',false,false],['signup',false,false],['member',true,false],['signup',true,false],['signup',false,true],['member',false,true]]){
    const context=await browser.newContext({viewport:{width,height},reducedMotion:'no-preference'});
    await context.route('**/*',async r=>{
     const u=new URL(r.request().url());
     if(u.hostname==='cdn.jsdelivr.net'&&u.pathname.includes('supabase-js'))return r.fulfill({contentType:'text/javascript',body:sdk});
     if(u.origin!==origin)return r.abort();
     if(u.pathname==='/chat.html')return r.fulfill({contentType:'text/html',body:html});
     if(u.pathname==='/chat-config.json')return r.fulfill({json:{url:'https://example.invalid',publishableKey:'fixture',widgetSnapshot:true}});
     return r.continue();
    });
    const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(String(e.message)));
    await page.addInitScript(({member,fail})=>{
     window.__member=member;window.__fail=fail&&!sessionStorage.getItem('member-retry-ready');if(member)localStorage.setItem('sb-fictitious-auth-token','test-hint-no-credentials');
     window.__frames=[];window.__shifts=[];
     try{new PerformanceObserver(list=>{for(const e of list.getEntries())if(!e.hadRecentInput)window.__shifts.push({t:Math.round(e.startTime),value:e.value})}).observe({type:'layout-shift',buffered:true})}catch{}
     const b=s=>{const el=document.querySelector(s);if(!el||!el.getClientRects().length)return null;const r=el.getBoundingClientRect();return [Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)]};
     function frame(){if(document.body&&location.pathname==='/chat.html'&&document.querySelector('#signupPanel')){
      const row={class:document.documentElement.className,y:Math.round(scrollY),title:b('.chat-banner'),registration:b('.registration-header'),login:b('#login'),room:b('#room'),signup:b('#signupForm'),profile:b('#profile'),admin:b('#admin'),gallery:b('#galleryAdmin'),status:document.querySelector('#status')?.textContent,inert:document.querySelector('#login')?.inert===true};
      if(JSON.stringify(window.__frames.at(-1)?.row)!==JSON.stringify(row))window.__frames.push({t:Math.round(performance.now()),row});
     }requestAnimationFrame(frame)}requestAnimationFrame(frame);
    },{member,fail});
    await page.goto(origin+'/',{waitUntil:'domcontentloaded'});
    if(await page.locator('#navToggle').isVisible())await page.locator('#navToggle').click();
    const href=kind==='signup'?'./chat.html#inscription':'./chat.html';
    await page.locator('#siteNav a[href="'+href+'"]').click({timeout:15000});
    await page.waitForURL(origin+'/chat.html'+(kind==='signup'?'#inscription':''));
    // Include all actual frames, including a deliberately slow fresh authorization check.
    await page.waitForTimeout(1700);
    const measurement=await page.evaluate(()=>({frames:__frames,shifts:__shifts,scrollY:Math.round(scrollY),scrollWidth:document.documentElement.scrollWidth,innerWidth}));
    const frames=measurement.frames.map(x=>x.row);
    tests.push({browserName,width,variant,kind,member,fail,frames:measurement.frames,shifts:measurement.shifts});
    if(variant==='candidate'){
     assert.equal(errors.length,0,errors.join(';'));
     assert(frames.length>1,'Expected pending and ready state');
     assert(measurement.scrollWidth<=measurement.innerWidth+1,'No horizontal overflow');
     assert.equal(measurement.scrollY,0,'No automatic scroll');assert(frames.every(f=>f.y===0),'No scroll at any recorded frame');
     assert(frames.every(f=>!f.admin&&!f.gallery),'No privileged UI for ordinary member or guest');
     if(member){
      assert(frames.every(f=>!f.registration&&!f.login),'No registration/login flash with existing session hint');
      assert(await page.locator('#room').isVisible(),'Existing verified account shown');
      assert.equal(await page.locator('#send').isVisible(),false,'No standalone composer');
      const banners=frames.filter(f=>f.title).map(f=>JSON.stringify(f.title));assert.equal(new Set(banners).size,1,'Member header geometry stable');
      assert(frames.filter(f=>f.room).every(f=>!!f.profile),'No partially built room');
      const hiddenAtRevoke=await page.evaluate(()=>{window.__revoke();return document.getElementById('room').hidden});assert(hiddenAtRevoke,'Revoked room hidden synchronously, before network');await page.waitForTimeout(500);
      assert.equal(await page.locator('#room').isVisible(),false,'Revoked account hidden');
     }else if(fail){
      assert(await page.locator('#account-retry').isVisible(),'Explicit error/retry');
      assert.equal(await page.locator('#room').isVisible(),false);
      await page.evaluate(()=>sessionStorage.setItem('member-retry-ready','1'));
      const retryURL=page.url();
      await Promise.all([page.waitForNavigation({waitUntil:'domcontentloaded'}),page.locator('#account-retry').click()]);
      assert.equal(page.url(),retryURL,'Retry must retain route/hash');
      await page.waitForFunction(()=>!document.getElementById('login').hidden&&!document.getElementById('login').inert,{timeout:10000});
      assert.equal(await page.locator('#account-retry').isVisible(),false,'Retry error cleared');
      assert.equal(await page.locator('#room').isVisible(),false,'Retry guest did not disclose account');
     }else{
      const selector=kind==='signup'?'registration':'title';
      const visible=frames.filter(f=>f[selector]);assert(visible.length>1,'Route shell visible');
      assert.equal(new Set(visible.map(f=>JSON.stringify(f[selector]))).size,1,'Header geometry stable');
      if(kind==='signup')assert(frames.every(f=>!f.title),'No wrong member header flash');
      const formPositions=visible.filter(f=>f.login).map(f=>JSON.stringify(f.login));assert(formPositions.length>=2,'Public panel visible during authentication and after');
      assert.equal(new Set(formPositions).size,1,'Public login panel geometry stable');
      assert.equal(await page.locator('#room').isVisible(),false);
      assert.equal(await page.locator('#login').evaluate(e=>e.inert),false,'Ready form keyboard accessible');
      await page.locator(kind==='signup'?'#signupNickname':'#email').focus();assert.equal(await page.evaluate(()=>document.activeElement.id),kind==='signup'?'signupNickname':'email');
      await page.reload({waitUntil:'domcontentloaded'});await page.waitForTimeout(700);
      assert.equal(await page.evaluate(()=>scrollY),0,'Reload stays at top');
     }
    }
    await page.screenshot({path:`artifacts/${browserName}-${width}-${variant}-${kind}-${member?'member':fail?'error':'guest'}.png`,fullPage:true});
    await context.close();
   }
  }
 }
 console.log('PASS',browserName,tests.length,'baseline and candidate cases');
} finally {fs.mkdirSync('artifacts',{recursive:true});fs.writeFileSync('artifacts/trace-'+browserName+'.json',JSON.stringify(tests,null,2));await browser.close()}

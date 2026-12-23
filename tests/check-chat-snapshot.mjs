import { chromium, firefox, webkit } from 'playwright';
import fs from 'node:fs';
const engine=process.env.BROWSER||'chromium',browser=await ({chromium,firefox,webkit})[engine].launch({headless:true});
const base='http://127.0.0.1:4173',results=[];
const sdk=`const d=x=>new Promise(r=>setTimeout(()=>r(x),120));const rows=Array.from({length:30},(_,i)=>({id:i+1,author_id:i%2?'member':'other',body:'Message de recette '+i+' '+('texte '.repeat(i%4)),created_at:'2026-12-23T12:00:00Z'})).reverse();
export function createClient(){window.__calls=[];window.__callTiming=[];const log=n=>{window.__calls.push(n);window.__callTiming.push({n,ms:performance.now()})};return{realtime:{setAuth:async token=>{if(token!=='fixture-user-token')throw Error('bad test token');window.__realtimeAuth=(window.__realtimeAuth||0)+1}},auth:{getSession:()=>{const result={data:{session:window.__mode==='visitor'?null:{user:{id:'member'},access_token:'fixture-user-token'}},error:null};if(window.__pauseRealtimeSession)return new Promise(resolve=>{window.__releaseRealtimeSession=()=>{window.__pauseRealtimeSession=false;window.__releaseRealtimeSession=null;resolve(result)}});return d(result)},getUser:()=>{log('auth');return d({data:{user:window.__mode==='visitor'?null:{id:'member',email_confirmed_at:'confirmed'}},error:null})},onAuthStateChange:fn=>{window.__authEvent=fn;if(window.__mode!=='visitor'){setTimeout(()=>fn('SIGNED_IN',{user:{id:'member'}}),10);setTimeout(()=>fn('SIGNED_IN',{user:{id:'member'}}),35)}return{}}},rpc:n=>{log(n);if(n==='chat_widget_snapshot'){const denied=window.__mode==='blocked'||window.__mode==='banned'||window.__mode==='error'||window.__mode==='invalid';return d({data:{userId:window.__mode==='invalid'?'wrong-user':'member',member:window.__mode!=='blocked',banned:window.__mode==='banned',messages:denied?[]:[...rows].map(x=>({...x,nickname:'Membre fictif',verifiedNickname:null}))},error:window.__mode==='error'?{message:'isolated test'}:null})}return d({data:false,error:null})},channel:()=>({on:()=>({subscribe:()=>{window.__realtimeJoins=(window.__realtimeJoins||0)+1;return{}}})}),removeChannel:async()=>{},from:t=>({select:()=>{log(t);return t==='chat_messages'?{order:()=>({limit:()=>d({data:[...rows],error:null})})}:d({data:[],error:null})}})}}`;
const ensure=(value,message)=>{if(!value)throw Error(message)};
try{
 for(const [width,height] of [[390,844],[1440,900]]){
  for(const mode of ['member','visitor','blocked','banned','error','invalid']){
   for(let attempt=0;attempt<(engine==='webkit'&&width===390&&mode==='member'?3:1);attempt++){
   const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1});
   await page.addInitScript(mode=>{window.__mode=mode},mode);
   await page.route('**/*',route=>{
    const url=route.request().url();
    if(url.includes('@supabase/supabase-js@')&&url.endsWith('/+esm'))return route.fulfill({status:200,contentType:'application/javascript',body:sdk});
    if(url.endsWith('/chat-config.json'))return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({url:'https://chat-test.invalid',publishableKey:'test-only',widgetSnapshot:true})});
    return url.startsWith(base)?route.continue():route.abort();
   });
   await page.goto(base,{waitUntil:'domcontentloaded'});
   const trials=mode==='member'?['initiale','réouverture','actualisation']:['initiale'];
   for(const trial of trials){
    if(trial==='actualisation')await page.reload({waitUntil:'domcontentloaded'});
    await page.locator('#dragon-chat-toggle').waitFor();
    await page.evaluate(()=>{
     window.__frames=[];
     let start=performance.now(),readyCount=0;window.__clickAt=null;document.addEventListener('click',e=>{if(e.target.closest('#dragon-chat-toggle'))window.__clickAt=performance.now()-start},{capture:true,once:true});
     function tick(){
      const panel=document.querySelector('#dragon-chat-panel'),frame=document.querySelector('#dragon-chat-frame'),loading=document.querySelector('#dragon-chat-loading');
      const doc=frame?.contentDocument,feed=doc?.querySelector('#messages'),send=doc?.querySelector('#send');
      const r=panel.getBoundingClientRect(),ready=frame.classList.contains('chat-ready');
      if(!panel.hidden){window.__frames.push({t:performance.now()-start,ready,loadingVisible:!!loading&&loading.textContent.length>0&&loading.getBoundingClientRect().width>2&&loading.getBoundingClientRect().height>2&&getComputedStyle(loading).visibility!=='hidden',busy:panel.getAttribute('aria-busy'),panel:[r.x,r.y,r.width,r.height],scroll:feed?.scrollTop,height:feed?.scrollHeight,client:feed?.clientHeight,send:send?.getBoundingClientRect().y});if(ready)readyCount++;}
      if(readyCount<30&&performance.now()-start<10000)requestAnimationFrame(tick);
     }
     requestAnimationFrame(tick);
    });
    const start=Date.now();await page.locator('#dragon-chat-toggle').click();
    await page.waitForFunction(()=>document.querySelector('#dragon-chat-frame').classList.contains('chat-ready'),{timeout:10000});
    const readyMs=Date.now()-start;
    await page.waitForFunction(()=>window.__frames.filter(s=>s.ready).length>=20,{timeout:10000});
    const frame=page.frameLocator('#dragon-chat-frame'),calls=await frame.locator('body').evaluate(()=>window.__calls),samples=await page.evaluate(()=>window.__frames),n=await frame.locator('#messages article').count();
    const rendered=samples.filter(s=>s.ready),r0=rendered[0];
    const maxDelta=(key)=>Math.max(0,...rendered.filter(x=>typeof x[key]==='number'&&typeof r0[key]==='number').map(x=>Math.abs(x[key]-r0[key])));
    const panelDelta=Math.max(0,...rendered.flatMap(x=>x.panel.map((v,i)=>Math.abs(v-r0.panel[i]))));
    ensure(!samples.some(s=>s.loadingVisible),'Visible loading text appeared');ensure(rendered.some(s=>s.busy==='false'),'Accessible busy state did not end');
    ensure(panelDelta<=1,'Panel geometry changed: '+panelDelta);
    if(mode==='member'){
      ensure(n===30,'Missing messages: '+n);ensure(calls.join(',')==='auth,chat_widget_snapshot','Expected only auth and secured snapshot: '+calls.join(','));ensure(await frame.locator('#send').isVisible(),'Composer invisible');ensure(maxDelta('scroll')<=1,'Visible scroll jump: '+maxDelta('scroll'));ensure(maxDelta('send')<=1,'Composer jumped');ensure(Math.abs(r0.height-r0.client-r0.scroll)<=2,'First displayed frame not at bottom');
    }else{
      ensure(n===0&&!calls.includes('chat_messages'),'Private messages requested before authorization');ensure(calls.join(',')===(mode==='visitor'?'auth':'auth,chat_widget_snapshot'),'Unexpected auth requests for denied case: '+calls.join(','));
      ensure(!(await frame.locator('#send').isVisible()),'Composer shown to unauthorized account');
    }
    const clickAt=await page.evaluate(()=>window.__clickAt);const child=await frame.locator('body').evaluate(()=>({callTiming:window.__callTiming,nav:performance.getEntriesByType('navigation').map(x=>({domInteractive:x.domInteractive,domContentLoadedEventEnd:x.domContentLoadedEventEnd,loadEventEnd:x.loadEventEnd,transferSize:x.transferSize}))}));
    const result={engine,width,mode,attempt:attempt+1,trial,readyMs,clickAt,readyAfterClickMs:Math.round(r0.t-clickAt),child,calls,n,panelDelta,scrollDelta:maxDelta('scroll'),composerDelta:maxDelta('send')};
    results.push(result);console.log(JSON.stringify(result));
    if(mode==='member'&&width===1440&&trial==='initiale'){
      // Wait until initial authenticated socket creation completed, then sign out.
      await page.waitForFunction(()=>document.querySelector('#dragon-chat-frame').contentWindow.__realtimeJoins===1);
      await frame.locator('body').evaluate(()=>{window.__mode='visitor';window.__authEvent('SIGNED_OUT',null)});
      await page.waitForFunction(()=>{const d=document.querySelector('#dragon-chat-frame').contentDocument;return d.querySelector('#login').hidden===false&&d.querySelector('#messages').children.length===0});
      ensure(!(await frame.locator('#send').isVisible()),'Sign-out leaked composer');
      await frame.locator('body').evaluate(()=>{window.__mode='member';window.__authEvent('SIGNED_IN',{user:{id:'member'}})});
      await page.waitForFunction(()=>document.querySelector('#dragon-chat-frame').contentDocument.querySelector('#messages').children.length===30);
      const eventCalls=await frame.locator('body').evaluate(()=>window.__calls);
      ensure(eventCalls.join(',')==='auth,chat_widget_snapshot,auth,auth,chat_widget_snapshot','Sign-out/re-sign-in skipped auth or duplicated calls: '+eventCalls.join(','));
      ensure(await frame.locator('#send').isVisible(),'Composer did not recover after sign-in');
      await page.waitForFunction(()=>document.querySelector('#dragon-chat-frame').contentWindow.__realtimeJoins===2);
      const authenticatedJoins=await frame.locator('body').evaluate(()=>({auth:window.__realtimeAuth,joins:window.__realtimeJoins}));
      ensure(authenticatedJoins.auth===2&&authenticatedJoins.joins===2,'Socket was not authenticated before each allowed join');
      // Deliberately sign in then revoke before delayed local session completes.
      await frame.locator('body').evaluate(()=>{window.__mode='visitor';window.__authEvent('SIGNED_OUT',null)});
      await page.waitForFunction(()=>document.querySelector('#dragon-chat-frame').contentDocument.querySelector('#login').hidden===false);
      await frame.locator('body').evaluate(()=>{window.__pauseRealtimeSession=true;window.__mode='member';window.__authEvent('SIGNED_IN',{user:{id:'member'}})});
      await page.waitForFunction(()=>{const f=document.querySelector('#dragon-chat-frame');return f.contentDocument.querySelector('#messages').children.length===30&&typeof f.contentWindow.__releaseRealtimeSession==='function'});
      const stillPending=await frame.locator('body').evaluate(()=>({auth:window.__realtimeAuth,joins:window.__realtimeJoins,pending:typeof window.__releaseRealtimeSession==='function'}));
      ensure(stillPending.pending&&stillPending.auth===2&&stillPending.joins===2,'Fixture did not actually suspend the pending session before sign-out');
      await frame.locator('body').evaluate(()=>{window.__mode='visitor';window.__authEvent('SIGNED_OUT',null)});
      await page.waitForFunction(()=>{const d=document.querySelector('#dragon-chat-frame').contentDocument;return d.querySelector('#login').hidden===false&&d.querySelector('#messages').children.length===0});
      await frame.locator('body').evaluate(()=>window.__releaseRealtimeSession());
      await page.waitForTimeout(300);
      const afterRace=await frame.locator('body').evaluate(()=>({auth:window.__realtimeAuth,joins:window.__realtimeJoins}));
      ensure(afterRace.auth===2&&afterRace.joins===2,'Pending realtime join survived sign-out');
      ensure(!(await frame.locator('#send').isVisible()),'Sign-out race leaked composer');
      console.log('Auth events: duplicate SIGNED_IN coalesced, SIGNED_OUT cleared conversation, re-sign-in verified');
    }
    await page.locator('#dragon-chat-close').click();ensure(await page.locator('#dragon-chat-panel').isHidden(),'Close failed');
   }
   await page.close();
   }
  }
 }

 // A static-document error must become an explicit, accessible retry, not
 // an endless blank panel. This test never executes the actual backend.
 if(engine==='chromium'){
  const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:1});
  await page.addInitScript(()=>{window.__mode='member'});
  let block=true;
  await page.route('**/*',route=>{
   const url=route.request().url();
   if(url.includes('/chat.html?widget=1')&&block)return route.abort();
   if(url.includes('@supabase/supabase-js@')&&url.endsWith('/+esm'))return route.fulfill({status:200,contentType:'application/javascript',body:sdk});
   if(url.endsWith('/chat-config.json'))return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({url:'https://chat-test.invalid',publishableKey:'test-only',widgetSnapshot:true})});
   return url.startsWith(base)?route.continue():route.abort();
  });
  await page.goto(base,{waitUntil:'domcontentloaded'});
  ensure(await page.locator('#dragon-chat-frame').getAttribute('src')===null,'Idle page created a live hidden frame');
  await page.locator('#dragon-chat-toggle').click();
  ensure(await page.locator('#dragon-chat-panel').isVisible(),'Panel hidden during opening');
  ensure(await page.locator('#dragon-chat-panel').getAttribute('aria-busy')==='true','Opening not accessible');
  await page.locator('#dragon-chat-fallback').waitFor({state:'visible',timeout:17000});
  ensure(await page.locator('#dragon-chat-panel').getAttribute('aria-busy')==='false','Error stayed busy');
  ensure(await page.locator('#dragon-chat-frame').getAttribute('src')===null,'Failed frame retained');
  ensure(!(await page.locator('#dragon-chat-frame').getAttribute('class')||'').includes('chat-ready'),'Failed frame marked ready');
  block=false;
  await page.locator('#dragon-chat-retry').click();
  await page.waitForFunction(()=>document.querySelector('#dragon-chat-frame').classList.contains('chat-ready'),{timeout:10000});
  ensure(await page.frameLocator('#dragon-chat-frame').locator('#messages article').count()===30,'Retry conversation unavailable');
  ensure(await page.locator('#dragon-chat-fallback').isHidden(),'Error did not clear');
  await page.locator('#dragon-chat-close').click();
  ensure(await page.locator('#dragon-chat-frame').getAttribute('src')===null,'Closed iframe retained authenticated document');
  console.log('Offline document timeout, accessible recovery, retry and iframe destruction PASS');
  await page.close();
 }
}finally{fs.mkdirSync('artifacts',{recursive:true});fs.writeFileSync('artifacts/chat-snapshot-'+engine+'.json',JSON.stringify(results,null,2));await browser.close();}

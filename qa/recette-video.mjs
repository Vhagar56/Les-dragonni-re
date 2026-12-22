// Evidence only: exercise the exact integrated homepage/chat against a service double.
// This file is intentionally separate from application code and from real-Supabase tests.
import { chromium, firefox, webkit } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
const engine = process.env.BROWSER || 'chromium';
const browserType = {chromium, firefox, webkit}[engine];
if (!browserType) throw new Error('Unsupported browser ' + engine);
const base = 'http://127.0.0.1:4173';
const pngOnly = process.env.EVIDENCE_MODE === 'png';
const out = `artifacts/recette-video/${engine}${pngOnly?'-png':''}`;
mkdirSync(out, {recursive:true});
const browser = await browserType.launch({headless:true});
const report = { engine, commit: process.env.GITHUB_SHA || 'local', simulated: true, captureMode: pngOnly?'independent-png':'video', videoFpsNote: 'Playwright video sampled by recorder; requestAnimationFrame geometry is independent', viewports: [] };
const guard = setTimeout(()=>{console.error('Visual evidence timed out'); process.exit(1);}, 180000);
guard.unref();
const visitorSDK = `export function createClient(){return {auth:{getUser:async()=>({data:{user:null},error:null}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})}}}`;
const memberSDK = `export function createClient(){return {auth:{getUser:async()=>({data:{user:{id:'member'}},error:null}),onAuthStateChange:()=>({})},rpc:async name=>({data:name==='is_chat_member',error:null}),channel:()=>({on:()=>({subscribe:cb=>{cb('SUBSCRIBED');return {}}})}),removeChannel:async()=>{},from:table=>({select:()=>table==='chat_messages'?{order:()=>({limit:async()=>({data:await window.readVisualMessages(),error:null})})}:Promise.resolve({data:[],error:null}),insert:async ({body})=>{await window.writeVisualMessage(body);return {error:null}}})}}`;
try {
 for (const [label,width,height] of [['mobile',390,844],['desktop',1440,900]]) {
  // PNG mode uses a fresh browser context with no recorder, for independent compositor evidence.
  const context = await browser.newContext({viewport:{width,height},deviceScaleFactor:1,locale:'fr-FR',...(pngOnly?{}:{recordVideo:{dir:out,size:{width,height}}})});
  const page = await context.newPage();
  const video = page.video();
  const start = performance.now();
  const events = [];
  const entries = [];
  const imageBursts = [];
  const requests = [];
  const rows = [{id:1,author_id:'other',body:'Bienvenue pour les essais Feu & Givre.',created_at:'2026-12-18T08:30:00Z'}];
  let member = false, writes = 0, reads = 0;
  const mark = (name, more={}) => events.push({name,ms:Math.round(performance.now()-start),...more});
  await page.exposeFunction('readVisualMessages', () => {reads++;return [...rows].reverse()});
  await page.exposeFunction('writeVisualMessage', body => {writes++;rows.push({id:rows.length+1,author_id:'member',body,created_at:'2026-12-18T09:00:00Z'})});
  // Deny every unrecognized remote request. Only public font assets can leave loopback.
  await page.route('**/*', route => {
   const url = new URL(route.request().url());
   if (url.origin === base || ['https://fonts.googleapis.com','https://fonts.gstatic.com'].includes(url.origin)) return route.continue();
   requests.push({origin:url.origin,pathname:url.pathname,blocked:true});
   return route.abort('blockedbyclient');
  });
  await page.route('**/chat-config.json', route => route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({url:base,publishableKey:'test-key'})}));
  await page.route('**/rest/v1/clan_gallery*', route => route.fulfill({status:200,contentType:'application/json',body:'[]'}));
  await page.route('**/@supabase/supabase-js@*/+esm', route => route.fulfill({status:200,contentType:'application/javascript',body:member?memberSDK:visitorSDK}));
  const toggle = page.locator('#dragon-chat-toggle');
  const panel = page.locator('#dragon-chat-panel');
  const close = page.locator('#dragon-chat-close');
  const chat = page.frameLocator('#dragon-chat-frame');
  const message = 'Test vidéo V9 — message fictif.';
  const pause = ms => page.waitForTimeout(ms); // intentional evidence dwell, not an assertion
  // Take lossless browser screenshots with NO video recorder active. Actual sampling
  // times are reported; screenshots are a second observation method, not every rAF.
  async function captureBurst(name,count=14) {
   if(!pngOnly)return;
   const box=await panel.boundingBox();
   if(!box)throw new Error('PNG capture panel not visible: '+name);
   const clip={x:Math.floor(box.x),y:Math.floor(box.y),width:Math.floor(box.width),height:Math.floor(box.height)};
   const samples=[];
   for(let i=0;i<count;i++){
    const before=await page.evaluate(()=>({now:performance.now(),ready:document.querySelector('#dragon-chat-frame').classList.contains('chat-ready'),hidden:document.querySelector('#dragon-chat-panel').hidden}));
    const file=`${label}-${name}-${String(i+1).padStart(2,'0')}.png`;
    const startMs=Math.round(performance.now()-start);
    await page.screenshot({path:`${out}/${file}`,clip,scale:'css',type:'png'});
    samples.push({file,startMs,endMs:Math.round(performance.now()-start),...before});
    await pause(16);
   }
   imageBursts.push({name,clip,samples});
  }
  async function load(reload=false) {
   mark(reload?'reload':'navigate');
   if (reload) await page.reload({waitUntil:'load'}); else await page.goto(base,{waitUntil:'load'});
   await toggle.waitFor({state:'visible',timeout:15000});
   await pause(400);
  }
  async function open(name, isMember) {
   // Record actual animation frames from the click CAPTURE phase, retaining pre-ready frames.
   await page.evaluate(() => {
    const toggle=document.querySelector('#dragon-chat-toggle');
    const panel=document.querySelector('#dragon-chat-panel');
    const iframe=document.querySelector('#dragon-chat-frame');
    window.__visualCapture=[];
    function rect(el){if(!el || !el.getClientRects().length)return null;const r=el.getBoundingClientRect();return [r.x,r.y,r.width,r.height].map(n=>Math.round(n*10)/10)}
    toggle.addEventListener('click',()=>{
      const start=performance.now();let stable=0;
      function frame(){
       if(panel.hidden)return;
       const ready=iframe.classList.contains('chat-ready');
       let inner={};
       try{const doc=iframe.contentDocument; if(doc) inner=Object.fromEntries(['main','#login','#widgetLogin','#room','#messages','#send'].map(s=>[s,rect(doc.querySelector(s))]));}catch{}
       window.__visualCapture.push({ms:performance.now()-start,ready,panel:rect(panel),iframe:rect(iframe),inner});
       if(ready)stable++;
       if(stable<45 && performance.now()-start<20000)requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    },{capture:true,once:true});
   });
   mark(name+' click');
   await toggle.click();
   await panel.waitFor({state:'visible',timeout:15000});
   await captureBurst(name);
   await (isMember?chat.locator('#messages').getByText(rows[0].body,{exact:true}):chat.locator('#widgetLogin')).waitFor({state:'visible',timeout:15000});
   await page.waitForFunction(()=>window.__visualCapture.filter(x=>x.ready).length>=30,null,{timeout:20000});
   // Preserve the actual visual record and inspect geometry without changing app code.
   const frames=await page.evaluate(()=>window.__visualCapture);
   const ready=frames.filter(x=>x.ready);
   const maxDelta=(samples,key)=>samples.length?Math.max(...samples.map(s=>Math.max(...s[key].map((x,i)=>Math.abs(x-samples[0][key][i]))))):null;
   const geometry={panelAllFrames:maxDelta(frames,'panel'),panelReady:maxDelta(ready,'panel'),iframeReady:maxDelta(ready,'iframe')};
   if(Object.values(geometry).some(d=>d===null||d>1))throw new Error(name+' moved: '+JSON.stringify(geometry));
   // A changing internal rect after the ready handshake is a regression too.
   const internalMovement={};
   for(const k of Object.keys(ready[0].inner)){
    const cells=ready.map(x=>x.inner[k]).filter(x=>x!==null&&x!==undefined);
    if(cells.length)internalMovement[k]=Math.max(...cells.map(v=>Math.max(...v.map((x,i)=>Math.abs(x-cells[0][i])))));
   }
   if(Object.values(internalMovement).some(d=>d>1))throw new Error(name+' inner movement '+JSON.stringify(internalMovement));
   mark(name+' ready',{samples:frames.length,firstReadyMs:ready[0].ms});
   entries.push({name,geometry,internalMovement,frames});
   await page.screenshot({path:`${out}/${label}-${name}.png`});
   await pause(400);
  }
  async function shut(name){mark(name);await close.click();await panel.waitFor({state:'hidden',timeout:10000});await pause(400);}
  try{
   await load();await open('visitor-cold',false);await shut('visitor-close');await open('visitor-reopen',false);await shut('visitor-close-2');
   member=true;await load(true);await open('member-cold-after-reload',true);
   // Use real focus and sequential keystrokes in the actual launcher iframe.
   // Firefox video on the first run showed an empty composer after fill(), and
   // the service fixture saw zero writes. Separate input failure from submit.
   const composer=chat.locator('#body');
   const sendButton=chat.locator('#send button');
   await chat.locator('#send').evaluate(form=>{
    const doc=form.ownerDocument;
    doc.defaultView.__visualComposerEvents=[];
    for(const type of ['focusin','input','change','click','submit'])form.addEventListener(type,e=>{
     doc.defaultView.__visualComposerEvents.push({type,target:e.target.id||e.target.tagName,value:doc.querySelector('#body')?.value,disabled:form.querySelector('button').disabled});
    },true);
   });
   mark('compose');await composer.click();
   if(pngOnly)await Promise.all([composer.pressSequentially(message,{delay:18}),captureBurst('member-compose',18)]);
   else await composer.pressSequentially(message,{delay:18});
   const entered=await composer.inputValue();
   mark('composed',{entered,sendEnabled:await sendButton.isEnabled()});
   await page.screenshot({path:`${out}/${label}-before-send.png`});
   if(entered!==message)throw new Error('Actual keyboard input did not reach composer: '+JSON.stringify(entered));
   if(!await sendButton.isEnabled())throw new Error('Send remained disabled with composed text');
   await pause(250);mark('send');await sendButton.click();
   mark('submit-click-result',{events:await chat.locator('#send').evaluate(form=>form.ownerDocument.defaultView.__visualComposerEvents||[])});
   await chat.getByText(message,{exact:true}).waitFor({state:'visible',timeout:15000});
   if(await chat.getByText(message,{exact:true}).count()!==1 || writes!==1)throw new Error('Message duplication or missing service write');
   await captureBurst('member-after-send',10);
   await pause(400);await shut('member-close');await open('member-reopen',true);
   if(await chat.getByText(message,{exact:true}).count()!==1)throw new Error('Message lost or duplicated when reopening');
   await load(true);await open('member-reload',true);
   if(await chat.getByText(message,{exact:true}).count()!==1 || writes!==1 || reads<3)throw new Error('Message persistence/readback failure');
   await shut('finished');mark('end');
   report.viewports.push({label,width,height,events,entries,imageBursts,reads,writes,blockedExternalRequests:requests});
  } finally {
   await context.close();
   if(video) await video.saveAs(`${out}/${label}.webm`);
   // Including partial evidence on failure is important for diagnosing a concrete defect.
   writeFileSync(`${out}/${label}-partial.json`,JSON.stringify({label,events,entries,imageBursts,reads,writes,blockedExternalRequests:requests},null,2));
  }
 }
} finally {
 clearTimeout(guard);
 await browser.close();
 writeFileSync(`${out}/report.json`,JSON.stringify(report,null,2));
}

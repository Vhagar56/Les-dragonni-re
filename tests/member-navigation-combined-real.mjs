// Independent from the mocked smoke suite. Only a disposable CLI stack is allowed.
// Rebuild the tracked message schema, not the remote project: the tracked
// clan_auto_membership migration assumes a pre-existing chat_access_requests
// table. Registration, external clan verification, gallery, hosted settings
// and real-device Safari are intentionally NOT certified by this test.
import { chromium, webkit, expect } from 'playwright/test';
import http from 'node:http';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID, randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile, cp } from 'node:fs/promises';
import { once } from 'node:events';
import path from 'node:path';

const origin = 'http://127.0.0.1:4173';
// Limit script-initiated network connections at the browser level, including
// native WebSockets. The static server supplies this header for every document.
const csp = "connect-src 'self' http://127.0.0.1:54321 ws://127.0.0.1:54321";
const localServer = `import functools, sys
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
import json, pathlib
from urllib.parse import urlsplit
class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        if urlsplit(self.path).path == "/api/clan-live/full":
            # Use the exact public fixture snapshots, never read production here.
            # Add one synthetic award only in the in-memory edge response so the
            # browser proves it used the new reader, not the static fallback.
            folder=pathlib.Path(sys.argv[1])/"data"
            members=json.loads((folder/"members.json").read_text())
            members["monthlyHonors"]={"2026-12":{"month":"2026-12","status":"awarded","finalizedAt":"2026-12-01T00:00:00Z","rows":[{"rank":1,"tag":"#FAKE","name":"Membre V6 fictif"}]}}
            result={"updated_at":members["updatedAt"],"payload":{"members":members,"wars":json.loads((folder/"wars.json").read_text()),"progress":json.loads((folder/"progress.json").read_text())}}
            body=json.dumps(result).encode()
            self.send_response(200);self.send_header("Content-Type","application/json");self.send_header("Content-Length",str(len(body)));self.end_headers();self.wfile.write(body);return
        if urlsplit(self.path).path == "/api/clan-live/war":
            self.send_error(503);return
        super().do_GET()
    def end_headers(self):
        self.send_header("Content-Security-Policy", sys.argv[2])
        super().end_headers()
ThreadingHTTPServer(("127.0.0.1", 4173), functools.partial(Handler, directory=sys.argv[1])).serve_forever()
`;
const statusFile = process.env.LOCAL_SUPABASE_STATUS;
const siteDir = process.env.TEST_SITE_DIR;
assert(statusFile && siteDir && path.isAbsolute(siteDir), 'Isolated status and site paths required');
const config = JSON.parse(await readFile(statusFile, 'utf8'));
const api = new URL(config.API_URL);
const database = new URL(config.DB_URL);
assert.equal(api.origin, 'http://127.0.0.1:54321', 'Refusing any non-local API');
assert.equal(api.href, api.origin + '/', 'Unexpected API path');
assert.equal(database.protocol, 'postgresql:');
assert.equal(database.hostname, '127.0.0.1', 'Refusing any non-local DB');
assert.equal(database.port, '54322');
assert.equal(database.pathname, '/postgres');
assert(config.ANON_KEY && config.SERVICE_ROLE_KEY, 'Local CLI keys unavailable');
const report={commit:process.env.TEST_COMMIT,scope:'local disposable Supabase, actual member login and navigation',checks:[],frames:[]};
const out='artifacts/member-real-navigation';
await mkdir(out, { recursive: true });

function psql(...args) {
  execFileSync('psql', [database.href, '-X', '-v', 'ON_ERROR_STOP=1', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
}
// Use a fully-drained explicit HTTP request; Node 22's bundled Undici parser
// crashed before browser startup. Browser still loads the real pinned SDK.
function localHttp(url,method='GET',headers={},body){
 const u=new URL(url);assert(['http://127.0.0.1:4173','http://127.0.0.1:54321'].includes(u.origin),'Refusing non-loopback HTTP');
 return new Promise((resolve,reject)=>{
  const req=http.request(u,{method,headers,agent:false},res=>{
   const chunks=[];res.on('data',c=>chunks.push(c));res.on('error',reject);res.on('end',()=>resolve({status:res.statusCode,raw:Buffer.concat(chunks).toString('utf8')}));
  });req.on('error',reject);req.setTimeout(15000,()=>req.destroy(new Error('Local HTTP timed out')));if(body!==undefined)req.write(body);req.end();
 });
}
async function request(endpoint,key,{token=key,method='GET',body}={}){
 const url=new URL(endpoint,api);assert.equal(url.origin,api.origin,'Unexpected API origin');
 const payload=body===undefined?undefined:JSON.stringify(body);
 const response=await localHttp(url,method,{apikey:key,Authorization:'Bearer '+token,'Content-Type':'application/json',...(payload===undefined?{}:{'Content-Length':Buffer.byteLength(payload)})},payload);
 assert(response.status<300||response.status>=400,'Unexpected local HTTP redirect');
 let data;try{data=JSON.parse(response.raw)}catch{data=response.raw}
 return {ok:response.status>=200&&response.status<300,status:response.status,data};
}
async function account(nickname) {
  const email = 'v9-' + randomUUID() + '@example.com';
  const password = randomBytes(24).toString('hex');
  const created = await request('/auth/v1/admin/users', config.SERVICE_ROLE_KEY, {
    method: 'POST', body: { email, password, email_confirm: true }
  });
  assert(created.ok && /^[a-f0-9-]{36}$/i.test(created.data.id), 'Local account creation failed: HTTP ' + created.status);
  const signedIn = await request('/auth/v1/token?grant_type=password', config.ANON_KEY, {
    method: 'POST', body: { email, password }
  });
  assert(signedIn.ok && signedIn.data.access_token, 'Local password authentication failed: HTTP ' + signedIn.status);
  return { id: created.data.id, email, password, nickname, token: signedIn.data.access_token };
}

const browsers=[],contexts=[];
let server;
try{
 for(const sql of ['chat-schema.sql','verified-identities.sql','moderator-registry.sql','moderator-actions.sql','chat-widget-snapshot-diagnostic.sql'])psql('-f','backend/'+sql);
 // The member honor read needs this pre-existing table, reconstructed only as a
 // fixture with self-only RLS. No production table/schema is read or changed.
 psql('-c', "create table public.chat_access_requests(user_id uuid primary key references auth.users(id),player_tag text,status text,verified_at timestamptz); alter table public.chat_access_requests enable row level security; grant select on public.chat_access_requests to authenticated; create policy fixture_own on public.chat_access_requests for select to authenticated using(user_id=auth.uid());");
 const member=await account('Membre V6 fictif');
 const outsider=await account('Non membre V6 fictif');
 psql('-c',"insert into public.chat_members(user_id) values ('"+member.id+"'); insert into public.chat_profiles(user_id,nickname) values ('"+member.id+"','Membre V6 fictif'); insert into public.chat_access_requests(user_id,player_tag,status,verified_at) values ('"+member.id+"','FAKE','accepted',now()); insert into public.chat_messages(author_id,body) values ('"+member.id+"','Message local fictif');");
 const denied=await request('/rest/v1/chat_messages?select=id',config.ANON_KEY,{token:outsider.token});assert(denied.ok&&denied.data.length===0,'Local RLS disclosed messages to non-member');
 const own=await request('/rest/v1/chat_access_requests?select=user_id',config.ANON_KEY,{token:member.token});assert(own.ok&&own.data.length===1&&own.data[0].user_id===member.id,'Local self fixture rights failed');
 const notOwn=await request('/rest/v1/chat_access_requests?select=user_id',config.ANON_KEY,{token:outsider.token});assert(notOwn.ok&&notOwn.data.length===0,'Private fixture RLS exposed other identity');
 await mkdir(siteDir,{recursive:false});for(const name of ['index.html','chat.html','assets','data'])await cp(name,path.join(siteDir,name),{recursive:true});
 // Never copy the production config. This is the actual SDK, local API and anon key only.
 await writeFile(path.join(siteDir,'chat-config.json'),JSON.stringify({url:api.origin,publishableKey:config.ANON_KEY,widgetSnapshot:true}));
 server=spawn('python3',['-c',localServer,siteDir,csp],{stdio:'ignore'});
 for(let i=0;i<50;i++){try{if((await localHttp(origin)).status===200)break}catch{}assert(i<49&&server.exitCode===null,'Local site server failed');await new Promise(r=>setTimeout(r,200))}
 for(const [engineName,engine] of [['chromium',chromium],['webkit',webkit]]){
  const browser=await engine.launch({headless:true});browsers.push(browser);
  for(const viewport of [{width:1440,height:960},{width:390,height:844}]){
   const context=await browser.newContext({viewport,serviceWorkers:'block'});contexts.push(context);let edgeOffline=false;
   await context.route('**/*',route=>{const u=new URL(route.request().url());if(edgeOffline&&u.origin===origin&&u.pathname==='/api/clan-live/full')return route.fulfill({status:503,body:'local edge outage'});const allowed=u.origin===origin||u.origin===api.origin||(u.origin==='https://cdn.jsdelivr.net'&&u.pathname.startsWith('/npm/')&&route.request().method()==='GET');return allowed?route.continue():route.abort('blockedbyclient')});
   await context.addInitScript(()=>{
    window.__navigationFrames=[];window.__layoutShifts=[];
    try{new PerformanceObserver(list=>{for(const e of list.getEntries())if(!e.hadRecentInput)window.__layoutShifts.push(e.value)}).observe({type:'layout-shift',buffered:true})}catch{}
    const b=s=>{const e=document.querySelector(s);if(!e||!e.getClientRects().length||getComputedStyle(e).visibility==='hidden')return null;const r=e.getBoundingClientRect();return [Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)]};
    const tick=()=>{if(document.body&&location.pathname==='/chat.html'&&document.querySelector('#signupPanel')){
      const row={class:document.documentElement.className,y:Math.round(scrollY),title:b('.chat-banner'),registration:b('.registration-header'),login:b('#login'),room:b('#room'),profile:b('#profile'),admin:b('#admin'),gallery:b('#galleryAdmin'),pending:b('#account-pending-panel'),status:document.querySelector('#status')?.textContent};
      if(JSON.stringify(window.__navigationFrames.at(-1)?.row)!==JSON.stringify(row))window.__navigationFrames.push({t:Math.round(performance.now()),row});
    }requestAnimationFrame(tick)};requestAnimationFrame(tick);
   });
   const page=await context.newPage();let reads=0,snapshotReads=0,sockets=0;const actualAuth=[];const authEvents=[];const readerResponses=[];
   page.on('request',req=>{const u=new URL(req.url());if(u.origin!==api.origin)return;if(u.pathname==='/rest/v1/chat_messages')reads++;if(u.pathname==='/rest/v1/rpc/chat_widget_snapshot')snapshotReads++;if(u.pathname==='/auth/v1/token'&&req.method()==='POST')authEvents.push('password-grant')});
   page.on('websocket',()=>sockets++);
   page.on('response',resp=>{const u=new URL(resp.url());if(u.origin===origin&&(u.pathname==='/api/clan-live/full'||u.pathname==='/data/members.json'))readerResponses.push({path:u.pathname,status:resp.status()});if(u.origin!==api.origin||u.pathname!=='/auth/v1/user'||resp.request().method()!=='GET')return;actualAuth.push({status:resp.status(),at:Date.now()})});
   const verifyPolicy=response=>{assert(response&&(response.ok()||response.status()===304),'Local navigation failed');assert.equal(response.headers()['content-security-policy'],csp,'Missing isolated CSP')};
   verifyPolicy(await page.goto(origin+'/chat.html',{waitUntil:'domcontentloaded'}));
   await page.locator('#loginForm').waitFor({state:'visible',timeout:30000});
   await page.waitForFunction(()=>!document.getElementById('login').inert,{timeout:30000});
   await page.locator('#email').fill(member.email);await page.locator('#password').fill(member.password);await page.locator('#loginForm button:not([type])').first().click();
   await expect(page.locator('#identity')).toHaveText('Membre autorisé.',{timeout:30000});await expect(page.locator('#room')).toBeVisible();await expect(page.locator('#nickname')).toHaveValue('Membre V6 fictif');
   assert(authEvents.includes('password-grant'),'Actual password login absent');
   const label=engineName+' '+viewport.width;
   for(const kind of ['member','inscription']){
    await page.locator('.chat-banner a').click();await page.waitForURL(origin+'/');
    if(kind==='inscription'){
     if(await page.locator('#navToggle').isVisible())await page.locator('#navToggle').click();
     await page.locator('#siteNav a[href="#reglement"]').click();await page.waitForURL(origin+'/#reglement');
    }
    if(await page.locator('#navToggle').isVisible())await page.locator('#navToggle').click();
    const relative=kind==='member'?'./chat.html':'./chat.html#inscription';
    const target=origin+'/chat.html'+(kind==='member'?'':'#inscription');
    for(const trial of ['menu','reload']){
     const offset=actualAuth.length,readerOffset=readerResponses.length;edgeOffline=trial==='reload';
     if(trial==='menu'){await page.locator('#siteNav a[href="'+relative+'"]').click();await page.waitForURL(target)}else verifyPolicy(await page.reload({waitUntil:'domcontentloaded'}));
     await expect(page.locator('#room')).toBeVisible({timeout:30000});
     await expect(page.locator('#identity')).toHaveText('Membre autorisé.');
     await expect(page.locator('#nickname')).toHaveValue('Membre V6 fictif');
     if(edgeOffline)await expect(page.locator('#honorInbox')).toHaveText('Aucun message personnel pour le moment.');else await expect(page.locator('#honorInbox')).toContainText('Bravo Membre V6 fictif');
     const rr=readerResponses.slice(readerOffset);assert(rr.some(x=>x.path==='/api/clan-live/full'&&x.status===(edgeOffline?503:200)),'Expected rapid-reader edge request');if(edgeOffline)assert(rr.some(x=>x.path==='/data/members.json'&&x.status===200),'Expected static fallback request');
     await page.waitForFunction(()=>window.__navigationFrames.some(v=>v.row.room&&v.row.profile),{timeout:30000});
     const m=await page.evaluate(()=>({frames:__navigationFrames,shifts:__layoutShifts,y:Math.round(scrollY),w:document.documentElement.scrollWidth,inner:innerWidth}));
     const f=m.frames.map(x=>x.row);
     assert(f.length>0&&f.every(x=>x.y===0),'Any-frame automatic scroll');
     assert(f.every(x=>!x.login&&!x.registration),'Guest/registration flash at a signed-in opening');
     assert(f.every(x=>!x.admin&&!x.gallery),'Privileged UI exposed');
     const banner=f.filter(x=>x.title).map(x=>JSON.stringify(x.title));assert(banner.length&&new Set(banner).size===1,'Header geometry shifted');
     const rooms=f.filter(x=>x.room);assert(rooms.length&&rooms.every(x=>x.profile),'Partially built member dashboard visible');
     assert(m.w<=m.inner+1,'Unexpected horizontal overflow');
     assert(actualAuth.slice(offset).some(x=>x.status===200),'No real fresh Auth GET on opening');
     const row={label,kind,trial,firstMs:m.frames[0].t,readyMs:m.frames.find(x=>x.row.room).t,header:JSON.parse(banner[0]),room:rooms[0].room,firstVisibleRoomComplete:!!rooms[0].profile,frames:f.length,maxScroll:Math.max(...f.map(x=>Math.abs(x.y))),layoutShift:m.shifts.reduce((a,b)=>a+b,0),authStatus:actualAuth.slice(offset).map(x=>x.status),readerStatus:rr,edgeOffline};
     report.checks.push(row);report.frames.push({label,kind,trial,...m});console.log(JSON.stringify(row));
     await page.screenshot({path:out+'/'+engineName+'-'+viewport.width+'-'+kind+'-'+trial+'.png',fullPage:true});
    }
   }
   await page.locator('.chat-banner a').click();await page.waitForURL(origin+'/');
   assert.equal(reads,0,'Ordinary member page requested conversation rows');assert.equal(snapshotReads,0,'Ordinary member page requested widget snapshot');assert.equal(sockets,0,'Ordinary member page opened a realtime socket');
   if(await page.locator('#navToggle').isVisible())await page.locator('#navToggle').click();await page.locator('#siteNav a[href="./chat.html"]').click();await expect(page.locator('#logout')).toBeVisible({timeout:30000});await page.locator('#logout').click();await expect(page.locator('#room')).toBeHidden();await expect(page.locator('#loginForm')).toBeVisible({timeout:30000});await context.close();
  }
  await browser.close();
 }
 console.log('PASS combined real isolated Auth/RLS, actual password login, 16 signed-in menu/reload cases with active rapid-reader/503 fallback; no conversation traffic or private UI leaks');
}finally{
 await writeFile(out+'/evidence.json',JSON.stringify(report,null,2));for(const c of contexts)await c.close().catch(()=>{});for(const b of browsers)await b.close().catch(()=>{});server?.kill();
}

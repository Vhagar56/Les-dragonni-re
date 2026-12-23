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
class Handler(SimpleHTTPRequestHandler):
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
const report={commit:process.env.TEST_COMMIT,scope:'disposable real Auth/RLS and actual Edge handler; fixture roster only',checks:[]};
const out='artifacts/tag-correction';
await mkdir(out, { recursive: true });

function psql(...args) {
  execFileSync('psql', [database.href, '-X', '-v', 'ON_ERROR_STOP=1', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
}
// Use a fully-drained explicit HTTP request; Node 22's bundled Undici parser
// crashed before browser startup. Browser still loads the real pinned SDK.
function localHttp(url,method='GET',headers={},body){
 const u=new URL(url);assert(['http://127.0.0.1:4173','http://127.0.0.1:54321','http://127.0.0.1:8788'].includes(u.origin),'Refusing non-loopback HTTP');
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
async function account(nickname,tag) {
  const email = 'v9-' + randomUUID() + '@example.com';
  const password = randomBytes(24).toString('hex');
  const created = await request('/auth/v1/admin/users', config.SERVICE_ROLE_KEY, {
    method: 'POST', body: { email, password, email_confirm: true, user_metadata:{nickname, player_tag:tag} }
  });
  assert(created.ok && /^[a-f0-9-]{36}$/i.test(created.data.id), 'Local account creation failed: HTTP ' + created.status);
  const signedIn = await request('/auth/v1/token?grant_type=password', config.ANON_KEY, {
    method: 'POST', body: { email, password }
  });
  assert(signedIn.ok && signedIn.data.access_token, 'Local password authentication failed: HTTP ' + signedIn.status);
  return { id: created.data.id, email, password, nickname, token: signedIn.data.access_token };
}


const browsers=[],contexts=[];let server,edgeProcess,rosterServer;let liveMode='fresh',fallbackMode='fresh';let listed=['#2PYLQG','#2PYLQC','#2PYLQJ','#2PYLQY','#2PYLQR','#2PYLQV','#2PYLQ2','#2PYLQ8','#2PYLQ9','#2PYLQ0'];
function roster(mode){
 const stamp=new Date(Date.now()-(mode==='stale'?5*3600000:mode==='future'?-3600000:1000)).toISOString();
 const members=listed.map((tag,i)=>({tag,name:'Joueur fictif '+(i+1)}));
 return {updatedAt:stamp,clan:{tag:'#2U02QL99C',members:mode==='partial'?members.length+1:members.length},members}
}
async function edgeCall(token,body){
 const payload=JSON.stringify(body),r=await localHttp('http://127.0.0.1:8788/','POST',{Authorization:'Bearer '+token,'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload)},payload);
 let data;try{data=JSON.parse(r.raw)}catch{data={status:'non-json'}}
 return {http:r.status,...data}
}
async function expectCode(account,action,playerTag,code){
 const res=await edgeCall(account.token,{action,playerTag,nickname:account.nickname,userId:'ignored'});
 assert.equal(res.status,code,JSON.stringify({expected:code,actual:res.status,http:res.http}));
 report.checks.push({action,code});return res;
}
async function own(a){
 const r=await request('/rest/v1/chat_access_requests?select=player_tag,status,manual_override,verified_at,updated_at,left_at&user_id=eq.'+a.id,config.ANON_KEY,{token:a.token});
 assert(r.ok,'own RLS read failed');return r.data[0]??null;
}
async function member(a){
 const r=await request('/rest/v1/rpc/is_chat_member',config.ANON_KEY,{token:a.token,method:'POST',body:{}});
 assert(r.ok);return r.data;
}
async function waitHttp(url){for(let i=0;i<80;i++){try{await localHttp(url);return}catch{}await new Promise(r=>setTimeout(r,250))}throw Error('Local HTTP startup failed')}
try{
 for(const sql of ['chat-schema.sql','verified-identities.sql','moderator-registry.sql','moderator-actions.sql','chat-widget-snapshot-diagnostic.sql'])psql('-f','backend/'+sql);
 psql('-c',`create table public.chat_access_requests(user_id uuid primary key references auth.users(id) on delete cascade,nickname text not null check(char_length(btrim(nickname)) between 2 and 24),player_tag text not null check(player_tag ~ '^#[0289PYLQGRJCUV]{3,15}$'),status text not null check(status in ('pending','accepted','refused')),created_at timestamptz not null default now());alter table public.chat_access_requests enable row level security; grant select,insert,update on public.chat_access_requests to authenticated; create policy request_read on public.chat_access_requests for select to authenticated using(user_id=auth.uid() or public.is_chat_admin()); create policy request_create on public.chat_access_requests for insert to authenticated with check(user_id=auth.uid() and status='pending' and not public.is_chat_banned() and not public.is_chat_member());create policy request_decide on public.chat_access_requests for update to authenticated using(public.is_chat_admin()) with check(public.is_chat_admin());`);
 psql('-f','supabase/migrations/20261213200000_clan_auto_membership.sql');
 psql('-f','backend/clan-membership-correction-candidate.sql');
 // The exact source is used, with only package resolver, loopback fixture URLs and listen address changed.
 let edge=await readFile('supabase/functions/clan-membership/index.ts','utf8');
 edge=edge.replace('https://esm.sh/@supabase/supabase-js@2.49.1','npm:@supabase/supabase-js@2.49.1').replace('https://lesdragonniere.pages.dev/api/clan-live/full','http://127.0.0.1:8789/live').replace('https://raw.githubusercontent.com/Vhagar56/Les-dragonni-re/main/data/members.json','http://127.0.0.1:8789/fallback').replace('Deno.serve(async','Deno.serve({hostname:"127.0.0.1",port:8788},async');
 assert(!edge.includes('pages.dev')&&!edge.includes('raw.githubusercontent.com'),'Real data origin forbidden in test');
 const edgeFile=path.join(path.dirname(siteDir),'membership-edge-fixture.ts');await writeFile(edgeFile,edge);
 rosterServer=http.createServer((req,res)=>{const rapid=req.url==='/live',mode=rapid?liveMode:fallbackMode;if(mode==='down'){res.writeHead(503).end();return}if(mode==='timeout'){setTimeout(()=>{if(!res.destroyed)res.writeHead(503).end()},7500);return}const row=roster(mode);res.setHeader('content-type','application/json');res.end(JSON.stringify(rapid?{updated_at:mode==='mismatch'?new Date(Date.now()-60000).toISOString():row.updatedAt,payload:{members:row}}:row))});
 await new Promise(resolve=>rosterServer.listen(8789,'127.0.0.1',resolve));
 execFileSync('deno',['cache',edgeFile],{stdio:['ignore','pipe','pipe']});
 edgeProcess=spawn('deno',['run','--cached-only','--allow-net=127.0.0.1:8788,127.0.0.1:8789,127.0.0.1:54321','--allow-env=SUPABASE_URL,SUPABASE_SERVICE_ROLE_KEY',edgeFile],{env:{...process.env,SUPABASE_URL:api.origin,SUPABASE_SERVICE_ROLE_KEY:config.SERVICE_ROLE_KEY},stdio:['ignore','ignore','pipe']});
 let edgeError='';edgeProcess.stderr.on('data',d=>edgeError+=d.toString());await waitHttp('http://127.0.0.1:8788/').catch(e=>{throw Error(e.message+' '+edgeError.slice(-800))});
 const a=await account('Compte tag invalide','#ABC123');
 await expectCode(a,'register','#ABC123','invalid_tag');assert.equal(await own(a),null);
 await expectCode(a,'correct_tag','#2PYLQG','accepted');assert.equal(await member(a),true);assert.equal((await own(a)).player_tag,'#2PYLQG');
 const metadata=await request('/auth/v1/user',config.ANON_KEY,{token:a.token});assert.equal(metadata.data.user_metadata.player_tag,'#2PYLQG');assert.equal(metadata.data.user_metadata.nickname,a.nickname);
 await expectCode(a,'correct_tag','#2PYLQC','identity_locked');
 const b=await account('Compte en attente','#PYLQRR');await expectCode(b,'register','#PYLQRR','pending');const old=await own(b);assert.equal(old.player_tag,'#PYLQRR');
 await expectCode(b,'correct_tag','#INVALID','invalid_tag');assert.deepEqual(await own(b),old);
 await expectCode(b,'correct_tag','#PYLQRC','pending');assert.equal((await own(b)).player_tag,'#PYLQRC');
 const staleArgs={p_user:b.id,p_action:'reconcile',p_tag:old.player_tag,p_nickname:b.nickname,p_official_name:'Nom ancien',p_in_clan:true,p_metadata_tag:null,p_expected_tag:old.player_tag,p_expected_status:old.status,p_expected_updated:old.updated_at,p_expected_left:old.left_at};
 const denied=await request('/rest/v1/rpc/clan_membership_apply_guarded',config.ANON_KEY,{token:b.token,method:'POST',body:staleArgs});assert(!denied.ok,'authenticated executed privileged RPC');
 const stale=await request('/rest/v1/rpc/clan_membership_apply_guarded',config.SERVICE_ROLE_KEY,{method:'POST',body:staleArgs});assert(stale.ok&&stale.data==='request_changed');assert.equal(await member(b),false);
 await expectCode(b,'register','#PYLQRR','pending');assert.equal((await own(b)).player_tag,'#PYLQRC');
 await expectCode(b,'correct_tag','#2PYLQC','accepted');assert.equal(await member(b),true);
 const dup=await account('Compte doublon','#2PYLQG');await expectCode(dup,'register','#2PYLQG','tag_already_used');await expectCode(dup,'correct_tag','#2PYLQJ','correction_not_allowed');assert.equal(await own(dup),null);
 const ban=await account('Compte suspendu','#BAD');psql('-c',"insert into public.chat_bans(user_id) values ('"+ban.id+"')");await expectCode(ban,'correct_tag','#2PYLQJ','banned');assert.equal(await member(ban),false);
 const refused=await account('Compte refusé','#PYLQRY');psql('-c',"insert into public.chat_access_requests(user_id,nickname,player_tag,status,manual_override) values ('"+refused.id+"','Refus fictif','#PYLQRY','refused',true)");await expectCode(refused,'correct_tag','#2PYLQJ','manual_review');
 const manual=await account('Compte manuel','#PYLQRJ');psql('-c',"insert into public.chat_access_requests(user_id,nickname,player_tag,status,manual_override) values ('"+manual.id+"','Manuel fictif','#PYLQRJ','pending',true)");await expectCode(manual,'correct_tag','#2PYLQJ','manual_review');
 const verified=await account('Compte vérifié','#BAD');psql('-c',"insert into public.chat_verified_names(user_id,nickname) values ('"+verified.id+"','Vhagar')");await expectCode(verified,'correct_tag','#2PYLQJ','identity_locked');
 const history=await account('Historique bloqué','#PYLQRY');psql('-c',"insert into public.chat_access_requests(user_id,nickname,player_tag,status) values ('"+history.id+"','Historique fictif','#PYLQRY','pending')");const hr=await own(history);
 const reconciliationArgs=(acc,row,name)=>({p_user:acc.id,p_action:'reconcile',p_tag:row.player_tag,p_nickname:acc.nickname,p_official_name:name,p_in_clan:true,p_metadata_tag:null,p_expected_tag:row.player_tag,p_expected_status:row.status,p_expected_updated:row.updated_at,p_expected_left:row.left_at});
 const historyResult=await request('/rest/v1/rpc/clan_membership_apply_guarded',config.SERVICE_ROLE_KEY,{method:'POST',body:reconciliationArgs(history,hr,'Nom refusé')});assert(historyResult.ok&&historyResult.data==='tag_refused');assert.equal(await member(history),false);
 const auto=await account('Ancien nom déclaré','#PYLQRV');await expectCode(auto,'register','#PYLQRV','pending');const ar=await own(auto);const autoResult=await request('/rest/v1/rpc/clan_membership_apply_guarded',config.SERVICE_ROLE_KEY,{method:'POST',body:reconciliationArgs(auto,ar,'Nom officiel fictif')});assert(autoResult.ok&&autoResult.data==='activated');assert.equal(await member(auto),true);const official=await request('/rest/v1/chat_access_requests?select=nickname&user_id=eq.'+auto.id,config.ANON_KEY,{token:auto.token});assert.equal(official.data[0].nickname,'Nom officiel fictif');
 const blocked=await account('Compte tag refusé','#BAD');await expectCode(blocked,'correct_tag','#PYLQRY','tag_refused');assert.equal(await own(blocked),null);
 const unseen=await request('/rest/v1/chat_access_requests?select=user_id&user_id=eq.'+a.id,config.ANON_KEY,{token:dup.token});assert(unseen.ok&&unseen.data.length===0,'other request leaked');
 const c1=await account('Course un','#BAD'),c2=await account('Course deux','#BAD');const race=await Promise.all([edgeCall(c1.token,{action:'correct_tag',playerTag:'#2PYLQJ'}),edgeCall(c2.token,{action:'correct_tag',playerTag:'#2PYLQJ'})]);assert.deepEqual(race.map(r=>r.status).sort(),['accepted','tag_already_used']);assert.notEqual(await member(c1),await member(c2));
 const broken=await account('Compte source','#BAD');
 liveMode='partial';fallbackMode='stale';await expectCode(broken,'correct_tag','#2PYLQY','roster_unavailable');assert.equal(await own(broken),null);
 liveMode='mismatch';fallbackMode='down';await expectCode(broken,'correct_tag','#2PYLQY','roster_unavailable');
 liveMode='future';fallbackMode='stale';await expectCode(broken,'correct_tag','#2PYLQY','roster_unavailable');const staleSweep=await edgeCall(config.SERVICE_ROLE_KEY,{action:'reconcile'});assert.equal(staleSweep.status,'roster_unavailable');assert.equal(await member(a),true);assert.equal(await member(b),true);
 liveMode='timeout';fallbackMode='fresh';await expectCode(broken,'correct_tag','#2PYLQY','accepted');assert.equal(await member(broken),true);
 liveMode='fresh';fallbackMode='fresh';
 assert.equal((await edgeCall(config.ANON_KEY,{action:'correct_tag',playerTag:'#2PYLQR'})).http,401);
 console.log('PASS actual guarded SQL + handler, real Auth/RLS, new/previous pending, protected identities, duplicate races, CAS stale reconciliation and official source failover');
 await mkdir(siteDir,{recursive:false});for(const name of ['index.html','chat.html','assets','data'])await cp(name,path.join(siteDir,name),{recursive:true});
 await writeFile(path.join(siteDir,'chat-config.json'),JSON.stringify({url:api.origin,publishableKey:config.ANON_KEY,widgetSnapshot:true}));
 server=spawn('python3',['-c',localServer,siteDir,csp],{stdio:'ignore'});await waitHttp(origin);
 for(const [engineName,engine,tag,width] of [['chromium',chromium,'#2PYLQR',1440],['webkit',webkit,'#2PYLQV',390]]){
  const u=await account('Joueur recette '+engineName,'#ABC123'),browser=await engine.launch({headless:true});browsers.push(browser);
  const context=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'});contexts.push(context);
  let signupCalls=0,correctionCalls=0,holdCorrection=null;
  await context.route('**/*',async route=>{
   const url=new URL(route.request().url()),req=route.request();
   if(url.origin===api.origin&&url.pathname==='/functions/v1/clan-membership'){
    if(req.method()==='OPTIONS')return route.fulfill({status:200,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'authorization,apikey,content-type,x-client-info','access-control-allow-methods':'POST,OPTIONS'},body:'ok'});
    const input=req.postDataJSON();if(input.action==='correct_tag')correctionCalls++;
    const token=(req.headers()['authorization']||'').replace(/^Bearer\s+/i,'');
    assert(token&&token!==config.SERVICE_ROLE_KEY,'Browser invocation used wrong key');
    const payload=JSON.stringify(input);const result=await localHttp('http://127.0.0.1:8788/','POST',{Authorization:'Bearer '+token,'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload)},payload);
    if(input.action==='correct_tag'&&holdCorrection){const held=holdCorrection;holdCorrection=null;held.started();await held.release;}
    return route.fulfill({status:result.status,headers:{'content-type':'application/json','access-control-allow-origin':'*'},body:result.raw});
   }
   if(url.origin===api.origin&&url.pathname==='/auth/v1/signup')signupCalls++;
   if(url.origin===origin||url.origin===api.origin||(url.origin==='https://cdn.jsdelivr.net'&&url.pathname.startsWith('/npm/')&&req.method()==='GET'))return route.continue();
   return route.abort('blockedbyclient');
  });
  const page=await context.newPage();await page.goto(origin+'/chat.html#inscription');
  await page.waitForFunction(()=>!!document.getElementById('login')&&!document.getElementById('login').inert,null,{timeout:30000});await expect(page.locator('#signupPlayerTag')).toBeVisible();await page.screenshot({path:out+'/'+engineName+'-inscription.png',fullPage:true});
  await page.locator('#signupPlayerTag').fill('#2pylqg');await expect(page.locator('#signupPlayerTag')).toHaveValue('2PYLQG');assert(await page.locator('#signupPlayerTag').evaluate(e=>e.checkValidity()));
  await page.locator('#signupNickname').fill('Fictif préinscription');await page.locator('#signupEmail').fill('invalid-'+randomUUID()+'@example.com');await page.locator('#signupPassword').fill('FictifMotDePasse2026');await page.locator('#signupPlayerTag').fill('ABC123');assert(!(await page.locator('#signupPlayerTag').evaluate(e=>e.checkValidity())));await page.locator('#signupForm button').click();assert.equal(signupCalls,0);
  await page.locator('#signupPlayerTag').fill('2PYLQO');assert(!(await page.locator('#signupPlayerTag').evaluate(e=>e.checkValidity())));
  assert(await page.locator('.player-tag-field').first().evaluate(e=>e.scrollWidth<=e.clientWidth+1));
  await page.locator('.registration-member-link a').click();await page.waitForURL(origin+'/chat.html');await page.waitForFunction(()=>!!document.getElementById('login')&&!document.getElementById('login').inert,null,{timeout:30000});await expect(page.locator('#magic')).toContainText('Mot de passe oublié');
  await page.locator('#email').fill(u.email);await page.locator('#password').fill(u.password);await page.locator('#loginForm button:not([type])').first().click();
  await expect(page.locator('#room')).toBeVisible({timeout:30000});await expect(page.locator('#correctTagForm')).toBeVisible();await expect(page.locator('#nickname')).toHaveValue(u.nickname);await expect(page.locator('#joinRequestStatus')).toContainText('invalide');await page.screenshot({path:out+'/'+engineName+'-correction.png',fullPage:true});
  await page.locator('#correctPlayerTag').fill('INVALID');assert(!(await page.locator('#correctPlayerTag').evaluate(e=>e.checkValidity())));assert.equal(correctionCalls,0);
  await page.locator('#correctPlayerTag').fill(tag.toLowerCase());await expect(page.locator('#correctPlayerTag')).toHaveValue(tag.slice(1));await page.locator('#correctTagForm button').click();
  await expect(page.locator('#joinRequest')).toBeHidden({timeout:30000});await expect(page.locator('#room')).toBeVisible();assert.equal(await member(u),true);assert.equal((await own(u)).player_tag,tag);assert.equal(correctionCalls,1);assert.equal(signupCalls,0);await expect(page.locator('#nickname')).toHaveValue('Joueur fictif '+(listed.indexOf(tag)+1));await expect(page.locator('#saveNickname')).toBeHidden();await page.screenshot({path:out+'/'+engineName+'-valide.png',fullPage:true});
  await page.locator('.chat-banner a').click();await page.waitForURL(origin+'/');if(width===390){await page.locator('#navToggle').waitFor({state:'visible'});await page.locator('#navToggle').click();await expect(page.locator('#siteNav')).toBeVisible();}await page.locator('#siteNav a[href="./chat.html#inscription"]').click();await page.waitForURL(origin+'/chat.html#inscription');await expect(page.locator('#room')).toBeVisible();await expect(page.locator('#correctTagForm')).toBeHidden();assert(await page.evaluate(()=>scrollY===0&&document.documentElement.scrollWidth<=innerWidth+1));await page.reload();await expect(page.locator('#room')).toBeVisible();
  await page.locator('#logout').click();await expect(page.locator('#room')).toBeHidden();await expect(page.locator('#signupForm')).toBeVisible();await expect(page.locator('#correctTagForm')).toBeHidden();await page.locator('.registration-member-link a').click();await page.waitForURL(origin+'/chat.html');await expect(page.locator('#loginForm')).toBeVisible();
  report.checks.push({engineName,width,realLogin:true,actualCorrection:true,sameAccount:true,noSignup:true});
  if(engineName==='chromium'){
   const email='signup-'+randomUUID()+'@example.com',password=randomBytes(24).toString('hex'),nickname='Recette vrai formulaire';
   await page.goto(origin+'/chat.html#inscription');await page.waitForFunction(()=>!!document.getElementById('login')&&!document.getElementById('login').inert,null,{timeout:30000});
   await page.locator('#signupNickname').fill(nickname);await page.locator('#signupPlayerTag').fill('#PYLQRP');await page.locator('#signupEmail').fill(email);await page.locator('#signupPassword').fill(password);await page.locator('#signupForm button').click();
   await expect(page.locator('#signupStatus')).toContainText('Compte créé',{timeout:30000});
   const all=await request('/auth/v1/admin/users',config.SERVICE_ROLE_KEY);const created=all.data.users.find(x=>x.email===email);assert(created&&created.user_metadata.player_tag==='#PYLQRP');
   if(!created.email_confirmed_at){const confirm=await request('/auth/v1/admin/users/'+created.id,config.SERVICE_ROLE_KEY,{method:'PUT',body:{email_confirm:true}});assert(confirm.ok)}
   await page.goto(origin+'/chat.html');await page.waitForFunction(()=>!!document.getElementById('login')&&!document.getElementById('login').inert,null,{timeout:30000});
   if(await page.locator('#loginForm').isVisible()){await page.locator('#email').fill(email);await page.locator('#password').fill(password);await page.locator('#loginForm button:not([type])').first().click();}
   await expect(page.locator('#room')).toBeVisible({timeout:30000});await expect(page.locator('#correctTagForm')).toBeVisible();await expect(page.locator('#nickname')).toHaveValue(nickname);await expect(page.locator('#joinRequestStatus')).toContainText('liste synchronisée');
   await page.locator('#correctPlayerTag').fill('#2PYLQ2');await page.locator('#correctTagForm button').click();await expect(page.locator('#joinRequest')).toBeHidden({timeout:30000});await expect(page.locator('#room')).toBeVisible();
   const signed=await request('/auth/v1/token?grant_type=password',config.ANON_KEY,{method:'POST',body:{email,password}});assert(signed.ok);const same={id:created.id,token:signed.data.access_token};assert.equal(await member(same),true);assert.equal((await own(same)).player_tag,'#2PYLQ2');assert.equal(signupCalls,1);report.checks.push({actualSignup:true,confirmedSameAccount:true,pendingThenAccepted:true});
   // A delayed response belongs only to the account that submitted it. Sign out and sign in to a distinct account before delivering it.
   await page.locator('#logout').click();await expect(page.locator('#loginForm')).toBeVisible();
   const late=await account('Ancien compte retardé','#BAD'),other=await account('Nouveau compte distinct','#BAD');
   const login=async who=>{await page.locator('#email').fill(who.email);await page.locator('#password').fill(who.password);await page.locator('#loginForm button:not([type])').first().click();await expect(page.locator('#room')).toBeVisible({timeout:30000});await expect(page.locator('#correctTagForm')).toBeVisible();};
   await login(late);let started,release;const begun=new Promise(r=>started=r),released=new Promise(r=>release=r);holdCorrection={started,release:released};
   await page.locator('#correctPlayerTag').fill('#2PYLQ8');await page.locator('#correctTagForm button').click();await Promise.race([begun,new Promise((_,reject)=>setTimeout(()=>reject(Error('Held response never arrived')),30000).unref())]);
   await page.locator('#logout').click();await expect(page.locator('#loginForm')).toBeVisible();await login(other);const delayed=page.waitForResponse(r=>r.url().includes('/functions/v1/clan-membership')&&r.request().method()==='POST'&&r.request().postDataJSON().action==='correct_tag');release();await delayed;
   await expect(page.locator('#nickname')).toHaveValue(other.nickname);await expect(page.locator('#joinRequestStatus')).toContainText('invalide');assert.equal(await member(other),false);assert.equal(await own(other),null);assert.equal(await member(late),true);report.checks.push({lateResponseNoCrossAccount:true});
   // The roster outage must not strand a confirmed account. A fresh retry opens correction only after actual server pending feedback.
   await page.locator('#logout').click();await expect(page.locator('#loginForm')).toBeVisible();const retry=await account('Recette reprise source','#PYLQR0');liveMode='stale';fallbackMode='stale';
   await page.locator('#email').fill(retry.email);await page.locator('#password').fill(retry.password);await page.locator('#loginForm button:not([type])').first().click();await expect(page.locator('#room')).toBeVisible({timeout:30000});await expect(page.locator('#joinRequestStatus')).toContainText('momentanément indisponible');await expect(page.locator('#correctTagForm')).toBeHidden();liveMode='fresh';fallbackMode='fresh';await page.locator('#retryTagCheck').click();await expect(page.locator('#correctTagForm')).toBeVisible();await expect(page.locator('#joinRequestStatus')).toContainText('liste synchronisée');
   await page.locator('#logout').click();await expect(page.locator('#loginForm')).toBeVisible();const legacy=await account(undefined,undefined);psql('-c',\"insert into public.chat_access_requests(user_id,nickname,player_tag,status) values ('\"+legacy.id+\"','Nom déclaré canonique','#PYLQR2','pending')\");await login(legacy);await expect(page.locator('#nickname')).toHaveValue('Nom déclaré canonique');await page.locator('#correctPlayerTag').fill('#2PYLQ9');await page.locator('#correctTagForm button').click();await expect(page.locator('#joinRequest')).toBeHidden({timeout:30000});assert.equal(await member(legacy),true);assert.equal((await own(legacy)).player_tag,'#2PYLQ9');report.checks.push({outageRetryEnablesCorrection:true,legacyPendingCanonical:true});
  }
  await context.close();await browser.close();
 }
 console.log('PASS Chromium desktop and WebKit mobile signup prefix/paste, invalid tag, same confirmed account corrected in actual handler, no re-signup, readonly official profile, navigation and logout');
}finally{
 await writeFile(out+'/evidence.json',JSON.stringify(report,null,2));for(const c of contexts)await c.close().catch(()=>{});for(const b of browsers)await b.close().catch(()=>{});server?.kill();edgeProcess?.kill();rosterServer?.close();
}

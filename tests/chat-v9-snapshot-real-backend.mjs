// Independent from the mocked smoke suite. Only a disposable CLI stack is allowed.
// Rebuild the tracked message schema, not the remote project: the tracked
// clan_auto_membership migration assumes a pre-existing chat_access_requests
// table. Registration, external clan verification, gallery, hosted settings
// and real-device Safari are intentionally NOT certified by this test.
import { chromium, webkit, expect } from 'playwright/test';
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
const report = { commit: process.env.TEST_COMMIT || 'local', scope: 'real local Supabase, reconstructed tracked chat schema', checks: {}, messages: [] };
const out = 'artifacts/snapshot-real-backend';
await mkdir(out, { recursive: true });

function psql(...args) {
  execFileSync('psql', [database.href, '-X', '-v', 'ON_ERROR_STOP=1', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
}
async function request(endpoint, key, { token = key, method = 'GET', body } = {}) {
  const url = new URL(endpoint, api);
  assert.equal(url.origin, api.origin, 'Unexpected API origin');
  const response = await fetch(url, {
    method, redirect: 'error',
    headers: { apikey: key, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  const raw = await response.text();
  let data;
  try { data = JSON.parse(raw); } catch { data = raw; }
  return { ok: response.ok, status: response.status, data };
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
async function snapshot(user) {
  return request('/rest/v1/rpc/chat_widget_snapshot', config.ANON_KEY, {
    ...(user ? { token:user.token } : {}), method:'POST', body:{}
  });
}
async function assertSnapshotDenied(user,label,banned=false){
  const result=await snapshot(user);
  if(!user){
    assert([401,403,404].includes(result.status),'Public RPC executable');
  }else{
    assert(result.ok && result.data.userId===user.id && result.data.banned===banned &&
      (banned||result.data.member===false) && Array.isArray(result.data.messages) &&
      result.data.messages.length===0, label+': RPC disclosed messages or returned invalid authorization');
  }
  report.checks[label+' snapshot']={status:result.status,visibleRows:result.data?.messages?.length||0};
}
function rows(user) {
  return request('/rest/v1/chat_messages?select=id,author_id,body&order=id.asc', config.ANON_KEY, user ? { token: user.token } : {});
}
async function assertNoReadOrWrite(user, label) {
  const seen = await rows(user);
  assert((seen.ok && Array.isArray(seen.data) && seen.data.length === 0) || [401, 403].includes(seen.status), label + ': read permitted');
  const sent = await request('/rest/v1/chat_messages', config.ANON_KEY, {
    ...(user ? { token: user.token } : {}), method: 'POST', body: { body: 'forbidden test message' }
  });
  assert([401, 403].includes(sent.status), label + ': write not explicitly denied (HTTP ' + sent.status + ')');
  report.checks[label] = { read: seen.status, visibleRows: seen.ok ? seen.data.length : 0, write: sent.status };
}
const browsers = [];
const contexts = [];
let server;
try {
  // Apply exact repository SQL only to the loopback database. Publication setup
  // is explicit test preparation, not a production change or a claim about it.
  for (const sql of ['chat-schema.sql', 'verified-identities.sql', 'moderator-registry.sql', 'moderator-actions.sql', 'chat-widget-snapshot-diagnostic.sql']) {
    psql('-f', 'backend/' + sql);
  }
  psql('-c', 'alter publication supabase_realtime add table public.chat_messages;');
  const alice = await account('Membre Test A');
  const bob = await account('Membre Test B');
  const outsider = await account('Visiteur Test');
  const banned = await account('Suspendu Test');
  psql('-c', "insert into public.chat_members(user_id) values ('" + alice.id + "'),('" + bob.id + "'),('" + banned.id + "');" +
    "insert into public.chat_profiles(user_id,nickname) values ('" + alice.id + "','Membre Test A'),('" + bob.id + "','Membre Test B');" +
    "insert into public.chat_bans(user_id) values ('" + banned.id + "');");
  psql('-c', "insert into public.chat_verified_names(user_id,nickname) values ('"+bob.id+"','Soldier');"+
      "insert into public.chat_messages(author_id,body,created_at) select case when n%2=0 then '"+bob.id+"'::uuid else '"+alice.id+"'::uuid end, 'Fictif recette '||n, now()-interval '2 hours'+n*interval '1 second' from generate_series(1,105)n;");
  report.checks.localAuth = '4 fictitious accounts, real password grants';
  const initial=await snapshot(alice);
  assert(initial.ok && initial.data.userId===alice.id && initial.data.member===true && initial.data.banned===false,'Member RPC failed');
  assert.equal(initial.data.messages.length,100,'History cap');
  assert.equal(initial.data.messages[0].body,'Fictif recette 105');
  assert.equal(initial.data.messages[99].body,'Fictif recette 6');
  assert.equal(initial.data.messages[1].verifiedNickname,'Soldier');
  assert.equal(initial.data.messages[0].nickname,'Membre Test A');
  assert(initial.data.messages.every(m=>Object.keys(m).sort().join(',')==='author_id,body,created_at,id,nickname,verifiedNickname'),'Unexpected private data in RPC');
  report.checks.initialSnapshot='100 latest messages, order and verified label validated without exposing private data';
  await assertSnapshotDenied(undefined,'anonymous');
  await assertSnapshotDenied(outsider,'non-member');
  await assertSnapshotDenied(banned,'suspended member',true);
  await mkdir(siteDir, { recursive: false });
  for (const name of ['index.html', 'chat.html', 'assets', 'data']) {
    await cp(name, path.join(siteDir, name), { recursive: true });
  }
  // Serve the exact page files; never serve the checked-in production config.
  await writeFile(path.join(siteDir, 'chat-config.json'), JSON.stringify({ url: api.origin, publishableKey: config.ANON_KEY, widgetSnapshot: true }));
  server = spawn('python3', ['-c', localServer, siteDir, csp], { stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(origin, { redirect: 'error' })).ok) break; } catch {}
    assert(i < 49 && server.exitCode === null, 'Local site server failed');
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  // Keep the actual pinned CDN module and its dependencies, not a client double.
  // HTTP requests are allowed only to the test site, isolated API and read-only
  // package CDN. The server CSP independently restricts native WebSockets.
  // Avoid Playwright's WebSocket forwarding proxy during WebKit reloads;
  // passively observe actual native frames instead.
  async function openClient(engine, viewport, user, label, legacy=false) {
    const browser = await engine.launch({ headless: true });
    browsers.push(browser);
    const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
    contexts.push(context);
    const frames = [], protocolEvents=[];
    // Passive native message listener independent of Playwright's transport observer.
    // The test uses only loopback sockets and fictitious messages. No raw frames,
    // access tokens, join responses, or credentials are recorded.
    await context.addInitScript(expectedUser=>{
      window.__v9WsEvidence=[];
      const Native=window.WebSocket;
      window.WebSocket=new Proxy(Native,{construct(target,args,newTarget){
        const socket=Reflect.construct(target,args,newTarget);
        try{
          const endpoint=new URL(String(args[0]),location.href);
          if(endpoint.origin==='ws://127.0.0.1:54321'&&endpoint.pathname.startsWith('/realtime/v1/')){
            const add=e=>{window.__v9WsEvidence.push(e);if(window.__v9WsEvidence.length>100)window.__v9WsEvidence.shift()};
            // Observe role and identity match only, never store the JWT.
            const send=socket.send.bind(socket);
            socket.send=function(frame){
              try{
                const parsed=JSON.parse(frame);
                const event=Array.isArray(parsed)?parsed[3]:parsed.event;
                const payload=Array.isArray(parsed)?parsed[4]:parsed.payload;
                if(event==='phx_join'){
                  const token=payload?.access_token;
                  let claims=null;
                  if(typeof token==='string')claims=JSON.parse(atob(token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));
                  add({event:'join-auth',tokenPresent:!!token,roleIsAuthenticated:claims?.role==='authenticated',subjectMatches:claims?.sub===expectedUser,at:Date.now()});
                }
              }catch{add({event:'join-auth-unparsed',at:Date.now()})}
              return send(frame);
            };
            socket.addEventListener('open',()=>add({event:'socket-open',at:Date.now()}));
            socket.addEventListener('close',e=>add({event:'socket-close',code:e.code,at:Date.now()}));
            socket.addEventListener('error',()=>add({event:'socket-error',at:Date.now()}));
            socket.addEventListener('message',async e=>{
              try{
                const raw=typeof e.data==='string'?e.data:e.data instanceof Blob?await e.data.text():new TextDecoder().decode(e.data);
                const value=JSON.parse(raw),payload=Array.isArray(value)?value[4]:value.payload;
                const event=Array.isArray(value)?value[3]:value.event;
                const record=event==='postgres_changes'?payload?.data?.record:null;
                const body=typeof record?.body==='string'&&record.body.startsWith('V9 test ')?record.body:null;
                const errorCodes=Array.isArray(payload?.data?.errors)?payload.data.errors.map(x=>typeof x==='string'?x.match(/\b[45]\d\d\b/)?.[0]||'other':'other'):[];
                add({event:typeof event==='string'?event:'unknown',hasRecord:!!record,recordHasId:!!record?.id,recordKeyCount:record&&typeof record==='object'?Object.keys(record).length:0,errorCodes,body,at:Date.now()});
              }catch{add({event:'unparsed-message',at:Date.now()})}
            });
          }
        }catch{}
        return socket;
      }});
    },user.id);
    await context.route('**/*', route => {
      const u = new URL(route.request().url());
      if(legacy&&u.origin===origin&&u.pathname.endsWith('/chat-config.json')){
        return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({url:api.origin,publishableKey:config.ANON_KEY,widgetSnapshot:false})});
      }
      const allowed = u.origin === origin || u.origin === api.origin ||
        (u.origin === 'https://cdn.jsdelivr.net' && u.pathname.startsWith('/npm/') && route.request().method() === 'GET');
      return allowed ? route.continue() : route.abort('blockedbyclient');
    });
    const page = await context.newPage();
    const pending = new Map();
    const failedRequests = [];
    // Discard URL queries, headers, raw WebSocket payloads and credentials.
    const safePath = url => { const u = new URL(url); return u.origin + u.pathname; };
    page.on('request', request => pending.set(request, safePath(request.url())));
    page.on('requestfinished', request => pending.delete(request));
    page.on('requestfailed', request => {
      pending.delete(request);
      failedRequests.push({ path: safePath(request.url()), reason: request.failure()?.errorText });
      if (failedRequests.length > 30) failedRequests.shift();
    });
    let unexpectedSocket = false, realtimeSockets = 0, messageRequests = 0;
    const apiRequests=[];
    page.on('request', request => {
      const u=new URL(request.url());
      if(u.origin!==api.origin)return;
      if(u.pathname==='/rest/v1/chat_messages')messageRequests++;
      let widget=false;
      try{widget=new URL(request.frame().url()).searchParams.get('widget')==='1';}catch{}
      apiRequests.push({path:u.pathname,method:request.method(),widget,atMs:Date.now()});
    });
    page.on('websocket', ws => {
      const u = new URL(ws.url());
      if (u.origin !== 'ws://127.0.0.1:54321' || !u.pathname.startsWith('/realtime/v1/')) {
        unexpectedSocket = true;
        return;
      }
      realtimeSockets++;
      ws.on('close',()=>protocolEvents.push({event:'socket-close',at:Date.now()}));
      ws.on('socketerror',()=>protocolEvents.push({event:'socket-error',at:Date.now()}));
      ws.on('framereceived', ({ payload: message }) => {
        try {
          const value = JSON.parse(message.toString());
          const payload = Array.isArray(value) ? value[4] : value.payload;
          const event = Array.isArray(value) ? value[3] : value.event;
          protocolEvents.push({event:typeof event==='string'?event:'unknown',hasRecord:!!payload?.data?.record,at:Date.now()});
          if(protocolEvents.length>100)protocolEvents.shift();
          if (event === 'postgres_changes' && typeof payload?.data?.record?.body === 'string') {
            frames.push({ body: payload.data.record.body, at: Date.now() });
          }
        } catch {}
      });
    });
    function verifyPolicy(response) {
      assert(response && (response.ok() || response.status() === 304), 'Local navigation failed');
      assert.equal(response.headers()['content-security-policy'], csp, 'Missing isolation policy');
    }
    verifyPolicy(await page.goto(origin + '/chat.html', { waitUntil: 'domcontentloaded' }));
    await page.locator('#loginForm').waitFor({ state: 'visible', timeout: 30000 });
    await page.locator('#email').fill(user.email);
    await page.locator('#password').fill(user.password);
    await page.locator('#loginForm button[type=submit], #loginForm button:not([type])').first().click();
    await expect(page.locator('#identity')).toHaveText(user===bob?'Identité officielle : Soldier ✓':'Membre autorisé.', { timeout: 30000 });
    await expect(page.locator('#member-dashboard')).toBeVisible();
    await expect(page.locator('#send button')).toBeEnabled(); // account load has completed
    await expect(page.locator('#send')).toBeHidden();
    await expect(page.locator('#messages')).toBeHidden();
    await expect(page.locator('#member-moderation-feed')).toBeHidden();
    assert.equal(messageRequests,0,'Member dashboard must not fetch conversation');
    assert.equal(realtimeSockets,0,'Member dashboard must not subscribe to the conversation');
    assert(!apiRequests.some(r=>r.path==='/rest/v1/rpc/chat_widget_snapshot'),'Member dashboard fetched snapshot');
    report.checks[label+' member dashboard has no conversation traffic']=true;
    // Test both real launch locations: desktop home and mobile member dashboard.
    if(viewport.width>650)verifyPolicy(await page.goto(origin + '/', { waitUntil: 'domcontentloaded' }));
    const client = { page, frames, protocolEvents, label, user, legacy, frame: page.frameLocator('#dragon-chat-frame'),
      apiRequests, verifyPolicy, assertIsolated: () => assert(!unexpectedSocket, 'Unexpected WebSocket origin'),
      diagnostics: () => ({ pending: [...pending.values()], failedRequests: [...failedRequests], realtimeSockets, protocolEvents:[...protocolEvents] })
    };
    await openWidget(client);
    return client;
  }
  async function openWidget(client) {
    const offset=client.apiRequests.length;
    const started=Date.now();
    await client.page.locator('#dragon-chat-toggle').click();
    await expect(client.page.locator('#dragon-chat-frame')).toHaveClass(/chat-ready/, { timeout: 30000 });
    const dataCalls=client.apiRequests.slice(offset).filter(r=>r.widget&&(r.path.startsWith('/rest/v1/')||r.path==='/auth/v1/user'));
    const observedCalls=dataCalls.map(({path,method,atMs})=>({path,method,afterClickMs:atMs-started}));
    console.log(client.label+' initial network calls: '+JSON.stringify(observedCalls));
    if(!client.legacy)assert.deepEqual(dataCalls.map(r=>r.method+' '+r.path),['GET /auth/v1/user','POST /rest/v1/rpc/chat_widget_snapshot'], 'Expected only auth and secured snapshot before ready');
    else assert(!dataCalls.some(r=>r.path==='/rest/v1/rpc/chat_widget_snapshot'),'Legacy control unexpectedly used snapshot');
    const openedInMs=Date.now()-started;
    assert.equal(await client.page.locator('#dragon-chat-panel').getAttribute('aria-busy'),'false','Accessible busy state not cleared');
    assert(await client.page.locator('#dragon-chat-loading').evaluate(e=>e.getBoundingClientRect().width<=2&&e.getBoundingClientRect().height<=2),'Loading text can be visible');
    assert(await client.page.locator('#dragon-chat-fallback').isHidden(),'Unexpected error overlay');
    assert.equal(await client.frame.locator('#messages article').count(),100,'History cap in browser');
    const latest=client.frame.locator('#messages article').last();await expect(latest).toBeVisible();
    const before=await client.frame.locator('#messages').evaluate(e=>({bottom:e.scrollHeight-e.clientHeight-e.scrollTop, top:e.scrollTop}));
    assert(Math.abs(before.bottom)<=2,'First displayed frame not at bottom');
    const after=await client.frame.locator('#messages').evaluate(async e=>{await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));return{top:e.scrollTop}});
    assert(Math.abs(after.top-before.top)<=1,'Visible scroll jump');
    report.checks[client.label+' opens']??=[];
    report.checks[client.label+' opens'].push({openedInMs,dataCalls,scrollDelta:Math.abs(after.top-before.top)});
    await expect(client.frame.locator('#send button')).toBeEnabled({ timeout: 15000 });
    await expect(client.frame.locator('#realtimeStatus')).toHaveText('Réception des messages en temps réel active.', { timeout: 30000 });
    const joins=(await nativeEvents(client)).filter(e=>e.event==='join-auth');
    assert(joins.length>0&&joins.every(e=>e.tokenPresent&&e.roleIsAuthenticated&&e.subjectMatches),'Realtime attempted join without verified matching JWT');
    report.checks[client.label+' join authentication']=joins.map(({tokenPresent,roleIsAuthenticated,subjectMatches})=>({tokenPresent,roleIsAuthenticated,subjectMatches}));
    report.checks[client.label + ' last open ms'] = Date.now() - started;
  }
  async function assertMessage(client, body, own) {
    const message = client.frame.locator('#messages article').filter({ hasText: body });
    await expect(message).toHaveCount(1, { timeout: 20000 });
    await expect(message.locator('p')).toHaveText(body);
    await expect(message).toHaveAttribute('data-own', String(own));
  }
  async function nativeEvents(client){
    return client.frame.locator('body').evaluate(()=>window.__v9WsEvidence||[]).catch(()=>[]);
  }
  async function exchange(sender, receiver, suffix) {
    const body = 'V9 test ' + suffix + ' ' + randomUUID().slice(0, 8);
    await sender.frame.locator('#body').fill(body);
    const start = Date.now();
    let httpStatus=null, dbMatches=null, proof=null;
    try{
      const responsePromise=sender.page.waitForResponse(r=>new URL(r.url()).origin===api.origin&&new URL(r.url()).pathname==='/rest/v1/chat_messages'&&r.request().method()==='POST',{timeout:10000});
      await sender.frame.locator('#send button').click();
      const response=await responsePromise;
      httpStatus=response.status();
      assert(response.ok(),'Real message insert HTTP '+httpStatus);
      const dbRows=await rows(receiver.user);
      dbMatches=dbRows.ok?dbRows.data.filter(row=>row.body===body&&row.author_id===sender.user.id).length:null;
      assert.equal(dbMatches,1,'Missing or duplicate real Postgres row authorized for receiver');
      // Both observers verify actual native network frames, not polling or DOM.
      await expect.poll(async()=>{
        const playwrightFrame=receiver.frames.find(f=>f.body===body);
        const nativeFrame=(await nativeEvents(receiver)).find(f=>f.event==='postgres_changes'&&f.body===body);
        if(nativeFrame||playwrightFrame){proof={observer:nativeFrame&&playwrightFrame?'both':nativeFrame?'native':'playwright',at:(nativeFrame||playwrightFrame).at};return true}
        return false;
      },{timeout:20000}).toBe(true);
      await assertMessage(receiver,body,false);
      const receiverUiMs=Date.now()-start;
      assert(receiverUiMs<=2000,'Recipient did not render in under two seconds; periodic polling cannot pass');
      assert(proof.at>=start&&proof.at-start<=2000,'Actual WebSocket change arrived late');
      await assertMessage(sender,body,true);
      await expect(sender.frame.locator('#body')).toHaveValue('');
      sender.assertIsolated();
      receiver.assertIsolated();
      report.messages.push({from:sender.label,to:receiver.label,body,httpStatus,dbMatches,
        websocketMs:proof.at-start,observer:proof.observer,observedInUiMs:receiverUiMs,count:1});
      console.log('Exchange verified '+JSON.stringify(report.messages.at(-1)));
      return body;
    }catch(error){
      const dbRows=await rows(receiver.user).catch(()=>null);
      const diagnosis={sender:sender.label,receiver:receiver.label,httpStatus,dbMatches,
        finalDbMatches:dbRows?.ok?dbRows.data.filter(row=>row.body===body&&row.author_id===sender.user.id).length:null,
        senderUi:await sender.frame.locator('#messages article').filter({hasText:body}).count().catch(()=>null),
        receiverUi:await receiver.frame.locator('#messages article').filter({hasText:body}).count().catch(()=>null),
        senderNative:await nativeEvents(sender),receiverNative:await nativeEvents(receiver),
        senderDiagnostics:sender.diagnostics(),receiverDiagnostics:receiver.diagnostics(),
        senderCalls:sender.apiRequests.filter(r=>r.widget&&r.atMs>=start),
        receiverCalls:receiver.apiRequests.filter(r=>r.widget&&r.atMs>=start)};
      report.checks[sender.label+' exchange failure']=diagnosis;
      console.error('Exchange diagnostics '+JSON.stringify(diagnosis));
      throw error;
    }
  }
  const desktop = await openClient(chromium, { width: 1440, height: 900 }, alice, 'Chromium desktop');
  const mobile = await openClient(webkit, { width: 390, height: 844 }, bob, 'WebKit mobile viewport');
  let first,second;
  try{
    first=await exchange(desktop,mobile,'A vers B');
    second=await exchange(mobile,desktop,'B vers A');
  }catch(snapshotError){
    // Control the same two entry points, fixture, browsers, and stack with
    // the feature flag disabled. This does NOT convert a candidate fail to pass.
    for(const c of contexts)await c.close().catch(()=>{});
    try{
      const legacyDesktop=await openClient(chromium,{width:1440,height:900},alice,'Legacy Chromium',true);
      const legacyMobile=await openClient(webkit,{width:390,height:844},bob,'Legacy WebKit mobile viewport',true);
      await exchange(legacyDesktop,legacyMobile,'legacy A vers B');
      await exchange(legacyMobile,legacyDesktop,'legacy B vers A');
      report.checks.legacyControl='passed';
    }catch(e){report.checks.legacyControl='failed: '+e.name;console.error('Legacy control failed: '+e.message)}
    throw snapshotError;
  }
  await assertNoReadOrWrite(undefined, 'anonymous');
  await assertNoReadOrWrite(outsider, 'non-member');
  await assertNoReadOrWrite(banned, 'suspended member');
  await expect(desktop.frame.locator('#messages article').filter({hasText:second}).locator('small')).toContainText('Soldier ✓');
  for (const client of [desktop, mobile]) {
    const firstOwn = client === desktop;
    await client.page.locator('#dragon-chat-close').click();
    await expect(client.page.locator('#dragon-chat-panel')).toBeHidden();
    await openWidget(client);
    await assertMessage(client, first, firstOwn);
    await assertMessage(client, second, !firstOwn);
    report.checks[client.label + ' close/reopen persistence'] = true;
    const device = firstOwn ? 'desktop' : 'mobile';
    await client.page.screenshot({ path: path.join(out, device + '-before-reload.png') });
    const reloadStart = Date.now();
    // Same 30-second DOMContentLoaded requirement, real open-widget reload.
    // On failure, capture sanitized pending requests and keep the red result.
    try {
      client.verifyPolicy(await client.page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 }));
    } catch (error) {
      report.checks[client.label + ' reload failure'] = {
        elapsedMs: Date.now() - reloadStart, ...client.diagnostics()
      };
      console.error(client.label + ' reload diagnostics:', JSON.stringify(report.checks[client.label + ' reload failure']));
      await client.page.screenshot({ path: path.join(out, device + '-reload-failure.png'), timeout: 5000 }).catch(() => {});
      throw error;
    }
    await openWidget(client);
    await assertMessage(client, first, firstOwn);
    await assertMessage(client, second, !firstOwn);
    client.assertIsolated();
    report.checks[client.label + ' page reload persistence'] = true;
    await client.page.screenshot({ path: path.join(out, firstOwn ? 'desktop.png' : 'mobile.png') });
  }
  // Revocation through the local database must deny even a still-valid access token.
  psql('-c',"delete from public.chat_members where user_id='"+alice.id+"';");
  await assertSnapshotDenied(alice,'revoked member');
  await assertNoReadOrWrite(alice,'revoked member');
  // Verify a previously open, now-revoked receiver neither displays nor gets
  // private message content on its socket; the normal periodic rights check
  // must clear its previously authorized feed and remove the composer.
  const revokedMessage='V9 test after revocation '+randomUUID().slice(0,8);
  const postRevoked=await request('/rest/v1/chat_messages',config.ANON_KEY,{token:bob.token,method:'POST',body:{body:revokedMessage}});
  assert(postRevoked.ok,'Authorized member send after revocation failed');
  await expect(desktop.frame.locator('#send')).toBeHidden({timeout:15000});
  assert.equal(await desktop.frame.locator('#messages article').count(),0,'Revoked feed was not cleared');
  assert(!desktop.frames.some(f=>f.body===revokedMessage),'Revoked client received private socket content');
  assert(!(await nativeEvents(desktop)).some(e=>e.body===revokedMessage),'Revoked client received native private socket content');
  report.checks.revokedWidget='cleared, composer hidden, no new private socket message';
  report.result = 'passed';
  console.log('Real local Auth, bidirectional Realtime, persistence and RLS checks passed.');
} catch (error) {
  report.result = 'failed';
  // Failure details belong in the runner log; do not save credentials in artifacts.
  report.error = error.name;
  throw error;
} finally {
  await writeFile(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  for (const context of contexts) await context.close().catch(() => {});
  for (const browser of browsers) await browser.close().catch(() => {});
  if (server && server.exitCode === null) {
    const exit = once(server, 'exit');
    server.kill();
    await exit.catch(() => {});
  }
}

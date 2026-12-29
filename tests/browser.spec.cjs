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
await expect(page.locator('#membres')).toBeHidden();
await page.locator('#home-roster-link').click();
await expect(page.locator('#membres')).toBeVisible();
await page.locator('#search').fill('introuvable');
await expect(page.locator('#members')).not.toContainText('Test Dragon');
await page.locator('#search').fill('');
await expect(page.locator('#members')).toContainText('Test Dragon');
expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBeTruthy();
expect(errors).toEqual([]);
});

});
}

test('Inscription : création de compte et confirmation e-mail',async({page})=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/chat-config.json',r=>r.fulfill({json:{url:'https://signup-chat.invalid',publishableKey:'test'}}));
 await page.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm',r=>r.fulfill({contentType:'application/javascript',body:`
 export function createClient(){return {auth:{
  getUser:async()=>({data:{user:null}}),
  signUp:async()=>({data:{session:null},error:null})
 }}}
 `}));
 await page.goto('http://127.0.0.1:8000/chat.html#inscription');
 await expect(page.locator('#login')).toBeVisible();
 await expect(page.locator('#signupForm')).toBeVisible();
 await page.locator('#signupEmail').fill('dragon@example.test');
 await page.locator('#signupPassword').fill('MotDePasseTest123!');
 await page.locator('#signupNickname').fill('Dragon Test');
 await page.locator('#signupPlayerTag').fill('#2U02QL99C');
 await page.locator('#signupForm button').click();
 await expect(page.locator('#signupStatus')).toContainText('Confirme ton adresse e-mail');
 expect(errors).toEqual([]);
});

test('Inscription : aucun second formulaire ne redemande le tag',async({page})=>{
 await page.route('**/chat-config.json',r=>r.fulfill({json:{url:'https://signup-auto.invalid',publishableKey:'test'}}));
 await page.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm',r=>r.fulfill({contentType:'application/javascript',body:`
 const user={id:'11111111-1111-4111-8111-111111111111',email_confirmed_at:new Date().toISOString(),user_metadata:{nickname:'Dragon Test',player_tag:'#2U02QL99C'}};
 export function createClient(){return {auth:{getUser:async()=>({data:{user}}),getSession:async()=>({data:{session:{user,access_token:'fixture-signup-token'}},error:null})},rpc:async name=>({data:name==='is_chat_member'?false:false,error:null}),functions:{invoke:async()=>({data:{status:'pending',message:'Demande enregistrée.'},error:null})},from:()=>{const q={select:()=>q,eq:()=>q,order:()=>q,limit:()=>q,maybeSingle:async()=>({data:null,error:null}),then:resolve=>resolve({data:[],error:null})};return q}}}
 `}));
 await page.goto('http://127.0.0.1:8000/chat.html');
 await expect(page.locator('#joinRequest')).toBeVisible();
 await expect(page.locator('#playerTag')).toHaveCount(0);
 await expect(page.locator('#joinNickname')).toHaveCount(0);
 await expect(page.locator('#retryTagCheck')).toBeVisible();
 await expect(page.locator('#correctTagForm')).toBeVisible();
});
test('Inscription : le tag prérempli est vérifié automatiquement après confirmation e-mail',async({page})=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/chat-config.json',r=>r.fulfill({json:{url:'https://signup-auto.invalid',publishableKey:'test'}}));
 await page.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm',r=>r.fulfill({contentType:'application/javascript',body:`
 let member=false, calls=0;
 const user={id:'11111111-1111-4111-8111-111111111111',email_confirmed_at:new Date().toISOString(),user_metadata:{nickname:'Dragon Test',player_tag:'#2U02QL99C'}};
 export function createClient(){return {
  auth:{getUser:async()=>({data:{user}}),getSession:async()=>({data:{session:{user,access_token:'fixture-signup-token'}},error:null})},
  rpc:async name=>({data:name==='is_chat_member'?member:false,error:null}),
  functions:{invoke:async(name,args)=>{calls++;if(name!=='clan-membership'||args.body.action!=='register'||args.body.nickname!=='Dragon Test'||args.body.playerTag!=='#2U02QL99C'||args.headers.Authorization!=='Bearer fixture-signup-token')throw Error('données d’inscription incorrectes');member=true;return {data:{status:'accepted',message:'Tag reconnu ! Ton accès membre est activé.'},error:null}}},
  from:()=>{const q={select:()=>q,eq:()=>q,order:()=>q,limit:()=>q,maybeSingle:async()=>({data:null,error:null}),then:resolve=>resolve({data:[],error:null})};return q}
 }}
 export const getCalls=()=>calls;
 `}));
 await page.goto('http://127.0.0.1:8000/chat.html');
 await expect(page.locator('#member-dashboard')).toBeVisible();
 await expect(page.locator('#send')).toBeHidden();
 await expect(page.locator('#dragon-chat-toggle')).toBeVisible();
 await expect(page.locator('#joinRequest')).toBeHidden();
 await expect(page.locator('#identity')).toContainText('Membre autorisé');
 expect(errors).toEqual([]);
});
test('Inscription : un tag reconnu est vérifié automatiquement après confirmation e-mail',async({page})=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/chat-config.json',r=>r.fulfill({json:{url:'https://signup-verify.invalid',publishableKey:'test'}}));
 await page.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm',r=>r.fulfill({contentType:'application/javascript',body:`
 let member=false,calls=0;
 const user={id:'11111111-1111-4111-8111-111111111111',email_confirmed_at:new Date().toISOString(),user_metadata:{nickname:'Dragon Test',player_tag:'#2U02QL99C'}};
 export function createClient(){return {
  auth:{getUser:async()=>({data:{user}}),getSession:async()=>({data:{session:{user,access_token:'fixture-signup-token'}},error:null})},
  rpc:async name=>({data:name==='is_chat_member'?member:false,error:null}),
  functions:{invoke:async(name,args)=>{calls++;if(name!=='clan-membership'||args.body.action!=='register'||args.body.nickname!=='Dragon Test'||args.body.playerTag!=='#2U02QL99C'||args.headers.Authorization!=='Bearer fixture-signup-token')throw Error('données d’inscription incorrectes');member=true;return {data:{status:'accepted',message:'Tag reconnu ! Ton accès membre est activé.'},error:null}}},
  from:()=>{const q={select:()=>q,eq:()=>q,order:()=>q,limit:()=>q,maybeSingle:async()=>({data:null,error:null}),then:resolve=>resolve({data:[],error:null})};return q}
 }}
 export const getCalls=()=>calls;
 `}));
 await page.goto('http://127.0.0.1:8000/chat.html');
 await expect(page.locator('#joinRequest')).toBeHidden();
 await expect(page.locator('#member-dashboard')).toBeVisible();
 await expect(page.locator('#send')).toBeHidden();
 await expect(page.locator('#dragon-chat-toggle')).toBeVisible();
 await expect(page.locator('#signupForm')).toBeHidden();
 await expect(page.locator('#playerTag')).toHaveCount(0);
 await expect(page.locator('#joinRequestForm')).toHaveCount(0);
 expect(errors).toEqual([]);
});

for(const role of ['member','moderator','owner']){
test('Chat : interface '+role,async({page})=>{
const errors=[];page.on('pageerror',e=>errors.push(e.message));
const uid='11111111-1111-4111-8111-111111111111';
await page.route('**/chat-config.json',r=>r.fulfill({json:{url:'https://example.invalid',publishableKey:'test'}}));
await page.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm',r=>r.fulfill({contentType:'application/javascript',body:`export function createClient(){const uid='${uid}';const role='${role}';window.__roleReads=0;return {auth:{getUser:async()=>({data:{user:{id:uid}}})},rpc:async n=>({data:n==='is_chat_member'||(n==='is_chat_admin'&&role==='owner')||(n==='is_chat_moderator'&&role==='moderator')}),from:table=>{const q={select:()=>{if(table==='chat_messages')window.__roleReads++;return q},eq:()=>q,order:()=>q,limit:()=>q,maybeSingle:async()=>({data:null}),then:(resolve)=>resolve({data:table==='chat_messages'?[{id:1,author_id:'22222222-2222-4222-8222-222222222222',body:'Message fictif à modérer',created_at:'2026-12-21T12:00:00Z'}]:[]})};return q}}}`}));
await page.goto('http://127.0.0.1:8000/chat.html');
await expect(page.locator('#room')).toBeVisible();
await expect(page.locator('#member-dashboard')).toBeVisible();
await expect(page.locator('#send')).toBeHidden();
await expect(page.locator('#send button')).toBeEnabled();
await expect(page.locator('#dragon-chat-toggle')).toBeVisible();
if(role==='member'){
 await expect(page.locator('#member-moderation-feed')).toBeHidden();
 expect(await page.evaluate(()=>window.__roleReads)).toBe(0);
}else{
 await expect(page.locator('#member-moderation-feed')).toBeVisible();
 await page.locator('#member-moderation-feed summary').click();
 await expect(page.locator('#messages')).toContainText('Message fictif à modérer');
 await expect(page.locator('#messages').getByRole('button',{name:'Supprimer'})).toBeVisible();
 await expect(page.locator('#messages').getByRole('button',{name:'Suspendre'})).toBeVisible();
 expect(await page.evaluate(()=>window.__roleReads)).toBeGreaterThan(0);
}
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
await page.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm',r=>r.fulfill({contentType:'application/javascript',body:`export function createClient(){const uid='11111111-1111-4111-8111-111111111111',target='22222222-2222-4222-8222-222222222222';let banned=true,member=true;return {auth:{getUser:async()=>({data:{user:{id:uid}}})},rpc:async n=>({data:n==='is_chat_member'||n==='is_chat_admin'}),from:table=>{let deleting=false;const q={select:()=>q,eq:()=>q,order:()=>q,limit:()=>q,delete:()=>{deleting=true;return q},update:()=>q,upsert:()=>q,insert:()=>q,maybeSingle:async()=>({data:null}),then:resolve=>{let data=[];if(table==='chat_bans'&&banned){data=[{user_id:target}];if(deleting)banned=false}if(table==='chat_members'&&member){data=[{user_id:target}];if(deleting)member=false}return resolve({data})}};return q}}}`}));
await page.goto('http://127.0.0.1:8000/chat.html');
await page.getByRole('button',{name:'Réactiver 22222222'}).click();
await expect(page.locator('#status')).toHaveText('Utilisateur réactivé.');
await expect(page.getByRole('button',{name:'Réactiver 22222222'})).toHaveCount(0);
await page.getByRole('button',{name:'Retirer Membre · 22222222'}).click();
await expect(page.locator('#status')).toHaveText('Accès retiré.');
await expect(page.locator('#approved button')).toHaveCount(0);
expect(errors).toEqual([]);
});

test('Menu mobile : ouverture et fermeture au clavier',async({page})=>{
await page.setViewportSize({width:390,height:844});
await page.goto('http://127.0.0.1:8000/');
const button=page.locator('#navToggle'),nav=page.locator('#siteNav');
await expect(button).toBeVisible();await expect(nav).toBeHidden();
await button.click();await expect(nav).toBeVisible();await expect(button).toHaveAttribute('aria-expanded','true');
await page.keyboard.press('Escape');await expect(nav).toBeHidden();await expect(button).toBeFocused();
await button.click();await nav.locator('a[href="#membres"]').click();await expect(nav).toBeHidden();
});

for(const mobile of [false,true]){
test('Tchat flottant : cycle de vie '+(mobile?'mobile':'ordinateur'),async({page})=>{
 await page.setViewportSize(mobile?{width:390,height:844}:{width:1440,height:900});
 let loads=0,prefetches=0;
 await page.route('**/chat.html?widget=1',r=>{if(r.request().isNavigationRequest()&&r.request().resourceType()==='document')loads++;else prefetches++;return r.fulfill({contentType:'text/html',body:'<!doctype html><button id="inside">Salon test</button><script>parent.postMessage("dragon-chat-ready",location.origin);document.addEventListener("keydown",e=>{if(e.key==="Escape")parent.postMessage("dragon-chat-close",location.origin)})</script>'})});
 await page.goto('http://127.0.0.1:8000/');
 const toggle=page.locator('#dragon-chat-toggle'),panel=page.locator('#dragon-chat-panel'),frame=page.locator('#dragon-chat-frame'),close=page.locator('#dragon-chat-close');
 await expect(panel).toBeHidden();
 expect(await frame.getAttribute('src')).toBeNull();
 expect(loads).toBe(0);
 await toggle.focus();
 await page.keyboard.press('Enter');
 await expect(panel).toBeVisible();
 await expect(toggle).toHaveAttribute('aria-expanded','true');
 await expect(close).toBeFocused();
 await expect(frame).toHaveClass(/chat-ready/);
 await expect(page.frameLocator('#dragon-chat-frame').locator('#inside')).toBeVisible();
 const frameBox=await frame.boundingBox();
 expect(frameBox.width).toBeGreaterThan(300);
 expect(frameBox.height).toBeGreaterThan(250);
 expect(loads).toBe(1);
 const bounds=await panel.boundingBox(),viewport=page.viewportSize();
  expect(bounds.width).toBeLessThanOrEqual(360);
  // Tolérance de 0,5 px pour les arrondis fractionnaires du moteur de rendu.
  expect(bounds.height).toBeLessThanOrEqual(480.5);
  await expect(page.locator('#dragon-chat-bar a')).toHaveCount(0);
 expect(bounds.x).toBeGreaterThanOrEqual(0);
 expect(bounds.y).toBeGreaterThanOrEqual(0);
 expect(bounds.x+bounds.width).toBeLessThanOrEqual(viewport.width+1);
 expect(bounds.y+bounds.height).toBeLessThanOrEqual(viewport.height+1);
 await page.frameLocator('#dragon-chat-frame').locator('#inside').focus();
 await page.keyboard.press('Escape');
 await expect(panel).toBeHidden();
 await expect(toggle).toBeFocused();
 expect(await frame.getAttribute('src')).toBeNull();
 await toggle.click();
 await expect(frame).toHaveClass(/chat-ready/);
 await expect(page.frameLocator('#dragon-chat-frame').locator('#inside')).toBeVisible();
 expect(loads).toBe(2);
 expect(prefetches,'au plus un préchargement HTTP statique').toBeLessThanOrEqual(1);
 await close.click();
 await expect(panel).toBeHidden();
 expect(await frame.getAttribute('src')).toBeNull();
 await expect(toggle).toHaveAttribute('aria-expanded','false');
});
}

test('Tchat flottant : aucun document ni requête privée avant ouverture',async({page})=>{
 const requests=[],prefetches=[],privateRequests=[],socketRequests=[];
 page.on('websocket',ws=>{if(/\/realtime\/v1\//i.test(new URL(ws.url()).pathname))socketRequests.push(ws.url())});
 page.on('request',r=>{
  const u=new URL(r.url());
  if(u.pathname.endsWith('/chat.html')&&u.searchParams.get('widget')==='1'){
   if(r.isNavigationRequest()&&r.resourceType()==='document')requests.push(r.url());
   else prefetches.push(r.url());
  }
  if(/\/auth\/v1\/|\/rest\/v1\/(?:chat_|rpc\/(?:chat_widget_snapshot|is_chat_))/i.test(u.pathname)||/\/realtime\/v1\//i.test(u.pathname))privateRequests.push(r.url());
 });
 await page.route('**/chat.html?widget=1',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><p>Salon test</p><script>parent.postMessage("dragon-chat-ready",location.origin)</script>'}));
 await page.goto('http://127.0.0.1:8000/');
 await page.waitForLoadState('load');
 const frame=page.locator('#dragon-chat-frame'),toggle=page.locator('#dragon-chat-toggle');
 await toggle.focus(); // may issue one optional same-origin static prefetch, never load a document
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 expect(await frame.getAttribute('src')).toBeNull();
 expect(requests).toEqual([]);
 expect(privateRequests,'aucune session ni conversation avant ouverture').toEqual([]);
 expect(socketRequests,'aucune socket de conversation avant ouverture').toEqual([]);
 expect(prefetches.length,'préchargement HTTP facultatif et borné').toBeLessThanOrEqual(1);
 await toggle.click();
 await expect(page.frameLocator('#dragon-chat-frame').locator('p')).toHaveText('Salon test');
 expect(requests.filter(u=>u.includes('chat.html?widget=1'))).toHaveLength(1);
 expect(prefetches.length).toBeLessThanOrEqual(1);
 await page.locator('#dragon-chat-close').click();
 await expect(page.locator('#dragon-chat-panel')).toBeHidden();
 expect(await page.locator('#dragon-chat-frame').getAttribute('src')).toBeNull();
});

test('Chat : envoi et réception dans la bulle intégrée (service simulé)',async({page})=>{
 const jsErrors=[];page.on('pageerror',e=>jsErrors.push(e.message));
 await page.route('**/chat-config.json',r=>r.fulfill({json:{url:'https://preview-chat.invalid',publishableKey:'test'}}));
 await page.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm',r=>r.fulfill({contentType:'application/javascript',body:`
 const uid='11111111-1111-4111-8111-111111111111';let messages=[],listener=null,subscriptionState=null;window.__chatMock={inserts:0,reads:0,subscriptions:0,removed:0,rpcCalls:[],emit:body=>{const message={id:messages.length+1,author_id:'22222222-2222-4222-8222-222222222222',body,created_at:new Date().toISOString()};messages.push(message);listener?.({new:message})},setSubscriptionState:state=>subscriptionState?.(state,new Error('test'))};
 export function createClient(){return {
 auth:{getUser:async()=>({data:{user:{id:uid}}}),getSession:async()=>({data:{session:{user:{id:uid},access_token:'fixture-access-token'}},error:null})},
 realtime:{setAuth:async token=>{if(token!=='fixture-access-token')throw Error('wrong fixture auth');window.__chatMock.authReady=true}},
 rpc:async name=>{window.__chatMock.rpcCalls.push(name);return {data:name==='is_chat_member',error:null}},
 channel:()=>{if(!window.__chatMock.authReady)throw Error('channel before setAuth');const ch={on:(event,filter,callback)=>{listener=callback;return ch},subscribe:callback=>{window.__chatMock.subscriptions++;subscriptionState=callback;callback('SUBSCRIBED');return ch}};return ch},
 removeChannel:async()=>{window.__chatMock.removed++},
 from:table=>{let inserted=null,filters=[];
 const q={
 select:()=>q,eq:(k,v)=>{filters.push([k,v]);return q},order:()=>q,limit:()=>q,
 insert:value=>{inserted=value;if(table==='chat_messages'){window.__chatMock.inserts++;messages.push({id:messages.length+1,author_id:uid,body:value.body,created_at:new Date().toISOString()})}return q},
 maybeSingle:async()=>({data:table==='chat_profiles'?{nickname:'Test Dragon'}:null,error:null}),
 then(resolve){let data=[];
 if(table==='chat_messages'){window.__chatMock.reads++;data=messages.slice()}
 if(table==='chat_profiles')data=[{user_id:uid,nickname:'Test Dragon'}];
 if(table==='chat_verified_names')data=[];
 return resolve({data,error:null})}
 };return q}
 }}
 `}));
 await page.goto('http://127.0.0.1:8000/');
 await page.locator('#dragon-chat-toggle').click();
 const chat=page.frameLocator('#dragon-chat-frame');
 await expect(chat.locator('#room')).toBeVisible();
 await expect(chat.locator('#send')).toBeVisible();
 await expect(chat.locator('#send button')).toBeEnabled();
 const formState=await chat.locator('#send').evaluate(form=>{window.__formEvents={clicks:0,submits:0};form.addEventListener('click',()=>window.__formEvents.clicks++,true);form.addEventListener('submit',()=>window.__formEvents.submits++,true);const button=form.querySelector('button');return {valid:form.checkValidity(),buttonType:button.type,buttonDisabled:button.disabled,handler:typeof form.onsubmit}});
 const message=chat.locator('#send textarea#body');
 await message.pressSequentially('Message de test reçu');
 await expect(message).toHaveValue('Message de test reçu');
 const validAfterFill=await chat.locator('#send').evaluate(form=>({valid:form.checkValidity(),invalid:[...form.elements].filter(el=>el.validity&&!el.validity.valid).map(el=>({id:el.id,message:el.validationMessage,value:el.value}))}));
 await chat.locator('#send button').click();
 const eventState=await chat.locator('body').evaluate(()=>window.__formEvents);
 const submitObserved=eventState.submits>0;
 const sendDiagnostics=await chat.locator('body').evaluate(()=>window.__chatMock);
 expect(formState.handler,'gestionnaire submit installé avant le clic').toBe('function');
 expect(formState.buttonType).toBe('submit');
 expect(formState.buttonDisabled).toBe(false);
 expect(validAfterFill,'formulaire valide avant clic').toEqual({valid:true,invalid:[]});
 expect(eventState.clicks,'clic reçu par le formulaire').toBeGreaterThan(0);
 expect(submitObserved,'le formulaire doit émettre submit après le clic').toBe(true);
 expect(jsErrors,'aucune erreur JavaScript après le clic').toEqual([]);
 expect(sendDiagnostics.inserts).toBe(1);
 expect(sendDiagnostics.reads).toBeGreaterThan(1);
 expect(sendDiagnostics.authReady,'socket authenticated before subscription').toBe(true);
 expect(sendDiagnostics.subscriptions).toBe(1);
 expect(sendDiagnostics.rpcCalls).not.toContain('is_chat_admin');
 expect(sendDiagnostics.rpcCalls).not.toContain('is_chat_moderator');
 expect(sendDiagnostics.rpcCalls).toContain('is_chat_member');
 expect(sendDiagnostics.rpcCalls).toContain('is_chat_banned');
 await chat.locator('body').evaluate(()=>window.__chatMock.emit('Message temps réel'));
 await expect(chat.locator('#messages')).toContainText('Message temps réel');
 await expect(chat.locator('#messages')).toContainText('Message de test reçu');
 await expect(chat.locator('#body')).toHaveValue('');
 await chat.locator('body').evaluate(()=>window.__chatMock.setSubscriptionState('CHANNEL_ERROR'));
 await expect(chat.locator('#realtimeStatus')).toContainText('actualisation automatique toutes les 10 secondes');
});


test('Chat : synchronise les changements de session et ferme Realtime à la déconnexion',async({page})=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/chat-config.json',r=>r.fulfill({json:{url:'https://session-chat.invalid',publishableKey:'test'}}));
 await page.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm',r=>r.fulfill({contentType:'application/javascript',body:`
 let currentUser={id:'11111111-1111-4111-8111-111111111111'},authListener=null;
 const signOut=async()=>{currentUser=null;authListener?.('SIGNED_OUT',null);return {error:null}};
 window.__authMock={removed:0,subscriptions:0,authCalls:0,authReady:false,signOut};
 export function createClient(){return {
  auth:{
   getUser:async()=>({data:{user:currentUser}}),
   getSession:async()=>({data:{session:currentUser?{user:currentUser,access_token:'fixture-session-token'}:null},error:null}),
   onAuthStateChange:callback=>{authListener=callback;return {data:{subscription:{unsubscribe(){}}}}},
   signOut
  },
  rpc:async name=>({data:name==='is_chat_member',error:null}),
  realtime:{setAuth:async token=>{if(!currentUser||token!=='fixture-session-token')throw Error('wrong fixture session');window.__authMock.authReady=true;window.__authMock.authCalls++}},
  channel:()=>{if(!currentUser||!window.__authMock.authReady)throw Error('channel before authenticated session');const channel={on:()=>channel,subscribe:callback=>{window.__authMock.subscriptions++;callback('SUBSCRIBED');return channel}};return channel},
  removeChannel:async()=>{window.__authMock.removed++;window.__authMock.authReady=false},
  from:table=>{const query={select:()=>query,eq:()=>query,order:()=>query,limit:()=>query,maybeSingle:async()=>({data:null,error:null}),then:resolve=>resolve({data:[],error:null})};return query}
 }}
 `}));
 await page.goto('http://127.0.0.1:8000/chat.html');
 await expect(page.locator('#member-dashboard')).toBeVisible();
 await expect(page.locator('#send button')).toBeEnabled();
 expect(await page.evaluate(()=>window.__authMock.subscriptions)).toBe(0);
 await page.locator('#dragon-chat-toggle').click();
 const widget=page.frameLocator('#dragon-chat-frame');
 await expect(widget.locator('#send')).toBeVisible();
 await expect.poll(()=>widget.locator('html').evaluate(()=>window.__authMock.subscriptions)).toBe(1);
 expect(await widget.locator('html').evaluate(()=>window.__authMock.authCalls)).toBe(1);
 await widget.locator('html').evaluate(()=>window.__authMock.signOut());
 await expect(widget.locator('#login')).toBeVisible();
 await expect(widget.locator('#room')).toBeHidden();
 await expect.poll(()=>widget.locator('html').evaluate(()=>window.__authMock.removed)).toBe(1);
 expect(await widget.locator('html').evaluate(()=>({subscriptions:window.__authMock.subscriptions,authReady:window.__authMock.authReady}))).toEqual({subscriptions:1,authReady:false});
 await expect(widget.locator('#realtimeStatus')).toBeHidden();
 await page.locator('#logout').click();
 await expect(page.locator('#login')).toBeVisible();
 await expect(page.locator('#room')).toBeHidden();
 await expect(page.locator('#dragon-chat-panel')).toBeHidden();
 expect(await page.evaluate(()=>window.__authMock.subscriptions)).toBe(0);
 expect(errors).toEqual([]);
});


test('Chat : retire puis rétablit Realtime après changement de droits',async({page})=>{
 test.setTimeout(60000);
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/chat-config.json',r=>r.fulfill({json:{url:'https://access-chat.invalid',publishableKey:'test'}}));
 await page.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm',r=>r.fulfill({contentType:'application/javascript',body:`
 let banned=false;
 const uid='11111111-1111-4111-8111-111111111111';
 window.__accessMock={subscriptions:0,removed:0,authCalls:0,authReady:false,setBanned:value=>{banned=value}};
 export function createClient(){return {
  auth:{getUser:async()=>({data:{user:{id:uid}}}),getSession:async()=>({data:{session:{user:{id:uid},access_token:'fixture-access-token'}},error:null})},
  rpc:async name=>({data:name==='is_chat_member'?true:name==='is_chat_banned'?banned:false,error:null}),
  realtime:{setAuth:async token=>{if(banned||token!=='fixture-access-token')throw Error('wrong or revoked fixture session');window.__accessMock.authReady=true;window.__accessMock.authCalls++}},
  channel:()=>{if(banned||!window.__accessMock.authReady)throw Error('channel before authenticated member');const channel={on:()=>channel,subscribe:callback=>{window.__accessMock.subscriptions++;callback('SUBSCRIBED');return channel}};return channel},
  removeChannel:async()=>{window.__accessMock.removed++;window.__accessMock.authReady=false},
  from:()=>{const q={select:()=>q,eq:()=>q,order:()=>q,limit:()=>q,maybeSingle:async()=>({data:null,error:null}),then:resolve=>resolve({data:[],error:null})};return q}
 }}
 `}));
 await page.goto('http://127.0.0.1:8000/chat.html');
 await expect(page.locator('#member-dashboard')).toBeVisible();
 await expect(page.locator('#send button')).toBeEnabled();
 expect(await page.evaluate(()=>window.__accessMock.subscriptions)).toBe(0);
 await page.locator('#dragon-chat-toggle').click();
 const widget=page.frameLocator('#dragon-chat-frame');
 await expect(widget.locator('#send')).toBeVisible();
 await expect.poll(()=>widget.locator('html').evaluate(()=>window.__accessMock.subscriptions)).toBe(1);
 expect(await widget.locator('html').evaluate(()=>window.__accessMock.authCalls)).toBe(1);
 await widget.locator('html').evaluate(()=>window.__accessMock.setBanned(true));
 await expect(widget.locator('#status')).toHaveText('Compte suspendu. Contacte les responsables du clan.',{timeout:15000});
 await expect(widget.getByRole('heading',{name:'Compte suspendu',exact:true})).toBeVisible();
 await expect(widget.getByRole('link',{name:'Aide & assistance',exact:true})).toBeVisible();
 await expect(widget.locator('#messages article')).toHaveCount(0);
 await expect.poll(()=>widget.locator('html').evaluate(()=>window.__accessMock.removed),{timeout:15000}).toBe(1);
 expect(await widget.locator('html').evaluate(()=>({subscriptions:window.__accessMock.subscriptions,authReady:window.__accessMock.authReady}))).toEqual({subscriptions:1,authReady:false});
 await expect(widget.locator('#send')).toBeHidden();
 await widget.locator('html').evaluate(()=>window.__accessMock.setBanned(false));
 await expect.poll(()=>widget.locator('html').evaluate(()=>window.__accessMock.subscriptions),{timeout:15000}).toBe(2);
 expect(await widget.locator('html').evaluate(()=>window.__accessMock.authCalls)).toBe(2);
 await expect(widget.locator('#send')).toBeVisible();
 await expect(widget.getByRole('heading',{name:'La conversation commence ici',exact:true})).toBeVisible();
 await expect(page.locator('#send')).toBeHidden();
 expect(errors).toEqual([]);
});


test('Tchat flottant : aucune erreur console ni requête en échec au cycle complet',async({page})=>{
 const consoleErrors=[],pageErrors=[],failedChatRequests=[],chatHttpErrors=[],widgetNavigations=[],widgetPrefetches=[],galleryRequests=[];
 const chatUrl='http://127.0.0.1:8000/chat.html?widget=1';
 page.on('request',request=>{
  const url=new URL(request.url());
  if(url.pathname==='/chat.html'&&url.searchParams.get('widget')==='1'){if(request.isNavigationRequest()&&request.resourceType()==='document')widgetNavigations.push(request.url());else widgetPrefetches.push(request.url());}
  else if(url.pathname.startsWith('/npm/'))galleryRequests.push(request.url());
 });
 page.on('response',response=>{
  if(response.status()<400)return;
  const frame=response.request().frame();
  if(frame!==page.mainFrame())chatHttpErrors.push({url:response.url(),status:response.status()});
 });
 page.on('console',message=>{
  if(message.type()!=='error')return;
  const source=message.location().url;
  if(source.startsWith(chatUrl))consoleErrors.push({text:message.text(),location:message.location()});
 });
 page.on('pageerror',error=>pageErrors.push(error.message));
 page.on('requestfailed',request=>{
  const url=new URL(request.url());
  if(url.pathname==='/chat.html'&&url.searchParams.get('widget')==='1'&&request.isNavigationRequest()&&request.resourceType()==='document')failedChatRequests.push({url:request.url(),error:request.failure()?.errorText});
 });
 await page.route('**/chat.html?widget=1',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Chat test</title><p>Salon prêt</p><script>parent.postMessage("dragon-chat-ready",location.origin)</script>'}));
 await page.goto('http://127.0.0.1:8000/');
 const toggle=page.locator('#dragon-chat-toggle'),panel=page.locator('#dragon-chat-panel'),close=page.locator('#dragon-chat-close');
 await toggle.click();
 await expect(page.frameLocator('#dragon-chat-frame').locator('p')).toHaveText('Salon prêt');
 await close.click();
 await expect(panel).toBeHidden();
 await expect(toggle).toHaveAttribute('aria-expanded','false');
 await toggle.click();
 await expect(page.frameLocator('#dragon-chat-frame').locator('p')).toHaveText('Salon prêt');
 await close.click();
 await expect(panel).toBeHidden();
 expect(widgetNavigations,'deux documents explicites du widget, indépendants du préchargement statique').toHaveLength(2);
 expect(widgetPrefetches.length,'au plus un préchargement HTTP').toBeLessThanOrEqual(1);
 expect({consoleErrors,chatHttpErrors},'aucune erreur console ou HTTP dans le document du widget').toEqual({consoleErrors:[],chatHttpErrors:[]});
 expect(pageErrors,'aucune exception JavaScript sur la page hôte').toEqual([]);
 expect(failedChatRequests,'aucune navigation du widget échouée').toEqual([]);
});


test('Tchat flottant : délai expiré puis réessai explicite sans conserver le document',async({page})=>{
 await page.clock.install();
 let docs=0;
 await page.route('**/chat.html?widget=1',route=>{
  const request=route.request(),navigation=request.isNavigationRequest()&&request.resourceType()==='document';
  if(navigation)docs++;
  const ready=navigation&&docs===2;
  return route.fulfill({contentType:'text/html',body:'<!doctype html><p>'+ (ready?'Salon prêt':'Salon sans réponse') +'</p>'+(ready?'<script>parent.postMessage("dragon-chat-ready",location.origin)</script>':'')});
 });
 await page.goto('http://127.0.0.1:8000/');
 const frame=page.locator('#dragon-chat-frame'),panel=page.locator('#dragon-chat-panel'),fallback=page.locator('#dragon-chat-fallback');
 expect(await frame.getAttribute('src')).toBeNull();
 await page.locator('#dragon-chat-toggle').click();
 await expect(panel).toBeVisible();
 await expect.poll(()=>docs).toBe(1);
 await page.clock.fastForward(12500);
 await expect(fallback).toBeVisible();
 await expect(panel).toHaveAttribute('aria-busy','false');
 expect(await frame.getAttribute('src')).toBeNull();
 await page.locator('#dragon-chat-retry').click();
 await expect(frame).toHaveClass(/chat-ready/);
 await expect(fallback).toBeHidden();
 await expect(page.frameLocator('#dragon-chat-frame').locator('p')).toHaveText('Salon prêt');
 expect(docs).toBe(2);
 await page.locator('#dragon-chat-close').click();
 await expect(panel).toBeHidden();
 expect(await frame.getAttribute('src')).toBeNull();
});

test('Tchat flottant : ouverture indépendante de la musique',async({page})=>{
 await page.addInitScript(()=>{window.__chatAudioPlayCalls=0;const original=HTMLMediaElement.prototype.play;HTMLMediaElement.prototype.play=function(...args){if(this.id==='clan-track')window.__chatAudioPlayCalls++;return original.apply(this,args)}});
 await page.route('**/chat.html?widget=1',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><p>Salon prêt</p><script>parent.postMessage("dragon-chat-ready",location.origin)</script>'}));
 await page.goto('http://127.0.0.1:8000/');
 const playCallsAtLoad=await page.evaluate(()=>window.__chatAudioPlayCalls);
 await expect(page.locator('#clan-audio-toggle')).toBeVisible();
 await expect(page.locator('#clan-track')).toBeHidden();
 await page.locator('#dragon-chat-toggle').click();
 await expect(page.frameLocator('#dragon-chat-frame').locator('p')).toHaveText('Salon prêt');
 expect(await page.evaluate(()=>window.__chatAudioPlayCalls)).toBe(playCallsAtLoad);
 await page.locator('#dragon-chat-close').click();
 await expect(page.locator('#dragon-chat-panel')).toBeHidden();
 await page.locator('#dragon-chat-toggle').click();
 await expect(page.frameLocator('#dragon-chat-frame').locator('p')).toHaveText('Salon prêt');
 expect(await page.evaluate(()=>window.__chatAudioPlayCalls)).toBe(playCallsAtLoad);
});


test('Inscription : le formulaire initial unique présente le pseudo, le tag et la création du compte', async ({ page }) => {
  await page.goto('http://127.0.0.1:8000/chat.html#inscription');
  await expect(page.locator('#signupNickname')).toBeVisible();
  await expect(page.locator('#signupPlayerTag')).toBeVisible();
  await expect(page.locator('#signupForm')).toHaveCount(1);
  await expect(page.locator('#signupForm button')).toHaveCount(1);
  const submitButton = page.locator('#signupForm').getByRole('button', { name: 'Créer mon compte', exact: true });
  await expect(submitButton).toHaveCount(1);
  await expect(submitButton).toBeVisible();
  await expect(submitButton).toHaveText('Créer mon compte');
  await expect(page.locator('#signupNickname')).toHaveAttribute('required', '');
  await expect(page.locator('#signupNickname')).toHaveAttribute('minlength', '2');
  await expect(page.locator('#signupNickname')).toHaveAttribute('maxlength', '24');
  await expect(page.locator('#signupPlayerTag')).toHaveAttribute('required', '');
  await expect(page.locator('#signupPlayerTag')).toHaveAttribute('pattern', '[0289PYLQGRJCUV]{3,15}');
  const source = await page.locator('#signupForm').evaluate(form => form.outerHTML);
  expect(source).toContain('signupNickname');
  expect(source).toContain('signupPlayerTag');
});

test('Tchat V8 : stabilité à froid après actualisation',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await page.route('**/assets/feu-givre.css',async r=>{if(r.request().frame().parentFrame())await new Promise(resolve=>setTimeout(resolve,900));await r.continue()});
 await page.route('**/chat-config.json',r=>r.fulfill({json:{url:'https://cold-chat.invalid',publishableKey:'test'}}));
 await page.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm',r=>r.fulfill({contentType:'application/javascript',body:`
 const uid='11111111-1111-4111-8111-111111111111';
 export function createClient(){return {
 auth:{getUser:async()=>({data:{user:{id:uid}}})},
 rpc:async name=>({data:name==='is_chat_member',error:null}),
 channel:()=>{const c={on:()=>c,subscribe:cb=>{cb('SUBSCRIBED');return c}};return c},
 removeChannel:async()=>{},
 from:table=>{const q={select:()=>q,eq:()=>q,order:()=>q,limit:()=>q,maybeSingle:async()=>({data:null,error:null}),then:resolve=>resolve({data:table==='chat_messages'?Array.from({length:30},(_,i)=>({id:30-i,author_id:uid,body:'Message historique '+i,created_at:'2026-12-13T12:00:00Z'})):[],error:null})};return q}
 }}
 `}));
 await page.addInitScript(()=>{
 if(window===window.top){window.__panelFrames=[];function samplePanel(){const p=document.querySelector('#dragon-chat-panel');if(p&&!p.hidden){const r=p.getBoundingClientRect();window.__panelFrames.push({x:r.x,y:r.y,w:r.width,h:r.height,scroll:window.scrollY});}requestAnimationFrame(samplePanel)}requestAnimationFrame(samplePanel);return;}
 window.__coldFrames=[];
 function sample(){const room=document.querySelector('#room'),feed=document.querySelector('#messages'),send=document.querySelector('#send');if(room&&feed&&send&&getComputedStyle(room).visibility==='visible'&&!room.hidden){const r=send.getBoundingClientRect();window.__coldFrames.push({y:r.y,height:r.height,scroll:feed.scrollTop,max:feed.scrollHeight-feed.clientHeight,ready:document.documentElement.classList.contains('chat-ready')});}requestAnimationFrame(sample)}
 requestAnimationFrame(sample);
 });
 await page.goto('http://127.0.0.1:8000/');
 for(let i=0;i<2;i++){
 if(i)await page.reload();
 await page.locator('#dragon-chat-toggle').click();
 const chat=page.frameLocator('#dragon-chat-frame');
 await expect(chat.locator('html')).toHaveClass(/chat-ready/);
 await expect(chat.locator('#messages article')).toHaveCount(30);
 await expect.poll(()=>chat.locator('body').evaluate(()=>window.__coldFrames.length)).toBeGreaterThan(5);
 const frames=await chat.locator('body').evaluate(()=>window.__coldFrames);
 expect(frames.every(f=>f.ready)).toBe(true);
 expect(Math.max(...frames.map(f=>f.y))-Math.min(...frames.map(f=>f.y))).toBeLessThanOrEqual(2);
 expect(frames.every(f=>Math.abs(f.max-f.scroll)<=2)).toBe(true);
 const panelFrames=await page.evaluate(()=>window.__panelFrames);
 expect(panelFrames.length).toBeGreaterThan(5);
 for(const k of ['x','y','w','h','scroll'])expect(Math.max(...panelFrames.map(f=>f[k]))-Math.min(...panelFrames.map(f=>f[k])),k).toBeLessThanOrEqual(2);
 }
});

for(const scenario of ['guest','config-error','session-error','messages-error']){
test('V8 : affichage initial '+scenario,async({page})=>{
 await page.route('**/chat-config.json',r=>scenario==='config-error'?r.fulfill({status:503,body:'Unavailable'}):r.fulfill({json:{url:'https://ready-chat.invalid',publishableKey:'test'}}));
 await page.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm',r=>r.fulfill({contentType:'application/javascript',body:`
 export function createClient(){return {
 auth:{getUser:async()=>{if('${scenario}'==='session-error')throw Error('session');return {data:{user:'${scenario}'==='guest'?null:{id:'11111111-1111-4111-8111-111111111111'}}}}},
 rpc:async name=>({data:name==='is_chat_member',error:null}),
 channel:()=>{const c={on:()=>c,subscribe:cb=>{cb('SUBSCRIBED');return c}};return c},
 removeChannel:async()=>{},
 from:()=>{const q={select:()=>q,order:()=>q,limit:()=>q,then:resolve=>resolve({data:null,error:{message:'unavailable'}})};return q}
 }}
 `}));
 await page.goto('http://127.0.0.1:8000/');
 await page.locator('#dragon-chat-toggle').click();
 const frame=page.locator('#dragon-chat-frame'),chat=page.frameLocator('#dragon-chat-frame');
 await expect(frame).toHaveClass(/chat-ready/);
 await expect(frame).toBeVisible();
 if(scenario==='guest')await expect(chat.locator('#widgetLogin')).toBeVisible();
 else await expect(chat.locator('#status')).toBeVisible();
 await page.locator('#dragon-chat-close').click();
 await expect(frame).not.toHaveClass(/chat-ready/);
});
}

test('Galerie publique : lecture réelle du SDK sans session ni verrou auth',async({page})=>{
 const pageErrors=[],authRequests=[],galleryRequests=[];
 page.on('pageerror',error=>pageErrors.push(error.message));
 page.on('request',req=>{if(new URL(req.url()).pathname.startsWith('/auth/v1/'))authRequests.push(req.url())});
 await page.addInitScript(()=>{
  window.__galleryAuthLocks=[];
  if(navigator.locks){const request=navigator.locks.request;Object.defineProperty(navigator.locks,'request',{configurable:true,value:function(name,...args){if(String(name).includes('auth-token'))window.__galleryAuthLocks.push(String(name));return request.call(this,name,...args)}})}
 });
 await page.route('**/chat-config.json',r=>r.fulfill({json:{url:'http://127.0.0.1:8000',publishableKey:'test-key'}}));
 // Réponse locale seulement : le client Supabase importé reste réel, sans mock du SDK.
 await page.route(url=>url.pathname==='/rest/v1/clan_gallery',r=>{
  const request=r.request();galleryRequests.push({method:request.method(),headers:request.headers()});
  return r.fulfill({json:[{id:'00000000-0000-4000-8000-000000000001',title:'Souvenir de recette',category:'clips',media_url:'https://example.invalid/recette.mp4',description:'Donnée fictive locale'}]});
 });
 await page.goto('http://127.0.0.1:8000/#galerie');
 await expect(page.locator('#galleryItems article').getByRole('heading',{name:'Souvenir de recette'})).toBeVisible({timeout:15000});
 await expect(page.locator('#galleryItems article a')).toHaveAttribute('href','https://example.invalid/recette.mp4');
 await expect(page.locator('#galleryEmpty')).toBeHidden();
 expect(galleryRequests).toHaveLength(1);
 expect(galleryRequests[0].method).toBe('GET');
 expect(galleryRequests[0].headers.apikey).toBe('test-key');
 expect(galleryRequests[0].headers.authorization).toBe('Bearer test-key');
 expect(authRequests).toEqual([]);
 expect(await page.evaluate(()=>window.__galleryAuthLocks)).toEqual([]);
 expect(pageErrors).toEqual([]);
});

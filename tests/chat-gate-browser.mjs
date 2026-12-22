import { chromium, firefox, webkit } from 'playwright';
import assert from 'node:assert/strict';
const engine=process.env.BROWSER||'chromium',type={chromium,firefox,webkit}[engine];
const browser=await type.launch({headless:true,...(engine==='chromium'&&process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox']}: {})});
const origin=process.env.TEST_ORIGIN||'http://127.0.0.1:4173';
const cases=[['visitor','Rejoins la conversation',false],['pending','Accès membre non activé',false],['unconfirmed','Adresse e-mail à confirmer',false],['suspended','Compte suspendu',false],['unavailable','Tchat temporairement indisponible',false],['rights-error','Tchat temporairement indisponible',false],['messages-error','Tchat temporairement indisponible',false],['empty','La conversation commence ici',true],['conversation',null,true]];
try{
 for(const [width,height] of [[320,620],[390,844],[1440,900]]){
  for(const [scenario,title,send] of cases){
   const page=await browser.newPage({viewport:{width,height},reducedMotion:'reduce'}), rows=scenario==='conversation'?[{id:1,author_id:'other',body:'Bonjour clan',created_at:'2026-12-21T12:00:00Z'}]:[], errors=[];
   let reads=0,writes=0;
   page.on('pageerror',e=>errors.push(e.message));
   await page.exposeFunction('gateRead',()=>{reads++;return [...rows].reverse()});
   await page.exposeFunction('gateWrite',body=>{writes++;rows.push({id:rows.length+1,author_id:'member',body,created_at:'2026-12-21T12:01:00Z'})});
   const sdk=`const mode=${JSON.stringify(scenario)};
    export function createClient(){if(mode==='unavailable')throw Error('Panne simulée');const member=['empty','conversation','messages-error'].includes(mode);
     const user=mode==='visitor'?null:{id:'member',email_confirmed_at:mode==='unconfirmed'?null:'2026-12-21T12:00:00Z'};
     return {auth:{getUser:async()=>({data:{user},error:null}),onAuthStateChange:()=>({})},
      rpc:async name=>({data:name==='is_chat_member'?member:name==='is_chat_banned'&&mode==='suspended',error:mode==='rights-error'&&name==='is_chat_member'?{message:'unavailable'}:null}),
      channel:()=>{const c={on:()=>c,subscribe:cb=>{cb('SUBSCRIBED');return c}};return c},removeChannel:async()=>{},
      from:table=>{const q={select:()=>q,eq:()=>q,order:()=>q,limit:async()=>table==='chat_messages'?(mode==='messages-error'?{data:null,error:{message:'unavailable'}}:{data:await window.gateRead(),error:null}):{data:[],error:null},maybeSingle:async()=>({data:null,error:null}),then:res=>res({data:[],error:null}),insert:async({body})=>{await window.gateWrite(body);return {error:null}}};return q}
     }}`;
   await page.route('**/*',r=>{const u=new URL(r.request().url());if(u.href==='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm')return r.fulfill({contentType:'application/javascript',body:sdk});if(u.origin!==origin)return r.abort();if(u.pathname==='/chat-config.json')return r.fulfill({json:{url:'https://chat-gate.invalid',publishableKey:'test'}});return r.continue()});
   try{
    await page.goto(origin+'/');await page.locator('#dragon-chat-toggle').click();
    const f=page.frameLocator('#dragon-chat-frame');await f.locator('html.chat-ready').waitFor({state:'attached',timeout:12000});
    if(title)await f.getByRole('heading',{name:title,exact:true}).waitFor({state:'visible',timeout:12000});
    else await f.getByText('Bonjour clan',{exact:true}).waitFor({state:'visible'});
    assert.equal(await f.locator('#send').isVisible(),send,scenario+' composer');
    assert(await f.locator('body').evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),scenario+' horizontal overflow');
    if(scenario==='visitor'){
     for(const [label,href] of [['Se connecter','./chat.html'],['Créer un compte','./chat.html#inscription']]){
      const a=f.getByRole('link',{name:label,exact:true});assert(await a.isVisible());assert.equal(await a.getAttribute('href'),href);assert.equal(await a.getAttribute('target'),'_top');assert((await a.boundingBox()).height>=44);
     }
    }
    if(!send){assert.equal(reads,0,'No denied access may read the conversation');assert.equal(writes,0);}
    if(scenario==='empty'){
     const box=f.locator('#send textarea');await box.fill('Premier message de test');await f.locator('#send button').click();
     await f.getByText('Premier message de test',{exact:true}).waitFor({state:'visible'});assert.equal(writes,1);assert.equal(await f.locator('#chat-gate').isVisible(),false);
     await page.locator('#dragon-chat-close').click();await page.locator('#dragon-chat-toggle').click();await f.getByText('Premier message de test',{exact:true}).waitFor({state:'visible'});
     await page.reload();await page.locator('#dragon-chat-toggle').click();await f.getByText('Premier message de test',{exact:true}).waitFor({state:'visible'});assert.equal(writes,1);
    }
    if(scenario==='visitor'&&width===390){
     await f.getByRole('link',{name:'Créer un compte',exact:true}).click();
     await page.waitForURL(origin+'/chat.html#inscription');
     await page.locator('#signupForm').waitFor({state:'visible'});
    }
    assert.deepEqual(errors,[]);
    console.log(engine,width,scenario,'OK');
   }finally{await page.close()}
  }
 }
}finally{await browser.close()}

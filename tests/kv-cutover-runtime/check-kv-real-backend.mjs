// Real disposable Supabase + Workerd, no remote access. The only outbound
// fetches are forwarded from the test HTTPS origin to the local CLI gateway.
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {servePublicSnapshot} from '../../backend/kv-public-edge.mjs';
const require=createRequire(import.meta.url);
const {createReader}=require('../../assets/clan-live.js');
const {warPresentation}=require('../../assets/commandement.js');
assert(process.env.LOCAL_SUPABASE_STATUS,'isolated CLI status required');
const cfg=JSON.parse(await readFile(process.env.LOCAL_SUPABASE_STATUS,'utf8'));
const api=new URL(cfg.API_URL),db=new URL(cfg.DB_URL);
assert.equal(api.origin,'http://127.0.0.1:54321');assert.equal(api.href,api.origin+'/');
assert.equal(db.protocol,'postgresql:');assert.equal(db.hostname,'127.0.0.1');assert.equal(db.port,'54322');assert.equal(db.pathname,'/postgres');
assert(cfg.ANON_KEY&&cfg.SERVICE_ROLE_KEY);
const psql=(...args)=>execFileSync('psql',[db.href,'-X','-v','ON_ERROR_STOP=1',...args],{stdio:['ignore','pipe','pipe']}).toString().trim();
const counter=()=>Number(psql('-Atq','-c',"select attempts from public.clan_kv_daily_budget where day=(now() at time zone 'UTC')::date;")||0);
function setBudget(n){
 assert(Number.isInteger(n)&&n>=0&&n<=450);
 psql('-c',"insert into public.clan_kv_daily_budget(day,attempts) values ((now() at time zone 'UTC')::date,"+n+") on conflict(day) do update set attempts=excluded.attempts;");
}
async function rest(endpoint,key,{method='GET',body}={}){
 const target=new URL(endpoint,api);assert.equal(target.origin,api.origin);
 const r=await fetch(target,{method,headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},redirect:'error',signal:AbortSignal.timeout(10000),...(body===undefined?{}:{body:JSON.stringify(body)})});
 const t=await r.text();let data=null;try{data=JSON.parse(t);}catch{}
 return {status:r.status,ok:r.ok,data};
}
const path='/rest/v1/clan_public_live?id=eq.clan';
const rpc='/rest/v1/rpc/reserve_clan_kv_write';
const t0=Date.now()-4000,iso=n=>new Date(t0+n).toISOString();
const full=(stamp,number)=>({members:{updatedAt:iso(stamp),clan:{members:number},members:Array.from({length:number},(_,i)=>({tag:'#TEST'+i})),warStatus:'available',warUpdatedAt:iso(stamp),currentWar:{state:'inWar',clan:{stars:1}}},wars:{},progress:{}});
const war=(stamp,score,fullStamp=-1000)=>({checkedAt:iso(stamp),fullUpdatedAt:iso(fullStamp),warUpdatedAt:iso(stamp),warStatus:'available',currentWar:{state:'inWar',clan:{stars:score}},delta:{}});
const fixture=async patch=>{const r=await rest(path,cfg.SERVICE_ROLE_KEY,{method:'PATCH',body:patch});assert(r.ok,'fixture update HTTP '+r.status);};
const pause=()=>new Promise(resolve=>setTimeout(resolve,200));
const notify='notification-test-'.repeat(3),bootstrap='bootstrap-test-'.repeat(3);
const dir=await mkdtemp(join(process.env.RUNNER_TEMP||process.cwd(),'order-local-'));
let mf,checks=0,hold=null,sourceDown=false,sourceReads=0,budgetCalls=0;
const check=(label)=>{checks++;console.log('PASS '+label);};
const defer=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
async function relayToLocal(request){
 const external=new URL(request.url);assert.equal(external.origin,'https://source.example.invalid');
 assert([path.split('?')[0],rpc].includes(external.pathname));
 const target=new URL(external.pathname+external.search,api);assert.equal(target.origin,api.origin);
 const h={};
 for(const n of ['apikey','Authorization','Content-Type','Accept']){const v=request.headers.get(n);if(v)h[n]=v;}
 if(external.pathname===rpc){
  assert.equal(request.method,'POST');assert(h.apikey===cfg.SERVICE_ROLE_KEY,'incorrect local service-role API key');assert(h.Authorization==='Bearer '+cfg.SERVICE_ROLE_KEY,'incorrect local service-role authorization');budgetCalls++;
 }else{
  assert.equal(request.method,'GET');assert(h.apikey===cfg.ANON_KEY,'incorrect local public API key');assert.equal(h.Authorization,undefined);assert.equal(external.searchParams.get('id'),'eq.clan');
  assert(['war','full','fullAt:full->members->>updatedAt,warAt:war->>checkedAt'].includes(external.searchParams.get('select')));sourceReads++;
  if(sourceDown)return new Response(null,{status:503});
 }
 // Real PostgREST response from disposable Supabase; only transport adaptation.
 const real=await fetch(target,{method:request.method,headers:h,redirect:'error',signal:AbortSignal.timeout(10000),...(request.method==='POST'?{body:await request.text()}:{})});
 const body=await real.arrayBuffer();
 const response=new Response(body,{status:real.status,headers:{'Content-Type':real.headers.get('Content-Type')||'application/json'}});
 if(!real.ok){let code='none';try{const data=JSON.parse(new TextDecoder().decode(body));if(typeof data.code==='string'&&/^[A-Z0-9]{5,12}$/.test(data.code))code=data.code;}catch{}
  console.log('local upstream '+(external.pathname===rpc?'reservation':'public read')+': HTTP '+real.status+' / '+code);
 }
 if(hold&&external.pathname!==rpc&&external.searchParams.get('select')==='war'){
  const gate=hold;hold=null;gate.started.resolve();await gate.resume.promise;
 }
 return response;
}
function runtime(boot){
 const opts=convertV4MiniflareOptions({
  modules:['kv-ordered-worker','kv-ordered-notification-handler','kv-webhook-ordered','kv-ordered-durable-object','kv-ordered-writer','kv-budget-adapter','kv-ordered-reconciliation'].map(name=>({type:'ESModule',path:'backend/'+name+'.mjs'})),
  modulesRoot:process.cwd(),compatibilityDate:'2026-12-23',
  kvNamespaces:{CLAN_PUBLIC_KV:'test-local-kv'},
  durableObjects:{CLAN_KV_PUBLISHER:{className:'ClanKvPublisher',useSQLite:true}},
  cf:false,outboundService:relayToLocal,
  bindings:{NOTIFY_TOKEN:notify,BOOTSTRAP_TOKEN:bootstrap,BOOTSTRAP_ENABLED:boot?'true':'false',
   SUPABASE_URL:'https://source.example.invalid',SUPABASE_PUBLISHABLE_KEY:cfg.ANON_KEY,SUPABASE_SERVICE_ROLE_KEY:cfg.SERVICE_ROLE_KEY}
 });
 return new Miniflare({...opts,resourcePersistencePath:dir});
}
const req=(route,token=notify)=>mf.dispatchFetch('https://worker.invalid'+route,{method:'POST',headers:{Authorization:'Bearer '+token}});
async function expectStatus(p,status){const r=await p;assert.equal(r.status,status);}
async function val(kind){const kv=await mf.getKVNamespace('CLAN_PUBLIC_KV');return JSON.parse(await kv.get(kind));}
try{
 for(const f of ['clan-public-live.sql','kv-budget.sql'])psql('-f','backend/'+f);
 psql('-f','tests/check-kv-budget.sql'); // exact existing SQL proving 450 sequential reservations; rolled back
 psql('-c',"notify pgrst,'reload schema';");
 // Insert real row in fixture using SQL with no remote credentials. Service role
 // updates are then carried out over the real local REST interface.
 const data=JSON.stringify(full(-1000,43)).replaceAll("'","''"),w=JSON.stringify(war(0,1)).replaceAll("'","''");
 psql('-c',"insert into public.clan_public_live(id,\"full\",war) values ('clan','"+data+"'::jsonb,'"+w+"'::jsonb);");
 let publicResult;
 for(let i=0;i<50;i++){publicResult=await rest(path+'&select=war',cfg.ANON_KEY);if(publicResult.ok)break;await pause();}
 assert(publicResult.ok&&publicResult.data.length===1&&publicResult.data[0].war.currentWar.clan.stars===1);
 const denied=await rest(path,cfg.ANON_KEY,{method:'PATCH',body:{war:war(1000,999)}});
 assert([401,403].includes(denied.status),'public write not denied '+denied.status);
 // PostgREST may hide a revoked function from the active role (404/PGRST202).
 // Establish that the exact endpoint exists and is callable by service_role;
 // only tolerate the narrowly known schema-cache error while startup reloads.
 const safeCode=r=>typeof r.data?.code==='string'&&/^[A-Z0-9]{5,12}$/.test(r.data.code)?r.data.code:'none';
 const description=r=>'HTTP '+r.status+' / '+safeCode(r);
 assert.equal(counter(),0);
 let serviceProbe;
 for(let i=0;i<20;i++){
  serviceProbe=await rest(rpc,cfg.SERVICE_ROLE_KEY,{method:'POST',body:{}});
  if(!(serviceProbe.status===404&&safeCode(serviceProbe)==='PGRST202'))break;
  assert.equal(counter(),0,'startup missing-RPC response changed counter');
  await pause();
 }
 console.log('service_role RPC probe: '+description(serviceProbe));
 assert(serviceProbe.status===200&&serviceProbe.data===true,'service_role reservation not exposed: '+description(serviceProbe));
 assert.equal(counter(),1,'service_role RPC did not actually reserve');
 const anonProbe=await rest(rpc,cfg.ANON_KEY,{method:'POST',body:{}});
 console.log('anonymous RPC probe: '+description(anonProbe));
 assert(!anonProbe.ok&&([401,403].includes(anonProbe.status)||(anonProbe.status===404&&safeCode(anonProbe)==='PGRST202')),
  'anonymous budget call not denied: '+description(anonProbe));
 assert.equal(counter(),1,'anonymous reservation changed private SQL counter');
 const privateProbe=await rest('/rest/v1/clan_kv_daily_budget',cfg.ANON_KEY);
 console.log('anonymous budget table probe: '+description(privateProbe));
 assert(!privateProbe.ok&&([401,403].includes(privateProbe.status)||(privateProbe.status===404&&safeCode(privateProbe)==='PGRST205')),
  'anonymous private budget query not denied: '+description(privateProbe));
 // Probe service_role again after any hidden endpoint, rule out global cache miss.
 const serviceAfter=await rest(rpc,cfg.SERVICE_ROLE_KEY,{method:'POST',body:{}});
 assert(serviceAfter.status===200&&serviceAfter.data===true,'service_role reservation disappeared: '+description(serviceAfter));
 assert.equal(counter(),2,'denial verification changed counter unexpectedly');
 // Explicit fixture reset, same disposable DB only. Subsequent publication
 // checks count actual attempts starting at zero.
 setBudget(0);
 check('public RLS read only, reservation private, original 450 sequential SQL checks');
 mf=runtime(true);
 await expectStatus(req('/internal/bootstrap/war',notify),401);
 await expectStatus(req('/internal/bootstrap/war',bootstrap),204);
 await expectStatus(req('/internal/bootstrap/full',bootstrap),204);
 await expectStatus(req('/notify/war','wrong'),401);assert.equal(sourceReads,0);
 check('real Workerd bootstrap and authenticated notification gate');
 const gate={started:defer(),resume:defer()};hold=gate;
 const older=req('/notify/war');
 try {
  await Promise.race([gate.started.promise,new Promise((_,reject)=>setTimeout(()=>reject(Error('old source read timeout')),10000))]);
  await fixture({war:war(1000,2)});
  await expectStatus(req('/notify/war'),204);
 }finally{gate.resume.resolve();}
 await expectStatus(older,204);
 assert.equal((await val('war')).payload.currentWar.clan.stars,2);
 assert.equal(counter(),1);assert.equal(budgetCalls,1);check('concurrent old real PostgREST response cannot overwrite newest score');
 await expectStatus(req('/notify/war'),204);assert.equal(counter(),1);
 await expectStatus(req('/notify/full'),204);assert.equal(counter(),2);assert.equal((await val('full')).payload.members.members.length,43);check('duplicate not charged, independent full snapshot');
 await mf.dispose();mf=null;mf=runtime(false);
 await expectStatus(req('/internal/bootstrap/full',bootstrap),404);
 await fixture({war:war(0,1)});await expectStatus(req('/notify/war'),204);
 assert.equal((await val('war')).payload.currentWar.clan.stars,2);assert.equal(counter(),2);check('durable cursor survives Workerd restart and older authoritative notification');
 // Deliberately omit both webhook notifications; invoke the actual Worker scheduled handler.
 await fixture({war:war(1500,8,1500),full:full(1500,44)});
 await new Promise(r=>setTimeout(r,1200));
 const scheduled=await mf.getWorker();
 await scheduled.scheduled({cron:'1-59/5 * * * *',scheduledTime:Date.now()});
 assert.equal((await val('war')).payload.currentWar.clan.stars,8);assert.equal((await val('full')).payload.members.members.length,44);assert.equal(counter(),4);
 const preReads=sourceReads,preBudget=budgetCalls;
 await scheduled.scheduled({cron:'1-59/5 * * * *',scheduledTime:Date.now()});
 assert.equal(sourceReads,preReads+1);assert.equal(budgetCalls,preBudget);assert.equal(counter(),4);
 check('scheduled lost notifications recovered on both keys; unchanged cycle metadata-only, zero budget');
 // Start one below cap, real reservation advances to 450 and no subsequent
 // full/war write is emitted. Synthetic SQL counter setup is explicit.
 setBudget(449);await new Promise(r=>setTimeout(r,1200));
 await fixture({war:war(2000,3)});await expectStatus(req('/notify/war'),204);assert.equal(counter(),450);
 await new Promise(r=>setTimeout(r,1200));
 await fixture({war:war(3000,4,3000),full:full(3000,45)});
 await expectStatus(req('/notify/war'),503);await expectStatus(req('/notify/full'),503);
 assert.equal(counter(),450);assert.equal((await val('war')).payload.currentWar.clan.stars,3);
 assert.equal((await val('full')).payload.members.members.length,44);check('450 hard cap shared by real Workerd full and war publication, last valid data preserved');
 // Additional independent contention proof against real PostgREST RPC.
 setBudget(448);
 const reservations=await Promise.all(Array.from({length:12},()=>rest(rpc,cfg.SERVICE_ROLE_KEY,{method:'POST',body:{}})));
 assert(reservations.every(x=>x.ok&&typeof x.data==='boolean'));
 assert.equal(reservations.filter(x=>x.data===true).length,2);assert.equal(counter(),450);
 check('real SQL/PostgREST concurrent reservations grant precisely remaining 2 of 12');
 sourceDown=true;const beforeBudget=budgetCalls;await expectStatus(req('/notify/full'),503);
 assert.equal(beforeBudget,budgetCalls);assert.equal((await val('full')).payload.members.members.length,44);sourceDown=false;
 check('source read outage does not spend KV budget or replace published data');
 // Original public edge reader + original browser data reader, with real
 // local KV binding. Static data fixture represents the independent Pages path.
 const kv=await mf.getKVNamespace('CLAN_PUBLIC_KV');let now=Date.now(),offline=false,statics=0;
 const cache={match:async()=>undefined,put:async()=>{}};
 const getEdge=(kind)=>servePublicSnapshot(new Request('https://pages.invalid/api/clan-live/'+kind),{kv:offline?{get:async()=>{throw Error('offline');}}:kv,cache,now});
 const fetcher=async url=>{
  if(url.startsWith('./api/clan-live/'))return getEdge(url.split('/').pop());
  assert(url.startsWith('./data/members.json'));statics++;return Response.json(full(-5000,42).members);
 };
 const warm=createReader({fetcher,now:()=>now,edge:true});
 let current=await warm.read();assert.equal(current.live,true);assert.equal(current.members.members.length,44);assert.equal(current.members.currentWar.clan.stars,3);assert.equal(statics,0);
 now+=31*60000;await expectStatus(getEdge('war'),503);await expectStatus(getEdge('full'),503);
 current=await warm.read();assert.equal(current.members.warStatus,'unavailable');
 assert.equal(warPresentation({state:'inWar',startTime:'20261223T000000.000Z',endTime:'20261225T000000.000Z'},current.members.warStatus,Date.parse(current.members.warUpdatedAt),now,15*60000),'unconfirmed');
 const cold=createReader({fetcher,now:()=>now,edge:true});current=await cold.read();
 assert.equal(current.live,false);assert.equal(current.members.members.length,42);
 offline=true;const outage=createReader({fetcher,now:()=>now,edge:true});current=await outage.read();assert.equal(current.live,false);assert.equal(current.members.members.length,42);assert.equal(statics,2);
 check('original edge reader and browser fallback use independent static fixture on stale/error, no EN LIVE');
 // Test the production-poll-only wrapper through the exact same real disposable
 // Supabase and Workerd, in fresh SQLite and KV storage. No public notification route.
 await mf.dispose();mf=null;setBudget(0);
 await fixture({full:full(4000,45),war:war(4000,10,4000)});
 function privateRuntime(boot){
  const opts=convertV4MiniflareOptions({
   modules:['kv-private-worker','kv-private-handler','kv-ordered-reconciliation','kv-ordered-notification-handler','kv-webhook-ordered','kv-ordered-durable-object','kv-ordered-writer','kv-budget-adapter'].map(name=>({type:'ESModule',path:'backend/'+name+'.mjs'})),
   modulesRoot:process.cwd(),compatibilityDate:'2026-12-23',
   kvNamespaces:{CLAN_PUBLIC_KV:'test-private-local-kv'},
   durableObjects:{CLAN_KV_PUBLISHER:{className:'ClanKvPublisher',useSQLite:true}},
   cf:false,outboundService:relayToLocal,
   bindings:{BOOTSTRAP_ENABLED:boot?'true':'false',SUPABASE_URL:'https://source.example.invalid',SUPABASE_PUBLISHABLE_KEY:cfg.ANON_KEY,SUPABASE_SERVICE_ROLE_KEY:cfg.SERVICE_ROLE_KEY}
  });
  return new Miniflare({...opts,resourcePersistencePath:join(dir,'private')});
 }
 const wake=async()=>{const stub=await mf.getWorker();await stub.scheduled({cron:'* * * * *',scheduledTime:Date.now()});};
 mf=privateRuntime(false);await expectStatus(req('/notify/war'),404);await wake();assert.equal(counter(),0);
 await mf.dispose();mf=null;mf=privateRuntime(true);await wake();
 assert.equal(counter(),2);assert.equal((await val('war')).payload.currentWar.clan.stars,10);
 assert.equal((await val('full')).payload.members.members.length,45);
 await mf.dispose();mf=null;mf=privateRuntime(false);
 const beforePrivateRead=sourceReads;await wake();assert.equal(sourceReads,beforePrivateRead+1);assert.equal(counter(),2);
 await new Promise(r=>setTimeout(r,1200));await fixture({war:war(5000,11,4000)});
 await wake();assert.equal(counter(),3);assert.equal((await val('war')).payload.currentWar.clan.stars,11);
 assert.equal((await val('full')).payload.members.members.length,45);
 check('private production scheduler with real disposable RLS/SQL: no public route, explicit bootstrap, unchanged metadata-only after restart and one-key advance');
 console.log(checks+' genuine local Supabase + Workerd + original reader groups passed');
}finally{
 // Never print credentials or raw response payloads.
 if(mf)await mf.dispose();
 await rm(dir,{recursive:true,force:true});
}


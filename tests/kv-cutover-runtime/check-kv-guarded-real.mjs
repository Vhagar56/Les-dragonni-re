// Real disposable Supabase/PostgREST, Workerd SQLite and KV. Only local gateway.
// Never print keys, tokens, SQL output payloads, or response bodies.
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {createHash,randomBytes,createHmac} from 'node:crypto';
import {join} from 'node:path';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
assert(process.env.LOCAL_SUPABASE_STATUS);
const cfg=JSON.parse(await readFile(process.env.LOCAL_SUPABASE_STATUS,'utf8'));
const api=new URL(cfg.API_URL),db=new URL(cfg.DB_URL);
assert.equal(api.origin,'http://127.0.0.1:54321');assert.equal(api.href,api.origin+'/');
assert.equal(db.protocol,'postgresql:');assert.equal(db.hostname,'127.0.0.1');assert.equal(db.port,'54322');assert.equal(db.pathname,'/postgres');
assert(cfg.ANON_KEY&&cfg.SERVICE_ROLE_KEY&&cfg.JWT_SECRET,'disposable fixture status missing required keys');
const psql=(...args)=>{
 const r=spawnSync('psql',[db.href,'-X','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose',...args],{stdio:['ignore','pipe','pipe'],encoding:'utf8'});
 if(r.status===0)return r.stdout.trim();
 const filename=args[0]==='-f'&&/^(backend|tests)\/[a-z0-9-]+\.sql$/.test(args[1])?args[1]:'fixture check';
 const stderr=r.stderr||'';
 const state=stderr.match(/ERROR:\s+([A-Z0-9]{5}):/)?.[1]||'unknown';
 // Static guard migration has no token, payload or credential. Print only its
 // first error line after clearing any configured credential or URL pattern.
 if(filename==='backend/kv-budget-guard.sql'){
  const errors=stderr.split(/\r?\n/).filter(l=>/\b(ERROR|FATAL|error):/i.test(l));
  let safe=errors[0]||stderr.split(/\r?\n/).find(l=>l.trim())||'no stderr';
  for(const v of Object.values(cfg))if(typeof v==='string'&&v.length>=8)safe=safe.split(v).join('[redacted]');
  safe=safe.replace(/(?:postgres(?:ql)?|https?):\/\/\S+|eyJ[A-Za-z0-9._-]+|sb_(?:secret|publishable)_[A-Za-z0-9_-]+/gi,'[redacted]');
  console.log('Static guard migration only: '+safe.slice(0,400)+' / process status '+r.status);
 }
 throw Error('local SQL failed at '+filename+' / SQLSTATE '+state+'; payload suppressed');
};
const counter=()=>Number(psql('-Atq','-c',"select attempts from public.clan_kv_daily_budget where day=(now() at time zone 'UTC')::date;")||0);
const setBudget=n=>{assert(Number.isInteger(n)&&n>=0&&n<=450);psql('-c',"insert into public.clan_kv_daily_budget(day,attempts) values ((now() at time zone 'UTC')::date,"+n+") on conflict(day) do update set attempts=excluded.attempts;");};
const key=()=>randomBytes(32).toString('hex'),token=key(),rotated=key(),wrong=key();
const digest=t=>createHash('sha256').update(t).digest('hex');
const provision=(t,enabled)=>psql('-c',"insert into clan_budget_private.worker_token(id,digest,enabled) values(true,decode('"+digest(t)+"','hex'),"+enabled+") on conflict(id) do update set digest=excluded.digest,enabled=excluded.enabled;");
const jwtPart=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
const jwtPayload=jwtPart({alg:'HS256',typ:'JWT'})+'.'+jwtPart({aud:'authenticated',role:'authenticated',sub:'b011df7c-3776-46fb-9c33-9dc162f957a1',iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+3600});
const authenticated=jwtPayload+'.'+createHmac('sha256',cfg.JWT_SECRET).update(jwtPayload).digest('base64url');
const rpc='/rest/v1/rpc/reserve_clan_kv_write', guarded=rpc+'_guarded', source='/rest/v1/clan_public_live';
const safeCode=r=>typeof r.data?.code==='string'&&/^[A-Z0-9]{5,12}$/.test(r.data.code)?r.data.code:'none';
const describe=r=>'HTTP '+r.status+' / '+safeCode(r);
const pause=(ms=200)=>new Promise(resolve=>setTimeout(resolve,ms));
let checks=0;const check=l=>{checks++;console.log('PASS '+l)};
async function rest(path,{role='anon',supplied,method='POST',profile}={}){
 const target=new URL(path,api);assert.equal(target.origin,api.origin);
 const isService=role==='service',key=isService?cfg.SERVICE_ROLE_KEY:cfg.ANON_KEY;
 const headers={apikey:key,'Content-Type':'application/json'};
 if(role==='authenticated')headers.Authorization='Bearer '+authenticated;
 else if(isService)headers.Authorization='Bearer '+key;
 if(supplied!==undefined)headers['x-clan-budget-token']=supplied;
 if(profile)headers['Accept-Profile']=profile;
 const r=await fetch(target,{method,headers,redirect:'error',signal:AbortSignal.timeout(10000),...(method==='POST'?{body:'{}'}:{})});
 let data=null;try{data=await r.json();}catch{}
 return {status:r.status,ok:r.ok,data};
}
function allowed(r){assert(r.status===200&&typeof r.data==='boolean','valid endpoint failed: '+describe(r));return r.data;}
function denied(r,{hidden=false}={}){assert(!r.ok&&(([401,403].includes(r.status)&&safeCode(r)==='42501')||(hidden&&r.status===404&&safeCode(r)==='PGRST202')),'unauthorized RPC not safely denied: '+describe(r));}
const dir=await mkdtemp(join(process.env.RUNNER_TEMP||process.cwd(),'guarded-local-'));
let mf,fullAt,warAt,fullCount=43,stars=1,guardRequests=0,sourceReads=0,budgetStatus=0,sourceDown=false;
const stamp=()=>new Date().toISOString();
const full=()=>({members:{updatedAt:fullAt,clan:{members:fullCount},members:Array.from({length:fullCount},(_,i)=>({tag:'#TEST'+i})),warStatus:'available',warUpdatedAt:fullAt,currentWar:{state:'inWar',clan:{stars}}},wars:{},progress:{}});
const war=()=>({checkedAt:warAt,fullUpdatedAt:fullAt,warUpdatedAt:warAt,warStatus:'available',currentWar:{state:'inWar',clan:{stars}},delta:{}});
const json=v=>JSON.stringify(v).replaceAll("'","''");
const fixture=()=>psql('-c',"insert into public.clan_public_live(id,\"full\",war) values('clan','"+json(full())+"'::jsonb,'"+json(war())+"'::jsonb) on conflict(id) do update set \"full\"=excluded.\"full\",war=excluded.war");
async function relay(request){
 const external=new URL(request.url);assert.equal(external.origin,'https://source.example.invalid');
 assert([source,guarded].includes(external.pathname),'unexpected upstream or legacy fallback');
 const target=new URL(external.pathname+external.search,api);assert.equal(target.origin,api.origin);
 const h={};for(const n of ['apikey','Authorization','Content-Type','Accept','x-clan-budget-token']){const v=request.headers.get(n);if(v)h[n]=v;}
 assert(h.apikey===cfg.ANON_KEY,'Worker must carry only public API key');assert.equal(h.Authorization,undefined,'Worker must carry no bearer role key');
 if(external.pathname===guarded){
  assert.equal(request.method,'POST');assert(typeof h['x-clan-budget-token']==='string'&&h['x-clan-budget-token'].length===64,'guard token absent');guardRequests++;
 }else{
  assert.equal(request.method,'GET');assert.equal(h['x-clan-budget-token'],undefined);sourceReads++;
  if(sourceDown)return new Response(null,{status:503});
 }
 const real=await fetch(target,{method:request.method,headers:h,redirect:'error',signal:AbortSignal.timeout(10000),...(request.method==='POST'?{body:await request.text()}:{})});
 if(external.pathname===guarded)budgetStatus=real.status;
 return new Response(await real.arrayBuffer(),{status:real.status,headers:{'Content-Type':real.headers.get('Content-Type')||'application/json'}});
}
function runtime(boot,secret=token){
 return new Miniflare({...convertV4MiniflareOptions({
  modules:['kv-private-worker','kv-private-handler','kv-ordered-reconciliation','kv-ordered-notification-handler','kv-webhook-ordered','kv-ordered-durable-object','kv-ordered-writer','kv-budget-adapter'].map(name=>({type:'ESModule',path:'backend/'+name+'.mjs'})),
  modulesRoot:process.cwd(),compatibilityDate:'2026-12-23',
  kvNamespaces:{CLAN_PUBLIC_KV:'guarded-local-kv'},
  durableObjects:{CLAN_KV_PUBLISHER:{className:'ClanKvPublisher',useSQLite:true}},
  cf:false,outboundService:relay,
  // No service role key in guarded Worker bindings.
  bindings:{BOOTSTRAP_ENABLED:boot?'true':'false',SUPABASE_URL:'https://source.example.invalid',SUPABASE_PUBLISHABLE_KEY:cfg.ANON_KEY,BUDGET_AUTH_MODE:'guarded',CLAN_BUDGET_TOKEN:secret}
 }),resourcePersistencePath:dir});
}
const wake=async()=>{const stub=await mf.getWorker();await stub.scheduled({cron:'* * * * *',scheduledTime:Date.now()});};
const val=async kind=>JSON.parse(await (await mf.getKVNamespace('CLAN_PUBLIC_KV')).get(kind));
try{
 assert.equal(psql('-Atq','-c','select current_user;'),'postgres');
 const pgVersion=psql('-Atq','-c',"select current_setting('server_version_num');");
 assert(/^[0-9]{6}$/.test(pgVersion),'unexpected fixture PostgreSQL version');
 console.log('Disposable PostgreSQL version '+pgVersion+' / explicit postgres role preflight confirmed');
 for(const f of ['clan-public-live.sql','kv-budget.sql','kv-budget-guard.sql'])psql('-f','backend/'+f);
 psql('-f','tests/check-kv-budget.sql');
 psql('-c',"notify pgrst,'reload schema';");
 assert.equal(psql('-Atq','-c',"select (not rolcanlogin and not rolsuper and not rolcreaterole and not rolcreatedb and not rolbypassrls and not rolinherit)::text from pg_roles where rolname='clan_budget_guard_owner';"),'true');
 assert.equal(psql('-Atq','-c',"select (not has_table_privilege('clan_budget_guard_owner','public.clan_kv_daily_budget','SELECT') and not has_table_privilege('anon','clan_budget_private.worker_token','SELECT') and not has_schema_privilege('clan_budget_guard_owner','clan_budget_private','CREATE') and not has_function_privilege('anon','public.reserve_clan_kv_write()','EXECUTE'))::text;"),'true');
 check('original sequential cap and least-privilege NOLOGIN SQL role');
 // Prove endpoint exists and is callable once provisioned, then test denials.
 provision(token,true);
 let probe;
 for(let i=0;i<30;i++){
  probe=await rest(guarded,{supplied:token});
  if(!(probe.status===404&&safeCode(probe)==='PGRST202'))break;
  assert.equal(counter(),0);await pause();
 }
 assert.equal(allowed(probe),true);assert.equal(counter(),1);
 for(const supplied of [undefined,'',wrong,'x'.repeat(65),'F'.repeat(64)])denied(await rest(guarded,{supplied}));
 denied(await rest(rpc),{hidden:true});
 denied(await rest(guarded,{role:'service',supplied:token}),{hidden:true});
 denied(await rest(guarded,{role:'authenticated',supplied:token}),{hidden:true});
 assert.equal(counter(),1);
 const noGet=await rest(guarded,{supplied:token,method:'GET'});assert(!noGet.ok,'GET reservation allowed');
 const table=await rest('/rest/v1/worker_token',{method:'GET',profile:'clan_budget_private'});
 assert(table.status===406&&safeCode(table)==='PGRST106','private schema exposed: '+describe(table));
 const publicBudget=await rest('/rest/v1/clan_kv_daily_budget',{method:'GET'});
 assert(!publicBudget.ok,'budget table readable');
 assert.equal(counter(),1);
 assert.equal(allowed(await rest(rpc,{role:'service'})),true);assert.equal(counter(),2);
 check('real PostgREST guarded grant, wrong/missing/malformed/GET, excluded roles, private schema and original RPC');
 provision(rotated,true);denied(await rest(guarded,{supplied:token}));assert.equal(counter(),2);
 assert.equal(allowed(await rest(guarded,{supplied:rotated})),true);
 provision(rotated,false);denied(await rest(guarded,{supplied:rotated}));assert.equal(counter(),3);
 check('rotation and disabled token fail immediately; no unauthorized count');
 provision(token,true);setBudget(448);
 const claims=await Promise.all(Array.from({length:12},(_,i)=>i%2===0?rest(guarded,{supplied:token}):rest(rpc,{role:'service'})));
 assert(claims.every(x=>x.ok&&typeof x.data==='boolean'),'authorized mixed concurrency returned error');
 assert.equal(claims.filter(x=>x.data===true).length,2);assert.equal(counter(),450);
 denied(await rest(guarded,{supplied:wrong}));assert.equal(counter(),450);
 check('real simultaneous old and new HTTP reservations share hard cap: exactly 2 of 12 granted');
 setBudget(0);fullAt=warAt=stamp();fixture();
 mf=runtime(false);assert.equal((await mf.dispatchFetch('https://worker.invalid/notify/war',{method:'POST'})).status,404);
 await wake();assert.equal(counter(),0);assert.equal(guardRequests,0);
 await mf.dispose();mf=null;mf=runtime(true);await wake();
 assert.equal(counter(),2);assert.equal((await val('full')).updated_at,fullAt);assert.equal((await val('war')).updated_at,warAt);
 await mf.dispose();mf=null;mf=runtime(false);
 const prevReads=sourceReads,prevGuard=guardRequests;await wake();assert.equal(sourceReads,prevReads+1);assert.equal(guardRequests,prevGuard);
 await pause(1200);const oldWar=warAt;warAt=stamp();stars=2;fixture();provision(rotated,true);
 await wake();assert.equal(counter(),2);assert([401,403].includes(budgetStatus));assert.equal((await val('war')).updated_at,oldWar);
 await mf.dispose();mf=null;mf=runtime(false,rotated);await wake();
 assert.equal(counter(),3);assert.equal((await val('war')).updated_at,warAt);
 const lastWar=warAt;await pause(1200);warAt=stamp();stars=3;fixture();provision(rotated,false);
 await wake();assert.equal(counter(),3);assert.equal((await val('war')).updated_at,lastWar);
 check('actual private Workerd guarded-only scheduled bootstrap, metadata-only, rotation resumes, disabled preserves last value');
 provision(rotated,true);setBudget(450);await pause(1200);await wake();assert.equal(counter(),450);assert.equal((await val('war')).updated_at,lastWar);
 sourceDown=true;const pre=guardRequests;await wake();assert.equal(guardRequests,pre);assert.equal((await val('war')).updated_at,lastWar);
 check('hard cap and source outage preserve last verified KV; no unauthorized retry/legacy key');
 console.log(checks+' genuine guarded Supabase/PostgREST and private Workerd test groups passed');
}finally{if(mf)await mf.dispose();await rm(dir,{recursive:true,force:true});}

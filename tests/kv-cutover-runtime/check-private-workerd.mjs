import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
const dir=await mkdtemp(join(process.cwd(),'private-worker-test-'));
const t=Date.now(),iso=offset=>new Date(t+offset).toISOString();
let mf,fullAt=iso(0),warAt=iso(0),reads=0,metadata=0,budget=0;
const cols='fullAt:full->members->>updatedAt,warAt:war->>checkedAt';
async function localSource(request){
 const u=new URL(request.url);assert.equal(u.origin,'https://source.example.invalid');
 if(u.pathname==='/rest/v1/rpc/reserve_clan_kv_write'){
  assert.equal(request.method,'POST');assert.equal(request.headers.get('apikey'),'fake-server');budget++;return Response.json(true);
 }
 assert.equal(u.pathname,'/rest/v1/clan_public_live');assert.equal(request.headers.get('apikey'),'fake-public');
 const select=u.searchParams.get('select');if(select===cols){metadata++;return Response.json([{fullAt,warAt}]);}
 reads++;
 if(select==='full')return Response.json([{full:{members:{updatedAt:fullAt},synthetic:true}}]);
 if(select==='war')return Response.json([{war:{checkedAt:warAt,synthetic:true}}]);
 throw Error('unexpected source');
}
function runtime(boot){return new Miniflare({...convertV4MiniflareOptions({
 modules:['kv-private-worker','kv-private-handler','kv-ordered-reconciliation','kv-ordered-notification-handler','kv-webhook-ordered','kv-ordered-durable-object','kv-ordered-writer','kv-budget-adapter'].map(name=>({type:'ESModule',path:'backend/'+name+'.mjs'})),
 modulesRoot:process.cwd(),compatibilityDate:'2026-12-23',
 kvNamespaces:{CLAN_PUBLIC_KV:'only-fictitious-kv'},durableObjects:{CLAN_KV_PUBLISHER:{className:'ClanKvPublisher',useSQLite:true}},
 cf:false,outboundService:localSource,bindings:{BOOTSTRAP_ENABLED:boot?'true':'false',SUPABASE_URL:'https://source.example.invalid',SUPABASE_PUBLISHABLE_KEY:'fake-public',SUPABASE_SERVICE_ROLE_KEY:'fake-server'}
}),resourcePersistencePath:dir});}
async function wake(){return (await mf.getWorker()).scheduled({cron:'* * * * *',scheduledTime:Date.now()});}
async function get(kind){const kv=await mf.getKVNamespace('CLAN_PUBLIC_KV');return JSON.parse(await kv.get(kind));}
try{
 mf=runtime(false);assert.equal((await mf.dispatchFetch('https://worker.invalid/notify/war',{method:'POST'})).status,404);
 await wake();assert.equal(metadata,1);assert.equal(reads,0);assert.equal(budget,0);
 await mf.dispose();mf=runtime(true);await wake();assert.equal(metadata,2);assert.equal(reads,2);assert.equal(budget,2);
 assert.equal((await get('war')).updated_at,warAt);assert.equal((await get('full')).updated_at,fullAt);
 await mf.dispose();mf=runtime(false);await wake();assert.equal(metadata,3);assert.equal(reads,2);assert.equal(budget,2);
 await new Promise(r=>setTimeout(r,1200));warAt=iso(1000);await wake();assert.equal(metadata,4);assert.equal(reads,3);assert.equal(budget,3);assert.equal((await get('war')).updated_at,warAt);assert.equal((await get('full')).updated_at,fullAt);
 console.log('Private scheduler actual Workerd/SQLite/KV: no public route, explicit scheduled bootstrap, persistent cursor across restarts, metadata-only unchanged cycle, one-key advance — passed.');
}finally{if(mf)await mf.dispose();await rm(dir,{recursive:true,force:true});}


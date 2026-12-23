import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
const data=await mkdtemp(join(process.cwd(),'local-workerd-'));
const notify='notification-test-'.repeat(2),bootstrap='bootstrap-test-'.repeat(3);
const clock=Date.now(),iso=ms=>new Date(clock+ms).toISOString();
let mf, assertions=0, reads=[], reservations=[];
function options(enabled){
 reads=[];reservations=[];
 return {
  modules:['kv-ordered-worker','kv-ordered-notification-handler','kv-webhook-ordered','kv-ordered-durable-object','kv-ordered-writer','kv-budget-adapter','kv-ordered-reconciliation'].map(name=>({type:'ESModule',path:'backend/'+name+'.mjs'})),modulesRoot:process.cwd(),compatibilityDate:'2026-12-23',
  kvNamespaces:{CLAN_PUBLIC_KV:'test-local-kv'},
  durableObjects:{CLAN_KV_PUBLISHER:{className:'ClanKvPublisher',useSQLite:true}},
  durableObjectsPersist:join(data,'do'),kvPersist:join(data,'kv'),cf:false,outboundService:mockSupabase,
  bindings:{NOTIFY_TOKEN:notify,BOOTSTRAP_TOKEN:bootstrap,BOOTSTRAP_ENABLED:enabled?'true':'false',
   SUPABASE_URL:'https://source.example.invalid',SUPABASE_PUBLISHABLE_KEY:'test-public',SUPABASE_SERVICE_ROLE_KEY:'test-server-only'}
 };
}
async function mockSupabase(request){
 const url=new URL(request.url);
 assert.equal(url.origin,'https://source.example.invalid');
 if(url.pathname==='/rest/v1/clan_public_live'){
  assert.equal(request.method,'GET');assert.equal(request.headers.get('apikey'),'test-public');
  assert.equal(url.searchParams.get('id'),'eq.clan');
  const kind=url.searchParams.get('select'), index=reads.findIndex(x=>x.kind===kind);
  assert.ok(index>=0);const [next]=reads.splice(index,1);
  if(next.delay)await new Promise(r=>setTimeout(r,next.delay));
  if(next.metadata)return Response.json([next.metadata]);
  const payload={stars:next.score,checkedAt:iso(next.offset),members:{updatedAt:iso(next.offset)}};
  return Response.json([{[kind]:payload}]);
 }
 assert.equal(url.pathname,'/rest/v1/rpc/reserve_clan_kv_write');assert.equal(request.method,'POST');
 assert.equal(request.headers.get('apikey'),'test-server-only');assert.equal(request.headers.get('authorization'),'Bearer test-server-only');
 assert.ok(reservations.length);return Response.json(reservations.shift());
}
function mockRead(kind,score,offset,delay=0){reads.push({kind,score,offset,delay});}
function mockReserve(accepted=true){reservations.push(accepted);}
function mockMetadata(fullAt,warAt){reads.push({kind:'fullAt:full->members->>updatedAt,warAt:war->>checkedAt',metadata:{fullAt:iso(fullAt),warAt:iso(warAt)}});}
function noPending(){assert.deepEqual(reads,[]);assert.deepEqual(reservations,[]);}
const req=(path,secret=notify)=>mf.dispatchFetch('https://example.invalid'+path,{method:'POST',headers:{authorization:'Bearer '+secret}});
async function eq(promise,status){const result=await promise;assert.equal(result.status,status,await result.text());assertions++;}
async function value(kind){const kv=await mf.getKVNamespace('CLAN_PUBLIC_KV');return JSON.parse(await kv.get(kind));}
try{
 mf=new Miniflare({...convertV4MiniflareOptions(options(true)),resourcePersistencePath:data});
 await eq(req('/internal/bootstrap/war',notify),401);
 await eq(req('/internal/bootstrap/war',bootstrap),204);
 await eq(req('/internal/bootstrap/full',bootstrap),204);
 await eq(req('/notify/war','wrong'),401);
 // Old source response delayed beyond the newer response.
 mockRead('war',1,-1000,500);mockRead('war',2,0);mockReserve();
 const old=req('/notify/war');await new Promise(r=>setTimeout(r,60));
 await eq(req('/notify/war'),204);await eq(old,204);
 assert.equal((await value('war')).payload.stars,2);assertions++;
 mockRead('war',2,0);await eq(req('/notify/war'),204);
 mockRead('full',7,0);mockReserve();await eq(req('/notify/full'),204);
 assert.equal((await value('full')).payload.stars,7);assertions++;
 noPending();
 await mf.dispose();mf=null;
 // Different Workerd instances, same SQLite and local KV directories.
 mf=new Miniflare({...convertV4MiniflareOptions(options(false)),resourcePersistencePath:data});
 await eq(req('/internal/bootstrap/full',bootstrap),404);
 mockRead('war',1,-1000);await eq(req('/notify/war'),204);
 assert.equal((await value('war')).payload.stars,2);assertions++;
 await new Promise(r=>setTimeout(r,1200));
 mockRead('war',3,2000);mockReserve(false);await eq(req('/notify/war'),503);
 assert.equal((await value('war')).payload.stars,2);assertions++;
 mockRead('war',3,2000);mockReserve();await eq(req('/notify/war'),204);
 assert.equal((await value('war')).payload.stars,3);assertions++;
 await new Promise(r=>setTimeout(r,1200));
 mockMetadata(3000,3000);mockRead('full',9,3000);mockRead('war',4,3000);mockReserve();mockReserve();
 const scheduled=await mf.getWorker();await scheduled.scheduled({cron:'1-59/5 * * * *',scheduledTime:Date.now()});
 assert.equal((await value('war')).payload.stars,4);assert.equal((await value('full')).payload.stars,9);assertions+=2;
 mockMetadata(3000,3000);await scheduled.scheduled({cron:'1-59/5 * * * *',scheduledTime:Date.now()});
 noPending();assertions++;
 console.log(assertions+' local Workerd entry/SQLite-Durable-Object/KV assertions passed');
}finally{
 if(mf)await mf.dispose();
 await rm(data,{recursive:true,force:true});
}


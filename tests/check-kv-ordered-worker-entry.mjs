import assert from 'node:assert/strict';
import {createNotificationHandler} from '../backend/kv-ordered-notification-handler.mjs';
import {createOrderedKvPublisher} from '../backend/kv-ordered-writer.mjs';
const now=Date.parse('2026-12-23T12:00:00Z'),iso=n=>new Date(n).toISOString();
let calls=0,readMode='ok',nextScore=1,hold=null;
const stores=new Map(),values=new Map(),engines=new Map(),attempts=[];
const namespace={getByName(kind){
 if(!engines.has(kind)){
  engines.set(kind,createOrderedKvPublisher({kind,
   storage:{get:async()=>structuredClone(stores.get(kind)),put:async(k,v)=>stores.set(kind,structuredClone(v))},
   kv:{get:async()=>values.get(kind)??null,put:async(k,v)=>{attempts.push(k);values.set(k,v);}},
   reserve:async()=>true,clock:()=>now
  }));
 }
 return engines.get(kind);
}};
const env={NOTIFY_TOKEN:'notification-test-only-'.repeat(2),BOOTSTRAP_TOKEN:'bootstrap-test-only-'.repeat(2),
 BOOTSTRAP_ENABLED:'false',SUPABASE_URL:'https://example.invalid',SUPABASE_PUBLISHABLE_KEY:'fake-public',CLAN_KV_PUBLISHER:namespace};
const app=createNotificationHandler({fetchImpl:async(url,opts)=>{
 calls++;const kind=url.searchParams.get('select');assert.equal(url.pathname,'/rest/v1/clan_public_live');
 assert.equal(url.searchParams.get('id'),'eq.clan');assert.ok(['war','full'].includes(kind));
 assert.equal(opts.headers.apikey,'fake-public');assert.equal(opts.redirect,'error');
 if(readMode==='bad')return new Response('[]');
 if(readMode==='private')return new Response(JSON.stringify([{[kind]:{},private:'never accepted'}]));
 if(readMode==='huge')return new Response('x'.repeat(1100001));
 if(readMode==='outage')return new Response(null,{status:503});
 let score=nextScore;
 if(hold){const h=hold;hold=null;h.started();await h.wait;}
 const time=score===1?iso(now-1000):iso(now);
 return new Response(JSON.stringify([{[kind]:{stars:score,checkedAt:time,members:{updatedAt:time}}}]));
}});
const req=(path,token=env.NOTIFY_TOKEN,method='POST',body)=>new Request('https://worker.invalid'+path,{method,headers:{Authorization:'Bearer '+token},...(body?{body}:{})});
let count=0;const eq=async(r,expected)=>{assert.equal((await r).status,expected);count++;};
await eq(app(req('/api/clan-live/war'),env),404); // cannot intercept public Pages path
await eq(app(req('/notify/war','bad'),env),401);assert.equal(calls,0);
await eq(app(req('/internal/bootstrap/war',env.BOOTSTRAP_TOKEN),env),404);
env.BOOTSTRAP_ENABLED='true';
await eq(app(req('/internal/bootstrap/war'),env),401);
await eq(app(req('/internal/bootstrap/war',env.BOOTSTRAP_TOKEN),env),204);
await eq(app(req('/internal/bootstrap/full',env.BOOTSTRAP_TOKEN),env),204);
env.BOOTSTRAP_ENABLED='false';
await eq(app(req('/internal/bootstrap/war',env.BOOTSTRAP_TOKEN),env),404);
let done,start;const wait=new Promise(r=>done=r),started=new Promise(r=>start=r);
hold={wait,started:start};const old=app(req('/notify/war'),env);await started;
nextScore=2;await eq(app(req('/notify/war',env.NOTIFY_TOKEN,'POST','{"stars":999}'),env),204);
done();await eq(old,204);assert.equal(JSON.parse(values.get('war')).payload.stars,2);assert.deepEqual(attempts,['war']);
await eq(app(req('/notify/full'),env),204);assert.equal(JSON.parse(values.get('full')).payload.stars,2);
for(const mode of ['bad','private','huge','outage']){readMode=mode;await eq(app(req('/notify/full'),env),503);}
assert.deepEqual(attempts,['war','full']);
console.log(count+' notification Worker entry assertions passed (injected runtime bindings; no real Workerd)');


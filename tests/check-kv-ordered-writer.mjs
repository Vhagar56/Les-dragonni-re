import assert from 'node:assert/strict';
import {createOrderedKvPublisher} from '../backend/kv-ordered-writer.mjs';
import {receiveNotification} from '../backend/kv-webhook-ordered.mjs';
import {publishSnapshot} from '../test_support/original-kv-public-writer.mjs';
let tests=0;
const check=async(name,fn)=>{await fn();tests++;console.log('PASS '+name);};
const fixed=Date.parse('2026-12-23T12:00:00Z');
const iso=n=>new Date(n).toISOString();
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject};};
function fixture(kind='war'){
 let now=fixed,cursor,kvRaw=null,reads=0,writes=0,reservations=0,mode='ok',reserveMode='ok',stateMode='ok',hideRead=false,onPut=null;
 const storage={get:async()=>structuredClone(cursor),put:async(k,v)=>{
   if(stateMode==='offline'||(stateMode==='fail_commit'&&v.head!==null&&v.pending===null))throw Error('disk');
   cursor=structuredClone(v);
 }};
 const kv={get:async()=>{reads++;if(mode==='read_fail')throw Error('read');return hideRead?null:kvRaw;},put:async(k,v)=>{
  writes++;if(onPut)await onPut(v);
  if(mode==='reject_before')throw Error('unclear provider result');
  kvRaw=v;if(mode==='reject_after')throw Error('unclear provider result');
 }};
 const reserve=async()=>{reservations++;if(reserveMode==='throw')throw Error('budget offline');return reserveMode==='ok';};
 const create=()=>createOrderedKvPublisher({kind,storage,kv,reserve,clock:()=>now});
 let engine=create();
 const args=(offset=0,score=1)=>({payload:{stars:score,checkedAt:iso(fixed+offset),members:{updatedAt:iso(fixed+offset)}},updated_at:iso(fixed+offset)});
 return {args,kv,storage,reserve,create,restart:()=>engine=create(),engine:()=>engine,
  advance:n=>now+=n,mode:m=>mode=m,reserveMode:m=>reserveMode=m,stateMode:m=>stateMode=m,hide:h=>hideRead=h,
  onPut:f=>onPut=f,seed:v=>kvRaw=v,
  stats:()=>({reads,writes,reservations,cursor:structuredClone(cursor),raw:kvRaw && JSON.parse(kvRaw)})};
}
const make=async()=>{const f=fixture();assert.equal((await f.engine().initializeVirgin()).status,'initialized');return f;};
const call=(f,a=f.args())=>f.engine().publish(a);
await check('original deterministic race reproduced: older score overwrites newer',async()=>{
 const gate=deferred(),started=deferred(); let raw=null;
 const kv={get:async()=>null,put:async(k,b)=>{if(JSON.parse(b).payload.stars===1){started.resolve();await gate.promise;}raw=b;}};
 const old=publishSnapshot({kind:'war',payload:{stars:1},updated_at:iso(fixed-1000),kv,reserve:async()=>true,now:fixed});
 await started.promise;
 await publishSnapshot({kind:'war',payload:{stars:2},updated_at:iso(fixed),kv,reserve:async()=>true,now:fixed});
 gate.resolve();await old;assert.equal(JSON.parse(raw).payload.stars,1);
});
await check('uninitialized cannot publish',async()=>{const f=fixture();assert.equal((await call(f)).status,'uninitialized');assert.equal(f.stats().writes,0);});
await check('non-virgin key cannot bootstrap',async()=>{const f=fixture();f.seed('{}');assert.equal((await f.engine().initializeVirgin()).status,'not_virgin');});
await check('duplicate and older notifications do not write or reserve',async()=>{
 const f=await make();assert.equal((await call(f,f.args(0,2))).status,'published');f.advance(2000);
 assert.equal((await call(f,f.args(0,99))).status,'unchanged');assert.equal((await call(f,f.args(-1000,1))).status,'unchanged');
 assert.equal(f.stats().writes,1);assert.equal(f.stats().reservations,1);assert.equal(f.stats().raw.payload.stars,2);
});
await check('newer-first overlap cannot regress, including stale KV cache',async()=>{
 const f=await make(),gate=deferred(),started=deferred();f.onPut(async()=>{started.resolve();await gate.promise;});
 const newer=call(f,f.args(0,2));await started.promise;const older=call(f,f.args(-1000,1));
 await Promise.resolve();assert.equal(f.stats().writes,1);f.hide(true);gate.resolve();
 assert.equal((await newer).status,'published');assert.equal((await older).status,'unchanged');assert.equal(f.stats().raw.payload.stars,2);
});
await check('older-first overlap defers same-key rate limit; subsequent retry advances',async()=>{
 const f=await make(),gate=deferred(),started=deferred();f.onPut(async()=>{started.resolve();await gate.promise;});
 const older=call(f,f.args(-1000,1));await started.promise;const newer=call(f,f.args(0,2));gate.resolve();
 assert.equal((await older).status,'published');assert.equal((await newer).status,'deferred');assert.equal(f.stats().writes,1);
 f.advance(1100);f.onPut(null);assert.equal((await call(f,f.args(0,2))).status,'published');assert.equal(f.stats().raw.payload.stars,2);
});
await check('restart preserves high water mark even if KV cache returns null',async()=>{
 const f=await make();await call(f);f.advance(2000);f.hide(true);f.restart();
 assert.equal((await call(f,f.args(-1000,2))).status,'unchanged');assert.equal(f.stats().writes,1);
});
await check('budget refusal / exception cannot write and later succeeds',async()=>{
 const f=await make();f.reserveMode('deny');assert.equal((await call(f)).status,'budget');f.reserveMode('throw');
 await assert.rejects(call(f));assert.equal(f.stats().writes,0);f.reserveMode('ok');assert.equal((await call(f)).status,'published');
});
await check('storage error before put consumes reservation but cannot emit KV write',async()=>{
 const f=await make();f.stateMode('offline');await assert.rejects(call(f));assert.equal(f.stats().writes,0);
 f.stateMode('ok');assert.equal((await call(f)).status,'published');
});
await check('ambiguous reject before commit fails closed across restart; no extra reservation',async()=>{
 const f=await make();f.mode('reject_before');await assert.rejects(call(f));f.restart();f.advance(2000);f.mode('ok');
 assert.equal((await call(f,f.args(2000,2))).status,'uncertain');assert.equal(f.stats().writes,1);assert.equal(f.stats().reservations,1);
});
await check('ambiguous reject after commit reconciles exact value across restart',async()=>{
 const f=await make();f.mode('reject_after');await assert.rejects(call(f));f.restart();f.advance(2000);f.mode('ok');f.hide(true);
 assert.equal((await call(f,f.args(2000,2))).status,'uncertain');f.hide(false);
 assert.equal((await call(f,f.args(2000,2))).status,'deferred');assert.equal(f.stats().writes,1);
 f.advance(1100);assert.equal((await call(f,f.args(2000,2))).status,'published');assert.equal(f.stats().raw.payload.stars,2);
});
await check('storage commit failure after KV success reconciles on restart',async()=>{
 const f=await make();f.stateMode('fail_commit');await assert.rejects(call(f));f.stateMode('ok');f.restart();f.advance(2000);
 assert.equal((await call(f)).status,'unchanged');assert.equal(f.stats().cursor.pending,null);assert.equal(f.stats().writes,1);
});
await check('read failure in reconciliation fails closed without advancing',async()=>{
 const f=await make();f.mode('reject_after');await assert.rejects(call(f));f.mode('read_fail');f.restart();await assert.rejects(call(f,f.args(0,7)));
 assert.equal(f.stats().writes,1);assert.equal(f.stats().reservations,1);
});
await check('invalid payload, too large payload, stale / future timestamps rejected',async()=>{
 const f=await make();
 for(const a of [{...f.args(),payload:[]},{...f.args(),payload:{v:'x'.repeat(1048576)}},f.args(-900001),f.args(60001)])await assert.rejects(call(f,a));
 assert.equal(f.stats().reservations,0);assert.equal(f.stats().writes,0);
});
await check('independent full and war keys have independent cursors',async()=>{
 const w=await make(),f=fixture('full');await f.engine().initializeVirgin();await Promise.all([call(w,w.args(0,1)),call(f,f.args(0,2))]);
 assert.equal(w.stats().raw.payload.stars,1);assert.equal(f.stats().raw.payload.stars,2);
});
const secret='test-only-'.repeat(4);
const request=(path='war',auth=secret,method='POST',body)=>new Request('https://example.invalid/notify/'+path,{method,headers:{Authorization:'Bearer '+auth},...(body?{body}:{})});
await check('webhook rejects missing/wrong secret, method and unknown key before source read',async()=>{
 const f=await make();let reads=0;
 const cfg={secret,readConfirmed:async()=>{reads++;return f.args().payload;},publish:(_,a)=>call(f,a)};
 for(const [req,code] of [[request('war','wrong'),401],[request('war',secret,'GET'),405],[request('private'),404]])assert.equal((await receiveNotification(req,cfg)).status,code);
 assert.equal(reads,0);assert.equal(f.stats().writes,0);
});
await check('webhook ignores supplied body and republishes only confirmed public data',async()=>{
 const f=await make();const cfg={secret,readConfirmed:async()=>f.args(0,7).payload,publish:(_,a)=>call(f,a)};
 assert.equal((await receiveNotification(request('war',secret,'POST',JSON.stringify({stars:999})),cfg)).status,204);
 assert.equal(f.stats().raw.payload.stars,7);
 assert.equal((await receiveNotification(request(),cfg)).status,204);assert.equal(f.stats().writes,1);
});
await check('webhook overlapping old/new reads are ordered by durable head',async()=>{
 const f=await make(),gate=deferred(),started=deferred();let count=0;
 const cfg={secret,readConfirmed:async()=>{if(++count===1){started.resolve();await gate.promise;return f.args(-1000,1).payload;}return f.args(0,2).payload;},publish:(_,a)=>call(f,a)};
 const old=receiveNotification(request(),cfg);await started.promise;
 assert.equal((await receiveNotification(request(),cfg)).status,204);gate.resolve();
 assert.equal((await old).status,204);assert.equal(f.stats().raw.payload.stars,2);assert.equal(f.stats().writes,1);
});
await check('webhook budget, ambiguous failure, no publisher and authoritative read outage return 503',async()=>{
 const f=await make();const cfg={secret,readConfirmed:async()=>f.args().payload,publish:(_,a)=>call(f,a)};
 f.reserveMode('deny');assert.equal((await receiveNotification(request(),cfg)).status,503);
 f.reserveMode('ok');f.mode('reject_before');assert.equal((await receiveNotification(request(),cfg)).status,503);
 f.mode('ok');assert.equal((await receiveNotification(request(),cfg)).status,503);
 assert.equal((await receiveNotification(request(),{...cfg,publish:undefined})).status,503);
 assert.equal((await receiveNotification(request(),{...cfg,readConfirmed:async()=>{throw Error('offline')}})).status,503);
 assert.equal(f.stats().writes,1);
});
console.log(tests+' ordered KV scenarios passed');


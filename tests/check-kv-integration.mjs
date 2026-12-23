import assert from 'node:assert/strict';
import {createBudgetReservation} from '../backend/kv-budget-adapter.mjs';
import {createKvRestAdapter} from '../backend/kv-rest-adapter.mjs';
import {publishSnapshot} from '../backend/kv-public-writer.mjs';
import {servePublicSnapshot} from '../backend/kv-public-edge.mjs';
const now=Date.parse('2026-12-23T12:00:00Z');
let allowed=true,writes=0;
const data=new Map(),cached=new Map();
const reserve=createBudgetReservation({supabaseUrl:'https://example.invalid',serviceKey:'test-only',fetchImpl:async()=>new Response(JSON.stringify(allowed))});
const kv=createKvRestAdapter({accountId:'a'.repeat(32),namespaceId:'b'.repeat(32),token:'test-only',fetchImpl:async(url,opts)=>{
 const key=url.split('/').pop();
 if(opts.method==='PUT'){writes++;data.set(key,opts.body);return new Response('{"success":true}');}
 return data.has(key)?new Response(data.get(key)):new Response(null,{status:404});
}});
const args={kind:'war',payload:{stars:3},updated_at:new Date(now).toISOString(),now,kv,reserve};
assert.equal((await publishSnapshot(args)).status,'published');
allowed=false;
assert.equal((await publishSnapshot({...args,now:now+60000,updated_at:new Date(now+60000).toISOString(),payload:{stars:4}})).status,'budget');
assert.equal(writes,1);
const cache={match:async k=>cached.get(k.url)?.clone(),put:async(k,v)=>cached.set(k.url,v.clone())};
const request=new Request('https://example.invalid/api/clan-live/war');
const response=await servePublicSnapshot(request,{kv,cache,now});
assert.equal(response.status,200);
assert.equal((await response.json()).payload.stars,3);
assert.equal((await servePublicSnapshot(request,{kv,cache,now:now+900001})).status,503);
console.log('Integrated simulated publication and read passed');

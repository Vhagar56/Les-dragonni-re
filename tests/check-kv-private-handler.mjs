import assert from 'node:assert/strict';
import {createPrivateWorker} from '../backend/kv-private-handler.mjs';
let boots=0,reads=0,publications=0,refuse=false;
const versions='fullAt:full->members->>updatedAt,warAt:war->>checkedAt';
const stamp=new Date().toISOString();
const worker=createPrivateWorker({fetchImpl:async url=>{
 reads++;const cols=url.searchParams.get('select');
 if(cols===versions)return Response.json([{fullAt:stamp,warAt:stamp}]);
 return Response.json([{[cols]:cols==='full'?{members:{updatedAt:stamp}}:{checkedAt:stamp}}]);
}});
const map=new Map();
const env={SUPABASE_URL:'https://test.invalid',SUPABASE_PUBLISHABLE_KEY:'test-public',
 BOOTSTRAP_ENABLED:'false',CLAN_KV_PUBLISHER:{getByName(kind){
  if(!map.has(kind)){
   let initialized=false,head=null;
   map.set(kind,{
    async initializeVirgin(){boots++;if(refuse&&kind==='war')return {status:'not_virgin'};if(initialized)return {status:'already_initialized'};initialized=true;return {status:'initialized'};},
    async requiresRefresh(s){return initialized&&head!==s;},
    async publish(s){publications++;head=s.updated_at;return {status:'published'};}
   });
  } return map.get(kind);
 }}};
assert.equal(worker.fetch().status,404);
await worker.scheduled({},env);assert.equal(boots,0);assert.equal(publications,0);assert.equal(reads,1);
env.BOOTSTRAP_ENABLED='true';refuse=true;
await worker.scheduled({},env);assert.equal(boots,2);assert.equal(publications,0);assert.equal(reads,1);
refuse=false;await worker.scheduled({},env);assert.equal(boots,4);assert.equal(publications,2);assert.equal(reads,4);
env.BOOTSTRAP_ENABLED='false';await worker.scheduled({},env);assert.equal(boots,4);assert.equal(publications,2);assert.equal(reads,5);
console.log('Private scheduler wrapper: 404 public route, explicit bootstrap, refused partial bootstrap, both keys reconciled, no repeated boot or unchanged full reads — passed');

import assert from 'node:assert/strict';
import {createBudgetReservation} from '../backend/kv-budget-adapter.mjs';
const config={supabaseUrl:'https://example.invalid',serviceKey:'test-only'};
for(const [status,body,expected] of [[200,'true',true],[200,'false',false],[200,'"true"',false],[429,'true',false],[500,'true',false],[200,'bad',false]]){
 const reserve=createBudgetReservation({...config,fetchImpl:async(url,opts)=>{
 assert.equal(url.pathname,'/rest/v1/rpc/reserve_clan_kv_write');
 assert.equal(opts.method,'POST');
 assert.equal(opts.redirect,'error');
 return new Response(body,{status});
 }});
 assert.equal(await reserve(),expected);
}
assert.equal(await createBudgetReservation({...config,fetchImpl:async()=>{throw Error('offline')}})(),false);
assert.throws(()=>createBudgetReservation({...config,supabaseUrl:'http://example.invalid'}));
console.log('Budget adapter checks passed');

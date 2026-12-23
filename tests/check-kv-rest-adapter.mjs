import assert from 'node:assert/strict';
import {createKvRestAdapter} from '../backend/kv-rest-adapter.mjs';
const config={accountId:'a'.repeat(32),namespaceId:'b'.repeat(32),token:'test-only'};
const adapter=(status,body)=>createKvRestAdapter({...config,fetchImpl:async(url,opts)=>{
 assert.ok(url.startsWith('https://api.cloudflare.com/client/v4/accounts/'));
 assert.equal(opts.redirect,'error');
 assert.equal(opts.headers.Authorization,'Bearer test-only');
 return new Response(body,{status});
}});
assert.equal(await adapter(200,'snapshot').get('war'),'snapshot');
assert.equal(await adapter(404,'missing').get('full'),null);
await adapter(200,'{"success":true}').put('war','snapshot');
await assert.rejects(adapter(200,'{"success":false}').put('war','snapshot'));
await assert.rejects(adapter(429,'quota').put('war','snapshot'));
await assert.rejects(adapter(503,'offline').get('war'));
await assert.rejects(adapter(200,'ok').get('private'));
assert.throws(()=>createKvRestAdapter({...config,namespaceId:'bad'}));
console.log('KV REST adapter checks passed');

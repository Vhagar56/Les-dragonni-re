// Cloudflare adapter example; intentionally not registered or deployed.
// Requires SQLite-backed Durable Object binding, private bootstrap and exclusive namespace ownership.
import {DurableObject} from 'cloudflare:workers';
import {createOrderedKvPublisher} from './kv-ordered-writer.mjs';
import {createBudgetReservation} from './kv-budget-adapter.mjs';
export class ClanKvPublisher extends DurableObject {
 constructor(ctx,env){
  super(ctx,env);
  this.publisher=createOrderedKvPublisher({
   kind:ctx.id.name,
   storage:ctx.storage,
   kv:env.CLAN_PUBLIC_KV,
   reserve:createBudgetReservation({supabaseUrl:env.SUPABASE_URL,serviceKey:env.SUPABASE_SERVICE_ROLE_KEY})
  });
 }
 async publish(snapshot){return this.publisher.publish(snapshot);}
 async requiresRefresh(updated_at){return this.publisher.requiresRefresh(updated_at);}
 // Internal RPC only, not a public HTTP route. Invoke only after verifying fresh key
 // and disabling the GitHub direct-REST publisher and every other writer.
 async initializeVirgin(){return this.publisher.initializeVirgin();}
}
export function publishOrdered(env,kind,snapshot){
 if(!['war','full'].includes(kind))throw Error('invalid key');
 return env.CLAN_KV_PUBLISHER.getByName(kind).publish(snapshot);
}


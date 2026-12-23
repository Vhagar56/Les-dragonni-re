// Poll-only production option: no public endpoint and no new GitHub webhook secret.
// Same durable writer and metadata-only scheduled reconciliation as the tested candidate.
// Bootstrap may be temporarily enabled only after confirming a virgin dedicated KV namespace,
// no other publisher and genuine current Supabase source. Disable the flag immediately after proof.
import {createReconciliationHandler} from './kv-ordered-reconciliation.mjs';
export function createPrivateWorker({fetchImpl=fetch}={}){
 const reconcile=createReconciliationHandler({fetchImpl});
 return {
  fetch(){return new Response(null,{status:404});},
  async scheduled(controller,env){
   if(env.BOOTSTRAP_ENABLED==='true'){
    try{
     const results=await Promise.all(['full','war'].map(kind=>env.CLAN_KV_PUBLISHER.getByName(kind).initializeVirgin()));
     if(results.some(r=>!['initialized','already_initialized'].includes(r.status))){
      console.warn('KV initialization refused; no publication attempted');
      return;
     }
    }catch{console.warn('KV initialization unavailable; no publication attempted');return;}
   }
   await reconcile(controller,env);
  }
 };
}

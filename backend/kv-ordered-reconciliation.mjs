// Bounded missed-notification repair: one metadata-only read, at most
// one full/war payload each when its durable cursor says newer. No retries loop.
import {createSourceReaders} from './kv-ordered-notification-handler.mjs';
export function createReconciliationHandler({fetchImpl=fetch}={}){
 return async function reconcile(_controller,env){
  try{
   const source=createSourceReaders({supabaseUrl:env.SUPABASE_URL,publishableKey:env.SUPABASE_PUBLISHABLE_KEY,fetchImpl});
   const versions=await source.readVersions();
   await Promise.all(['full','war'].map(async kind=>{
    try{
     const writer=env.CLAN_KV_PUBLISHER.getByName(kind);
     if(!await writer.requiresRefresh(kind==='full'?versions.fullAt:versions.warAt))return;
     const payload=await source.readConfirmed(kind);
     const updated_at=kind==='full'?payload?.members?.updatedAt:payload?.checkedAt;
     await writer.publish({payload,updated_at}); // exact same serialized budget path
    }catch{ /* next scheduled pass; no immediate retry */ }
   }));
  }catch{ /* source unavailable; next scheduled pass */ }
 };
}


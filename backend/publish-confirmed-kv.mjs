import {createBudgetReservation} from './kv-budget-adapter.mjs';
import {createKvRestAdapter} from './kv-rest-adapter.mjs';
import {publishSnapshot} from './kv-public-writer.mjs';
export async function publishConfirmed(row,{kv,reserve,now=Date.now()}){
  const kinds=Object.keys(row);
  if(!kinds.length||kinds.some(k=>!['full','war'].includes(k)))throw Error('invalid confirmed row');
  const results={};
  for(const kind of ['full','war']){
    if(!Object.hasOwn(row,kind))continue;
    const payload=row[kind];
    const updated_at=kind==='full'?payload?.members?.updatedAt:payload?.checkedAt;
    results[kind]=await publishSnapshot({kind,payload,updated_at,kv,reserve,now});
  }
  return results;
}
if(process.argv[1] && import.meta.url===new URL('file://'+process.argv[1]).href){
  try{
    let input='';
    for await(const chunk of process.stdin){input+=chunk;if(input.length>3000000)throw Error('input too large');}
    const kv=createKvRestAdapter({accountId:process.env.CF_ACCOUNT_ID,namespaceId:process.env.CF_KV_NAMESPACE_ID,token:process.env.CF_KV_TOKEN});
    const reserve=createBudgetReservation({supabaseUrl:'https://inspbckspdpgcjgatqls.supabase.co',serviceKey:process.env.SUPABASE_SERVICE_ROLE_KEY});
    const results=await publishConfirmed(JSON.parse(input),{kv,reserve});
    console.log(JSON.stringify(results));
    if(Object.values(results).some(r=>r.status==='budget'))process.exitCode=2;
  }catch{console.error('KV publication not confirmed');process.exitCode=1;}
}

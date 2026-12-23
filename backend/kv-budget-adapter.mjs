// Server only. Never bundle credentials into public assets.
export function createBudgetReservation({supabaseUrl,serviceKey,fetchImpl=fetch}) {
  const url=new URL(supabaseUrl);
  if(url.protocol!=='https:' || !serviceKey) throw Error('invalid server configuration');
  return async function reserve() {
    try {
      const response=await fetchImpl(new URL('/rest/v1/rpc/reserve_clan_kv_write',url),{
        method:'POST',
        headers:{apikey:serviceKey,Authorization:'Bearer '+serviceKey,'Content-Type':'application/json'},
        body:'{}',redirect:'error',signal:AbortSignal.timeout(10000)
      });
      return response.ok && (await response.json())===true;
    } catch { return false; }
  };
}

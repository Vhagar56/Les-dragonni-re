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

// Opt-in fixed guarded endpoint: never fall back to the broad service role.
export function createGuardedBudgetReservation({supabaseUrl,publishableKey,budgetToken,fetchImpl=fetch}) {
  const url=new URL(supabaseUrl);
  if(url.protocol!=='https:' || typeof publishableKey!=='string' || !publishableKey ||
     typeof budgetToken!=='string' || !/^[0-9a-f]{64}$/.test(budgetToken))
    throw Error('invalid guarded server configuration');
  return async function reserve(){
    try{
      const response=await fetchImpl(new URL('/rest/v1/rpc/reserve_clan_kv_write_guarded',url),{
        method:'POST',headers:{apikey:publishableKey,'x-clan-budget-token':budgetToken,'Content-Type':'application/json'},
        body:'{}',redirect:'error',signal:AbortSignal.timeout(10000)
      });
      return response.ok && (await response.json())===true;
    }catch{return false;}
  };
}
export function createConfiguredBudgetReservation(env){
  if(env.BUDGET_AUTH_MODE==='guarded')return createGuardedBudgetReservation({
    supabaseUrl:env.SUPABASE_URL,publishableKey:env.SUPABASE_PUBLISHABLE_KEY,budgetToken:env.CLAN_BUDGET_TOKEN
  });
  if(env.BUDGET_AUTH_MODE!==undefined && env.BUDGET_AUTH_MODE!=='service-role')
    throw Error('invalid budget authorization mode');
  return createBudgetReservation({supabaseUrl:env.SUPABASE_URL,serviceKey:env.SUPABASE_SERVICE_ROLE_KEY});
}

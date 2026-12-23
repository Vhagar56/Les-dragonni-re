// Isolated prototype. Reserve must be a durable, atomic daily budget
// shared by every publisher; fail closed if unavailable.
export async function publishSnapshot({kind,payload,updated_at,kv,reserve,now=Date.now()}) {
  if (!['war','full'].includes(kind)) throw Error('invalid key');
  const timestamp=Date.parse(updated_at);
  if (!Number.isFinite(timestamp)||timestamp>now+60000||now-timestamp>900000) throw Error('invalid timestamp');
  if (!payload||typeof payload!=='object'||Array.isArray(payload)) throw Error('invalid payload');
  const body=JSON.stringify({updated_at,payload});
  if (new TextEncoder().encode(body).length>1048576) throw Error('snapshot too large');
  const old=await kv.get(kind);
  if(old && Date.parse(JSON.parse(old).updated_at)>=timestamp) return {status:'unchanged'};
  if(await reserve({day:new Date(now).toISOString().slice(0,10),limit:450})!==true) return {status:'budget'};
  // No automatic retries; failed attempts consume their reservation.
  await kv.put(kind,body);
  return {status:'published'};
}

// Isolated candidate: one instance per public key, persistent state, one external write at a time.
// The namespace and the state must be initialized together on a fresh/exclusively-owned key.
const kinds=new Set(['war','full']);
const maxBytes=1048576;
const gapMs=1100;
async function digest(body){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body));
 return [...new Uint8Array(bytes)].map(n=>n.toString(16).padStart(2,'0')).join('');
}
function validate(payload,updated_at,now){
 const timestamp=Date.parse(updated_at);
 if(typeof updated_at!=='string'||!Number.isFinite(timestamp)||timestamp>now+60000||now-timestamp>900000)throw Error('invalid timestamp');
 if(!payload||typeof payload!=='object'||Array.isArray(payload))throw Error('invalid payload');
 const body=JSON.stringify({updated_at,payload});
 if(new TextEncoder().encode(body).length>maxBytes)throw Error('snapshot too large');
 return {timestamp,body};
}
export function createOrderedKvPublisher({kind,storage,kv,reserve,clock=Date.now}){
 if(!kinds.has(kind))throw Error('invalid key');
 let tail=Promise.resolve();
 function serial(fn){
  const job=tail.then(fn);
  // A failed operation must not break the next queue entry.
  tail=job.then(()=>undefined,()=>undefined);
  return job;
 }
 const status=(s)=>({status:s});
 async function load(){
  const s=await storage.get('cursor');
  if(s===undefined)return null;
  if(s.kind!==kind||!(s.head===null||Number.isFinite(s.head))||
    !Number.isFinite(s.notBefore)||!(s.pending===null||
    (Number.isFinite(s.pending.timestamp)&&/^[a-f0-9]{64}$/.test(s.pending.digest)&&
     (s.head===null||s.pending.timestamp>s.head))))throw Error('invalid durable cursor');
  return s;
 }
 // Only for a virgin namespace/key with every other publisher disabled.
 // An empty KV read alone cannot establish that precondition (KV caches negative reads).
 function initializeVirgin(){
  return serial(async()=>{
   if(await load())return status('already_initialized');
   if(await kv.get(kind)!==null)return status('not_virgin');
   await storage.put('cursor',{kind,head:null,pending:null,notBefore:0});
   return status('initialized');
  });
 }
 // Exact digest observation is the only automatic recovery from an ambiguous put.
 // NEVER send a second write while that write may still be in flight.
 async function reconcile(s){
  if(!s.pending)return s;
  const raw=await kv.get(kind);
  if(typeof raw!=='string'||await digest(raw)!==s.pending.digest)return null;
  const next={kind,head:s.pending.timestamp,pending:null,notBefore:clock()+gapMs};
  await storage.put('cursor',next);
  return next;
 }
 function publish({payload,updated_at}){
  return serial(async()=>{
   let s=await load();
   if(!s)return status('uninitialized');
   s=await reconcile(s);
   if(!s)return status('uncertain');
   const now=clock();
   const {timestamp,body}=validate(payload,updated_at,now);
   if(s.head!==null&&timestamp<=s.head)return status('unchanged');
   if(now<s.notBefore)return status('deferred');
   const hash=await digest(body);
   // Reservation remains the original atomic shared SQL budget, not an in-memory counter.
   // A failed attempt is charged once; do not retry automatically.
   if(await reserve({day:new Date(clock()).toISOString().slice(0,10),limit:450})!==true)return status('budget');
   const beforeWrite=clock();
   validate(payload,updated_at,beforeWrite); // freshness at actual execution
   // Persist and await pending BEFORE emitting the external write.
   await storage.put('cursor',{...s,pending:{timestamp,digest:hash}});
   await kv.put(kind,body);
   // A failure here leaves pending durable. A later exact read can confirm it.
   await storage.put('cursor',{kind,head:timestamp,pending:null,notBefore:clock()+gapMs});
   return status('published');
  });
 }
 function requiresRefresh(updated_at){
  return serial(async()=>{
   let s=await load();if(!s)return false;
   s=await reconcile(s);if(!s)return false;
   const timestamp=Date.parse(updated_at),now=clock();
   if(typeof updated_at!=='string'||!Number.isFinite(timestamp)||timestamp>now+60000||now-timestamp>900000)return false;
   return (s.head===null||timestamp>s.head)&&now>=s.notBefore;
  });
 }
 return {initializeVirgin,publish,requiresRefresh};
}


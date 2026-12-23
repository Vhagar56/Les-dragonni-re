import {receiveNotification} from './kv-webhook-ordered.mjs';
function validKind(kind){return ['war','full'].includes(kind);}
function reply(status){return new Response(null,{status,headers:{'Cache-Control':'no-store'}});}
function authorized(request,secret){
 if(typeof secret!=='string'||secret.length<32)return false;
 const supplied=request.headers.get('Authorization')||'', expected='Bearer '+secret;
 if(supplied.length!==expected.length)return false;
 let diff=0;for(let i=0;i<expected.length;i++)diff|=supplied.charCodeAt(i)^expected.charCodeAt(i);
 return diff===0;
}
// Public RLS source only; never use service role for this read.
export function createSourceReaders({supabaseUrl,publishableKey,fetchImpl=fetch}){
 const url=new URL('/rest/v1/clan_public_live',supabaseUrl);
 if(url.protocol!=='https:'||!publishableKey)throw Error('invalid reader configuration');
 async function read(select, expected){
  const target=new URL(url);
  target.searchParams.set('id','eq.clan');
  target.searchParams.set('select',select);
  const response=await fetchImpl(target,{headers:{apikey:publishableKey,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(10000)});
  if(!response.ok||!response.body)throw Error('authoritative read failed');
  const limit=1100000,reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
  let bytes=0,raw='';
  try{
   for(;;){
    const {value,done}=await reader.read();
    if(done)break;
    bytes+=value.byteLength;if(bytes>limit)throw Error('authoritative response too large');
    raw+=decoder.decode(value,{stream:true});
   }
   raw+=decoder.decode();
  }finally{await reader.cancel();reader.releaseLock();}
  const rows=JSON.parse(raw);
  if(!Array.isArray(rows)||rows.length!==1||!rows[0]||
    Object.keys(rows[0]).length!==expected.length||expected.some(k=>!Object.hasOwn(rows[0],k)))throw Error('authoritative row missing or unexpected');
  return rows[0];
 }
 return {
  readConfirmed:async kind=>{if(!validKind(kind))throw Error('invalid key');return (await read(kind,[kind]))[kind];},
  readVersions:()=>read('fullAt:full->members->>updatedAt,warAt:war->>checkedAt',['fullAt','warAt'])
 };
}
export function createConfirmedReader(options){return createSourceReaders(options).readConfirmed;}
export function createNotificationHandler({fetchImpl=fetch}={}){
 return async function handle(request,env){
  const path=new URL(request.url).pathname;
  const match=path.match(/^\/(notify|internal\/bootstrap)\/(war|full)$/);
  if(!match)return reply(404);
  const [,action,kind]=match;
  if(request.method!=='POST')return reply(405);
  if(action==='internal/bootstrap'){
   // Separate, temporary secret and feature flag. Never expose a reset RPC.
   if(env.BOOTSTRAP_ENABLED!=='true')return reply(404);
   if(!authorized(request,env.BOOTSTRAP_TOKEN)||env.BOOTSTRAP_TOKEN===env.NOTIFY_TOKEN)return reply(401);
   try{
    const result=await env.CLAN_KV_PUBLISHER.getByName(kind).initializeVirgin();
    return reply(['initialized','already_initialized'].includes(result.status)?204:409);
   }catch{return reply(503);}
  }
  return receiveNotification(request,{
   secret:env.NOTIFY_TOKEN,
   readConfirmed:kind=>createConfirmedReader({supabaseUrl:env.SUPABASE_URL,publishableKey:env.SUPABASE_PUBLISHABLE_KEY,fetchImpl})(kind),
   publish:(kind,snapshot)=>env.CLAN_KV_PUBLISHER.getByName(kind).publish(snapshot)
  });
 };
}


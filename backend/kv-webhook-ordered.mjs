// Same authenticated notification entrypoint and authoritative read as existing kv-webhook.mjs.
// No direct KV writer fallback: callers must supply the per-key ordered publisher.
export async function receiveNotification(request,{secret,readConfirmed,publish}){
 const reply=(status)=>new Response(null,{status,headers:{'Cache-Control':'no-store'}});
 if(request.method!=='POST')return reply(405);
 if(typeof secret!=='string'||secret.length<32||typeof publish!=='function')return reply(503);
 const supplied=request.headers.get('Authorization')||'';
 const expected='Bearer '+secret;
 if(supplied.length!==expected.length)return reply(401);
 let diff=0;for(let i=0;i<expected.length;i++)diff|=supplied.charCodeAt(i)^expected.charCodeAt(i);
 if(diff)return reply(401);
 const kind=new URL(request.url).pathname.split('/').pop();
 if(!['full','war'].includes(kind))return reply(404);
 try{
  const payload=await readConfirmed(kind);
  const updated_at=kind==='full'?payload?.members?.updatedAt:payload?.checkedAt;
  const result=await publish(kind,{payload,updated_at});
  return reply(['published','unchanged'].includes(result.status)?204:503);
 }catch{return reply(503);}
}


import {publishSnapshot} from './kv-public-writer.mjs';
export async function receiveNotification(request,{secret,readConfirmed,kv,reserve,now=Date.now()}){
 const reply=(status)=>new Response(null,{status,headers:{'Cache-Control':'no-store'}});
 if(request.method!=='POST')return reply(405);
 if(typeof secret!=='string'||secret.length<32)return reply(503);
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
 const result=await publishSnapshot({kind,payload,updated_at,kv,reserve,now});
 return reply(result.status==='budget'?503:204);
 }catch{return reply(503);}
}

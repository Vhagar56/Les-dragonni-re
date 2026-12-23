import {readPublicSnapshot} from './kv-public-reader.mjs';
// Isolated prototype: edge cache is per location, not a global quota counter.
export async function servePublicSnapshot(request,{kv,cache,now=Date.now(),waitUntil}) {
  const url=new URL(request.url);
  const match=/^\/api\/clan-live\/(full|war)$/.exec(url.pathname);
  if(request.method!=='GET'||!match) return new Response(null,{status:404});
  const kind=match[1], maxAge=kind==='war'?900000:1800000;
  const key=new Request(url.origin+url.pathname);
  const valid=async response=>{
    if(!response?.ok)return false;
    try {
      const t=Date.parse((await response.clone().json()).updated_at);
      return Number.isFinite(t)&&t<=now+60000&&now-t<maxAge;
    } catch{return false;}
  };
  try {
    const cached=await cache.match(key);
    if(await valid(cached))return cached;
  }catch{}
  const response=await readPublicSnapshot(kind,kv,now);
  if(!await valid(response))return new Response('{"fallback":true}',{status:503,headers:{'Cache-Control':'no-store','Content-Type':'application/json'}});
  const body=await response.json();
  const ttl=Math.max(0,Math.min(60,Math.floor((maxAge-(now-Date.parse(body.updated_at)))/1000)));
  const result=new Response(JSON.stringify(body),{headers:{'Content-Type':'application/json','Cache-Control':'public, max-age='+ttl+', s-maxage='+ttl}});
  if(ttl>0){
    const copy=result.clone();
    const task=Promise.resolve().then(()=>cache.put(key,copy)).catch(()=>{});
    if(waitUntil)waitUntil(task);else await task;
  }
  return result;
}

import {servePublicSnapshot} from '../../../backend/kv-public-edge.mjs';
export async function onRequest(context) {
  if (!context.env.CLAN_PUBLIC_KV) return new Response('{"fallback":true}',{status:503,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
  return servePublicSnapshot(context.request,{
    kv:context.env.CLAN_PUBLIC_KV,
    cache:caches.default,
    waitUntil:task=>context.waitUntil(task)
  });
}

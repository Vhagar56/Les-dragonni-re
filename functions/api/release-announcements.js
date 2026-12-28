// Public release metadata only. The site owner publishes this separate key
// once a released version has been verified. No chat data or identity access.
const KEY = 'release_announcements_v1';
const VERSION = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/;
const DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
function clean(value, now=Date.now()) {
  if (!Array.isArray(value) || value.length > 30) return null;
  const seen = new Set(), entries = [];
  for (const x of value) {
    if (!x || typeof x.version !== 'string' || !VERSION.test(x.version) || seen.has(x.version) || typeof x.publishedAt !== 'string' || !DATE.test(x.publishedAt)) return null;
    const stamp = Date.parse(x.publishedAt);
    if (!Number.isFinite(stamp) || stamp > now) return null;
    seen.add(x.version);
    entries.push({version:x.version,publishedAt:x.publishedAt});
  }
  return entries.sort((a,b)=>Date.parse(a.publishedAt)-Date.parse(b.publishedAt));
}
function reply(body,status=200) { return new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}}); }
export async function onRequestGet({env}) {
  try {
    if (!env?.CLAN_PUBLIC_KV) return reply({announcements:[]},503);
    const raw=await env.CLAN_PUBLIC_KV.get(KEY,{type:'json',cacheTtl:60});
    const announcements=raw===null?[]:clean(raw);
    return announcements===null?reply({announcements:[]},503):reply({announcements});
  } catch { return reply({announcements:[]},503); }
}

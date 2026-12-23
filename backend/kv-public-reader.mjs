// Prototype: not connected to production routes.
const keys = new Set(['full','war']);
export async function readPublicSnapshot(kind, kv, now = Date.now()) {
  const headers = {'Content-Type':'application/json','Cache-Control':'no-store'};
  const unavailable = () => new Response(JSON.stringify({fallback:true}), {status:503,headers});
  if (!keys.has(kind)) return new Response(null,{status:404});
  try {
    const raw = await kv.get(kind);
    if (!raw) return unavailable();
    const snapshot = JSON.parse(raw);
    const timestamp = Date.parse(snapshot.updated_at);
    if (!Number.isFinite(timestamp) || timestamp > now + 60000 ||
        now - timestamp > (kind === 'war' ? 900000 : 1800000) ||
        !snapshot.payload || typeof snapshot.payload !== 'object') return unavailable();
    return new Response(raw,{headers:{...headers,'Cache-Control':'public, max-age=60, s-maxage=60'}});
  } catch { return unavailable(); }
}

// Announcements are trusted only from the same-origin, read-only release route.
// They do not override member messages or author identifiers, and never fetch when
// the existing membership gate denies chat access. A notice is shown once per
// release, in the chronological feed, without badge counts/notifications.
const VERSION=/^\d{1,3}\.\d{1,3}\.\d{1,3}$/;
const DATE=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
export function normalizeAnnouncements(value,now=Date.now()) {
 if (!Array.isArray(value) || value.length>30) return null;
 const ids=new Set(),out=[];
 for(const row of value){
  if(!row||typeof row.version!=='string'||!VERSION.test(row.version)||ids.has(row.version)||typeof row.publishedAt!=='string'||!DATE.test(row.publishedAt))return null;
  const at=Date.parse(row.publishedAt); if(!Number.isFinite(at)||at>now)return null;
  ids.add(row.version);out.push({version:row.version,publishedAt:row.publishedAt});
 }
 return out.sort((a,b)=>Date.parse(a.publishedAt)-Date.parse(b.publishedAt));
}
export function createReleaseReader({fetcher=globalThis.fetch,now=Date.now,onChange=()=>{},interval=180000,timeout=4000}={}) {
 let entries=[],last=-Infinity,pending=null;
 return {get entries(){return entries},refresh(){
  const stamp=now();if(pending||stamp-last<interval)return pending||Promise.resolve(false);last=stamp;
  pending=Promise.resolve().then(async()=>{const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),timeout);
   try{
    const response=await fetcher('./api/release-announcements',{cache:'no-store',credentials:'omit',signal:controller.signal});if(!response.ok)return false;
    const body=await response.json();const data=normalizeAnnouncements(body?.announcements,now());if(data===null)return false;
    // Do not allow an older, cached or partial reply to remove established notices.
    const merged=new Map(entries.map(x=>[x.version,x]));for(const row of data){if(!merged.has(row.version))merged.set(row.version,row);}
    const next=[...merged.values()].sort((a,b)=>Date.parse(a.publishedAt)-Date.parse(b.publishedAt)).slice(-30);
    if(JSON.stringify(next)===JSON.stringify(entries))return false;entries=next;onChange();return true;
   }catch{return false;}finally{clearTimeout(timer);pending=null;}
  });return pending;
 }};
}
export function mergeReleaseNodes(messages,nodes,entries,makeNode) {
 const ordered=nodes.slice(), n=messages.length;
 const oldest=n?Date.parse(messages[0].created_at):NaN;
 let offset=0;
 for(const notice of entries){
  const at=Date.parse(notice.publishedAt);if(!Number.isFinite(at)||(n>=100&&Number.isFinite(oldest)&&at<oldest))continue;
  let index=messages.findIndex(m=>Date.parse(m.created_at)>at);if(index<0)index=n;
  ordered.splice(index+offset,0,makeNode(notice));offset++;
 }
 return ordered;
}
export function buildReleaseNotice(doc,notice){
 const a=doc.createElement('article');a.dataset.releaseNotice='true';a.dataset.own='false';a.dataset.messageId='release:'+notice.version;
 const top=doc.createElement('div');top.className='dn-release-notice-head';
 const logo=doc.createElement('img');logo.src='./assets/dragon-crest.svg';logo.width=28;logo.height=28;logo.alt='';
 const who=doc.createElement('div');const author=doc.createElement('strong');author.textContent='Le Conseil des Dragonnières';const badge=doc.createElement('small');badge.textContent='Annonce officielle';who.append(author,badge);top.append(logo,who);
 const time=doc.createElement('time');time.className='dn-release-notice-time';time.dateTime=notice.publishedAt;time.textContent=new Date(notice.publishedAt).toLocaleString('fr-FR',{timeZone:'Europe/Paris',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
 const text=doc.createElement('p');text.textContent=`La V${notice.version} de notre royaume est disponible ! Découvrez toutes les nouveautés.`;
 const link=doc.createElement('a');link.className='dn-release-notice-link';link.href='./journal.html#version-'+notice.version.replaceAll('.','-');link.target='_top';link.textContent='Consulter le journal des mises à jour';
 const ending=doc.createElement('p');ending.className='dn-release-notice-ending';ending.textContent='Que le Feu et le Givre vous accompagnent !';
 a.append(top,time,text,link,ending);return a;
}

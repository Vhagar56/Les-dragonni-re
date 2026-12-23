/* Public clan snapshots: no authenticated sessions, no write key, no private data.
   Static JSON remains the independent fallback; a live outage never fabricates data. */
(function(root){
  'use strict';
  const MINUTE=60000,OBJECT=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
  const stamp=v=>typeof v==='string'?Date.parse(v):NaN;
  function createReader({fetcher,now=()=>Date.now(),timeout=2000,edge=false}){
    let configPromise,fastExpected=false,previousFull=null,fullReadAt=0,pendingFull=null;
    const validDate=(v)=>Number.isFinite(stamp(v))&&stamp(v)<=now()+2*MINUTE;
    const validMembers=m=>OBJECT(m)&&OBJECT(m.clan)&&Array.isArray(m.members)&&validDate(m.updatedAt);
    const validFull=f=>OBJECT(f)&&validMembers(f.members)&&OBJECT(f.wars)&&OBJECT(f.progress);
    const validWar=w=>OBJECT(w)&&validDate(w.checkedAt)&&validDate(w.fullUpdatedAt)&&OBJECT(w.delta)&&['available','unavailable'].includes(w.warStatus)&&
      (w.warStatus==='unavailable'||(validDate(w.warUpdatedAt)&&OBJECT(w.currentWar)&&['preparation','inWar','warEnded','notInWar'].includes(w.currentWar.state)));
    async function json(url,options={}){
      const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),timeout);
      try{const response=await fetcher(url,{...options,signal:abort.signal,cache:'no-store'});if(!response.ok)throw Error('Relevé indisponible');return await response.json()}
      finally{clearTimeout(timer)}
    }
    function config(){
      if(!configPromise)configPromise=json('./chat-config.json').then(c=>{
        if(c?.url!=='https://inspbckspdpgcjgatqls.supabase.co'||typeof c.publishableKey!=='string')return null;
        fastExpected=true;return c;
      }).catch(e=>{configPromise=null;throw e});
      return configPromise;
    }
    async function remote(column){
      if(edge){fastExpected=true;const snapshot=await json('./api/clan-live/'+column);if(!OBJECT(snapshot)||!validDate(snapshot.updated_at)||!OBJECT(snapshot.payload))throw Error('Cache public invalide');return snapshot.payload;}

      const c=await config();if(!c)throw Error('Canal direct non configuré');const rows=await json(c.url+'/rest/v1/clan_public_live?id=eq.clan&select='+column,{headers:{apikey:c.publishableKey,Accept:'application/json'}});
      if(!Array.isArray(rows)||rows.length!==1)throw Error('Relevé direct absent');
      return rows[0][column];
    }
    async function loadFull(wanted){
      if(previousFull&&now()-fullReadAt<15*MINUTE&&!(stamp(wanted)>stamp(previousFull.members.updatedAt)))return previousFull;
      if(pendingFull)return pendingFull;
      pendingFull=(async()=>{
        try{
          const full=await remote('full');
          if(!validFull(full))throw Error('Relevé direct incomplet');
          if(previousFull&&stamp(full.members.updatedAt)<stamp(previousFull.members.updatedAt))throw Error('Relevé en régression');
          previousFull={...full,live:true};fullReadAt=now();return previousFull;
        }catch(e){
          // Do not discard a confirmed, newer live snapshot during a transient outage.
          if(previousFull)return previousFull;
          const members=await json('./data/members.json?ts='+now());
          if(!validMembers(members))throw Error('Secours invalide');
          return {members,live:false,fastExpected};
        }
      })().finally(()=>{pendingFull=null});
      return pendingFull;
    }
    let previousWar=null, pendingWar=null, warReadAt=0;
    async function loadWar(){
      if(pendingWar)return pendingWar;
      if(previousWar&&now()-warReadAt<MINUTE)return previousWar;
      pendingWar=(async()=>{try{
        const war=await remote('war');
        if(!validWar(war)||previousWar&&stamp(war.checkedAt)<stamp(previousWar.checkedAt))throw Error('Relevé guerre invalide');
        previousWar=war;warReadAt=now();return war;
      }catch(e){return previousWar?{...previousWar,warStatus:'unavailable'}:null}
      })().finally(()=>{pendingWar=null});return pendingWar;
    }
    function compose(full,war){
      if(!full.live)return full;
      const members={...full.members},wars={...full.wars};
      // Both full and quick snapshots are individually atomic. An older response
      // is never allowed to replace a newer complete observation.
      if(war&&stamp(war.checkedAt)>=stamp(members.updatedAt)){
        members.warStatus=war.warStatus;members.warUpdatedAt=war.warUpdatedAt;
        if(war.warStatus==='available')members.currentWar=war.currentWar;
        else delete members.currentWar;
        for(const [key,entry] of Object.entries(war.delta)){
          const old=wars[key]||{};
          if(!OBJECT(entry)||!OBJECT(entry.attacks))continue;
          wars[key]={...old,...entry,summary:{...old.summary,...entry.summary},attacks:{...old.attacks,...entry.attacks}};
          if(old.state==='warEnded'){wars[key].state='warEnded';wars[key].summary.state='warEnded'}
        }
      }
      return {members,wars,progress:full.progress,live:true};
    }
    async function read(){
      // The tiny war row announces the latest full version. Only download the
      // complete snapshot again when its version changes, or after 15 minutes.
      if(!previousFull){const [full,war]=await Promise.all([loadFull(),loadWar()]);return full.live?compose(full,war):full}
      const war=await loadWar(),full=await loadFull(war?.fullUpdatedAt);
      return full.live?compose(full,war):full;
    }
    return {read,loadFull,compose};
  }
  if(typeof module!=='undefined'&&module.exports){module.exports={createReader};return}
  root.DragonLive=createReader({fetcher:(...args)=>root.fetch(...args),edge:true});
})(typeof window==='undefined'?globalThis:window);

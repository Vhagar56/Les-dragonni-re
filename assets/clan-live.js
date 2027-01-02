/* Public clan snapshots: no authenticated sessions, no write key, no private data.
   Static JSON remains the independent fallback; a live outage never fabricates data. */
(function(root){
  'use strict';
  const MINUTE=60000,OBJECT=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
  const stamp=v=>typeof v==='string'?Date.parse(v):NaN;
  function enrichCwlArchive(wars,group,own){
    for(const [tag,match] of Object.entries(group?.matches||{})){
      if(!['inWar','warEnded'].includes(match?.state)||!OBJECT(match.ownAttacks))continue;
      let a=match.clan,b=match.opponent;
      if(b?.tag===own)[a,b]=[b,a];
      if(!a||!b||a.tag!==own||!Number.isInteger(a.attacks)||a.attacks<0||a.attacks>50)continue;
      const key='cwl:'+tag,previous=wars[key]||{},oldAttacks=OBJECT(previous.attacks)?previous.attacks:{};
      const incoming=Object.fromEntries(Object.entries(match.ownAttacks).filter(([order,attack])=>/^\d+$/.test(order)&&Number(order)>0&&OBJECT(attack)&&typeof attack.tag==='string'&&typeof attack.defender==='string'&&Number.isInteger(attack.stars)&&attack.stars>=0&&attack.stars<=3));
      if(previous.state==='warEnded'&&match.state!=='warEnded')continue;
      if(previous.state==='warEnded'){
        const sides=[['clan',a],['opponent',b]];
        if(sides.some(([side,current])=>['tag','stars','attacks','destructionPercentage'].some(field=>previous.summary?.[side]?.[field]!=null&&previous.summary[side][field]!==current[field])))continue;
        if(Object.entries(incoming).some(([order,attack])=>oldAttacks[order]&&['tag','stars','destruction','defender'].some(field=>oldAttacks[order][field]!=null&&attack[field]!=null&&oldAttacks[order][field]!==attack[field])))continue;
      }
      const merged={...incoming,...oldAttacks};
      if(previous.state!=='warEnded')Object.assign(merged,incoming);
      else for(const [order,attack] of Object.entries(oldAttacks)){
        if(incoming[order])merged[order]={...incoming[order],...Object.fromEntries(Object.entries(attack).filter(([k,v])=>v!=null))};
      }
      const expected=previous.state==='warEnded'&&Number.isInteger(previous.summary?.clan?.attacks)?previous.summary.clan.attacks:a.attacks;
      if(Object.keys(merged).length>expected)continue;
      const summary=previous.state==='warEnded'?previous.summary:{...previous.summary,state:match.state,teamSize:match.teamSize,startTime:match.startTime,endTime:match.endTime,clan:a,opponent:b,attacksPerMember:1};
      wars[key]={...previous,state:match.state,season:match.season,startTime:match.startTime,summary,attacks:merged};
    }
  }
  function cwlMetrics(wars,own){
    const totals=new Map(),seasons=new Map(),coverage=Object.create(null);
    const bucket=()=>({matches:0,expectedAttacks:0,archivedAttacks:0,incompleteMatches:0,unknownMatches:0,activeMatches:0});
    const all=bucket();
    for(const [key,entry] of Object.entries(wars)){
      if(!key.startsWith('cwl:')||!['inWar','warEnded'].includes(entry?.state))continue;
      const side=entry.summary?.clan||{};
      if(side.tag&&side.tag!==own)continue;
      const season=typeof entry.season==='string'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(entry.season)?entry.season:'unknown',expected=side.attacks;
      let observed=0;const best=new Map();
      for(const [,attack] of Object.entries(entry.attacks||{}).sort((a,b)=>Number(a[0])-Number(b[0]))){
        if(!attack?.tag||!attack.defender||!Number.isInteger(attack.stars)||attack.stars<0||attack.stars>3)continue;
        observed++;
        const previous=best.get(attack.defender)||0,net=Math.max(0,attack.stars-previous);
        best.set(attack.defender,Math.max(previous,attack.stars));totals.set(attack.tag,(totals.get(attack.tag)||0)+net);
        if(season!=='unknown'){
          if(!seasons.has(attack.tag))seasons.set(attack.tag,Object.create(null));
          const row=seasons.get(attack.tag);row[season]=(row[season]||0)+net;
        }
      }
      const row=coverage[season]||(coverage[season]=bucket());
      for(const c of [all,row]){
        c.matches++;c.archivedAttacks+=observed;c.activeMatches+=Number(entry.state==='inWar');
        if(!Number.isInteger(expected)||expected<0||expected>50)c.unknownMatches++;
        else{c.expectedAttacks+=expected;c.incompleteMatches+=Number(observed!==expected)}
      }
    }
    return {totals,seasons,coverage:{all,seasons:coverage}};
  }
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
      }catch(e){return previousWar?{...previousWar,warStatus:'unavailable',...(previousWar.cwlGroup?{cwlGroup:{...previousWar.cwlGroup,status:'unavailable',complete:false}}:{})}:null}
      })().finally(()=>{pendingWar=null});return pendingWar;
    }
    const closedFacts=m=>JSON.stringify([m?.round,m?.teamSize,m?.startTime,m?.endTime,
      [m?.clan,m?.opponent].map(x=>[x?.tag,x?.stars,x?.attacks,x?.destructionPercentage]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])))]);
    function retainedDetails(group,record){
      const season=record?.season,matches={};
      if(group?.season!==season||!season)return {matches};
      for(const [tag,m] of Object.entries(group.matches||{})){
        if(m?.season!==season||!OBJECT(m.ownAttacks))continue;
        const final=record.matches?.[tag];
        if(m.state==='warEnded'&&(!final||closedFacts(m)!==closedFacts(final)))continue;
        if(m.state!=='warEnded'&&(m.state!=='inWar'||final))continue;
        matches[tag]=m;
      }
      return {season,matches};
    }
    function mergeClosedHistory(members,war,wars){
      const history={...members.cwlHistory};
      const own=members.clan?.tag;
      for(const [season,record] of Object.entries(war.cwlClosedArchive||{})){
        if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(season)||record?.season!==season||record.archiveVersion!==1||!OBJECT(record.matches))continue;
        const prior=history[season];
        if(prior?.complete)continue;
        // Final scores already known in the complete feed are authoritative.
        if(Object.entries(prior?.matches||{}).some(([tag,m])=>record.matches[tag]&&closedFacts(m)!==closedFacts(record.matches[tag])))continue;
        if(prior?.officialSummary){
          const summary=record.ownSummary||{},rank=prior.officialSummary.rank;
          const rankMatches=summary.rankPending===true?Number.isInteger(rank)&&rank>=summary.rankFrom&&rank<=summary.rankTo:summary.rank===rank;
          if(record.complete&&(!rankMatches||summary.totalStars!==prior.officialSummary.totalStars||(Number.isInteger(summary.gameDestruction)&&summary.gameDestruction!==prior.officialSummary.gameDestruction)))continue;
          if(record.officialSummary&&['rank','totalStars','gameDestruction'].some(k=>record.officialSummary[k]!==prior.officialSummary[k]))continue;
        }
        // Never lose a final match already held in the complete feed.
        if(record.complete&&Object.keys(prior?.matches||{}).some(tag=>!record.matches[tag]))continue;
        history[season]={...prior,...record,matches:{...prior?.matches,...record.matches},...(prior?.officialSummary?{officialSummary:prior.officialSummary,verifiedOwnSummaryInGame:prior.verifiedOwnSummaryInGame}:{}),...(prior?.source?{source:prior.source}:{})};
      }
      if(Object.keys(history).length)members.cwlHistory=history;
      for(const [season,details] of Object.entries(war.cwlClosedDetails||{})){
        if(history[season]&&details?.season===season&&OBJECT(details.matches))enrichCwlArchive(wars,retainedDetails(details,history[season]),own);
      }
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
      // A CWL observation carries its own clock, independent of classic war.
      if(war?.cwlGroup&&validDate(war.cwlGroup.checkedAt)&&(!members.cwlGroup||stamp(war.cwlGroup.checkedAt)>=stamp(members.cwlGroup.checkedAt))){
        const outgoing=members.cwlGroup;
        members.cwlGroup=war.cwlGroup;
        {
          mergeClosedHistory(members,war,wars);
          if(outgoing?.season!==war.cwlGroup.season&&members.cwlHistory?.[outgoing?.season])enrichCwlArchive(wars,retainedDetails(outgoing,members.cwlHistory[outgoing.season]),members.clan?.tag);
          enrichCwlArchive(wars,war.cwlGroup,members.clan?.tag);
          const metrics=cwlMetrics(wars,members.clan?.tag);
          if(metrics.coverage.all.matches){
            members.cwlCoverage=metrics.coverage;
            members.cwlCoverage.partialSeasons=Object.entries(members.cwlHistory||{}).filter(([,r])=>r&&!r.complete).map(([s])=>s).sort();
            if(['preparation','inWar'].includes(war.cwlGroup.groupState))members.cwlCoverage.activeSeason=war.cwlGroup.season;
            members.members=members.members.map(member=>{
              const m={...member};delete m.cwlStars;delete m.cwlSeasons;
              if(metrics.totals.has(m.tag)){m.cwlStars=metrics.totals.get(m.tag);m.cwlSeasons=metrics.seasons.get(m.tag)||{}}
              return m;
            });
          }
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
    // Read only the already verified live snapshot; no network or new refresh.
    function peekMonthlyHonors(){
      const records=previousFull?.members?.monthlyHonors;
      return OBJECT(records)?JSON.parse(JSON.stringify(records)):{};
    }
    return {read,loadFull,compose,peekMonthlyHonors};
  }
  if(typeof module!=='undefined'&&module.exports){module.exports={createReader,enrichCwlArchive,cwlMetrics};return}
  root.DragonLive=createReader({fetcher:(...args)=>root.fetch(...args),edge:true});
})(typeof window==='undefined'?globalThis:window);


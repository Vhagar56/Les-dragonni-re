/* Isolated league view. It never writes to the database or touches classic scores. */
(function(root){
'use strict';
const ACTIVE=['preparation','inWar'];
function currentMatch(g,tag){
  const own=Object.values(g?.matches||{}).filter(m=>m.clan?.tag===tag||m.opponent?.tag===tag);
  const best=state=>own.filter(m=>m.state===state).sort((a,b)=>a.round-b.round)[0];
  return best('inWar')||best('preparation')||own.filter(m=>m.state==='warEnded').sort((a,b)=>b.round-a.round)[0]||null;
}
function standingsValid(g){
  const clans=g?.clans,rows=g?.standings;
  if(!Array.isArray(clans)||!Array.isArray(rows)||![2,4,6,8].includes(clans.length)||rows.length!==clans.length)return false;
  const tags=new Set(clans.map(c=>c?.tag)),seen=new Set();
  if(tags.size!==rows.length||[...tags].some(tag=>typeof tag!=='string'||!tag.startsWith('#')))return false;
  const nat=n=>Number.isSafeInteger(n)&&n>=0;
  let previous=null;
  for(let i=0;i<rows.length;i++){
    const row=rows[i];
    if(!row||!tags.has(row.tag)||seen.has(row.tag)||typeof row.name!=='string'||!row.name.trim()||
       !nat(row.stars)||!nat(row.bonus)||row.bonus%10!==0||row.bonus>10*(clans.length-1)||
       !nat(row.totalStars)||row.stars+row.bonus!==row.totalStars||
       !Number.isFinite(row.destructionTotal)||row.destructionTotal<0||row.destructionTotal>100*(clans.length-1))return false;
    seen.add(row.tag);
    const tied=previous&&row.totalStars===previous.totalStars&&row.destructionTotal===previous.destructionTotal;
    if(previous&&(row.totalStars>previous.totalStars||row.totalStars===previous.totalStars&&row.destructionTotal>previous.destructionTotal))return false;
    if(row.rank!==(tied?previous.rank:i+1))return false;
    previous=row;
  }
  return true;
}
function showState(g,now=Date.now()){
  const timestamp=Date.parse(g?.checkedAt),fresh=Number.isFinite(timestamp)&&now-timestamp<15*60000&&now-timestamp>=-120000;
  const visible=g?.status==='active'||(g?.status==='unavailable'&&ACTIVE.includes(g.groupState));
  const pending=Object.values(g?.matches||{}).some(m=>{
    if(!ACTIVE.includes(m.state))return false;
    const target=warDate(m.state==='preparation'?m.startTime:m.endTime),seen=Date.parse(m.observedAt);
    // Far-future, zero-score preparations can be reused for 30 minutes.
    // Once near the start, every match is held to the rapid 15-minute window.
    const empty=[m.clan,m.opponent].every(s=>s&&s.stars===0&&s.attacks===0&&s.destructionPercentage===0);
    const distant=m.state==='preparation'&&target-now>30*60000&&empty;
    return !Number.isFinite(target)||target<=now||!Number.isFinite(seen)||now-seen>=(distant?30:15)*60000||now-seen<-120000;
  });
  return {visible,fresh:visible&&fresh&&g.status==='active',rank:visible&&fresh&&g.status==='active'&&g.complete===true&&!pending&&standingsValid(g)};
}
function warDate(s){const m=/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)\.\d+Z$/.exec(s||'');return m?Date.UTC(+m[1],+m[2]-1,+m[3],+m[4],+m[5],+m[6]):NaN}
function ordinal(n){return Number.isInteger(n)?n+(n===1?'ʳᵉ':'ᵉ'):''}
// CWL (not ranked-player leagues). Reference thresholds for an 8-clan group.
// Supercell support: non-full groups leave the lowest places unoccupied.
// Full tier matrix from CoC Wiki (2026-08-31); validate the active tier in-game
// before publication. Unknown/ambiguous tiers never get inferred zones.
const MOVEMENT=Object.freeze({
  'bronze iii':[3,0],'bronze ii':[3,1],'bronze i':[3,1],
  'silver iii':[2,1],'silver ii':[2,2],'silver i':[2,2],
  'gold iii':[2,2],'gold ii':[2,2],'gold i':[2,2],
  'crystal iii':[2,2],'crystal ii':[2,2],'crystal i':[2,2],
  'master iii':[2,2],'master ii':[2,2],'master i':[1,2],
  'champion iii':[1,2],'champion ii':[1,2],'champion i':[1,2],
  'titan iii':[1,2],'titan ii':[1,2],'titan i':[1,2],'legend':[0,2]
});
function leagueKey(name){
  if(typeof name!=='string')return '';
  return name.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim()
    .replace(/^ligue\s+(?:de\s+|d['’]\s*)?/,'').replace(/\s+league\b/,'')
    .replace(/^argent\b/,'silver').replace(/^or\b/,'gold').replace(/^cristal\b/,'crystal')
    .replace(/^maitre(s)?\b/,'master').replace(/^legende\b/,'legend').replace(/\s+/g,' ');
}
function leagueLabel(league){
  if(typeof league?.name!=='string'||!league.name.trim())return '';
  const key=leagueKey(league.name);
  const french={bronze:'Bronze',silver:'Argent',gold:'Or',crystal:'Cristal',master:'Maître',champion:'Champion',titan:'Titan',legend:'Légende'};
  if(!Object.prototype.hasOwnProperty.call(MOVEMENT,key))return league.name;
  const [family,tier]=key.split(' ');return french[family]+(tier?' '+tier.toUpperCase():'');
}
// Original PNGs from Supercell Fan Kit, checked by tier. The unusual silver
// names are the originals (12 = II, 13 = III). No visitor API call is needed.
const OFFICIAL_BADGES=Object.freeze({
  'bronze i':'Bronze_1','bronze ii':'Bronze_2','bronze iii':'Bronze_3',
  'silver i':'Silver_1','silver ii':'Silver_12','silver iii':'Silver_13',
  'gold i':'Gold_1','gold ii':'Gold_2','gold iii':'Gold_3',
  'crystal i':'Crystal_1','crystal ii':'Crystal_2','crystal iii':'Crystal_3',
  'master i':'Master_1','master ii':'Master_2','master iii':'Master_3',
  'champion i':'Champion_1','champion ii':'Champion_2','champion iii':'Champion_3'
});
function leagueIcon(league){
  const key=leagueKey(league?.name);
  if(Object.prototype.hasOwnProperty.call(OFFICIAL_BADGES,key))
    return './assets/cwl-badges/Icon_HV_CWL_'+OFFICIAL_BADGES[key]+'.png';
  // If a newly introduced division has no verified kit asset, use only a
  // URL actually supplied by its official API object on the trusted CDN.
  return typeof league?.iconUrl==='string'&&/^https:\/\/api-assets\.clashofclans\.com\/leagues\/[A-Za-z0-9_/-]+\.png$/.test(league.iconUrl)?league.iconUrl:null;
}
// The official 2026 update changed division cutoffs, but does not publish
// every threshold. Confirm the current division in-game before showing zones.
// Add an exact league key here only after proof is recorded in the handoff.
const VERIFIED_MOVEMENT=new Set();
function verifiedMovementZones(group,name){
  return VERIFIED_MOVEMENT.has(leagueKey(name))?movementZones(group,name):null;
}
function movementRules(name,size){
  if(![6,8].includes(size))return null;
  const key=leagueKey(name);
  if(!Object.prototype.hasOwnProperty.call(MOVEMENT,key))return null;
  const [up,down]=MOVEMENT[key];
  return {up,down:Math.max(0,size-(8-down)),size};
}
function movementZones(group,name){
  const rows=group?.standings,clans=group?.clans;
  if(!group?.complete||!Array.isArray(rows)||!Array.isArray(clans)||rows.length!==clans.length)return null;
  const rules=movementRules(name,clans.length);if(!rules)return null;
  const tags=new Set(clans.map(c=>c.tag)),seen=new Set(),zones=Object.create(null);
  if(tags.size!==rows.length)return null;
  // Validate order and tie spans. A perfect tie crossing a cutoff is undecided,
  // never assigned by alphabetical order. Equal ranks wholly inside a zone agree.
  let start=0;
  while(start<rows.length){
    const row=rows[start];
    if(!row||row.rank!==start+1||!Number.isFinite(row.totalStars)||!Number.isFinite(row.destructionTotal))return null;
    if(start){const prior=rows[start-1];if(row.totalStars>prior.totalStars||
      (row.totalStars===prior.totalStars&&row.destructionTotal>=prior.destructionTotal))return null;}
    let end=start+1;
    while(end<rows.length&&rows[end].rank===row.rank){
      if(rows[end].totalStars!==row.totalStars||rows[end].destructionTotal!==row.destructionTotal)return null;
      end++;
    }
    const at=p=>p<=rules.up?'up':p>rules.size-rules.down?'down':'stay';
    const zone=at(start+1)===at(end)?at(end):'tie';
    for(let i=start;i<end;i++){
      const tag=rows[i].tag;if(!tags.has(tag)||seen.has(tag))return null;
      seen.add(tag);zones[tag]=zone;
    }
    start=end;
  }
  return {rules,zones};
}
if(typeof module!=='undefined'&&module.exports){module.exports={currentMatch,showState,warDate,ordinal,movementRules,movementZones,verifiedMovementZones,leagueLabel,leagueIcon,standingsValid};return}
root.DragonCwlDivision=Object.freeze({leagueLabel,leagueIcon});
const doc=root.document,$=id=>doc.getElementById(id);
const panel=$('cwl-panel'),classic=$('cc-war-panel'),dialog=$('cwl-dialog');
if(!panel||!classic||!dialog)return;
let data=null,g=null,match=null,flags={},forcedUnavailable=false;
const fmt=(n,d=0)=>Number.isFinite(n)?n.toLocaleString('fr-FR',{maximumFractionDigits:d}):'—';
const txt=(id,v)=>{const e=$(id);if(e&&e.textContent!==String(v))e.textContent=v};
const dateFmt=value=>Number.isFinite(Date.parse(value))?new Date(value).toLocaleString('fr-FR',{timeZone:'Europe/Paris',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'—';
function renderLeague(prefix,league,placeholder=''){
  const name=leagueLabel(league),img=$(prefix+'-badge'),wrap=$(prefix);
  txt(prefix+'-name',name||placeholder);
  if(wrap&&prefix==='stats-war-league')wrap.hidden=!name;
  if(!img)return;
  const url=leagueIcon(league);
  if(!url){img.hidden=true;img.removeAttribute('src');return}
  if(img.getAttribute('src')!==url){img.hidden=true;img.setAttribute('src',url)}
}
for(const prefix of ['home-war-league','stats-war-league','cwl-division','cwl-table-division']){
  const img=$(prefix+'-badge');if(!img)continue;
  img.addEventListener('load',()=>{img.hidden=false});
  img.addEventListener('error',()=>{img.hidden=true});
}
function renderSide(id,side,own){
  txt('cwl-'+id+'-name',side?.name||(own?data?.clan?.name:'Adversaire à confirmer')||'Dragonnière');
  const rank=flags.rank&&g.standings?.find(r=>r.tag===side?.tag);
  const rankEl=$('cwl-'+id+'-rank');rankEl.hidden=!rank;
  rankEl.textContent=rank?rank.rank+(rank.rank===1?'ᵉʳ':'ᵉ'):'';
  const shared=rank&&g.standings.filter(r=>r.rank===rank.rank).length>1;
  if(shared)rankEl.setAttribute('title','Ex æquo provisoire · place exacte à confirmer');else rankEl.removeAttribute('title');
  txt('cwl-'+id+'-score',match?.state==='preparation'?'—':Number.isFinite(side?.stars)?fmt(side.stars)+' ★':'—');
  txt('cwl-'+id+'-destruction',Number.isFinite(side?.destructionPercentage)&&match?.state!=='preparation'?fmt(side.destructionPercentage,2)+' % de destruction':'Destruction —');
  txt('cwl-'+id+'-attacks',Number.isFinite(side?.attacks)?fmt(side.attacks)+(side.attacks===1?' attaque':' attaques'):'Attaques —');
}
function table(){
  const body=$('cwl-rows');body.replaceChildren();
  renderLeague('cwl-table-division',g?.division||data?.clan?.warLeague,'Ligue des clans');
  $('cwl-table').hidden=!flags.rank;
  $('cwl-unavailable').hidden=flags.rank;
  const movement=flags.rank?verifiedMovementZones(g,g?.division?.name):null;
  const zoneLabels={up:'↑ Montée',stay:'Maintien',down:'↓ Relégation',tie:'À départager'};
  if(flags.rank){
    for(const row of g.standings||[]){
      const tr=doc.createElement('tr');tr.dataset.own=String(row.tag===data?.clan?.tag);
      const zone=movement?.zones[row.tag];if(zone)tr.dataset.zone=zone;
      for(const [i,v] of [fmt(row.rank)+(g.standings.filter(r=>r.rank===row.rank).length>1?' =':''),row.name,fmt(row.totalStars)+' ★','+'+fmt(row.bonus),fmt(row.destructionTotal,2)+' %'].entries()){
        const td=doc.createElement('td');td.textContent=v;if(i===1)td.className='cwl-clan';if(i===2)td.className='cwl-total';if(i===3)td.className='cwl-bonus-col';
        if(i===1&&zone){const status=doc.createElement('small');status.className='cwl-zone';status.dataset.zone=zone;status.textContent=zoneLabels[zone];td.append(status)}
        if(i===2){const small=doc.createElement('small');small.className='cwl-desktop-raw';small.textContent=fmt(row.stars)+' hors bonus';td.append(small);const compact=doc.createElement('small');compact.className='cwl-mobile-bonus';compact.textContent=fmt(row.stars)+' + '+fmt(row.bonus)+' bonus';td.append(compact)}
        tr.append(td);
      }
      body.append(tr);
    }
  }
  txt('cwl-table-time',g?.checkedAt?'Actualisation automatique · relevé du '+dateFmt(g.checkedAt)+' (Paris)':'Relevé indisponible');
  $('cwl-zone-rule').hidden=!flags.rank;
  txt('cwl-zone-rule',movement
    ?movement.rules.up+' place'+(movement.rules.up===1?'':'s')+' de montée · '+movement.rules.down+' de relégation'
    :'Zones de montée et de relégation à confirmer pour cette division.');
  txt('cwl-table-note',flags.rank?'Classement et zones provisoires selon les résultats relevés. Les places peuvent évoluer jusqu’à la fin de la ligue.'+(g.standings.some((r,i)=>i>0&&r.rank===g.standings[i-1].rank)?' Ex æquo : place exacte à confirmer.':'')+ (g?.ownDetailsIncomplete?.length ? ' Certains détails individuels restent à confirmer.' : ''):'Les rangs sont masqués tant que tous les matchs connus ne sont pas confirmés.');
}
function clock(){
  if(!g||panel.hidden)return;
  flags=showState(forcedUnavailable?{...g,status:'unavailable'}:g);
  const state=$('cwl-status');
  const target=match?.state==='preparation'?warDate(match.startTime):match?.state==='inWar'?warDate(match.endTime):NaN;
  const remain=target-Date.now();
  let label,clockText='';
  if(!flags.fresh){label='Relevé à confirmer';clockText='Scores du dernier relevé connu';state.dataset.state='unknown'}
  else if(!match){label='Journée à confirmer';state.dataset.state='unknown'}
  else if(match.state==='warEnded'){label='Journée terminée';state.dataset.state='ended'}
  else if((g.missing||[]).includes(match.tag)||!Number.isFinite(Date.parse(match.observedAt))||Date.now()-Date.parse(match.observedAt)>=15*60000||Date.now()-Date.parse(match.observedAt)<-120000){label='Relevé à confirmer';clockText='Scores du dernier relevé connu';state.dataset.state='unknown'}
  else if(!Number.isFinite(remain)||remain<=0){label='Résultat à confirmer';state.dataset.state='unknown'}
  else{label=!g.complete?'Groupe incomplet':!flags.rank?'Relevé à confirmer':match.state==='inWar'?'En live':'Préparation';state.dataset.state=flags.rank?match.state:'unknown';
    const min=Math.max(0,Math.floor(remain/60000));clockText=(match.state==='preparation'?'Début dans ':'Fin de la journée dans ')+Math.floor(min/60)+' h '+String(min%60).padStart(2,'0')+' min'}
  txt('cwl-status',label);txt('cwl-clock',clockText);$('cwl-clock').hidden=!clockText;
  const missing=!g.complete;
  txt('cwl-source',!flags.fresh?'Dernier combat observé : '+dateFmt(match?.observedAt):missing?'Groupe incomplet · rangs non confirmés':!flags.rank?'Classement à confirmer · nouveau relevé attendu':'Relevé du '+dateFmt(g.checkedAt));
  for(const id of ['own','other'])if(!flags.rank)$('cwl-'+id+'-rank').hidden=true;
  if(dialog.open)table();
}
function render(details){
  data=details;g=data?.cwlGroup;forcedUnavailable=Boolean(data?.__fastSync&&!data?.__liveSnapshot);flags=showState(forcedUnavailable?{...g,status:'unavailable'}:g);
  renderLeague('home-war-league',data?.clan?.warLeague,'—');
  renderLeague('stats-war-league',data?.clan?.warLeague);
  panel.hidden=!flags.visible;classic.hidden=flags.visible;
  if(!flags.visible){if(dialog.open)dialog.close();return}
  match=currentMatch(g,data?.clan?.tag);
  renderLeague('cwl-division',g.division||data.clan?.warLeague,'Ligue des clans');
  txt('cwl-day',match?ordinal(match.round)+' journée':'Journée à confirmer');
  let own=match?.clan,other=match?.opponent;if(other?.tag===data.clan?.tag)[own,other]=[other,own];
  renderSide('own',own,true);renderSide('other',other,false);clock();
}
doc.addEventListener('dragon-clan-data',e=>render(e.detail));
doc.addEventListener('dragon-clan-error',()=>{forcedUnavailable=true;clock()});
$('cwl-open').addEventListener('click',()=>{table();dialog.showModal()});
$('cwl-close').addEventListener('click',()=>dialog.close());
dialog.addEventListener('close',()=>{if(!panel.hidden)$('cwl-open').focus()});
dialog.addEventListener('click',e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close()}});
root.setInterval(clock,30000);
})(typeof window==='undefined'?globalThis:window);

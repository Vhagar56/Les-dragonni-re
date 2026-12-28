/* CWL-only statistics. Read the already-loaded public snapshot, no requests. */
(function(root){
 'use strict';
 const seasonOk=s=>typeof s==='string'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(s);
 const finite=n=>typeof n==='number'&&Number.isFinite(n);
 const ownSide=(match,tag)=>{
   let a=match?.clan,b=match?.opponent;
   if(b?.tag===tag)[a,b]=[b,a];
   if(!a||!b||a.tag!==tag||!finite(a.stars)||!finite(b.stars)||!finite(a.destructionPercentage)||!finite(b.destructionPercentage)||!finite(a.attacks))return null;
   if(a.stars<0||b.stars<0||a.attacks<0||a.destructionPercentage<0||a.destructionPercentage>100||b.destructionPercentage<0||b.destructionPercentage>100)return null;
   const size=match.teamSize,raw=v=>Number.isInteger(size)&&size>=1&&size<=50?Math.round(v*size):v;
   const ad=raw(a.destructionPercentage),bd=raw(b.destructionPercentage);
   const result=a.stars>b.stars||a.stars===b.stars&&ad>bd?'win':a.stars===b.stars&&ad===bd?'draw':'loss';
   return {a,b,result};
 };
 function model(data,wars,selection='all'){
   const own=data?.clan?.tag, records=new Map();
   const rec=season=>{
     if(!seasonOk(season))return null;
     if(!records.has(season))records.set(season,{season,division:null,complete:false,rank:null,rankFrom:null,rankTo:null,active:false,officialSummary:null,sourceName:null,matches:new Map()});
     return records.get(season);
   };
   function collect(group,archive){
     const r=rec(group?.season);if(!r)return;
     if(group.division&&!r.division)r.division=group.division;
     if(archive&&group.source?.name)r.sourceName=group.source.name;
     if(archive&&group.archiveVersion===1&&group.complete===true){
       r.complete=true;r.rank=Number.isInteger(group.ownSummary?.rank)?group.ownSummary.rank:null;
       if(group.ownSummary?.rankPending===true&&Number.isInteger(group.ownSummary?.rankFrom)&&Number.isInteger(group.ownSummary?.rankTo)&&group.ownSummary.rankFrom<group.ownSummary.rankTo){r.rankFrom=group.ownSummary.rankFrom;r.rankTo=group.ownSummary.rankTo;}
     }
     if(archive&&group.verifiedOwnSummaryInGame===true&&group.officialSummary){
       const official=group.officialSummary;
       if(Number.isInteger(official.rank)&&official.rank>=1&&official.rank<=8&&finite(official.totalStars)&&official.totalStars>=0){
         r.officialSummary=official;r.rank=official.rank;
       }
     }
     if(!archive&&group.status==='active')r.active=true;
     for(const [key,m] of Object.entries(group.matches||{})){
       if(m?.state!=='warEnded'||!ownSide(m,own)||r.matches.has(key))continue;
       r.matches.set(key,{...m,tag:key});
     }
   }
   for(const g of Object.values(data?.cwlHistory||{}))collect(g,true);
   if(data?.cwlGroup)collect(data.cwlGroup,false);
   const detail={attacks:0,net:0,stars:0,triples:0,destruction:0,destructionCount:0,netKnown:0};
   let anyDetails=false;
   for(const [key,w] of Object.entries(wars||{})){
     if(!key.startsWith('cwl:')||!['inWar','warEnded'].includes(w?.state)||!seasonOk(w.season))continue;
     const r=rec(w.season);
     if(w.state==='inWar')r.active=true;
     const m={...w.summary,season:w.season,tag:key.slice(4),state:w.state};
     if(w.state==='warEnded'&&ownSide(m,own)&&!r.matches.has(m.tag))r.matches.set(m.tag,m);
     if(selection!=='all'&&selection!==w.season)continue;
     const best=new Map();
     for(const [,a] of Object.entries(w.attacks||{}).sort((a,b)=>Number(a[0])-Number(b[0]))){
       if(!a?.tag||!Number.isInteger(a.stars)||a.stars<0||a.stars>3)continue;
       anyDetails=true;detail.attacks++;detail.stars+=a.stars;detail.triples+=Number(a.stars===3);
       if(finite(a.destruction)&&a.destruction>=0&&a.destruction<=100){detail.destruction+=a.destruction;detail.destructionCount++}
       if(a.defender){const old=best.get(a.defender)||0;detail.net+=Math.max(0,a.stars-old);detail.netKnown++;best.set(a.defender,Math.max(old,a.stars))}
     }
   }
   function summary(r){
     const out={...r,matches:[...r.matches.values()].sort((a,b)=>(b.round||0)-(a.round||0)||String(b.startTime||'').localeCompare(String(a.startTime||''))),played:0,wins:0,losses:0,ties:0,stars:0,bonus:0,attacks:0,destruction:0};
     for(const m of out.matches){const side=ownSide(m,own);if(!side)continue;out.played++;out[side.result==='win'?'wins':side.result==='loss'?'losses':'ties']++;out.stars+=side.a.stars;out.attacks+=side.a.attacks;out.destruction+=side.a.destructionPercentage}
     out.bonus=out.wins*10;out.total=out.officialSummary?out.officialSummary.totalStars:out.stars+out.bonus;out.totalKnown=out.played>0||!!out.officialSummary;return out;
   }
   const seasons=[...records.values()].map(summary).sort((a,b)=>b.season.localeCompare(a.season));
   const chosen=selection==='all'?seasons:seasons.filter(r=>r.season===selection);
   const total={played:0,wins:0,losses:0,ties:0,stars:0,bonus:0,total:0,attacks:0,destruction:0};
   for(const r of chosen)for(const k of Object.keys(total))total[k]+=r[k];
   const coverage=selection==='all'?data?.cwlCoverage?.all:data?.cwlCoverage?.seasons?.[selection];
   return {seasons,chosen,total,detail,anyDetails,coverage,matches:chosen.flatMap(r=>r.matches)};
 }
 function progressModel(data){
  const progress=data?.cwlDivisionProgress||null,current=data?.clan?.warLeague||progress?.current;
  const transitions=progress?.transitions||{};
  const counts={promotion:0,maintien:0,relegation:0};
  for(const record of Object.values(transitions)){
    if(record?.confirmedAt&&Object.prototype.hasOwnProperty.call(counts,record.outcome))counts[record.outcome]++;
  }
  return {current,currentConfirmed:!!data?.clan?.warLeague,best:progress?.best||data?.clan?.warLeague||null,counts,known:!!progress?.observedSince||!!data?.clan?.warLeague,confirmed:Object.values(counts).reduce((a,b)=>a+b,0),pending:progress?.pendingSeasons?.length||0,transitions};
 }

 if(typeof module!=='undefined'&&module.exports){module.exports={model,ownSide,progressModel};return}
 const doc=root.document,$=id=>doc.getElementById(id);
 if(!$('cwl-league-performance'))return;
 const fmt=(n,d=0)=>finite(n)?n.toLocaleString('fr-FR',{maximumFractionDigits:d}):'—';

 const el=(tag,cls,value)=>{const x=doc.createElement(tag);if(cls)x.className=cls;if(value!=null)x.textContent=String(value);return x};
 const txt=(id,v)=>{const e=$(id);if(e)e.textContent=v};
 const ordinal=n=>n+(n===1?'ᵉʳ':'ᵉ');
 const rankLabel=r=>r.rank?ordinal(r.rank):r.rankFrom&&r.rankTo?ordinal(r.rankFrom)+'–'+ordinal(r.rankTo)+' · à confirmer':'';
 const label=s=>seasonOk(s)?new Date(s+'-15T12:00:00Z').toLocaleDateString('fr-FR',{month:'long',year:'numeric',timeZone:'Europe/Paris'}):s;
 function divisionName(d){
   const officialLabel=root.DragonCwlDivision?.leagueLabel?.(d);if(officialLabel)return officialLabel;
   const raw=d?.name;if(!raw)return 'Division non confirmée';
   const french={Bronze:'Bronze',Silver:'Argent',Gold:'Or',Crystal:'Cristal',Master:'Maître',Champion:'Champion',Titan:'Titan',Legend:'Légende'};
   const m=/^(Bronze|Silver|Gold|Crystal|Master|Champion|Titan|Legend)(?: League)?(?: (I{1,3}))?$/.exec(raw);
   return m?french[m[1]]+(m[2]?' '+m[2]:''):raw;
 }
 function metric(name,value,small=''){const card=el('div','cc-metric');card.append(el('span','cc-label',name),el('strong','cc-value',value),el('small','cc-muted',small));return card}
 function divisionMetric(name,division,suffix=''){
   const card=metric(name,division?divisionName(division):"—",division?suffix:"Division non confirmée");
   const url=root.DragonCwlDivision?.leagueIcon?.(division);
   if(url){const img=el('img','cwl-progression-icon');img.alt='';img.width=30;img.height=30;img.src=url;card.children[1].prepend(img)}
   card.classList?.add('cwl-progression-division');
   return card;
 }

 const tabs=[$('cwl-tab-classic'),$('cwl-tab-league')];let data=null,wars=null,active=false,limit=8,fallbackSettled=false;
 function choose(index,focus=false){
   active=index===1;tabs.forEach((tab,i)=>{tab.setAttribute('aria-selected',String(i===index));tab.tabIndex=i===index?0:-1});
   $('cwl-classic-performance').hidden=active;$('cwl-classic-period').hidden=active;$('cwl-league-performance').hidden=!active;
   if(focus)tabs[index].focus();if(active)render();
 }
 tabs.forEach((tab,i)=>{tab.addEventListener('click',()=>choose(i));tab.addEventListener('keydown',e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();choose(e.key==='Home'?0:e.key==='End'?1:1-i,true)}})});
 function render(){
   const select=$('cwl-performance-season'),selection=select.value||'all';
   let result=model(data,wars,selection),choices=result.seasons;
   const options=[el('option',null,'Toutes les saisons'),...choices.map(r=>el('option',null,label(r.season)))];
   options[0].value='all';options.slice(1).forEach((o,i)=>o.value=choices[i].season);
   select.replaceChildren(...options);select.value=choices.some(r=>r.season===selection)?selection:'all';
   if(select.value!==selection)result=model(data,wars,select.value);
   const {chosen,total,detail,coverage,anyDetails}=result,single=select.value!=='all'?chosen[0]:null;
   const known=chosen.length>0,hasMatches=total.played>0,hasTotal=chosen.some(r=>r.totalKnown),hasSummaryOnly=chosen.some(r=>r.officialSummary&&!r.complete);
   const progress=progressModel(data),cp=progress.counts,pv=n=>progress.known?fmt(n):'—';
   $('cwl-performance-progression').replaceChildren(
    divisionMetric(progress.currentConfirmed?'Ligue actuelle':'Dernière ligue connue',progress.current,progress.currentConfirmed?'Division officielle':'Relevé à confirmer'),
    divisionMetric('Meilleure ligue atteinte',progress.best,'Depuis le début du suivi'),
    metric('Promotions',pv(cp.promotion),'Confirmées'),metric('Maintiens',pv(cp.maintien),'Confirmés'),metric('Relégations',pv(cp.relegation),'Confirmées'),
    metric('Saisons archivées',(progress.known||result.seasons.length)?fmt(result.seasons.filter(r=>r.complete||r.officialSummary||!r.active&&r.played>0).length):'—','Dont '+fmt(result.seasons.filter(r=>r.complete).length)+' complètes'));
   txt('cwl-performance-progression-note',!progress.known?'Les divisions officielles seront renseignées dès disponibilité.':fmt(progress.confirmed)+' résultat(s) de division confirmé(s)'+(progress.pending?' · '+fmt(progress.pending)+' saison(s) à confirmer':'')+'. Depuis le début du suivi, pas de projection.');

   const completed=known&&chosen.every(r=>r.complete),badge=$('cwl-performance-badge');
   badge.hidden=!single;
   if(single)badge.textContent=divisionName(single.division)+' · '+(single.complete?'Archive complète'+(rankLabel(single)?' · '+rankLabel(single):''):single.active?'Saison en cours':single.officialSummary?'Résumé officiel · détail à compléter':'Archive partielle');
   txt('cwl-performance-caption',!known?'Aucune saison de ligue archivée pour le moment.':single?'Saison : '+label(single.season):fmt(chosen.length)+' saison'+(chosen.length===1?'':'s')+' connue'+(chosen.length===1?'':'s'));
   const val=x=>hasMatches?fmt(x):'—';
   $('cwl-performance-team').replaceChildren(
     metric(completed?'Guerres terminées':'Guerres documentées',val(total.played),hasMatches?fmt(total.attacks)+' attaques connues':hasSummaryOnly?'Détail à compléter':'Résultats de ligue'),
     metric('Victoires',val(total.wins),hasMatches?fmt(total.wins/total.played*100,1)+' % · matchs connus':''),metric('Défaites',val(total.losses),hasSummaryOnly?'Matchs connus':''),metric('Égalités',val(total.ties),hasSummaryOnly?'Matchs connus':''),
     metric('Étoiles de ligue',hasTotal?fmt(total.total):'—',hasSummaryOnly?'Totaux officiels · bonus compris':hasMatches?fmt(total.stars)+' + '+fmt(total.bonus)+' bonus':'Bonus compris'),
     metric('Destruction',single?.officialSummary&&finite(single.officialSummary.gameDestruction)?fmt(single.officialSummary.gameDestruction):hasMatches?fmt(total.destruction/total.played,1)+' %':'—',single?.officialSummary?'Total officiel du jeu':'Moyenne des guerres connues'));
   txt('cwl-performance-note',!known?'Les résultats apparaîtront automatiquement dès disponibilité.':completed?'Bilan des saisons complètes archivées.':hasSummaryOnly?'Étoiles et rangs historiques confirmés dans le jeu ; bilan des affrontements basé uniquement sur les résultats détaillés connus.':'Résultats terminés connus · une saison incomplète ou en cours ne vaut pas classement définitif.');
   const dv=x=>anyDetails?fmt(x):'—';
   $('cwl-performance-detail').replaceChildren(metric('Attaques détaillées',dv(detail.attacks),'Ligue uniquement'),metric('Étoiles nettes',detail.netKnown?fmt(detail.net):'—','Étoiles supplémentaires'),metric('Trois étoiles',dv(detail.triples)),metric('Étoiles / attaque',detail.attacks?fmt(detail.stars/detail.attacks,2):'—'),metric('Destruction',detail.destructionCount?fmt(detail.destruction/detail.destructionCount,1)+' %':'—','Moyenne par attaque'),metric('Étoiles en attaque',dv(detail.stars),'Étoiles brutes'));
   const note=known&&!wars&&coverage?(fallbackSettled?'Détails temporairement indisponibles dans le relevé de secours.':'Chargement des détails archivés…'):coverage?fmt(coverage.archivedAttacks)+' attaques détaillées'+(coverage.unknownMatches?' · Couverture partiellement inconnue':' sur '+fmt(coverage.expectedAttacks)+' officielles connues')+(coverage.incompleteMatches||coverage.unknownMatches?' · couverture incomplète.':'.'):anyDetails?'Détails archivés connus · couverture non confirmée.':'Détails individuels indisponibles pour cette période.';
   const partialLabels=chosen.filter(r=>r.officialSummary&&!r.complete).map(r=>label(r.season));
   txt('cwl-performance-detail-note',note+(partialLabels.length?' Détails à compléter : '+partialLabels.join(', ')+'.':''));
   const credit=$('cwl-performance-source');if(credit)credit.hidden=!choices.some(r=>r.sourceName==='ClashKing');
   const history=$('cwl-performance-history');history.replaceChildren();
   if(!choices.length)history.append(el('p','cc-muted','Aucun résultat de saison disponible.'));
   for(const r of choices){
     const row=el('div','cwl-season-row'),left=el('div'),action=el('button','cwl-season-date',label(r.season));action.type='button';
     action.addEventListener('click',()=>{select.value=r.season;limit=8;render()});
     const movement=progress.transitions[r.season];
     const movementLabel=movement?.outcome==='promotion'?'Promotion confirmée':movement?.outcome==='relegation'?'Relégation confirmée':movement?.outcome==='maintien'?'Maintien confirmé':r.active?'':'Division à confirmer';
     left.append(action,el('small','cwl-record-meta',divisionName(r.division)+' · '+(r.complete?'Archive complète':r.active?'En cours':r.officialSummary?'Résumé officiel · détail à compléter':'Archive partielle')+(movementLabel?' · '+movementLabel:'')));
     const right=el('div','cwl-record-stats');right.append(el('strong','cwl-record-score',rankLabel(r)?rankLabel(r)+' · '+fmt(r.total)+' ★':r.played?fmt(r.total)+' ★':'—'));
     if(r.played)right.append(el('small','cwl-record-meta',r.wins+' V · '+r.losses+' D · '+r.ties+' N'));
     else if(!r.officialSummary)right.append(el('small','cwl-record-meta','Aucune guerre terminée'));
     if(r.officialSummary)right.append(el('small','cwl-record-meta','Destruction : '+fmt(r.officialSummary.gameDestruction)));
     row.append(left,right);history.append(row);
   }
   const list=$('cwl-performance-matches');list.replaceChildren();
   if(!result.matches.length)list.append(el('p','cc-muted','Aucun affrontement de ligue terminé dans cette période.'));
   for(const m of result.matches.slice(0,limit)){
     const side=ownSide(m,data?.clan?.tag);if(!side)continue;
     const row=el('div','cwl-match-row'),left=el('div'),right=el('div','cwl-record-stats');
     left.append(el('strong','cwl-record-title',side.b.name||'Adversaire'),el('small','cwl-record-meta',label(m.season)+(Number.isInteger(m.round)?' · Journée '+m.round:'')));
     const status=el('span','cwl-record-result',side.result==='win'?'Victoire':side.result==='loss'?'Défaite':'Égalité');status.dataset.result=side.result;
     right.append(el('strong','cwl-record-score',fmt(side.a.stars)+' – '+fmt(side.b.stars)+' ★'),el('small','cwl-record-meta',fmt(side.a.destructionPercentage,2)+' % – '+fmt(side.b.destructionPercentage,2)+' %'),status);row.append(left,right);list.append(row);
   }
   $('cwl-performance-more').hidden=result.matches.length<=limit;
 }
 $('cwl-performance-season').addEventListener('change',()=>{limit=8;render()});
 $('cwl-performance-more').addEventListener('click',()=>{limit+=8;render()});
 doc.addEventListener('dragon-clan-data',e=>{data=e.detail;wars=data?.__liveSnapshot?.wars||null;fallbackSettled=!!data?.__liveSnapshot;if(active)render()});
 // The classic dashboard already reads wars.json when live is unavailable.
 // Reuse that result only for the exact snapshot, never a delayed older read.
 doc.addEventListener('dragon-clan-archive',e=>{
   if(!data||data.__liveSnapshot||e.detail?.snapshot!==data)return;
   wars=e.detail.wars&&typeof e.detail.wars==='object'&&!Array.isArray(e.detail.wars)?e.detail.wars:null;
   fallbackSettled=true;if(active)render();
 });
 doc.addEventListener('dragon-clan-error',()=>{if(active){txt('cwl-performance-caption','Relevé de ligue momentanément indisponible. Dernières données connues.')}});
})(typeof window==='undefined'?globalThis:window);

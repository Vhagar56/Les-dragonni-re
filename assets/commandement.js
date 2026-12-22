/* Centre de commandement — modèle indépendant des services privés et de l'authentification. */
(function (root) {
  'use strict';
  const num = v => typeof v === 'number' && Number.isFinite(v) ? v : null;
  const nfmt = (v, digits=0) => num(v) === null ? '—' : v.toLocaleString('fr-FR',{maximumFractionDigits:digits});
  const parseWarDate = s => {
    const m=/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(?:\.\d+)?Z$/.exec(s||'');
    return m ? Date.parse(m[1]+'-'+m[2]+'-'+m[3]+'T'+m[4]+':'+m[5]+':'+m[6]+'Z') : NaN;
  };
  // Un état en direct exige un relevé de guerre officiel suffisamment récent et un horaire valide.
  function warPresentation(war,status,observed,now=Date.now()){
    if(status!=='available'||!Number.isFinite(observed)||observed>now+120000||now-observed>90*60000)return 'unconfirmed';
    const start=parseWarDate(war?.startTime),end=parseWarDate(war?.endTime);
    if(war?.state==='preparation'&&start>now)return 'upcoming';
    if(war?.state==='inWar'&&start<=now&&end>now)return 'live';
    return 'unconfirmed';
  }
  const warEntries = wars => Object.entries(wars||{}).filter(([id,w])=>!id.startsWith('cwl:')&&w&&Number.isFinite(parseWarDate(id))).sort((a,b)=>parseWarDate(b[0])-parseWarDate(a[0]));
  const empty = () => ({attacks:0,stars:0,netStars:0,triples:0,destruction:0,destructionCount:0});
  function addAttack(stats,a){
    if (!a || !a.tag || num(a.stars)===null) return;
    stats.attacks++; stats.stars+=a.stars; stats.netStars+=num(a.netStars)??0;
    stats.triples+=Number(a.stars===3);
    if(num(a.destruction)!==null){stats.destruction+=a.destruction;stats.destructionCount++;}
  }
  function summarize(wars,accept=()=>true){
    const total=empty(),players=new Map();let count=0;
    for(const [key,war] of warEntries(wars)){
      if(!accept(key)||war.state==='preparation')continue;
      count++;
      for(const a of Object.values(war.attacks||{})){
        if(!a?.tag||num(a.stars)===null)continue;
        addAttack(total,a);const row=players.get(a.tag)||{...empty(),tag:a.tag,name:a.name||a.tag};
        addAttack(row,a);players.set(a.tag,row);
      }
    }
    return {count,total,players:[...players.values()]};
  }
  function monthly(wars,month,members,accept=null){
    const current=new Set(members.map(m=>m.tag)); 
    const summary=summarize(wars,accept|| (k=>k.startsWith(month.replace('-',''))));
    const eligible=summary.players.filter(p=>p.attacks>=4&&p.destructionCount===p.attacks&&current.has(p.tag));
    const maxNet=Math.max(1,...eligible.map(p=>p.netStars));const maxAttacks=Math.max(1,...eligible.map(p=>p.attacks));
    const rows=eligible.map(p=>({...p,score:50*p.netStars/maxNet+25*p.triples/p.attacks+15*p.destruction/p.attacks/100+10*p.attacks/maxAttacks}));
    rows.sort((a,b)=>b.score-a.score||b.netStars-a.netStars||b.destruction/b.attacks-a.destruction/a.attacks||a.name.localeCompare(b.name,'fr'));
    let lastRank=0;
    rows.forEach((p,i)=>{const prev=rows[i-1];if(!prev||Math.abs(p.score-prev.score)>1e-8||p.netStars!==prev.netStars||p.destruction/p.attacks!==prev.destruction/prev.attacks)lastRank=i+1;p.rank=lastRank;});
    return {rows,summary,eligible};
  }
  function parisMonth(date){
    if(!Number.isFinite(date))return '';
    const parts=new Intl.DateTimeFormat('fr-FR',{year:'numeric',month:'2-digit',timeZone:'Europe/Paris'}).formatToParts(new Date(date));
    return parts.find(x=>x.type==='year').value+'-'+parts.find(x=>x.type==='month').value;
  }
  function honorMonth(war){return parisMonth(parseWarDate(war?.summary?.endTime));}
  function monthlyHonors(wars,month,members){return monthly(wars,month,members,k=>wars[k]?.state==='warEnded'&&honorMonth(wars[k])===month);}
  function officialHonors(data){
    return Object.entries(data?.monthlyHonors||{}).filter(([month,a])=>/^\d{4}-\d{2}$/.test(month)&&a?.month===month&&['awarded','unawarded'].includes(a.status)&&Array.isArray(a.rows)&&Number.isFinite(Date.parse(a.finalizedAt))).sort((a,b)=>b[0].localeCompare(a[0]));
  }
  // Only an officially elected champion can occupy the home page. A month without a winner never dethrones the last champion.
  function activeHonor(data){return officialHonors(data).find(([,award])=>award.status==='awarded'&&award.rows.some(p=>p.rank===1&&p.name))||null;}
  const monthLabel=month=>new Date(month+'-15T12:00Z').toLocaleDateString('fr-FR',{month:'long',year:'numeric',timeZone:'Europe/Paris'});
  function historySeries(history,members,days,asOf) {
    const end=String(asOf||'').slice(0,10), endMs=Date.parse(end+'T00:00:00Z');
    if(!Number.isFinite(endMs))return [];
    const cutoff=endMs-(days-1)*86400000;
    const dates=new Map();
    for(const m of members)for(const [date,value] of Object.entries(history?.[m.tag]||{})){
      const stamp=Date.parse(date+'T00:00:00Z');
      if(!Number.isFinite(stamp)||stamp<cutoff||stamp>endMs||num(value)===null)continue;
      const d=dates.get(date)||{date,total:0,count:0};d.total+=value;d.count++;dates.set(date,d);
    }
    return [...dates.values()].sort((a,b)=>a.date.localeCompare(b.date)).map(d=>({...d,value:d.total/d.count}));
  }
  const api={num,nfmt,parseWarDate,warPresentation,warEntries,summarize,monthly,monthlyHonors,officialHonors,activeHonor,parisMonth,historySeries};
  if(typeof module!=='undefined'&&module.exports){module.exports=api;return;}
  root.DragonCommand=api;
  if(!root.document)return;
  const $=id=>document.getElementById(id);
  const el=(tag,cls,txt)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(txt!==undefined)n.textContent=txt;return n};
  const dateFmt=v=>{const t=typeof v==='number'?v:parseWarDate(v);return Number.isFinite(t)?new Date(t).toLocaleString('fr-FR',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Paris'}):'—'};
  const dayFmt=v=>new Date(v+'T12:00:00Z').toLocaleDateString('fr-FR',{day:'numeric',month:'short',timeZone:'Europe/Paris'});
  let data=null,history=null,wars=null,timing=null,serial=0;
  let monthChoice='';
  function set(id,txt){if($(id))$(id).textContent=txt}
  function metric(label,value,suffix=''){const box=el('div','cc-metric');box.append(el('span','cc-label',label),el('strong','cc-value',value),el('small','cc-muted',suffix));return box;}
  function row(label,value){const d=el('div','cc-kv');d.append(el('span','',label),el('strong','',value));return d;}
  function side(target,info,fallback,local){
    const t=$(target);t.replaceChildren();
    t.append(el('h3','cc-clan-name',info?.name||fallback),el('div','cc-score',num(info?.stars)!==null?nfmt(info.stars)+' ★':num(info?.archivedStars)!==null?nfmt(info.archivedStars)+' ★':'—'));
    const details=el('div','cc-side-details');
    if(num(info?.archivedStars)!==null)details.append(el('span','','Étoiles nettes archivées'));
    details.append(el('span','',num(info?.destructionPercentage)===null?'Destruction —':nfmt(info.destructionPercentage,2)+' % destruction'),el('span','',num(info?.attacks)===null?'Attaques —':nfmt(info.attacks)+' attaques'));
    t.append(details);
  }
  function renderWar(){
    if(!data)return;
    const last=warEntries(wars)[0],cw=data.currentWar;
    const stamp=Date.parse(data.updatedAt),legacyStart=last?parseWarDate(last[0]):NaN;
    const legacyActive=!cw&&data.warStatus==='available'&&last?.[1]?.state==='inWar'&&Number.isFinite(stamp)&&stamp>=legacyStart&&stamp<legacyStart+86400000;
    timing=null;
    const known=cw&&['preparation','inWar','warEnded','notInWar'].includes(cw.state);
    let status='Informations de guerre incomplètes',title='Dernière guerre archivée',own={name:data.clan?.name},opponent=null;
    if(known&&cw.state!=='notInWar'){
      status={preparation:'À confirmer',inWar:'À confirmer',warEnded:'Guerre terminée'}[cw.state];title=cw.state==='preparation'?'Prochaine guerre':cw.state==='inWar'?'Guerre en cours':'Dernière guerre terminée';
      own={...cw.clan,name:cw.clan?.name||data.clan?.name};opponent=cw.opponent;
      const target=cw.state==='preparation'?cw.startTime:cw.state==='inWar'?cw.endTime:null;
      const ms=parseWarDate(target);if(Number.isFinite(ms))timing={ms,label:cw.state==='preparation'?'Début dans':'Fin prévue dans',state:cw.state};
      if(cw.state==='warEnded'&&num(own.stars)!==null&&num(opponent?.stars)!==null&&num(own.destructionPercentage)!==null&&num(opponent?.destructionPercentage)!==null){const result=own.stars-opponent.stars||own.destructionPercentage-opponent.destructionPercentage;status=result>0?'Victoire':result<0?'Défaite':'Égalité';}
    }else{
      if(known&&cw.state==='notInWar'){status='Aucune guerre en cours au relevé';title='Dernière guerre archivée';}
      if(last){const [key,w]=last;const attacks=Object.values(w.attacks||{});const net=attacks.reduce((tot,a)=>tot+(num(a.netStars)||0),0);
        const summary=w.summary;if(summary){own={...summary.clan,name:summary.clan?.name||data.clan?.name};opponent=summary.opponent;}
        else{own.attacks=attacks.length;own.archivedStars=net;}
      }else{title='Guerres du clan';}
      const official=(data.warLog||[])[0];
      if(!legacyActive&&official&&Number.isFinite(parseWarDate(official.endTime))&&(!last||parseWarDate(official.endTime)>((parseWarDate(last[1].summary?.endTime)||parseWarDate(last[0])+86400000)))){own={...official.clan,name:official.clan?.name||data.clan?.name};opponent=official.opponent;title='Dernière guerre terminée';}
      if(legacyActive){title='Guerre en cours au relevé';status='Dernier relevé disponible';}
      else if(data.warStatus==='unavailable')status='Service de guerre indisponible au relevé';
    }
    const panel=$('cc-war-panel');panel.dataset.warState=known?cw.state:legacyActive?'inWar':'unknown';delete panel.dataset.warConfirmation;
    panel.dataset.warPresentation='neutral';$('cc-war-state').removeAttribute('title');
    set('cc-war-title',title);set('cc-war-state',status);
    side('cc-war-own',own,'Dragonnière',true);side('cc-war-other',opponent,'Adversaire non renseigné',false);
    updateClock();
  }
  function updateClock(){
    const t=$('cc-war-clock');if(!t)return;
    if(!timing){t.hidden=true;return;}t.hidden=false;
    const sec=Math.max(0,Math.floor((timing.ms-Date.now())/1000));
    if(!sec){
      $('cc-war-panel').dataset.warConfirmation='pending';
      $('cc-war-panel').dataset.warPresentation='pending';$('cc-war-state').removeAttribute('title');
      set('cc-war-title','Dernière guerre relevée');
      set('cc-war-state',timing.state==='inWar'?'Résultat à confirmer':'Début à confirmer');
      t.textContent=timing.state==='inWar'?'Fin prévue atteinte · résultat officiel attendu.':'Horaire de début atteint · nouveau relevé attendu.';return;
    }
    const presentation=warPresentation(data.currentWar,data.warStatus,Date.parse(data.warUpdatedAt||data.updatedAt));
    const panel=$('cc-war-panel'),state=$('cc-war-state');
    panel.dataset.warPresentation=presentation;
    const label={upcoming:'À venir',live:'En live',unconfirmed:'À confirmer'}[presentation];
    if(state.textContent!==label)set('cc-war-state',label);
    if(presentation==='live')state.title='Guerre en cours : les scores sont actualisés périodiquement par synchronisation.';
    else state.removeAttribute('title');
    const h=Math.floor(sec/3600),m=Math.floor(sec%3600/60);t.textContent=timing.label+' : '+h+' h '+String(m).padStart(2,'0')+' min';
  }
  function renderBars(container,series,description){
    container.replaceChildren();
    if(!series.length){container.append(el('p','cc-muted','Aucun historique disponible pour cette période.'));return;}
    if(series.length===1){const p=series[0],one=el('div','cc-single-point');one.append(el('strong','cc-value',nfmt(p.value,1)),el('span','cc-muted','Relevé du '+dayFmt(p.date)));container.append(one);return;}
    const chart=el('div','cc-bars');chart.setAttribute('role','list');chart.setAttribute('aria-label',description);
    const max=Math.max(1,...series.map(p=>p.value));
    for(const p of series){const bar=el('div','cc-bar-col');bar.setAttribute('role','listitem');
      const value=el('span','cc-bar-value',nfmt(p.value,1));const track=el('div','cc-bar-track');const fill=el('div','cc-bar-fill');fill.style.height=(100*p.value/max)+'%';track.append(fill);
      const label=el('span','cc-bar-label',dayFmt(p.date));bar.title=dayFmt(p.date)+' : '+nfmt(p.value,1)+(p.count?' ('+p.count+' membres relevés)':'');bar.append(value,track,label);chart.append(bar);}
    container.append(chart);
  }
  function renderStats(){
    if(!data)return;
    const m=data.members||[],clan=data.clan||{},stats=$('cc-clan-kpis');stats.replaceChildren(
      metric('Membres',nfmt(clan.members),'Effectif au relevé'),
      metric('Trophées du clan',nfmt(clan.clanPoints),'Total officiel'),
      metric('Victoires',nfmt(clan.warWins),'Depuis la création'),
      metric('Taux de victoire',num(clan.warWins)!==null&&num(clan.warLosses)!==null&&num(clan.warTies)!==null&&clan.warWins+clan.warLosses+clan.warTies>0?nfmt(100*clan.warWins/(clan.warWins+clan.warLosses+clan.warTies),1)+' %':'—','Victoires / guerres terminées'));
    const officialKey=$('cc-clan-metric').value,actual=String(data.updatedAt||'').slice(0,10),official={...(data.clanHistory||{})};
    if(/^\d{4}-\d{2}-\d{2}$/.test(actual)&&num(clan[officialKey])!==null)official[actual]=clan;
    const officialSeries=Object.entries(official).filter(([date,value])=>/^\d{4}-\d{2}-\d{2}$/.test(date)&&num(value?.[officialKey])!==null).sort((a,b)=>a[0].localeCompare(b[0])).slice(-30).map(([date,value])=>({date,value:value[officialKey]}));
    renderBars($('cc-clan-chart'),officialSeries,'Évolution officielle du clan');
    set('cc-clan-history-note',officialSeries.length>1?'Un relevé réel par jour · '+officialSeries.length+' jours disponibles.':'Un seul relevé officiel disponible. La courbe se complétera au fil des synchronisations après activation de la collecte.');
    const currentMonth=parisMonth(Date.parse(data.updatedAt)),honors=officialHonors(data),lastAward=activeHonor(data);
    const leaders=lastAward?lastAward[1].rows.filter(p=>p.rank===1&&p.name):[];
    const displayedMonth=lastAward?lastAward[0]:currentMonth;
    const title=lastAward?leaders.map(p=>p.name).join(' · '):'En attente de la première élection';
    const caption=lastAward?'Titre '+monthLabel(displayedMonth)+' · définitif':'Classement mensuel dans les statistiques';
    set('cc-spot-name',title);set('cc-spot-score',caption);set('cc-overview-leader',title);set('cc-overview-score',caption);
    const spotlight=document.querySelector('.cc-crown-card');spotlight.dataset.honorMonth=displayedMonth;spotlight.dataset.honorState=lastAward?'final':'waiting';
    set('cc-overview-wars',wars?nfmt(summarize(wars).count)+' archivées':'—');set('cc-overview-members',nfmt(m.length)+' membres');
    const days=Number($('cc-history-period').value);
    const series=historySeries(history,m,days,data.updatedAt);
    renderBars($('cc-history-chart'),series,'Moyenne quotidienne de trophées des membres actuels relevés');
    const last=series.at(-1);
    set('cc-history-note',last?'Dernier jour : '+last.count+' membre(s) relevé(s). Trophées individuels classés : remise à zéro hebdomadaire, pas une progression cumulée. Les jours absents ne sont pas inventés.':'Historique absent ou indisponible. Aucun chiffre estimé.');
    const filter=$('cc-war-period').value,stamp=Date.parse(data.updatedAt),range=filter==='all'?Infinity:Number(filter)*86400000;
    const accept=key=>filter==='all'||(Number.isFinite(stamp)&&stamp-parseWarDate(key)>=0&&stamp-parseWarDate(key)<=range);const s=summarize(wars,accept);renderWarList(accept);
    const t=s.total;
    $('cc-war-kpis').replaceChildren(
      metric('Guerres archivées',wars?nfmt(s.count):'—','Par date de début'),
      metric('Attaques',wars?nfmt(t.attacks):'—','Toutes les attaques archivées'),
      metric('Étoiles rapportées',wars?nfmt(t.netStars):'—','Étoiles supplémentaires'),
      metric('Trois étoiles',wars?nfmt(t.triples):'—','Attaques parfaites'),
      metric('Étoiles / attaque',t.attacks?nfmt(t.stars/t.attacks,2):'—','Moyenne'),
      metric('Destruction',t.destructionCount?nfmt(t.destruction/t.destructionCount,1)+' %':'—','Moyenne par attaque'));
    set('cc-war-period-note','Les indicateurs comptent seulement les attaques archivées. Les résultats du journal officiel sans détail d’attaque sont visibles ci-dessous, sans modifier les statistiques individuelles.');
    const opts=[...new Set([currentMonth,...warEntries(wars).map(([,w])=>honorMonth(w)).filter(Boolean),...honors.map(([month])=>month)])].filter(Boolean).sort().reverse();
    const month=$('cc-month'),chosen=monthChoice||currentMonth;
    if(!opts.includes(chosen))opts.unshift(chosen);month.replaceChildren(...opts.map(x=>new Option(monthLabel(x)+(honors.some(([key])=>key===x)?' · définitif':''),x)));
        month.value=chosen;renderMonthly();
  }
  function renderMonthly(){
    if(!data)return;const month=$('cc-month').value;monthChoice=month;
    const archived=officialHonors(data).find(([key])=>key===month)?.[1],result=monthlyHonors(wars,month,data.members||[]),r=archived?archived.rows:result.rows;
    const current=month>=parisMonth(Date.parse(data.updatedAt));
    set('cc-month-status',archived?'Résultat définitif · titre archivé le '+new Date(archived.finalizedAt).toLocaleString('fr-FR',{timeZone:'Europe/Paris'}):current?'Classement provisoire · mois en cours':'Clôture en attente de validation · non définitif');
    const historyList=$('cc-honor-history');historyList.replaceChildren();
    for(const [key,a] of officialHonors(data)){const b=el('button','cc-more',monthLabel(key)+' · '+(a.rows.filter(p=>p.rank===1).map(p=>p.name).join(' · ')||'Titre non attribué'));b.type='button';b.addEventListener('click',()=>{$('cc-month').value=key;renderMonthly();});historyList.append(b);}
    if(!historyList.children.length)historyList.append(el('p','cc-muted','Aucun titre définitif enregistré. Première remise prévue le 1er janvier 2027 à 20 h.'));
    const podium=$('cc-month-podium');podium.replaceChildren();
    if(!r.length){
      const undated=summarize(wars,k=>!honorMonth(wars[k]));
      const reason=archived?'Aucun titre attribué.':!result.summary.count?'Aucune guerre terminée avec une date de fin confirmée pour ce mois.':'Aucun joueur éligible : quatre attaques avec statistiques complètes sont nécessaires.';
      podium.append(el('p','cc-muted',reason));$('cc-month-rows').replaceChildren();
      set('cc-month-note',archived?'Résultat définitif : aucun titre attribué.':undated.count?undated.total.attacks+' attaque(s) archivée(s) dans '+undated.count+' guerre(s) sans date de fin confirmée (tous mois confondus). Elles ne seront comptabilisées qu’après validation des informations.':'Aucun joueur éligible sur les archives disponibles.');return;
    }
    for(const rank of [2,1,3]){
      const group=r.filter(p=>p.rank===rank);
      if(!group.length){const empty=el('div','cc-podium-empty place-'+rank);empty.setAttribute('aria-label','Rang '+rank+' non attribué');podium.append(empty);continue;}
      const card=el('article','cc-month-card podium-place place-'+rank);card.setAttribute('aria-label','Rang '+rank);
      const person=el('div','cc-podium-person');
      for(const p of group){const b=el('button','player-link',p.name);b.type='button';b.dataset.player=p.tag;person.append(b);}
      person.append(el('strong','cc-podium-value',nfmt(group[0].score,1)+' / 100'));
      const step=el('div','cc-podium-step');step.append(el('span','cc-podium-number',String(rank)),el('small','',rank===1?'Or':rank===2?'Argent':'Bronze'));
      card.append(person,step);podium.append(card);
    }
    const body=$('cc-month-rows');body.replaceChildren();
    for(const p of r){const tr=el('tr');const td=el('td');const b=el('button','player-link',p.name);b.type='button';b.dataset.player=p.tag;td.append(b);tr.append(el('td','',String(p.rank)),td,el('td','',nfmt(p.netStars)),el('td','',nfmt(100*p.triples/p.attacks,1)+' %'),el('td','',nfmt(p.destruction/p.attacks,1)+' %'),el('td','',nfmt(p.attacks)),el('td','cc-score-cell',nfmt(p.score,1)));body.append(tr);}
    set('cc-month-note',archived?r.length+' joueur(s) éligible(s) · '+archived.wars+' guerres avec attaques archivées, dont '+archived.partialWars+' archives partielles · '+archived.officialWars+' guerres au journal officiel. Résultat figé sur les données disponibles.':r.length+' joueur(s) éligible(s) sur '+result.summary.players.length+' ayant attaqué dans les guerres classiques dont la fin est datée dans le mois (heure de Paris). Les archives manquantes ne sont pas inventées.');
  }
  function renderPlayer(tag){
    if(!data)return;const member=(data.members||[]).find(m=>m.tag===tag);if(!member)return;
    const series=historySeries(history,[member],30,data.updatedAt);
    renderBars($('cc-player-chart'),series,'Historique des trophées de '+member.name);
  }
  async function load(details){
    data=details;const seq=++serial;
    const stamp=Date.now();const [h,w]=await Promise.allSettled(['progress','wars'].map(f=>fetch('./data/'+f+'.json?ts='+stamp,{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('Indisponible');return r.json()})));
    if(seq!==serial)return;history=h.status==='fulfilled'?h.value:null;wars=w.status==='fulfilled'?w.value:null;
    set('cc-source','Relevé : '+new Date(data.updatedAt).toLocaleString('fr-FR',{timeZone:'Europe/Paris'})+' · '+(Date.now()-Date.parse(data.updatedAt)>5400000?'Données anciennes':'Source synchronisée')+(history&&wars?'':' · Historique partiellement indisponible'));
    renderWar();renderStats();renderPlayerList();
  }
  // V12: a single accessible statistics view, with stable links and keyboard navigation.
  const routes={overview:'classement',war:'cc-guerres',rank:'cc-classements',players:'cc-joueurs',month:'dragonnier-du-mois'};
  const tabs=[...document.querySelectorAll('[data-cc-tab]')];
  let activeTab='overview';
  const routeTab=hash=>hash==='#cc-statistics'?'overview':Object.keys(routes).find(key=>'#'+routes[key]===hash);
  function showTab(key,{navigate=false,focus=false,scroll=false}={}){
    if(!Object.hasOwn(routes,key))return;
    activeTab=key;
    for(const tab of tabs){
      const on=tab.dataset.ccTab===key;tab.setAttribute('aria-selected',String(on));tab.tabIndex=on?0:-1;
      $(tab.getAttribute('aria-controls')).hidden=!on;
      if(on&&focus)tab.focus({preventScroll:true});
    }
    if(navigate&&location.hash!=='#'+routes[key])historyPush('#'+routes[key]);
    if(scroll)$('classement').scrollIntoView({block:'start'});
  }
  function historyPush(hash){root.history.pushState(null,'',hash);}
  function syncHash(){const key=routeTab(location.hash);if(key)showTab(key,{scroll:true});}
  for(const tab of tabs){
    tab.addEventListener('click',()=>showTab(tab.dataset.ccTab,{navigate:true,scroll:true}));
    tab.addEventListener('keydown',e=>{
      const i=tabs.indexOf(tab);let next;
      if(e.key==='ArrowRight')next=(i+1)%tabs.length;else if(e.key==='ArrowLeft')next=(i-1+tabs.length)%tabs.length;else if(e.key==='Home')next=0;else if(e.key==='End')next=tabs.length-1;else return;
      e.preventDefault();showTab(tabs[next].dataset.ccTab,{navigate:true,focus:true});
    });
  }
  document.addEventListener('click',e=>{
    const a=e.target.closest?.('a[href^="#"]');if(!a)return;
    const key=routeTab(a.getAttribute('href'));if(!key)return;
    if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey||e.button!==0)return;
    e.preventDefault();if(key==='month'&&a.dataset.honorMonth&&[...$('cc-month').options].some(o=>o.value===a.dataset.honorMonth)){$('cc-month').value=a.dataset.honorMonth;renderMonthly();}showTab(key,{navigate:true,scroll:true});
  });
  root.addEventListener('hashchange',syncHash);
  root.addEventListener('popstate',syncHash);
  if(routeTab(location.hash))showTab(routeTab(location.hash));
  if(routeTab(location.hash))root.addEventListener('load',syncHash,{once:true});
  let playerLimit=12;
  const normalize=v=>String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('fr').trim();
  function renderPlayerList(){
    if(!data)return;
    const query=normalize($('cc-player-search').value),members=(data.members||[]).filter(m=>normalize(m.name).includes(query)||normalize(m.tag).includes(query)).sort((a,b)=>String(a.name).localeCompare(String(b.name),'fr'));
    const list=$('cc-player-list');list.replaceChildren();
    set('cc-player-count',members.length+' joueur'+(members.length===1?'':'s')+(members.length>playerLimit?' · '+playerLimit+' affichés':''));
    if(!members.length){list.append(el('p','cc-muted','Aucun joueur ne correspond à la recherche.'));return;}
    for(const m of members.slice(0,playerLimit)){
      const b=el('button','cc-player-item');b.type='button';b.dataset.player=m.tag;
      b.append(el('strong','',m.name||m.tag),el('span','cc-muted','HDV '+(m.townHallLevel??'—')+' · '+nfmt(m.trophies)+' trophées'));list.append(b);
    }
    if(members.length>playerLimit){const more=el('button','cc-more','Afficher les '+Math.min(12,members.length-playerLimit)+' suivants');more.type='button';more.addEventListener('click',()=>{playerLimit+=12;renderPlayerList();const first=list.children[playerLimit-12];first?.focus()});list.append(more);}
  }
  $('cc-player-search')?.addEventListener('input',()=>{playerLimit=12;renderPlayerList()});
  let warListLimit=8;
  function renderWarList(accept){
    const list=$('cc-war-list');list.replaceChildren();
    const archived=warEntries(wars).filter(([k,w])=>accept(k)&&w.state!=='preparation'&&!(data.currentWar?.state==='inWar'&&k===data.currentWar?.startTime));
    const entries=archived.map(([key,w])=>({key,when:parseWarDate(key),summary:w.summary||{},state:w.state,attacks:summarize({[key]:w}).total,archived:true}));
    for(const log of (data.warLog||[])){
      if(!log||!log.endTime||log.archiveStartTime&&Object.hasOwn(wars||{},log.archiveStartTime))continue;
      if(accept(log.endTime))entries.push({key:log.endTime,when:parseWarDate(log.endTime),summary:log,state:'warEnded',archived:false});
    }
    entries.sort((a,b)=>b.when-a.when);
    const named=entries.filter(item=>item.summary.opponent?.name),unmatched=entries.filter(item=>!item.summary.opponent?.name);
    const extra=$('cc-unmatched'),extraList=$('cc-unmatched-list');extraList.replaceChildren();extra.hidden=!named.length||!unmatched.length;
    if(named.length)for(const item of unmatched){const row=el('div','cc-war-entry');row.append(el('span','cc-muted','Début le '+dateFmt(item.when)),el('strong','',nfmt(item.attacks?.netStars)+' étoiles nettes archivées'));extraList.append(row);}
    const visible=named.length?named:entries;
    const availability=data.warLogStatus==='available'?'Journal officiel synchronisé':data.warLogStatus==='unavailable'?'Journal officiel indisponible au dernier relevé':'Journal officiel non encore collecté';
    set('cc-warlog-source',availability+' · '+visible.length+' affrontement'+(visible.length===1?'':'s')+' sur la période.'+(named.length&&unmatched.length?' '+unmatched.length+' archive(s) d’attaques à part.':''));
    const more=$('cc-war-more');more.hidden=visible.length<=warListLimit;more.textContent='Afficher les '+Math.min(8,Math.max(0,visible.length-warListLimit))+' suivants';
    if(!entries.length){list.append(el('p','cc-muted','Aucun affrontement enregistré sur cette période.'));return;}
    for(const item of visible.slice(0,warListLimit)){
      const w=item.summary,own=w.clan||{},other=w.opponent||{},b=el('div','cc-war-entry'),meta=el('div','cc-war-entry-meta');
      meta.append(el('strong','',other.name||'Adversaire non renseigné'),el('span','cc-war-date',(item.archived?'Début le ':'Fin le ')+dateFmt(item.when)));
      if(other.tag)meta.append(el('span','cc-muted',other.tag));
      const score=el('div','cc-war-entry-score');
      if(num(own.stars)!==null&&num(other.stars)!==null){score.append(el('strong','',nfmt(own.stars)+' – '+nfmt(other.stars)+' ★'));if(num(own.destructionPercentage)!==null&&num(other.destructionPercentage)!==null)score.append(el('span','cc-muted',nfmt(own.destructionPercentage,1)+' % – '+nfmt(other.destructionPercentage,1)+' %'));}
      else if(item.archived){score.append(el('strong','',nfmt(item.attacks.netStars)+' étoiles nettes'),el('span','cc-muted','Score adverse non enregistré'));}
      else score.append(el('strong','','Score non renseigné'));
      if(['win','lose','tie'].includes(w.result)){score.append(el('span','cc-result cc-result-'+w.result,{win:'Victoire',lose:'Défaite',tie:'Égalité'}[w.result]));}
      else if(item.archived)score.append(el('span','cc-muted',nfmt(item.attacks.attacks)+' attaques archivées'));
      if(!item.archived)score.append(el('span','cc-muted','Journal officiel · sans détail des attaques'));
      b.append(meta,score);list.append(b);
    }
    more.onclick=()=>{warListLimit+=8;renderWarList(accept)};
  }
  document.addEventListener('dragon-clan-data',e=>{load(e.detail);});
  document.addEventListener('dragon-clan-error',()=>{++serial;timing=null;set('cc-source','Synchronisation indisponible · derniers chiffres affichés non actualisés');set('cc-war-state','Synchronisation indisponible');$('cc-war-panel').dataset.warPresentation='unavailable';$('cc-war-state').removeAttribute('title');updateClock()});
  for(const id of ['cc-history-period','cc-war-period','cc-clan-metric'])$(id)?.addEventListener('change',()=>{if(id==='cc-war-period')warListLimit=8;renderStats()});
  $('cc-month')?.addEventListener('change',renderMonthly);
  document.addEventListener('click',e=>{const b=e.target.closest?.('[data-player]');if(b)renderPlayer(b.dataset.player)});
  setInterval(updateClock,30000);
})(typeof window==='undefined'?globalThis:window);

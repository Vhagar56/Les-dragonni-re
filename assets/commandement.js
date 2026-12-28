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
  function warPresentation(war,status,observed,now=Date.now(),maxAge=90*60000){
    if(status!=='available'||!Number.isFinite(observed)||observed>now+120000||now-observed>maxAge)return 'unconfirmed';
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
  // Collective official results and attack archives are separate populations.
  // Never add archived net stars to a final score or count a current war as completed.
  const nonNegativeInt=v=>Number.isInteger(v)&&v>=0?v:null;
  function officialWarSummary(data,accept=()=>true){
    const tag=data?.clan?.tag,observed=Date.parse(data?.updatedAt),current=data?.currentWar;
    const available=Array.isArray(data?.warLog)&&(data.warLogStatus==='available'||data.warLog.length>0)&&!!tag&&Number.isFinite(observed);
    const entries=new Map(),ambiguous=new Set();
    if(available)for(const w of data.warLog){
      const end=parseWarDate(w?.endTime);
      if(!w||w.state!=='warEnded'||!['win','lose','tie'].includes(w.result)||w.clan?.tag!==tag||!w.opponent?.tag||!Number.isFinite(end)||end>observed)continue;
      if(['preparation','inWar'].includes(current?.state)&&(w.archiveStartTime&&w.archiveStartTime===current.startTime||Number.isFinite(parseWarDate(current.endTime))&&end===parseWarDate(current.endTime)))continue;
      // The collector normalizes to one entry per end date; defend against duplicate or contradictory copies.
      if(ambiguous.has(end))continue;
      const attacks=nonNegativeInt(w.clan.attacks),stars=nonNegativeInt(w.clan.stars);
      const old=entries.get(end);
      if(old){
        if(old.result!==w.result||old.opponent.tag!==w.opponent.tag||(old.clan.attacks!==null&&attacks!==null&&old.clan.attacks!==attacks)||(old.clan.stars!==null&&stars!==null&&old.clan.stars!==stars)||(old.archiveStartTime&&w.archiveStartTime&&old.archiveStartTime!==w.archiveStartTime)){
          entries.delete(end);ambiguous.add(end);continue;
        }
        entries.set(end,{...old,archiveStartTime:old.archiveStartTime||w.archiveStartTime,clan:{...old.clan,attacks:old.clan.attacks??attacks,stars:old.clan.stars??stars}});
      }else entries.set(end,{...w,clan:{...w.clan,attacks,stars}});
    }
    const rows=[...entries.entries()].filter(([,w])=>accept(w.endTime)).sort((a,b)=>b[0]-a[0]).map(([,w])=>w);
    const total={wars:rows.length,wins:0,losses:0,ties:0,attacks:0,stars:0,attacksKnown:0,starsKnown:0};
    for(const w of rows){
      total[{win:'wins',lose:'losses',tie:'ties'}[w.result]]++;
      if(w.clan.attacks!==null){total.attacks+=w.clan.attacks;total.attacksKnown++}
      if(w.clan.stars!==null){total.stars+=w.clan.stars;total.starsKnown++}
    }
    const counts=[data?.clan?.warWins,data?.clan?.warLosses,data?.clan?.warTies].map(nonNegativeInt);
    return {available,total,entries:rows,ambiguous:ambiguous.size,globalCounts:counts.every(v=>v!==null)?counts:null,
      first:rows.length?parseWarDate(rows.at(-1).endTime):null,last:rows.length?parseWarDate(rows[0].endTime):null};
  }
  // Clash of Clans preserves a win streak after a perfect-perfect draw
  // (Supercell, February 2024). It never counts that draw as a win.
  // Only the complete, deduplicated classic war journal proves a lifetime record.
  function perfectDraw(w){
    const size=w.teamSize,ds=[w.clan?.destructionPercentage,w.opponent?.destructionPercentage],ss=[w.clan?.stars,w.opponent?.stars];
    if(ds.some(d=>typeof d==='number'&&Number.isFinite(d)&&d>=0&&d<100))return false;
    if(Number.isInteger(size)&&size>0&&size<=50&&ss.some(a=>Number.isInteger(a)&&a>=0&&a<3*size))return false;
    if(Number.isInteger(size)&&size>0&&size<=50&&ds.every(d=>d===100)&&ss.every(a=>a===3*size))return true;
    return null;
  }
  function warWinStreak(official,reported=null){
    const t=official.total,ct=official.globalCounts;
    if(!official.available||official.ambiguous||!ct||
       t.wars!==ct.reduce((a,b)=>a+b,0)||t.wins!==ct[0]||t.losses!==ct[1]||t.ties!==ct[2]||
       official.entries.some(w=>w.attacksPerMember===1))return {confirmed:false,reason:'Historique officiel incomplet'};
    let current=0,best=0,draws=0,start=null,last=null,bestStart=null,bestEnd=null;
    for(const w of [...official.entries].reverse()){
      const time=parseWarDate(w.endTime);
      if(w.result==='win'){
        if(!current)start=time;
        current++;last=time;
        if(current>best){best=current;bestStart=start;bestEnd=last}
      }else if(w.result==='tie'){
        const perfect=perfectDraw(w);
        if(perfect===null)return {confirmed:false,reason:'Égalité à confirmer'};
        if(perfect){if(current)draws++}
        else{current=0;draws=0;start=null;last=null}
      }else{current=0;draws=0;start=null;last=null}
    }
    if(nonNegativeInt(reported)!==null&&reported!==current)return {confirmed:false,reason:'Série officielle en cours de rapprochement'};
    return {confirmed:true,current,best,draws,start,last,bestStart,bestEnd};
  }
  function warResultCounters(official,filter){
    const lifetime=filter==='all'&&official.globalCounts!==null;
    const [wins,losses,ties]=lifetime?official.globalCounts:[official.total.wins,official.total.losses,official.total.ties];
    const wars=wins+losses+ties,available=lifetime||official.available;
    return {lifetime,available,wars,wins,losses,ties,rate:wars?100*wins/wars:null};
  }
  function detailedWarSummary(wars,accept=()=>true){
    const rows=warEntries(wars).filter(([k,w])=>accept(k)&&w.state!=='preparation');
    let active=0,netKnown=0,emptyWars=0;
    for(const [,w] of rows){
      if(w.state==='inWar')active++;
      const attacks=Object.values(w.attacks||{}).filter(a=>a?.tag&&num(a.stars)!==null);
      if(!attacks.length)emptyWars++;
      netKnown+=attacks.filter(a=>num(a.netStars)!==null).length;
    }
    return {...summarize(wars,accept),active,netKnown,emptyWars,first:rows.length?parseWarDate(rows.at(-1)[0]):null,last:rows.length?parseWarDate(rows[0][0]):null};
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
  const api={num,nfmt,parseWarDate,warPresentation,warEntries,summarize,officialWarSummary,warWinStreak,warResultCounters,detailedWarSummary,monthly,monthlyHonors,officialHonors,activeHonor,parisMonth,historySeries};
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
    let status='Informations de guerre incomplètes',own={name:data.clan?.name},opponent=null;
    if(known&&cw.state!=='notInWar'){
      status={preparation:'À confirmer',inWar:'À confirmer',warEnded:'Terminée'}[cw.state];
      own={...cw.clan,name:cw.clan?.name||data.clan?.name};opponent=cw.opponent;
      const target=cw.state==='preparation'?cw.startTime:cw.state==='inWar'?cw.endTime:null;
      const ms=parseWarDate(target);if(Number.isFinite(ms))timing={ms,label:cw.state==='preparation'?'Début dans':'Fin prévue dans',state:cw.state};
    }else{
      if(known&&cw.state==='notInWar'){status='Aucune guerre en cours au relevé';}
      if(last){const [key,w]=last;const attacks=Object.values(w.attacks||{});const net=attacks.reduce((tot,a)=>tot+(num(a.netStars)||0),0);
        const summary=w.summary;if(summary){own={...summary.clan,name:summary.clan?.name||data.clan?.name};opponent=summary.opponent;}
        else{own.attacks=attacks.length;own.archivedStars=net;}
      }
      const official=(data.warLog||[])[0];
      const verified=known&&cw.state==='notInWar'&&data.warStatus==='available'?officialWarSummary(data).entries[0]:null;
      const lastEnd=last?(parseWarDate(last[1].summary?.endTime)||parseWarDate(last[0])+86400000):NaN;
      if(!legacyActive&&official&&Number.isFinite(parseWarDate(official.endTime))&&(!last||parseWarDate(official.endTime)>((parseWarDate(last[1].summary?.endTime)||parseWarDate(last[0])+86400000)))){own={...official.clan,name:official.clan?.name||data.clan?.name};opponent=official.opponent;}
      if(verified&&(!last||parseWarDate(verified.endTime)>=lastEnd)){
        const sameArchived=!!last&&parseWarDate(verified.endTime)===lastEnd&&(!last[1].summary?.opponent?.tag||last[1].summary.opponent.tag===verified.opponent.tag);
        own={...(sameArchived?own:{}),...verified.clan,name:verified.clan?.name||data.clan?.name};
        opponent={...(sameArchived?opponent:{}),...verified.opponent};
        status='Terminée';
      }
      if(legacyActive){status='Dernier relevé disponible';}
      else if(data.warStatus==='unavailable')status='Service de guerre indisponible au relevé';
    }
    const panel=$('cc-war-panel');panel.dataset.warState=status==='Terminée'?'warEnded':known?cw.state:legacyActive?'inWar':'unknown';delete panel.dataset.warConfirmation;
    panel.dataset.warPresentation='neutral';$('cc-war-state').removeAttribute('title');
    set('cc-war-state',status);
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
      set('cc-war-state',timing.state==='inWar'?'Résultat à confirmer':'Début à confirmer');
      t.textContent=timing.state==='inWar'?'Fin prévue atteinte · résultat officiel attendu.':'Horaire de début atteint · nouveau relevé attendu.';return;
    }
    const presentation=warPresentation(data.currentWar,data.warStatus,Date.parse(data.warUpdatedAt||data.updatedAt),Date.now(),data.__fastSync?15*60000:90*60000);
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
    const accept=key=>{const time=parseWarDate(key);return Number.isFinite(time)&&(filter==='all'?!Number.isFinite(stamp)||time<=stamp:Number.isFinite(stamp)&&stamp-time>=0&&stamp-time<=range)};
    const day=value=>Number.isFinite(value)?new Date(value).toLocaleDateString('fr-FR',{day:'numeric',month:'long',year:'numeric',timeZone:'Europe/Paris'}):'—';
    const officialWars=officialWarSummary(data,accept),allOfficial=officialWarSummary(data),ot=officialWars.total,ct=allOfficial.globalCounts;
    const supplied=(value,known)=>officialWars.available&&known?nfmt(value):'—';
    const knownNote=(known,total)=>known===total?'Au journal officiel':known+' / '+total+' résultats renseignés';
    const results=warResultCounters(officialWars,filter),resultScope=results.lifetime?'Depuis la création':'Résultats du journal sur la période';
    const resultValue=v=>results.available?nfmt(v):'—';
    $('cc-war-official-kpis').replaceChildren(
      metric('Guerres terminées',resultValue(results.wars),resultScope),
      metric('Victoires',resultValue(results.wins),results.rate===null?resultScope:nfmt(results.rate,1)+' % · '+(results.lifetime?'depuis la création':'période du journal')),
      metric('Défaites',resultValue(results.losses),resultScope),
      metric('Égalités',resultValue(results.ties),resultScope),
      metric('Attaques du clan',supplied(ot.attacks,ot.attacksKnown),knownNote(ot.attacksKnown,ot.wars)),
      metric('Étoiles finales',supplied(ot.stars,ot.starsKnown),knownNote(ot.starsKnown,ot.wars)));
    let officialNote=officialWars.entries.length?'Journal officiel : '+day(officialWars.first)+' – '+day(officialWars.last)+' (dates de fin)':'Aucun résultat officiel sur la période';
    if(ct&&allOfficial.available){
      const total=ct.reduce((n,v)=>n+v,0),complete=allOfficial.total.wars===total&&allOfficial.total.wins===ct[0]&&allOfficial.total.losses===ct[1]&&allOfficial.total.ties===ct[2];
      officialNote+=complete?' · '+nfmt(total)+' / '+nfmt(total)+' guerres':' · Journal incomplet : '+nfmt(allOfficial.total.wars)+' / '+nfmt(total)+' guerres';
    }
    if(!officialWars.available)officialNote+=' · Journal indisponible';
    else if(data.warLogStatus!=='available')officialNote+=' · Relevé non actualisé';
    if(officialWars.ambiguous)officialNote+=' · '+officialWars.ambiguous+' résultat(s) ambigu(s) exclu(s)';
    if(ot.attacksKnown<ot.wars||ot.starsKnown<ot.wars)officialNote+=' · Totaux partiels';
    set('cc-war-official-note',officialNote+'.');
    const streak=warWinStreak(allOfficial,data.clan?.warWinStreak);
    const countLabel=v=>v+' victoire'+(v===1?'':'s');
    const streakWindow=$('cc-war-streak-kpis');
    if(streakWindow){
      const recorded=streak.confirmed&&data.warLogStatus!=='available';
      const shortDay=value=>new Date(value).toLocaleDateString('fr-FR',{day:'numeric',month:'short',year:'numeric',timeZone:'Europe/Paris'});
      const currentDetails=streak.confirmed?(streak.current?'Depuis le '+shortDay(streak.start)+(streak.draws?' · '+streak.draws+' nul'+(streak.draws===1?' parfait':'s parfaits'):''):'Aucune série en cours'):streak.reason;
      const bestDetails=streak.confirmed?(streak.best?(streak.current===streak.best?'Record atteint · ':'')+'Depuis la création':'Aucune victoire enregistrée'):streak.reason;
      streakWindow.replaceChildren(
        metric(recorded?'Dernière série connue':'Série actuelle',streak.confirmed?countLabel(streak.current):'—',currentDetails),
        metric('Record',streak.confirmed?countLabel(streak.best):'—',bestDetails));
      set('cc-war-streak-note',(recorded?'Dernier journal disponible. ':'')+'Toutes les GDC terminées. Un nul parfait conserve la série sans ajouter de victoire.');
    }

    const detail=detailedWarSummary(wars,accept),t=detail.total;renderWarList(accept,officialWars,allOfficial);
    $('cc-war-kpis').replaceChildren(
      metric('Guerres archivées',wars?nfmt(detail.count):'—',detail.active?detail.active+' en cours · par date de début':'Par date de début'),
      metric('Attaques détaillées',wars?nfmt(t.attacks):'—','Attaques enregistrées'),
      metric('Étoiles nettes',detail.netKnown?nfmt(t.netStars):'—',detail.netKnown<t.attacks?detail.netKnown+' / '+t.attacks+' attaques renseignées':'Étoiles supplémentaires'),
      metric('Trois étoiles',t.attacks?nfmt(t.triples):'—','Attaques parfaites'),
      metric('Étoiles / attaque',t.attacks?nfmt(t.stars/t.attacks,2):'—','Moyenne des attaques détaillées'),
      metric('Destruction',t.destructionCount?nfmt(t.destruction/t.destructionCount,1)+' %':'—',t.destructionCount<t.attacks?t.destructionCount+' / '+t.attacks+' attaques renseignées':'Moyenne par attaque'));
    let detailNote=detail.count?'Archives : '+day(detail.first)+' – '+day(detail.last)+' (dates de début)':'Aucune archive détaillée sur la période';
    if(detail.active)detailNote+=' · '+detail.active+' guerre'+(detail.active===1?'':'s')+' en cours';
    if(detail.emptyWars)detailNote+=' · '+detail.emptyWars+' archive(s) sans attaque renseignée';
    set('cc-war-period-note',detailNote+'.');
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
    if(details.__liveSnapshot){history=details.__liveSnapshot.progress;wars=details.__liveSnapshot.wars;}else{
    const stamp=Date.now();const [h,w]=await Promise.allSettled(['progress','wars'].map(f=>fetch('./data/'+f+'.json?ts='+stamp,{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('Indisponible');return r.json()})));
    if(seq!==serial)return;history=h.status==='fulfilled'?h.value:null;wars=w.status==='fulfilled'?w.value:null;
    // Share the existing fallback read with CWL; no duplicate request.
    document.dispatchEvent(new CustomEvent('dragon-clan-archive',{detail:{snapshot:details,wars}}));}
    set('cc-source','Relevé : '+new Date(data.updatedAt).toLocaleString('fr-FR',{timeZone:'Europe/Paris'})+' · '+(Date.now()-Date.parse(data.updatedAt)>(data.__fastSync?30*60000:5400000)?'Données anciennes':'Source synchronisée')+(history&&wars?'':' · Historique partiellement indisponible'));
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
  function renderWarList(accept,official=officialWarSummary(data,accept),allOfficial=officialWarSummary(data)){
    const list=$('cc-war-list');list.replaceChildren();
    // List the official results by end date once. Archive links enrich a result
    // without replacing its official score, regardless of the archive start date.
    const linked=new Set(allOfficial.entries.map(w=>w.archiveStartTime).filter(Boolean));
    const completedArchives=warEntries(wars).filter(([k,w])=>accept(k)&&!['preparation','inWar'].includes(w.state)&&!linked.has(k));
    const extra=$('cc-unmatched'),extraList=$('cc-unmatched-list');extraList.replaceChildren();extra.hidden=!completedArchives.length;
    for(const [key,w] of completedArchives){
      const row=el('div','cc-war-entry'),meta=el('div','cc-war-entry-meta'),score=el('div','cc-war-entry-score'),t=summarize({[key]:w}).total;
      meta.append(el('strong','',w.summary?.opponent?.name||'Adversaire non renseigné'),el('span','cc-war-date','Début le '+dateFmt(key)));
      score.append(el('strong','',nfmt(t.netStars)+' étoiles nettes archivées'),el('span','cc-muted',nfmt(t.attacks)+' attaques archivées'));row.append(meta,score);extraList.append(row);
    }
    const entries=official.entries,availability=data.warLogStatus==='available'?'Journal officiel synchronisé':data.warLogStatus==='unavailable'?'Dernier journal officiel conservé ou indisponible':'Journal officiel non encore collecté';
    set('cc-warlog-source',availability+' · '+entries.length+' guerre(s) terminée(s) sur la période.'+(completedArchives.length?' '+completedArchives.length+' archive(s) d’attaques à part.':''));
    const more=$('cc-war-more');more.hidden=entries.length<=warListLimit;more.textContent='Afficher les '+Math.min(8,Math.max(0,entries.length-warListLimit))+' suivants';
    if(!entries.length){list.append(el('p','cc-muted','Aucun résultat officiel enregistré sur cette période.'));return;}
    for(const w of entries.slice(0,warListLimit)){
      const own=w.clan||{},other=w.opponent||{},b=el('div','cc-war-entry'),meta=el('div','cc-war-entry-meta');
      meta.append(el('strong','',other.name||'Adversaire non renseigné'),el('span','cc-war-date','Fin le '+dateFmt(w.endTime)));
      if(other.tag)meta.append(el('span','cc-muted',other.tag));
      const score=el('div','cc-war-entry-score');
      if(num(own.stars)!==null&&num(other.stars)!==null){score.append(el('strong','',nfmt(own.stars)+' – '+nfmt(other.stars)+' ★'));if(num(own.destructionPercentage)!==null&&num(other.destructionPercentage)!==null)score.append(el('span','cc-muted',nfmt(own.destructionPercentage,1)+' % – '+nfmt(other.destructionPercentage,1)+' %'));}
      else score.append(el('strong','','Score non renseigné'));
      score.append(el('span','cc-result cc-result-'+w.result,{win:'Victoire',lose:'Défaite',tie:'Égalité'}[w.result]));
      const archived=w.archiveStartTime&&wars?.[w.archiveStartTime];
      const details=archived?summarize({[w.archiveStartTime]:archived}).total.attacks:0;
      if(details)score.append(el('span','cc-muted',nfmt(details)+' attaques détaillées dans les archives'));
      else score.append(el('span','cc-muted','Journal officiel · sans détail des attaques'));
      b.append(meta,score);list.append(b);
    }
    more.onclick=()=>{warListLimit+=8;renderWarList(accept,official,allOfficial)};
  }
  document.addEventListener('dragon-clan-data',e=>{load(e.detail);});
  document.addEventListener('dragon-clan-error',()=>{++serial;timing=null;set('cc-source','Synchronisation indisponible · derniers chiffres affichés non actualisés');set('cc-war-state','Synchronisation indisponible');$('cc-war-panel').dataset.warPresentation='unavailable';$('cc-war-state').removeAttribute('title');updateClock()});
  for(const id of ['cc-history-period','cc-war-period','cc-clan-metric'])$(id)?.addEventListener('change',()=>{if(id==='cc-war-period')warListLimit=8;renderStats()});
  $('cc-month')?.addEventListener('change',renderMonthly);
  document.addEventListener('click',e=>{const b=e.target.closest?.('[data-player]');if(b)renderPlayer(b.dataset.player)});
  setInterval(updateClock,30000);
})(typeof window==='undefined'?globalThis:window);

const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../assets/front-ligue.js'),'utf8');
const {currentMatch,showState,warDate,ordinal}=require('../assets/front-ligue.js');
const now=Date.now(),stamp=new Date(now).toISOString();
const a={tag:'#A',name:'Dragonnière',stars:34,destructionPercentage:84,attacks:12},b={tag:'#B',name:'Les Gardiens',stars:29,destructionPercentage:76,attacks:11};
const end=new Date(now+3600000).toISOString().replace(/[-:]/g,'');
const own={tag:'#W31',round:3,state:'inWar',clan:b,opponent:a,endTime:end,teamSize:15,observedAt:stamp};
const prep={...own,round:4,state:'preparation',startTime:end,endTime:end};
const match={...own,round:2,state:'warEnded'};
const otherRow=(tag,rank,total)=>({tag,name:'Clan '+tag,rank,stars:total,bonus:0,totalStars:total,destructionTotal:150});
const rows=[otherRow('#C',1,49),{...a,rank:2,bonus:10,totalStars:44,destructionTotal:180},otherRow('#D',3,41),otherRow('#E',4,35),{...b,rank:5,bonus:0,totalStars:29,destructionTotal:170},otherRow('#F',6,25),otherRow('#G',7,20),otherRow('#H',8,14)];
const group={status:'active',groupState:'inWar',checkedAt:stamp,complete:true,matches:{own,prep,match},clans:rows.map(r=>({tag:r.tag,name:r.name})),standings:rows};
assert.equal(currentMatch(group,'#A').round,3);
assert.equal(currentMatch({...group,matches:{prep,match}},'#A').round,4);
assert.equal(currentMatch({...group,matches:{match}},'#A').round,2);
assert.equal(showState(group,now).rank,true);
assert.equal(showState({...group,complete:false},now).rank,false);
assert.equal(showState(group,now+16*60000).rank,false);
assert.equal(showState({...group,status:'inactive'},now).visible,false);
assert.equal(showState({...group,status:'unavailable'},now).visible,true);
assert.equal(ordinal(3),'3ᵉ journée'.split(' ')[0]);
assert.ok(warDate(end)>now);
function el(){
  const listeners={};return {listeners,children:[],dataset:{},hidden:false,textContent:'',open:false,attrs:{},
    append(...e){this.children.push(...e)},replaceChildren(){this.children=[]},addEventListener(k,f){(listeners[k]??=[]).push(f)},fire(k,e={}){for(const f of listeners[k]||[])f(e)},
    getAttribute(k){return this.attrs[k]},setAttribute(k,v){this.attrs[k]=v},removeAttribute(k){delete this.attrs[k]},
    showModal(){this.open=true},close(){this.open=false;this.fire('close')},focus(){this.focused=true}
  };
}
const nodes={},doc=el();doc.getElementById=k=>nodes[k]??=el();doc.createElement=()=>el();
const context={document:doc,setInterval(){},Date};context.globalThis=context;
vm.runInNewContext(src,context);
const get=k=>doc.getElementById(k),fire=detail=>doc.fire('dragon-clan-data',{detail});
const data={clan:{tag:'#A',name:'Dragonnière',warLeague:{name:'Cristal II'}},cwlGroup:group};
fire(data);
assert.equal(get('cwl-panel').hidden,false);assert.equal(get('cc-war-panel').hidden,true);
assert.equal(get('cwl-own-name').textContent,'Dragonnière');
assert.equal(get('cwl-other-name').textContent,'Les Gardiens');
assert.equal(get('cwl-own-rank').textContent,'2ᵉ');assert.equal(get('cwl-day').textContent,'3ᵉ journée');
assert.equal(get('cwl-status').textContent,'En live');
assert.equal(get('cwl-status').dataset.state,'inWar');
assert.equal(get('cwl-own-attacks').textContent,'12 attaques');
fire({...data,cwlGroup:{...group,matches:{own:{...own,teamSize:30},prep,match}}});
assert.equal(get('cwl-own-attacks').textContent,'12 attaques');
fire({...data,cwlGroup:{...group,complete:false,missing:['#W31']}});
assert.equal(get('cwl-status').textContent,'Relevé à confirmer');
assert.equal(get('cwl-status').dataset.state,'unknown');
fire({...data,cwlGroup:{...group,matches:{own:{...own,observedAt:new Date(now-16*60000).toISOString()},prep,match}}});
assert.equal(get('cwl-status').textContent,'Relevé à confirmer');
fire(data);
get('cwl-open').fire('click');
assert.equal(get('cwl-dialog').open,true);assert.equal(get('cwl-rows').children.length,8);
assert.equal(get('cwl-rows').children[1].dataset.own,'true');
get('cwl-close').fire('click');assert.ok(get('cwl-open').focused);
fire({...data,cwlGroup:{...group,complete:false}});
assert.ok(get('cwl-own-rank').hidden);
assert.equal(get('cwl-status').textContent,'Groupe incomplet');
assert.equal(get('cwl-status').dataset.state,'unknown');
get('cwl-open').fire('click');assert.ok(get('cwl-table').hidden);
fire({...data,cwlGroup:{...group,status:'inactive'}});
assert.equal(get('cwl-panel').hidden,true);assert.equal(get('cc-war-panel').hidden,false);assert.equal(get('cwl-dialog').open,false);
fire(data);doc.fire('dragon-clan-error');assert.ok(get('cwl-own-rank').hidden);assert.equal(get('cwl-status').textContent,'Relevé à confirmer');
fire({...data,cwlGroup:{...group,matches:{prep,match}}});assert.equal(get('cwl-day').textContent,'4ᵉ journée');assert.equal(get('cwl-status').textContent,'Préparation');
console.log('PASS: 10 sélection/fraîcheur/horloge; 28 contrôles interface simulée (DOM, ouverture, retour, rangs et fallbacks).');

// Additional December 27 candidate: movement rules and official badge switches.
const {movementRules,movementZones,verifiedMovementZones,leagueLabel,leagueIcon}=require('../assets/front-ligue.js');
assert.deepEqual(movementRules('Ligue de cristal II',8),{up:2,down:2,size:8});
assert.deepEqual(movementRules('Crystal League II',6),{up:2,down:0,size:6});
assert.deepEqual(movementRules('Bronze League III',8),{up:3,down:0,size:8});
assert.deepEqual(movementRules('Master League I',8),{up:1,down:2,size:8});
assert.deepEqual(movementRules('Legend League',8),{up:0,down:2,size:8});
assert.equal(movementRules('Unknown league',8),null);
assert.equal(movementRules('Crystal II',4),null);
assert.equal(leagueLabel({name:'Crystal League I'}),'Cristal I');
assert.equal(leagueLabel({name:'Master League II'}),'Maître II');
assert.equal(leagueLabel({name:'Legend League'}),'Légende');
assert.equal(leagueIcon({name:'Silver League II'}),'./assets/cwl-badges/Icon_HV_CWL_Silver_12.png');
assert.equal(leagueIcon({name:'Titan League I'}),null);
assert.equal(leagueIcon({name:'Titan League I',iconUrl:'https://example.com/fake.png'}),null);
for(const family of ['Bronze','Silver','Gold','Crystal','Master','Champion']){
  for(const tier of ['I','II','III']){
    const name=family+' League '+tier;
    assert.ok(fs.existsSync(path.join(__dirname,'..',leagueIcon({name}))));
  }
}
function makeGroup(n=8){
 const rows=Array.from({length:n},(_,i)=>({tag:'#'+String.fromCharCode(65+i),name:'Clan '+i,rank:i+1,totalStars:180-i*5,stars:170-i*5,bonus:10,destructionTotal:200-i}));
 return {...group,clans:rows.map(r=>({tag:r.tag,name:r.name})),standings:rows,division:{name:'Crystal League II',id:10}};
}
const all=makeGroup(),zones=movementZones(all,'Crystal League II').zones;
assert.equal(verifiedMovementZones(all,'Crystal League II'),null);
assert.deepEqual(Object.values(zones),['up','up','stay','stay','stay','stay','down','down']);
assert.deepEqual(Object.values(movementZones(makeGroup(6),'Crystal II').zones),['up','up','stay','stay','stay','stay']);
const tie=makeGroup();
tie.standings[2]={...tie.standings[2],rank:2,totalStars:tie.standings[1].totalStars,destructionTotal:tie.standings[1].destructionTotal};
assert.equal(movementZones(tie,'Crystal II').zones['#B'],'tie');
assert.equal(movementZones(tie,'Crystal II').zones['#C'],'tie');
assert.equal(movementZones({...all,complete:false},'Crystal II'),null);
assert.equal(movementZones({...all,standings:all.standings.slice(0,7)},'Crystal II'),null);
fire({...data,cwlGroup:all,clan:{...data.clan,warLeague:{name:'Crystal League II',id:10}}});
get('cwl-open').fire('click');
assert.equal(get('cwl-rows').children.length,8);
assert.equal(get('cwl-rows').children[0].dataset.zone,undefined);
const cells=get('cwl-rows').children[0].children;
assert.equal(cells.length,5);
assert.equal(cells[1].className,'cwl-clan');
assert.match(cells[2].textContent,/★$/);
assert.equal(cells[2].children[0].className,'cwl-desktop-raw');
assert.equal(cells[2].children[1].className,'cwl-mobile-bonus');
assert.equal(cells[3].className,'cwl-bonus-col');
assert.match(cells[3].textContent,/^\+/);
assert.equal(get('cwl-table-division-name').textContent,'Cristal II');

assert.equal(get('cwl-rows').children[6].dataset.zone,undefined);
assert.match(get('cwl-zone-rule').textContent,/à confirmer/);
assert.equal(get('home-war-league-name').textContent,'Cristal II');
assert.equal(get('stats-war-league-name').textContent,'Cristal II');
assert.match(get('home-war-league-badge').getAttribute('src'),/Crystal_2\.png$/);
// Another live observation while modal remains open changes the displayed row.
const next=makeGroup();[next.standings[0].tag,next.standings[7].tag]=[next.standings[7].tag,next.standings[0].tag];
fire({...data,cwlGroup:next});
assert.ok(get('cwl-dialog').open);
assert.equal(get('cwl-rows').children[7].dataset.own,'true');
assert.equal(get('cwl-rows').children[7].dataset.zone,undefined);
fire({...data,cwlGroup:{...next,status:'unavailable',complete:false}});
assert.ok(get('cwl-table').hidden);
assert.ok(get('cwl-zone-rule').hidden);
// Actual league changes only on a fresh clan observation, never from rank.
fire({...data,cwlGroup:{...all,status:'inactive'},clan:{...data.clan,warLeague:{name:'Crystal League I',id:11}}});
assert.equal(get('home-war-league-name').textContent,'Cristal I');
assert.match(get('home-war-league-badge').getAttribute('src'),/Crystal_1\.png$/);
assert.equal(get('stats-war-league-name').textContent,'Cristal I');
assert.equal(get('cc-war-panel').hidden,false);
fire({...data,cwlGroup:{...all,status:'inactive'},clan:{...data.clan,warLeague:{name:'Crystal League III',id:9}}});
assert.equal(get('home-war-league-name').textContent,'Cristal III');
assert.match(get('home-war-league-badge').getAttribute('src'),/Crystal_3\.png$/);
assert.equal(get('stats-war-league-name').textContent,'Cristal III');
fire({...data,clan:{...data.clan,warLeague:{name:'Titan League I',id:99}},cwlGroup:{...all,status:'inactive'}});
assert.equal(get('home-war-league-name').textContent,'Titan I');
assert.equal(get('home-war-league-badge').getAttribute('src'),undefined);
console.log('PASS: zones de référence testées mais non affichées avant preuve, 18 badges officiels, groupes réduits, égalités, dialogue actualisé et changement de division.');

// Corrupt, duplicate, reordered or incomplete standings must not show ranks.
const {standingsValid}=require('../assets/front-ligue.js');
assert.ok(standingsValid(group));
for(const bad of [{...group,standings:group.standings.slice(0,7)},{...group,clans:undefined},{...group,standings:group.standings.map((row,i)=>i===1?{...row,totalStars:999}:row)},{...group,standings:group.standings.map((row,i)=>i===1?{...row,tag:group.standings[0].tag}:row)},{...group,standings:[group.standings[1],group.standings[0],...group.standings.slice(2)]}]){assert.equal(standingsValid(bad),false);assert.equal(showState(bad,now).rank,false)}
console.log('PASS: cinq corruptions du classement masquent les rangs et le statut live.');
const liveTie=makeGroup();liveTie.standings[2]={...liveTie.standings[2],rank:2,stars:liveTie.standings[1].stars,bonus:liveTie.standings[1].bonus,totalStars:liveTie.standings[1].totalStars,destructionTotal:liveTie.standings[1].destructionTotal};
fire({...data,clan:{...data.clan,tag:'#B'},cwlGroup:liveTie});
get('cwl-open').fire('click');
assert.equal(get('cwl-rows').children[1].children[0].textContent,'2 =');
assert.match(get('cwl-table-note').textContent,/Ex æquo/);
console.log('PASS: live tie marked, unconfirmed promotion thresholds omitted.');
const far={tag:'#FAR',state:'preparation',round:7,clan:{tag:'#C',stars:0,attacks:0,destructionPercentage:0},opponent:{tag:'#D',stars:0,attacks:0,destructionPercentage:0},
 startTime:new Date(now+7200000).toISOString().replace(/[-:]/g,''),observedAt:new Date(now-20*60000).toISOString()};
assert.equal(showState({...group,matches:{own,far}},now).rank,true);
assert.equal(showState({...group,matches:{own,far:{...far,observedAt:new Date(now-30*60000).toISOString()}}},now).rank,false);
assert.equal(showState({...group,matches:{own,far:{...far,startTime:new Date(now+29*60000).toISOString().replace(/[-:]/g,'')}}},now).rank,false);
console.log('PASS: distant scoreless preparation cache does not conceal stale near-start or live wars.');

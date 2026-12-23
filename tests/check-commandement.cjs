const assert=require('node:assert/strict');
const path=require('node:path');
const root=process.argv[2]||'../dist';
const c=require(path.resolve(__dirname,root,'assets/commandement.js'));
const members=require(path.resolve(__dirname,root,'data/members.json'));
const wars=require(path.resolve(__dirname,root,'data/wars.json'));
const history=require(path.resolve(__dirname,root,'data/progress.json'));
const s=c.summarize(wars),m=c.monthly(wars,'2026-12',members.members);
assert(s.count>0 && s.total.attacks>0);
assert(m.rows.every(p=>p.score>=0&&p.score<=100&&p.attacks>=4));
assert(m.rows.every((p,i)=>!i||m.rows[i-1].score>=p.score));
assert.equal(c.monthly(wars,'2026-11',members.members).rows.length,0);
const synthetic={'20261201T120000.000Z':{attacks:{1:{tag:'a',stars:3,netStars:3,destruction:100},2:{tag:'a',stars:3,netStars:0,destruction:100},3:{tag:'a',stars:3,netStars:3,destruction:100},4:{tag:'a',stars:3,netStars:3,destruction:100},5:{tag:'b',stars:3,netStars:3,destruction:100}}},'20261202T090000.000Z':{state:'preparation',attacks:{}}};
const z=c.monthly(synthetic,'2026-12',[{tag:'a'},{tag:'b'}]);
assert.equal(z.rows.length,1);assert.equal(z.rows[0].score,100);assert.equal(z.rows[0].netStars,9);assert.equal(z.summary.count,1);
assert.equal(c.monthly(synthetic,'2026-12',[{tag:'b'}]).rows.length,0);
assert.equal(c.historySeries({},members.members,14,members.updatedAt).length,0);
const seven=c.historySeries(history,members.members,7,members.updatedAt);assert(seven.length<=7);assert(seven.every(p=>p.count>0));
console.log('Centre de commandement: calculs et cas unitaires OK', {wars:s.count,attacks:s.total.attacks,eligible:m.rows.length});

const html=require('node:fs').readFileSync(path.resolve(__dirname,root,'index.html'),'utf8');
for(const key of ['overview','war','rank','players','month']){assert(html.includes('id="cc-tab-'+key+'"'));assert(html.includes('aria-controls="cc-view-'+key+'"'));assert(html.includes('id="cc-view-'+key+'" aria-labelledby="cc-tab-'+key+'"'+(key==='overview'?'':' hidden')));}
for(const id of ['cc-clan-kpis','cc-war-kpis','cc-war-list','ranking','cc-rank-more','cc-player-search','cc-month-podium','cc-month-rows'])assert.equal((html.match(new RegExp('id="'+id+'"','g'))||[]).length,1,id);
console.log('Navigation V12 : onglets, panneaux et identifiants uniques OK');

assert(html.indexOf('id="front-de-guerre"')>html.indexOf('id="accueil"')&&html.indexOf('id="front-de-guerre"')<html.indexOf('aria-label="Accès rapides"'));
assert(html.includes('id="aide"')&&html.includes('href="#aide"'));assert(html.includes('id="cc-warlog-source"'));
console.log('V13 : front de guerre prioritaire, aide et journal officiel OK');

const home=html.slice(html.indexOf('id="front-de-guerre"'),html.indexOf('aria-label="Accès rapides"'));
assert(home.indexOf('id="cc-spot-title"')>=0&&home.indexOf('id="cc-spot-title"')<home.indexOf('id="cc-war-panel"'));
assert(home.includes('href="#dragonnier-du-mois"')&&home.includes('cc-crown-ornament'));
assert(home.includes('id="cc-spot-name"')&&home.includes('id="cc-spot-score"'));
console.log('V16 : distinction centrée avant la guerre, lien et état conservés OK');

const sampleMonth={'20261230T225900.000Z':{state:'warEnded',summary:{endTime:'20261231T225900.000Z'},attacks:synthetic['20261201T120000.000Z'].attacks},'20261230T230000.000Z':{state:'warEnded',summary:{endTime:'20261231T230000.000Z'},attacks:synthetic['20261201T120000.000Z'].attacks}};
assert.equal(c.parisMonth(Date.parse('2026-12-31T23:00:00Z')),'2027-01');
assert.equal(c.monthlyHonors(sampleMonth,'2026-12',[{tag:'a'}]).rows[0].attacks,4);
assert.equal(c.monthlyHonors(sampleMonth,'2027-01',[{tag:'a'}]).rows[0].attacks,4);
assert.equal(c.officialHonors({monthlyHonors:{'2026-12':{month:'2026-12',status:'awarded',rows:[],finalizedAt:'2027-01-01T19:00:00Z'}}}).length,1);
assert(html.includes('id="cc-honor-history"'));
console.log('V17 : frontières du mois Paris, archives et palmarès OK');

// Le titre décerné reste officiel jusqu'à la prochaine élection effective.
const awarded=(month,name)=>({month,status:'awarded',rows:[{rank:1,name}],finalizedAt:'2027-03-01T19:00:00Z'});
const unawarded=month=>({month,status:'unawarded',rows:[],finalizedAt:'2027-03-01T19:00:00Z'});
assert.equal(c.activeHonor({monthlyHonors:{}}),null);
assert.equal(c.activeHonor({monthlyHonors:{'2027-01':unawarded('2027-01'),'2026-12':awarded('2026-12','Champion décembre')}})[0],'2026-12');
assert.equal(c.activeHonor({monthlyHonors:{'2027-02':awarded('2027-02','Champion février'),'2027-01':unawarded('2027-01'),'2026-12':awarded('2026-12','Champion décembre')}})[1].rows[0].name,'Champion février');
assert.equal(c.activeHonor({monthlyHonors:{'2027-01':unawarded('2027-01')}}),null);
assert.equal(c.monthlyHonors({'20261230T225900.000Z':{...sampleMonth['20261230T225900.000Z'],state:'inWar'}},'2026-12',[{tag:'a'}]).rows.length,0);
console.log('Titre officiel stable : aucun remplacement par un classement provisoire ou un mois sans vainqueur');

const now=Date.parse('2026-12-22T12:00:00Z'),fresh=now-60*60000;
const activeWar={state:'inWar',startTime:'20261222T010000.000Z',endTime:'20261223T010000.000Z'};
assert.equal(c.warPresentation(activeWar,'available',fresh,now),'live');
assert.equal(c.warPresentation(activeWar,'available',now-91*60000,now),'unconfirmed');
assert.equal(c.warPresentation(activeWar,'unavailable',fresh,now),'unconfirmed');
assert.equal(c.warPresentation(activeWar,'available',NaN,now),'unconfirmed');
assert.equal(c.warPresentation(activeWar,'available',now+180000,now),'unconfirmed');
assert.equal(c.warPresentation({...activeWar,endTime:'20261222T120000.000Z'},'available',fresh,now),'unconfirmed');
assert.equal(c.warPresentation({...activeWar,state:'preparation',startTime:'20261223T010000.000Z'},'available',fresh,now),'upcoming');
assert.equal(c.warPresentation({...activeWar,state:'preparation'},'available',fresh,now),'unconfirmed');
assert.equal(c.warPresentation({...activeWar,state:'warEnded'},'available',fresh,now),'unconfirmed');
assert(!home.includes('id="cc-war-note"'));
console.log('Tableau de guerre : statut confirmé, fraîcheur, échéance et suppression du pied de relevé OK');

assert(home.includes('<h2 id="cc-war-title">Front de guerre</h2>'));
console.log('Titre permanent Front de guerre : OK');

assert(!html.includes('<section id="apercu-effectif"'));
assert(!html.includes('NOTRE EFFECTIF'));
assert.equal((html.match(/id="home-roster-link"/g)||[]).length,1);
assert.equal((html.match(/id="home-roster-count"/g)||[]).length,1);
assert(html.includes('class="portal-grid" id="apercu-effectif"'));
assert(html.includes('<div class="roster-back"><a href="#home-quarter">'));
console.log('Effectif intégré : accès unique, ancre historique conservée, retour quartier général OK');

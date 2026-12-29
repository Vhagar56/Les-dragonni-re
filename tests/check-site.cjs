const fs=require('node:fs');const vm=require('node:vm');const assert=require('node:assert/strict');
const html=fs.readFileSync('index.html','utf8');
const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
assert.equal(new Set(ids).size,ids.length,'Identifiants dupliqués');
for(const m of html.matchAll(/href="#([^"]+)"/g))assert(ids.includes(m[1]),'Ancre absente : '+m[1]);
for(const id of ['members','ranking','search','updated'])assert(ids.includes(id),'Élément absent : '+id);
const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
assert(scripts.length>0);
scripts.forEach((m,i)=>new vm.Script(m[1],{filename:'inline-'+i+'.js'}));
assert(html.includes('./assets/clan-live.js')&&fs.readFileSync('assets/clan-live.js','utf8').includes('./data/members.json'),'Source et secours des données absents');
assert(html.includes('prefers-reduced-motion'),'Préférence de mouvement absente');
console.log('Structure, ancres et syntaxe JavaScript : OK');

const chat=fs.readFileSync('chat.html','utf8');
for(const id of ['approve','audit','profile','send','messages','admin'])assert(chat.includes('id="'+id+'"'),'Chat : '+id);
for(const id of ['playerDialog','period','season','awards'])assert(ids.includes(id),'Performance : '+id);
assert(html.includes('./chat.html'),'Lien chat absent');
const moduleCode=chat.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
const {spawnSync}=require('node:child_process');
// Parser le module ES tel qu'il sera livré (imports multiples et await autorisés).
const moduleCheck=spawnSync(process.execPath,['--input-type=module','--check'],{input:moduleCode,encoding:'utf8'});
assert.ifError(moduleCheck.error);assert.equal(moduleCheck.status,0,moduleCheck.stderr||'Syntaxe du module chat invalide');
assert(chat.includes('p.textContent=m.body'),'Messages non échappés');
console.log('Chat, administration et performances : contrôles statiques OK');

require("./check-member-dashboard.cjs");

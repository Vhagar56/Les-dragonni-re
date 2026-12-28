const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const path=require('node:path');
const {cwlMetrics}=require('../assets/clan-live.js');
const {model}=require('../assets/cwl-stats.js');
const root=path.join(__dirname,'..');
const fixtures=JSON.parse(execFileSync('python3',[path.join(__dirname,'cwl_cross_language_fixtures.py')],{cwd:root,encoding:'utf8'}));
for(const [i,fixture] of fixtures.entries()){
 const m=cwlMetrics(fixture.wars,'#A');
 assert.deepEqual(Object.fromEntries(m.totals),fixture.totals,'totals '+i);
 assert.deepEqual(JSON.parse(JSON.stringify(Object.fromEntries(m.seasons))),fixture.seasons,'seasons '+i);
 assert.deepEqual(JSON.parse(JSON.stringify(m.coverage)),fixture.coverage,'coverage '+i);
 const view=model({clan:{tag:'#A'},cwlCoverage:m.coverage},fixture.wars);
 assert.equal(view.detail.attacks,fixture.detailCount,'detail count '+i);
 assert.equal(view.detail.net,fixture.knownNet,'detailed net '+i);
}
console.log('PASS:',fixtures.length,'scénarios déterministes identiques Python/JavaScript : étoiles nettes, saisons, couverture, anciennes archives, détails.');

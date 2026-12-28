const assert=require('node:assert/strict');
const {officialWarSummary,warWinStreak}=require('../assets/commandement.js');
const own='#2U02QL99C';
const win=(day,result='win',perfect=false)=>({state:'warEnded',endTime:'202612'+String(day).padStart(2,'0')+'T120000.000Z',result,teamSize:30,attacksPerMember:2,clan:{tag:own,stars:perfect?90:80,destructionPercentage:perfect?100:91},opponent:{tag:'#OTHER',stars:perfect?90:70,destructionPercentage:perfect?100:85}});
function data(rows,counts={}){return {updatedAt:'2026-12-28T12:00:00Z',warLogStatus:'available',clan:{tag:own,warWins:rows.filter(w=>w.result==='win').length,warLosses:rows.filter(w=>w.result==='lose').length,warTies:rows.filter(w=>w.result==='tie').length,...counts},warLog:rows}}
function series(rows,counts,official=null){return warWinStreak(officialWarSummary(data(rows,counts)),official)}
let rows=[win(1),win(2),win(3,'tie',true),win(4),win(5,'lose'),win(6),win(7),win(8,'tie',true),win(9),win(10)];
let result=series(rows);
assert.equal(result.confirmed,true);assert.equal(result.current,4);assert.equal(result.best,4);assert.equal(result.draws,1);
assert.deepEqual(series([...rows].reverse()),result,'order independent');
assert.equal(series([...rows,win(10)],{warWins:7}).current,4,'duplicate counted only once');
assert.equal(series([...rows,win(10,'lose')],{warWins:7,warLosses:1}).confirmed,false,'conflict hidden');
assert.equal(series(rows,{warWins:8}).confirmed,false,'missing journal hidden');
assert.equal(series(rows,{},9).confirmed,false,'official disagreement hidden');
assert.equal(series([...rows,win(11,'lose')]).current,0,'loss resets');
assert.equal(series([...rows,win(11,'tie')]).current,0,'non-perfect draw resets');
assert.equal(series([...rows,win(11,'tie',true)]).current,4,'perfect draw preserves');
assert.equal(series([...rows,win(11,'tie',true)]).best,4,'draw does not add');
assert.equal(series([{...win(1,'tie',true),teamSize:undefined}]).confirmed,false,'unknown perfect draw hidden');
assert.equal(series([{...win(1),attacksPerMember:1}]).confirmed,false,'league cannot masquerade as classic');
assert.equal(series([]).current,0);
const active=data([win(1),win(2)]);active.currentWar={state:'inWar',endTime:win(2).endTime};assert.equal(warWinStreak(officialWarSummary(active)).confirmed,false,'ongoing war cannot increment count');
let all=[win(1),win(2),win(3,'tie',true),win(4),win(5),win(6),win(7),win(8),win(9),win(10)];assert.equal(series(all,{},9).current,9);
console.log('PASS: perfect draws, loss, imperfect draw, ordering, deduplication, conflict, missing results, official mismatch, active war, CWL exclusion, and current nine wins.');

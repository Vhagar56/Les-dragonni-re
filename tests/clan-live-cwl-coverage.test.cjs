const assert=require('node:assert/strict');
const {createReader,cwlMetrics,enrichCwlArchive}=require('../assets/clan-live.js');
(async()=>{
 const n=Date.now(),stamp=new Date(n).toISOString(),own='#A';
 const a={tag:own,stars:3,attacks:2,destructionPercentage:100},b={tag:'#B',stars:0,attacks:1,destructionPercentage:0};
 const partial={tag:'#W',season:'2027-01',round:1,state:'warEnded',clan:a,opponent:b,ownAttacks:{1:{tag:'#P1',defender:'#D',stars:2}}};
 const recovered={...partial,ownAttacks:{...partial.ownAttacks,2:{tag:'#P2',defender:'#D',stars:3}}};
 const wars={classic:{state:'warEnded',attacks:{1:{tag:'#PC',stars:3,defender:'#DC'}}}};
 enrichCwlArchive(wars,{matches:{'#W':partial}},own);
 let m=cwlMetrics(wars,own);assert.equal(m.coverage.all.incompleteMatches,1);assert.equal(m.coverage.all.archivedAttacks,1);
 enrichCwlArchive(wars,{matches:{'#W':recovered}},own);
 m=cwlMetrics(wars,own);assert.equal(m.coverage.all.incompleteMatches,0);assert.equal(m.coverage.all.archivedAttacks,2);
 assert.equal(m.totals.get('#P1'),2);assert.equal(m.totals.get('#P2'),1);
 assert.equal(wars.classic.attacks[1].stars,3);
 // A contradictory later final match cannot overwrite or extend final details.
 const conflictWars={};enrichCwlArchive(conflictWars,{matches:{'#W':partial}},own);
 enrichCwlArchive(conflictWars,{matches:{'#W':{...recovered,clan:{...a,stars:2}}}},own);
 assert.equal(Object.keys(conflictWars['cwl:#W'].attacks).length,1);
 enrichCwlArchive(conflictWars,{matches:{'#W':{...recovered,ownAttacks:{...recovered.ownAttacks,1:{tag:'#OTHER',defender:'#D',stars:2}}}}},own);
 assert.equal(Object.keys(conflictWars['cwl:#W'].attacks).length,1);
 assert.equal(conflictWars['cwl:#W'].attacks[1].tag,'#P1');

 // Real reader: same full data, latest quick details update individual stats and preserve DM.
 const full={members:{updatedAt:stamp,clan:{tag:own},members:[{tag:'#P1',warStats:{netStars:19}},{tag:'#P2'}],monthlyHonors:{'2026-12':{winner:'#P1'}}},wars:{},progress:{}};
 const group={status:'active',groupState:'inWar',season:'2027-01',checkedAt:stamp,matches:{'#W':recovered},complete:true};
 const war={checkedAt:stamp,fullUpdatedAt:stamp,warStatus:'available',warUpdatedAt:stamp,currentWar:{state:'notInWar'},delta:{},cwlGroup:group};
 let calls=0;const reader=createReader({now:()=>n,edge:true,fetcher:async url=>({ok:true,json:async()=>({updated_at:stamp,payload:url.endsWith('/full')?(calls++,full):war})})});
 let result=await reader.read();
 assert.equal(result.members.members[1].cwlStars,1);assert.equal(result.members.members[0].warStats.netStars,19);
 assert.equal(result.members.cwlCoverage.activeSeason,'2027-01');
 assert.deepEqual(result.members.monthlyHonors,full.members.monthlyHonors);
 assert.equal(calls,1);
 let outage=reader.compose({...full,live:true},{...war,cwlGroup:{...group,status:'unavailable',complete:false}});
 assert.equal(outage.members.members[1].cwlStars,1);
 assert.equal(outage.members.cwlGroup.status,'unavailable');
 console.log('PASS: couverture partielle, enrichissement final, étoiles nettes, canal rapide, panne sans perte, guerre classique/titre mensuel intacts.');
})().catch(err=>{console.error(err);process.exit(1)});

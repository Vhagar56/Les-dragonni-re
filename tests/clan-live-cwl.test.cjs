const assert=require('node:assert/strict');
const {createReader}=require('../assets/clan-live.js');
(async()=>{
 let now=Date.now(), warUnavailable=false, fullRead=0, warRead=0;
 const timestamp=(offset=0)=>new Date(now+offset).toISOString();
 const group=(status,offset=0,score=0)=>({status,groupState:'inWar',checkedAt:timestamp(offset),complete:status==='active',standings:[{rank:1,totalStars:score}]});
 let full={members:{updatedAt:timestamp(-60000),clan:{tag:'#A',warLeague:{name:'Crystal League II',id:10}},members:[],cwlGroup:group('active',-60000,20),monthlyHonors:{'2026-11':{fixture:true}}},wars:{},progress:{}};
 let war={checkedAt:timestamp(),fullUpdatedAt:full.members.updatedAt,warStatus:'available',warUpdatedAt:timestamp(),currentWar:{state:'notInWar'},delta:{},cwlGroup:group('active',0,40)};
 const fetcher=async url=>{
   let payload;if(url.endsWith('/full')){fullRead++;payload=full}
   else if(url.endsWith('/war')){warRead++;if(warUnavailable)throw Error('cache error');payload=war}
   else throw Error('unexpected '+url);
   return {ok:true,json:async()=>({updated_at:timestamp(),payload})}
 };
 const reader=createReader({fetcher,now:()=>now,edge:true});
 let result=await reader.read();
 assert.equal(result.members.cwlGroup.standings[0].totalStars,40);
 now+=60001;war={...war,checkedAt:timestamp(),warUpdatedAt:timestamp(),cwlGroup:group('active',0,55)};
 result=await reader.read();
 assert.equal(result.members.cwlGroup.standings[0].totalStars,55);
 assert.equal(fullRead,1);assert.equal(warRead,2);
 now+=60001;warUnavailable=true;result=await reader.read();
 assert.equal(result.members.cwlGroup.status,'unavailable');assert.equal(result.members.cwlGroup.complete,false);
 now+=60001;warUnavailable=false;war={...war,checkedAt:timestamp(),warUpdatedAt:timestamp(),cwlGroup:group('inactive')};
 result=await reader.read();assert.equal(result.members.cwlGroup.status,'inactive');
 full={...full,members:{...full.members,updatedAt:timestamp(),clan:{...full.members.clan,warLeague:{name:'Crystal League I',id:11}},cwlGroup:group('inactive')}};
 now+=60001;war={...war,checkedAt:timestamp(),fullUpdatedAt:full.members.updatedAt,warUpdatedAt:timestamp(),cwlGroup:group('inactive')};
 result=await reader.read();
 assert.equal(result.members.clan.warLeague.name,'Crystal League I');
 assert.deepEqual(result.members.monthlyHonors,{'2026-11':{fixture:true}});
 assert.equal(fullRead,2);
 console.log('PASS: flux rapide, 2e récolte, erreur cache, retour classique, promotion confirmée, distinction intacte.');
})().catch(err=>{console.error(err);process.exit(1)});

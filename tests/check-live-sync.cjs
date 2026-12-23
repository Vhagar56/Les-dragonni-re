const assert=require('node:assert/strict');
const {createReader}=require('../assets/clan-live.js');
const {warPresentation}=require('../assets/commandement.js');
const t0=Date.parse('2026-12-23T08:00:00Z');
const iso=t=>new Date(t).toISOString();
let now=t0, failure=false, fullCalls=0, warCalls=0, staticCalls=0;
const type='+';
const full=(stamp,number)=>({members:{updatedAt:iso(stamp),clan:{members:number},members:Array.from({length:number},(_,i)=>({tag:'#'+i})),warStatus:'available',warUpdatedAt:iso(stamp),currentWar:{state:'inWar',clan:{stars:1}}},wars:{old:{state:'warEnded',attacks:{1:{tag:'#1'}}}},progress:{'#1':{}}});
let remoteFull=full(t0,43);
let warRow={fullUpdatedAt:iso(t0),checkedAt:iso(t0),warUpdatedAt:iso(t0),warStatus:'available',currentWar:{state:'inWar',clan:{stars:3}},delta:{old:{state:'warEnded',attacks:{2:{tag:'#2'}}}}};
const ok=value=>({ok:true,json:async()=>structuredClone(value)});
const fetcher=async url=>{
 if(url==='./chat-config.json')return ok({url:'https://inspbckspdpgcjgatqls.supabase.co',publishableKey:'public-test'});
 if(url.includes('select=full')){fullCalls++;if(failure)throw Error('offline');return ok([{full:remoteFull}])}
 if(url.includes('select=war')){warCalls++;if(failure)throw Error('offline');return ok([{war:warRow}])}
 if(url.includes('./data/members.json')){staticCalls++;return ok(full(t0-60*60000,42).members)}
 throw Error(url);
};
(async()=>{
 const reader=createReader({fetcher,now:()=>now});
 let v=await reader.read();assert.equal(v.members.members.length,43);assert.equal(v.members.currentWar.clan.stars,3);assert.equal(fullCalls,1);assert.equal(warCalls,1);assert.equal(Object.keys(v.wars.old.attacks).length,2);
 const concurrent=await Promise.all([reader.read(),reader.read(),reader.read()]);assert.equal(warCalls,1);assert.equal(fullCalls,1);assert.ok(concurrent.every(x=>x.members.currentWar.clan.stars===3));
 now+=5*60000;warRow={...warRow,checkedAt:iso(now),warUpdatedAt:iso(now),currentWar:{state:'inWar',clan:{stars:6}}};v=await reader.read();assert.equal(v.members.currentWar.clan.stars,6);assert.equal(fullCalls,1);
 now+=5*60000;remoteFull=full(now,44);warRow={...warRow,fullUpdatedAt:iso(now),checkedAt:iso(now),warUpdatedAt:iso(now)};v=await reader.read();assert.equal(v.members.members.length,44);assert.equal(fullCalls,2);
 failure=true;now+=5*60000;v=await reader.read();assert.equal(v.members.members.length,44);assert.equal(v.members.warStatus,'unavailable');assert.equal(staticCalls,0);
 const fresh=createReader({fetcher,now:()=>now});v=await fresh.read();assert.equal(v.live,false);assert.equal(v.fastExpected,true);assert.equal(v.members.members.length,42);
 failure=false;now+=5*60000;warRow={...warRow,checkedAt:iso(now),warUpdatedAt:iso(now),currentWar:{state:'inWar',clan:{stars:9}}};v=await reader.read();assert.equal(v.members.currentWar.clan.stars,9);
 assert.equal(warPresentation({state:'inWar',startTime:'20261223T070000.000Z',endTime:'20261224T070000.000Z'},'available',now-16*60000,now,15*60000),'unconfirmed');
 let edgeCalls=0, fallbackCalls=0;
 for(const status of [429,503,0]){
   const edgeReader=createReader({edge:true,now:()=>now,fetcher:async url=>{
     if(url.startsWith('./api/clan-live/')){edgeCalls++;if(!status)throw Error('offline');return {ok:false,status};}
     if(url.startsWith('./data/members.json')){fallbackCalls++;return ok(full(t0,43).members);}
     throw Error('Unexpected request: '+url);
   }});
   const result=await edgeReader.read();assert.equal(result.live,false);assert.equal(result.fastExpected,true);assert.equal(result.members.members.length,43);
 }
 assert.equal(edgeCalls,6);assert.equal(fallbackCalls,3);
 console.log('Relevés atomiques, actualisation guerre, version complète, absence de régression et secours : OK');
})().catch(err=>{console.error(err);process.exit(1)});

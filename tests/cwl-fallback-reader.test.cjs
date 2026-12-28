const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'../assets/commandement.js'),'utf8');
const start=source.indexOf('  async function load(details){'),end=source.indexOf('  // V12:',start);
assert(start>=0&&end>start,'Use the actual dashboard loader');
const calls=[],events=[],warData={test:{attacks:{}}};
let render=0,awaiting=[];
const ctx={data:null,history:null,wars:null,serial:0,Date,Promise,Error,CustomEvent:class{constructor(type,options){this.type=type;this.detail=options.detail}},
 document:{dispatchEvent(e){events.push(e)}},set(){},renderWar(){render++},renderStats(){render++},renderPlayerList(){render++},
 fetch(url){calls.push(url);return new Promise(resolve=>awaiting.push(()=>resolve({ok:true,json:async()=>url.includes('wars.json')?warData:{}})))}
};
vm.createContext(ctx);vm.runInContext(source.slice(start,end)+';globalThis.load=load;',ctx);
(async()=>{
 const a={updatedAt:'2026-12-28T00:00:00Z'},b={updatedAt:'2026-12-28T00:05:00Z'};
 const p1=ctx.load(a),p2=ctx.load(b);
 assert.equal(calls.length,4);assert.equal(calls.filter(s=>s.includes('wars.json')).length,2);
 awaiting.slice(2).forEach(f=>f());await p2;assert.equal(events.length,1);assert.equal(events[0].detail.snapshot,b);assert.equal(events[0].detail.wars,warData);assert.equal(render,3);
 awaiting.slice(0,2).forEach(f=>f());await p1;assert.equal(events.length,1);assert.equal(render,3);
 await ctx.load({...b,__liveSnapshot:{wars:warData,progress:{}}});assert.equal(calls.length,4);assert.equal(events.length,1);assert.equal(render,6);
 console.log('PASS: existing fallback reader shares only its newest response, two requests per fallback, zero on live.');
})().catch(err=>{console.error(err);process.exit(1)});

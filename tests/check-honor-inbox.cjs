const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const path=require('node:path');
const root=process.argv[2]||'..';
const html=fs.readFileSync(path.resolve(__dirname,root,'chat.html'),'utf8');
const code=html.slice(html.indexOf('let honorInboxUser='),html.indexOf('async function load(){'));
const makeNode=()=>({hidden:false,children:[],textContent:'',replaceChildren(){this.children=[];this.textContent=''},append(...items){this.children.push(...items)}});
async function run(tag,archive,allowed=true,identityId='test',verified=true){
 const nodes={},node=id=>nodes[id]??=makeNode();
 let filters=[];const q={select(fields){assert.match(fields,/verified_at/);return q},eq(key,value){filters.push([key,value]);return q},async maybeSingle(){assert.deepEqual(filters,[['user_id','test'],['status','accepted']]);return {data:{user_id:identityId,player_tag:tag,status:'accepted',verified_at:verified?'2026-12-31T12:00:00Z':null},error:null}}};
 const ctx={$:node,widgetMode:false,user:{id:'test'},db:{from(table){assert.equal(table,'chat_access_requests');return q}},window:{DragonLive:{loadFull:async()=>({members:{monthlyHonors:archive}})}},document:{createElement:makeNode},Date:class extends Date{static now(){return Date.parse('2027-01-02T00:00:00Z')}}};
 vm.createContext(ctx);
 await vm.runInContext(code+'\nloadHonorInbox('+allowed+')',ctx);
 // Repeated refresh must not duplicate the entry.
 await vm.runInContext('loadHonorInbox('+allowed+')',ctx);
 return {nodes,ctx};
}
(async()=>{
 const result={month:'2026-12',status:'awarded',finalizedAt:'2027-01-01T19:00:00Z',rows:[{rank:1,tag:'#A',name:'A'},{rank:1,tag:'#B',name:'B'},{rank:3,tag:'#C',name:'C'}]};
 let t=await run('A',{'2026-12':result});assert.equal(t.nodes.honorInbox.children.length,1);assert.match(t.nodes.honorInbox.children[0].children[2].textContent,/Bravo A/);
 t=await run('B',{'2026-12':result});assert.equal(t.nodes.honorInbox.children.length,1);
 t=await run('C',{'2026-12':result});assert.equal(t.nodes.honorInbox.children.length,0);
 t=await run('A',{'2026-12':{...result,status:'provisional'}});assert.equal(t.nodes.honorInbox.children.length,0);
 t=await run('A',{'2026-12':{...result,finalizedAt:'2027-01-03T19:00:00Z'}});assert.equal(t.nodes.honorInbox.children.length,0);
 t=await run('A',{'2026-12':result},true,'different');assert.equal(t.nodes.honorInbox.children.length,0);
 t=await run('A',{'2026-12':result},true,'test',false);assert.equal(t.nodes.honorInbox.children.length,0);
 t=await run('A',{'2026-12':result},false);assert.equal(t.nodes.memberHonorInbox.hidden,true);assert.equal(t.nodes.honorInbox.children.length,0);
 console.log('V18 : boîte personnelle, identité propre et vérifiée, final seulement, égalité, non-vainqueur, session suspendue et anti-doublon OK');
})().catch(e=>{console.error(e);process.exit(1)});

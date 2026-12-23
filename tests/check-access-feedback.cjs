const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const path=require('node:path');
const html=fs.readFileSync(path.resolve(__dirname,process.argv[2]||'..','chat.html'),'utf8');
const code=html.slice(html.indexOf('async function joinFeedback('),html.indexOf('async function session()'));
assert(code.includes('response.clone'));
const ctx={};vm.createContext(ctx);vm.runInContext(code,ctx);
const check=(data,error)=>ctx.joinFeedback({data,error});
const asError=code=>({context:{clone(){return this},async json(){return {status:code,message:'INTERNAL SECRET'}}}});
(async()=>{
 for(const [code,retry,pattern] of [
  ['email_unconfirmed',false,/Confirme ton adresse/],
  ['invalid_nickname',false,/pseudo enregistré/],
  ['invalid_tag',false,/tag joueur enregistré/],
  ['manual_review',false,/décision manuelle/],
  ['banned',false,/suspendu/],
  ['identity_locked',false,/déjà vérifiée/],
  ['correction_not_allowed',false,/pas autorisée/],
  ['request_changed',false,/a changé/],
  ['tag_refused',false,/refus/],
  ['tag_already_used',false,/déjà associé/],
  ['roster_unavailable',true,/liste officielle/],
  ['database_error',true,/temporairement indisponible/]
 ]){
  const r=await check(null,asError(code));assert.equal(r.state,code);assert.equal(r.retry,retry);assert.match(r.text,pattern);assert.doesNotMatch(r.text,/INTERNAL SECRET/);
 }
 assert.equal((await check({status:'accepted'},null)).state,'accepted');
 assert.equal((await check({status:'pending'},null)).retry,true);
 for(const error of [{message:'network error'},asError('accepted'),asError('pending'),asError('__proto__'),{context:{json:async()=>{throw Error('invalid JSON')}}}]){
  const r=await check(null,error);assert.equal(r.state,'unavailable');assert.equal(r.retry,true);
 }
 assert.match(html,/!membership.error&&!b.error&&b.data!==true&&membership.data!==true/);
 assert.match(html,/if\(!user\|\|user.id!==uid\|\|epoch!==accountViewEpoch\)return;renderJoinFeedback/);
 assert.match(html,/session\.user\?\.id!==uid\|\|user\?\.id!==uid\|\|epoch!==accountViewEpoch/);
 assert.match(html,/Authorization:'Bearer '\+session\.access_token/);
 console.log('15 scénarios diagnostic accès OK : aucun accès accordé sur erreur, aucun détail serveur exposé');
})().catch(e=>{console.error(e);process.exit(1)});

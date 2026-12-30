/** Loopback wire harness: real Python collector HTTP requests into local
 * PostgreSQL WASM transactions (not hosted Supabase / not real PostgREST).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import http from 'node:http';
import {spawn,spawnSync} from 'node:child_process';
const require=createRequire(path.resolve(process.env.V12_QA_PACKAGE||'../../prochain-patch-tchat/qa-deps/package.json'));
const {PGlite}=await import(require.resolve('@electric-sql/pglite'));
const db=new PGlite();
await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
await db.exec(fs.readFileSync('backend/clan-public-live.sql','utf8'));
await db.exec(fs.readFileSync('backend/clan-defense-private-candidate.sql','utf8'));
const env={...process.env,PYTHONPATH:'.:tests'};
const seed=spawnSync('python',['-c','import json;from test_cwl_defense_archive import snapshot;import sync_live as l;f=snapshot();print(json.dumps({"full":f,"war":l.war_from_full(f)}))'],{env,encoding:'utf8'});
assert.equal(seed.status,0,seed.stderr);
const initial=JSON.parse(seed.stdout);
await db.query('insert into public.clan_public_live(id,"full",war) values($1,$2::jsonb,$3::jsonb)',['clan',JSON.stringify(initial.full),JSON.stringify(initial.war)]);
let requests=[];
const server=http.createServer(async(req,res)=>{
  let body=''; for await(const chunk of req)body+=chunk;
  const url=new URL(req.url,'http://127.0.0.1');
  try {
    let value;
    if(req.method==='GET' && url.pathname==='/rest/v1/clan_public_live' && req.headers.apikey==='fixture-public'){
      await db.exec('set role anon');
      const row=(await db.query('select "full",war from public.clan_public_live where id=\'clan\'')).rows[0];
      value=[Object.fromEntries(url.searchParams.get('select').split(',').map(k=>[k,row[k]]))];
      requests.push('public-read');
    }else if(req.method==='POST' && req.headers.apikey==='fixture-secret' && req.headers.authorization==='Bearer fixture-secret'){
      await db.exec('set role service_role');
      const a=JSON.parse(body);
      if(url.pathname==='/rest/v1/rpc/clan_defense_collector_read'){
        value=(await db.query('select public.clan_defense_collector_read($1) as v',[a.p_include_full])).rows[0].v;
        requests.push('private-read');
      }else if(url.pathname==='/rest/v1/rpc/clan_defense_collector_publish'){
        assert(!JSON.stringify(a.p_row).includes('defenseArchive'));
        value=(await db.query('select public.clan_defense_collector_publish($1::jsonb,$2::jsonb,$3::jsonb) as v',[JSON.stringify(a.p_expected),JSON.stringify(a.p_row),JSON.stringify(a.p_archives)])).rows[0].v;
        requests.push('atomic-publish');
      }else throw Error('unexpected path');
    }else throw Error('denied');
    await db.exec('reset role');
    res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(value));
  }catch(e){await db.exec('reset role');res.writeHead(400);res.end(JSON.stringify({error:e.message}));}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
try{
 const base='http://127.0.0.1:'+server.address().port;
 const code=`
import sys,tempfile
from pathlib import Path
from unittest.mock import patch
import sync_live as live
import sync_clan as sync
import defense_private_store as private
from test_cwl_defense_archive import snapshot,battle,fake_fetch,T1,T2,KEY,attack
pub=object.__new__(live.Store);pub.public='fixture-public';pub.secret='fixture-secret';pub.url=sys.argv[1]+'/rest/v1/clan_public_live'
store=private.PrivateStore(pub,sys.argv[1],'fixture-secret')
raw=battle("inWar");raw["opponent"]["members"][1]["attacks"]=[];raw["clan"]["members"][0]["bestOpponentAttack"]=attack(2,"#B1","#A1",1,65)
r=store.read("war")
q=live.update_war(r["war"],fake_fetch(raw,[]),T1)
store.publish({"war":q})
r=store.read("war")
assert r["war"]["delta"][KEY]["defenseArchive"]["coverage"]["recorded"]==1
q=live.update_war(r["war"],fake_fetch(battle(),[]),T2)
store.publish({"war":q})
with tempfile.TemporaryDirectory() as folder:
 p=Path(folder);live.write_files(p,snapshot())
 with patch.object(sync,"API_TOKEN","fake"),patch.object(sync,"api_get",side_effect=fake_fetch({"state":"notInWar"},[])):
  assert private.run_isolated("backup",store,p,live.run,live.read_files,live.write_files)=="available"
 private.assert_public(live.read_files(p))
 assert set(live.read_files(p)["wars"][KEY]["attacks"])=={"1","3"}
print("PASS Python HTTP/RPC quick, final, full and Git-public output")
`;
 const p=spawn('python',['-c',code,base],{env,stdio:['ignore','pipe','pipe']});
 let stdout='',stderr='';p.stdout.on('data',d=>stdout+=d);p.stderr.on('data',d=>stderr+=d);
 const result=await new Promise(r=>p.on('close',r));
 assert.equal(result,0,stderr);console.log(stdout.trim());
 const archives=(await db.query('select revision,archive from clan_defense_private.archives')).rows;
 assert.equal(archives.length,1);assert.equal(Number(archives[0].revision),2);
 assert.equal(archives[0].archive.coverage.final,true);
 assert.equal(archives[0].archive.bestReferences["2"].attacker,"#B1");
 const publicRow=(await db.query('select "full",war from public.clan_public_live')).rows[0];
 assert(!JSON.stringify(publicRow).includes('defenseArchive'));
 assert.deepEqual(requests,['private-read','atomic-publish','public-read','private-read','atomic-publish','public-read','private-read','atomic-publish','public-read']);
 console.log('PASS 3 private reads, 3 atomic transactions, 3 public readbacks, one durable private record, zero raw public data');
}finally{await new Promise(r=>server.close(r));await db.close();}

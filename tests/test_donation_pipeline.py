"""Private pipeline: real collector, synthetic official API and in-memory DB."""
import unittest,tempfile,copy,json
from pathlib import Path
from unittest.mock import patch
from datetime import datetime,timedelta
from test_live_sync import full,MemoryStore
import sync_live as live
import sync_clan as sync
import donation_history as d

ROOT=Path(__file__).parent.parent
OWN='#2U02QL99C'
SEED=json.loads((ROOT/'donation_history_seed.json').read_text())
TAG=next(iter(SEED['current']['players']))
OLD=d.totals(SEED)[TAG]
NEW_GIVEN=SEED['current']['players'][TAG]['given']+66
NEW_RECEIVED=SEED['current']['players'][TAG]['received']+77
class DonationPipeline(unittest.TestCase):
 def run_recipe(self,seeded):
    with tempfile.TemporaryDirectory() as tmp:
      root=Path(tmp);directory=root/'data';directory.mkdir()
      if seeded:(root/'donation_history_seed.json').write_bytes((ROOT/'donation_history_seed.json').read_bytes())
      base=full('2026-12-28T07:26:18.775340+00:00');base['members']['clan']['tag']=OWN
      base['members']['monthlyHonors']={'2026-11':{'month':'2026-11','status':'awarded','rows':[{'tag':'#A'}]}}
      live.write_files(directory,base)
      db=MemoryStore({'full':base,'war':live.war_from_full(base)})
      calls=[]
      def fetch(path):
       calls.append(path)
       if path.endswith('/members?limit=50'):return {'items':[{'tag':TAG,'name':'Fixture','trophies':1200,'donations':NEW_GIVEN,'donationsReceived':NEW_RECEIVED}]}
       if path.endswith('/currentwar'):return {'state':'notInWar'}
       if path.endswith('/warlog?limit=50'):return {'items':[]}
       if path.endswith('/currentwar/leaguegroup'):return {'state':'notInWar'}
       if path.startswith('/clans/') and '/' not in path[len('/clans/'):]:return {'tag':OWN,'name':'Dragonnière','clanLevel':7,'members':1,'clanPoints':1200,'warLeague':{'id':48000006,'name':'Silver League I'}}
       raise AssertionError('Unexpected API request '+path)
      real_update=live.update_war
      def faster(old):return real_update(old,fetch=fetch,stamp=(datetime.fromisoformat(old['checkedAt'])+timedelta(microseconds=1)).isoformat())
      with patch.object(sync,'API_TOKEN','fixture-only'),patch.object(sync,'api_get',side_effect=fetch),patch.object(live,'update_war',side_effect=faster):
       self.assertEqual(live.run('full',db,directory),'available')
       first=copy.deepcopy(db.row['full'])
       self.assertEqual(live.run('war',db,directory),'available')
       self.assertEqual(set(db.writes[-1][0]),{'war'})
       self.assertEqual(live.run('export-confirmed',db,directory),'exported')
       self.assertEqual(live.run('backup',db,directory),'available')
       last=db.row['full'];self.assertEqual(len(db.writes),3)
       return first,last,calls
 def test_full_fast_export_backup_and_dm_preserved(self):
    a,b,calls=self.run_recipe(True);x,y,control_calls=self.run_recipe(False)
    self.assertEqual(calls,control_calls)
    for result,control in ((a,x),(b,y)):
      p=result['members'];q=control['members'];m=p['members'][0]
      self.assertEqual(m['donationsTotal'],OLD['given']+66)
      self.assertEqual(m['donationsReceivedTotal'],OLD['received']+77)
      for k in ('monthlyHonors','monthlyHonorPending','warLog','clan','currentWar'):
       self.assertEqual(p.get(k),q.get(k),k)
      self.assertEqual(result['wars'],control['wars'])
      self.assertEqual(m.get('warStats'),q['members'][0].get('warStats'))
      self.assertEqual(m['donations'],NEW_GIVEN)
      self.assertEqual(m['donationsReceived'],NEW_RECEIVED)
    self.assertEqual(a['members']['donationHistory']['closed'],b['members']['donationHistory']['closed'])
    self.assertEqual(d.totals(a['members']['donationHistory']),d.totals(b['members']['donationHistory']))
if __name__=='__main__':unittest.main()

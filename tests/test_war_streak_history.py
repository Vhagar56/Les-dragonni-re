import copy, unittest
from datetime import datetime, timedelta, timezone
import sync_clan as sync
import sync_live as live
from test_live_sync import full
OWN='#2U02QL99C'
def row(i,result='win'):
 t=datetime(2026,1,1,tzinfo=timezone.utc)+timedelta(days=i)
 return {'state':'warEnded','result':result,'teamSize':30,'attacksPerMember':2,'endTime':t.strftime('%Y%m%dT%H%M%S.000Z'),'clan':{'tag':OWN,'name':'Dragonnière','stars':90,'destructionPercentage':100},'opponent':{'tag':'#OTHER','name':'Fictif','stars':80,'destructionPercentage':95}}
class StreakHistory(unittest.TestCase):
 def test_beyond_old_100_limit_and_fifty_result_api_window(self):
  old=[row(i) for i in range(110)]
  new=[row(i) for i in range(100,150)]
  output=sync.reconcile_warlog({},old,new,OWN)
  self.assertEqual(len(output),150)
  self.assertEqual(output[-1]['endTime'],row(0)['endTime'])
  self.assertEqual(sync.reconcile_warlog({},output,[],OWN),output)
 def test_preservation_guard(self):
  old=full('2026-12-28T09:00:00+00:00')
  old['members']['clan']['tag']=OWN;old['members']['warLog']=[row(0),row(1)]
  candidate=copy.deepcopy(old);candidate['members']['warLog'].append(row(2));live.validate_preserved(old,candidate)
  for change in ('delete','result','destruction'):
   candidate=copy.deepcopy(old)
   if change=='delete':candidate['members']['warLog'].pop()
   if change=='result':candidate['members']['warLog'][0]['result']='lose'
   if change=='destruction':candidate['members']['warLog'][0]['clan']['destructionPercentage']=90
   with self.subTest(change=change),self.assertRaises(RuntimeError):live.validate_preserved(old,candidate)
if __name__=='__main__':unittest.main()

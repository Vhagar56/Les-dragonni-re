import copy,json,unittest
from datetime import datetime,timezone,timedelta
from pathlib import Path
import donation_history as d

CLAN='#2U02QL99C'
T0=datetime(2026,12,28,8,tzinfo=timezone.utc)
def snap(t,rows,declared=None):
    return {'updatedAt':t.isoformat(),'clan':{'tag':CLAN,'members':len(rows) if declared is None else declared},'members':[{'tag':tag,'name':'fixture','donations':x,'donationsReceived':y} for tag,x,y in rows]}
def row(v):return [(f'#P{i}',v+i,v+2*i) for i in range(8)]
def initial():
    init=snap(T0,row(30))
    r,ok=d.roster(init['members']);assert ok
    return {'version':1,'clanTag':CLAN,'firstObservedAt':T0.isoformat(),'closed':{},'current':{'id':'2026-12-28','startedAt':T0.isoformat(),'lastObservedAt':T0.isoformat(),'players':r},'lastRoster':r}
def apply(state,t,rows,declared=None):return d.advance(snap(t,rows,declared),state)
class DonationHistory(unittest.TestCase):
    def test_seed_real(self):
        path=Path(__file__).parent.parent/'donation_history_seed.json'
        seed=json.loads(path.read_text())
        self.assertTrue(d.valid_state(seed,CLAN))
        self.assertEqual(len(seed['historySource']['snapshots']),33)
        self.assertEqual(len(seed['closed']['before-2026-12-28']['players']),59)
        s=d.totals(seed)
        closed=seed["closed"]["before-2026-12-28"]["players"]
        self.assertEqual((sum(r['given'] for r in closed.values()),sum(r['received'] for r in closed.values())),(15646,16232))
        active=seed['current']['players']
        self.assertEqual(len(active),48)
        self.assertEqual((sum(closed[k]['given'] for k in active),sum(closed[k]['received'] for k in active)),(14452,15122))
        rows=[(k,v["given"]+5,v["received"]+7) for k,v in active.items()]
        f={'members':snap(T0+timedelta(days=1),rows),'wars':{},'progress':{}}
        n=d.import_seed(f,seed,CLAN)
        self.assertEqual(n['members']['members'][0]['donationsTotal'],s[rows[0][0]]['given']+5)
        self.assertEqual(n['members']['members'][0]['donationsReceivedTotal'],s[rows[0][0]]['received']+7)
        self.assertIs(d.import_seed(n,seed,CLAN),n)
        self.assertEqual(n['members']['members'][0]['donations'],rows[0][1])
        d.validate_preserved(n['members'],n['members'])
    def test_increments_once(self):
        st=initial();p=apply(st,T0+timedelta(minutes=15),row(50));self.assertEqual(p['members'][0]['donationsTotal'],50);self.assertEqual(p['members'][0]['donationsReceivedTotal'],50)
        n=apply(p['donationHistory'],T0+timedelta(minutes=30),row(50));self.assertEqual(d.totals(n['donationHistory']),d.totals(p['donationHistory']))
        d.validate_preserved(p,n)
    def test_individual_drop_return_preserved(self):
        st=initial();p=apply(st,T0+timedelta(days=2),row(0)[:1]+row(50)[1:])
        self.assertEqual(p['members'][0]['donationsTotal'],30)
        q=apply(p['donationHistory'],T0+timedelta(days=3),row(60)[1:])
        self.assertEqual(d.totals(q['donationHistory'])['#P0']['given'],30)
        r=apply(q['donationHistory'],T0+timedelta(days=4),row(5))
        self.assertEqual(r['members'][0]['donationsTotal'],30)
        self.assertEqual(r['members'][1]['donationsTotal'],61)
        self.assertEqual(len(r['donationHistory']['closed']),0)
    def test_reset_two_distinct_and_active(self):
        st=initial();t=T0+timedelta(days=28)
        a=apply(st,t,[(k,0,0) for k,*_ in row(0)])
        self.assertTrue(a['donationCoverage']['boundaryPending'])
        self.assertEqual(a['members'][0]['donationsTotal'],30)
        b=apply(a['donationHistory'],t,[(k,0,0) for k,*_ in row(0)])
        self.assertEqual(len(b['donationHistory']['closed']),0)
        c=apply(b['donationHistory'],t+timedelta(minutes=2),[(k,0,0) for k,*_ in row(0)])
        self.assertTrue(c['donationCoverage']['boundaryPending'])
        r=[('#P0',3,4)]+[(k,0,0) for k,*_ in row(0)[1:]]
        e=apply(c['donationHistory'],t+timedelta(minutes=15),r)
        self.assertFalse(e['donationCoverage']['boundaryPending'])
        self.assertEqual(e['members'][0]['donationsTotal'],33)
        self.assertEqual(e['members'][0]['donationsReceivedTotal'],34)
        self.assertEqual(e['members'][0]['donations'],3)
        f=apply(e['donationHistory'],t+timedelta(minutes=30),r);self.assertEqual(f['members'][0]['donationsTotal'],33)
        d.validate_preserved(e,f)
    def test_transient_zero_rebounds(self):
        st=initial();t=T0+timedelta(days=28)
        a=apply(st,t,[(k,0,0) for k,*_ in row(0)])
        b=apply(a['donationHistory'],t+timedelta(minutes=15),row(40))
        self.assertFalse(b['donationCoverage']['boundaryPending']);self.assertEqual(b['members'][0]['donationsTotal'],40)
        self.assertEqual(len(b['donationHistory']['closed']),0)
    def test_no_reset_early_or_incomplete(self):
        st=initial()
        a=apply(st,T0+timedelta(days=3),[(k,0,0) for k,*_ in row(0)])
        self.assertFalse(a['donationCoverage']['boundaryPending'])
        b=apply(a['donationHistory'],T0+timedelta(days=28),[(k,0,0) for k,*_ in row(0)],declared=50)
        self.assertFalse(b['donationCoverage']['boundaryPending'])
        c=apply(b['donationHistory'],T0+timedelta(days=28,minutes=15),[('##',None,0)])
        self.assertEqual(d.totals(c['donationHistory']),d.totals(st))
    def test_bad_timestamp_no_loss(self):
        st=initial();a=apply(st,T0-timedelta(minutes=1),row(900))
        self.assertEqual(a['members'][0]['donationsTotal'],30)
    def test_reject_data_loss_and_other_clan(self):
        st=initial();p=apply(st,T0+timedelta(minutes=1),row(30))
        broken=copy.deepcopy(p);broken['donationHistory']['current']['players'].pop('#P0')
        with self.assertRaises(RuntimeError):d.validate_preserved(p,broken)
        with self.assertRaises(ValueError):d.import_seed({'members':p,'wars':{},'progress':{}},st,'#OTHER')
    def test_protect_closed_epoch(self):
        st=initial();t=T0+timedelta(days=28)
        a=apply(st,t,[(k,0,0) for k,*_ in row(0)])
        b=apply(a['donationHistory'],t+timedelta(minutes=15),[('#P0',3,4)]+[(k,0,0) for k,*_ in row(0)[1:]])
        wrong=copy.deepcopy(b);wrong['donationHistory']['closed']['2026-12-28']['players']['#P0']['given']=31
        with self.assertRaises(RuntimeError):d.validate_preserved(b,wrong)
if __name__=='__main__':unittest.main()

import copy, unittest
from datetime import datetime
import sync_clan as s
def mk(key='20270129T180000.000Z',end='20270130T180000.000Z'):
    attacks={str(i):dict(tag='#A' if i<=2 else '#B',name='A',defender='#D'+str(i),stars=3,netStars=3,destruction=100) for i in range(1,5)}
    summary={'startTime':key,'endTime':end,'state':'warEnded','teamSize':5,'attacksPerMember':2,'clan':{'tag':s.CLAN_TAG,'attacks':4,'stars':12,'destructionPercentage':80},'opponent':{'tag':'#RIVAL','stars':10,'destructionPercentage':70}}
    return key, {'state':'warEnded','summary':summary,'attacks':attacks}, dict(summary,archiveStartTime=key,result='win')
class Guard(unittest.TestCase):
    def setUp(self):
        self.key,self.w,self.log=mk()
        self.clan={'warWins':1,'warLosses':0,'warTies':0}
        self.prev={'updatedAt':'2027-01-31T22:55:00+00:00','members':[{'tag':'#A','name':'A'}]}
    def settle(self,w=None,logger=None,prev=None,clan=None):
        p={'updatedAt':'2027-02-01T19:00:00+00:00','members':[{'tag':'#A','name':'A'}],'warStatus':'available','warLogStatus':'available','warLog':[self.log] if logger is None else logger,'clan':self.clan if clan is None else clan}
        s.settle_honors(self.prev if prev is None else prev,p,{self.key:self.w if w is None else w},datetime.fromisoformat(p['updatedAt']))
        return p
    def test_complete(self):
        p=self.settle();self.assertEqual(p['monthlyHonors']['2027-01']['status'],'unawarded')
    def test_partial(self):
        w=copy.deepcopy(self.w);del w['attacks']['4'];p=self.settle(w);self.assertFalse(p['monthlyHonors']);self.assertIn('attack_count_mismatch',p['monthlyHonorPending']['2027-01']['coverage']['issues'])
        # Retry from the frozen roster with evidence restored.
        p2=self.settle(prev=p);self.assertEqual(p2['monthlyHonors']['2027-01']['status'],'unawarded')
    def test_log_missing(self):
        p=self.settle(logger=[]);self.assertFalse(p['monthlyHonors'])
    def test_duplicate(self):
        p=self.settle(logger=[self.log,self.log]);self.assertFalse(p['monthlyHonors'])
    def test_unlinked(self):
        e=dict(self.log);e.pop('archiveStartTime');self.assertFalse(self.settle(logger=[e])['monthlyHonors'])
    def test_invalid_attacks(self):
        for field,value in [('defender',None),('stars',4),('destruction',float('nan')),('netStars',1)]:
            w=copy.deepcopy(self.w);w['attacks']['1'][field]=value;self.assertFalse(self.settle(w)['monthlyHonors'],field)
    def test_score_disagrees(self):
        w=copy.deepcopy(self.w);w['summary']['clan']['stars']=11;self.assertFalse(self.settle(w)['monthlyHonors'])
    def test_extra_archive(self):
        k,w,e=mk('20270127T180000.000Z','20270128T180000.000Z')
        c=s.monthly_honor_coverage({self.key:self.w,k:w},'2027-01',[self.log],self.clan);self.assertIn('war_log_archive_mismatch',c['issues'])
    def test_cwl_excluded(self):
        c=s.monthly_honor_coverage({self.key:self.w,'cwl:abc':self.w},'2027-01',[self.log],self.clan);self.assertEqual(c['status'],'complete')
    def test_already_frozen_untouched(self):
        p=self.settle();p2=self.settle(logger=[],prev=p);self.assertEqual(p['monthlyHonors'],p2['monthlyHonors'])
    def test_absent_both_sources(self):
        p=self.settle(clan={**self.clan,'warWins':2});self.assertFalse(p['monthlyHonors']);self.assertIn('official_inventory_gap',p['monthlyHonorPending']['2027-01']['coverage']['issues'])
    def test_mismatched_identity(self):
        e=copy.deepcopy(self.log);e['opponent']['tag']='#OTHER';self.assertFalse(self.settle(logger=[e])['monthlyHonors'])
    def test_impossible_star_destruction(self):
        w=copy.deepcopy(self.w);w['attacks']['1']['destruction']=99;self.assertFalse(self.settle(w)['monthlyHonors'])
    def test_duplicate_lifetime_result(self):
        other=copy.deepcopy(self.log);other['archiveStartTime']='20270128T180000.000Z';self.assertFalse(self.settle(logger=[self.log,other])['monthlyHonors'])
    def test_december_unchanged(self):
        key,w,e=mk('20261229T180000.000Z','20261230T180000.000Z')
        w['summary']['clan']['attacks']=5; e['clan']=dict(w['summary']['clan'])
        p={'updatedAt':'2027-01-01T19:00:00+00:00','members':[{'tag':'#A','name':'A'}],'warStatus':'available','warLogStatus':'available','warLog':[e]}
        s.settle_honors({'updatedAt':'2026-12-31T22:55:00+00:00','members':p['members']},p,{key:w},datetime.fromisoformat(p['updatedAt']))
        self.assertEqual(p['monthlyHonors']['2026-12']['partialWars'],1)
if __name__=='__main__':unittest.main()

import copy
import unittest
from urllib.parse import unquote
from test_cwl_group import team,war,OWN,T
import cwl_group as c
class Bounds(unittest.TestCase):
    def test_round_robin_cold_and_warm_fetch_count(self):
        tags=['#'+x for x in 'ABCDEFGH']; rotating=tags[:]; rounds=[]; wars={};calls=[]
        for i in range(7):
            assigned=[]
            for j in range(4):
                a,b=rotating[j],rotating[-1-j]
                tag=f'#W{i}{j}';assigned.append(tag)
                w=war(a,b,24,21,80,70,'warEnded' if i<5 else 'inWar' if i==5 else 'preparation')
                for side in ('clan','opponent'):
                    if w[side]['tag']==OWN:
                        w[side]['members']=[dict(tag=f'#P{k}',name=f'P{k}',attacks=[dict(order=k,stars=2,destructionPercentage=70,defenderTag=f'#D{k}')]) for k in range(1,11)]
                wars[tag]=w
            rounds.append({'warTags':assigned})
            rotating=[rotating[0],rotating[-1],*rotating[1:-1]]
        group={'state':'inWar','season':'2027-01','clans':[team(t) for t in tags],'rounds':rounds}
        def fetch(path):
            calls.append(path)
            return copy.deepcopy(group if path.endswith('leaguegroup') else wars[unquote(path.rsplit('/',1)[1])])
        first=c.collect(fetch,OWN,clock=lambda:T)
        self.assertTrue(first['complete']);self.assertEqual(len(first['matches']),28)
        self.assertEqual(len(calls),29);calls.clear()
        second=c.collect(fetch,OWN,first,clock=lambda:'2027-01-03T10:05:00+00:00')
        self.assertTrue(second['complete']);self.assertEqual(len(calls),9)
        self.assertEqual(first['standings'],second['standings'])

    def test_only_distant_empty_non_own_preparations_cached(self):
        from datetime import datetime,timezone,timedelta
        at=datetime.fromisoformat(T)
        start=(at+timedelta(hours=2)).strftime('%Y%m%dT%H%M%S.000Z')
        m=dict(state='preparation',startTime=start,observedAt=T,clan=team('#B'),opponent=team('#C'))
        self.assertTrue(c.reuse_distant_preparation(m,OWN,(at+timedelta(minutes=15)).isoformat()))
        self.assertFalse(c.reuse_distant_preparation(m,OWN,(at+timedelta(minutes=30)).isoformat()))
        m['observedAt']=(at+timedelta(minutes=90)).isoformat()
        self.assertFalse(c.reuse_distant_preparation(m,OWN,m['observedAt'])) # near start
        m['observedAt']=T
        m['clan']=team(OWN)
        self.assertFalse(c.reuse_distant_preparation(m,OWN,T))
        m['clan']=team('#B',3,20,1)
        self.assertFalse(c.reuse_distant_preparation(m,OWN,T))
        m['state']='inWar';m['clan']=team('#B')
        self.assertFalse(c.reuse_distant_preparation(m,OWN,T))

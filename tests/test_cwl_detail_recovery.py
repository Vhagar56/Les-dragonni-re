import unittest
from urllib.error import URLError
from test_cwl_group import Collector, collect, OWN, T
import cwl_group as c

def fill(f):
    f.w['#W1']['clan']['members']=[dict(tag=f'#P{i}',name=f'Test{i}',attacks=[dict(order=i,stars=3 if i<=8 else 0,destructionPercentage=100 if i<=8 else 0,defenderTag=f'#D{i}')]) for i in range(1,11)]

class Details(unittest.TestCase):
    def test_incomplete_final_recovered_without_modifying_final_score(self):
        f=Collector(); old=collect(f)
        self.assertIn('#W1',old['ownDetailsIncomplete'])
        archive={}; c.archive_own(old,archive,OWN)
        fill(f); recovered=collect(f,old,'2027-01-03T10:01:00+00:00')
        self.assertTrue(recovered['complete']); self.assertNotIn('#W1',recovered['ownDetailsIncomplete'])
        self.assertEqual(len(recovered['matches']['#W1']['ownAttacks']),10)
        self.assertEqual(recovered['matches']['#W1']['clan'],old['matches']['#W1']['clan'])
        c.archive_own(recovered,archive,OWN)
        self.assertEqual(len(archive['cwl:#W1']['attacks']),10)
        f.calls=[]; collect(f,recovered,'2027-01-03T10:20:00+00:00')
        self.assertFalse(any(p.endswith('%23W1') for p in f.calls))
    def test_retry_limited_and_score_available(self):
        f=Collector(); old=collect(f); f.w['#W1']=URLError('not available')
        for ts in ['10:01','10:05','10:16','10:31','10:46']:
            old=collect(f,old,'2027-01-03T'+ts+':00+00:00')
            self.assertTrue(old['complete']); self.assertIn('#W1',old['ownDetailsIncomplete'])
        self.assertEqual(sum(p.endswith('%23W1') for p in f.calls),4)
    def test_conflicting_final_result_not_accepted(self):
        f=Collector(); old=collect(f); fill(f); f.w['#W1']['clan']['stars']=23
        got=collect(f,old,'2027-01-03T10:01:00+00:00')
        self.assertTrue(got['complete']);self.assertIn('#W1',got['ownDetailsIncomplete'])
        self.assertEqual(got['matches']['#W1']['clan']['stars'],24)

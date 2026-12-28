import copy
import unittest
import cwl_group as c
from test_cwl_group import Collector,collect,OWN
from test_cwl_detail_recovery import fill
class Coverage(unittest.TestCase):
    def test_partial_complete_recovered_and_classic_unchanged(self):
        f=Collector(); old=collect(f)
        classic={'state':'warEnded','attacks':{'1':{'tag':'#P', 'stars':3,'defender':'#D'}}}
        archive={'classic':copy.deepcopy(classic)}
        c.archive_own(old,archive,OWN)
        totals,seasons,coverage=c.archive_metrics(archive,OWN)
        self.assertEqual(coverage['all']['expectedAttacks'],20)
        self.assertEqual(coverage['all']['archivedAttacks'],0)
        self.assertEqual(coverage['all']['incompleteMatches'],2)
        fill(f); recovered=collect(f,old,'2027-01-03T10:01:00+00:00')
        c.archive_own(recovered,archive,OWN)
        totals,seasons,coverage=c.archive_metrics(archive,OWN)
        self.assertEqual(coverage['all']['archivedAttacks'],10)
        self.assertEqual(coverage['all']['incompleteMatches'],1)
        self.assertEqual(sum(totals.values()),24)
        self.assertEqual(archive['classic'],classic)
    def test_unknown_legacy_and_net_stars(self):
        wars={'cwl:#W':{'season':'2026-12','state':'warEnded','summary':{'clan':{'tag':OWN}},'attacks':{
            '2':{'tag':'#P2','defender':'#D','stars':3}, '1':{'tag':'#P1','defender':'#D','stars':2}}}}
        totals,seasons,coverage=c.archive_metrics(wars,OWN)
        self.assertEqual(totals,{'#P1':2,'#P2':1})
        self.assertEqual(seasons['#P2']['2026-12'],1)
        self.assertEqual(coverage['all']['unknownMatches'],1)

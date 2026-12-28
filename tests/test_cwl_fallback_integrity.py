import copy
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from test_live_sync import full,MemoryStore,T0,T1,T2
from test_cwl_group import Collector,collect,OWN
from test_cwl_detail_recovery import fill
import cwl_group as c
import sync_live as live
import sync_clan as sync

def data():
    f=Collector(); old=collect(f)
    fill(f); recovered=collect(f,old,'2027-01-03T10:01:00+00:00')
    previous=full(T1);previous['members']['clan']['tag']=OWN
    previous['members']['members']=[dict(tag='#P1',warStats={'netStars':19}),dict(tag='#P9')]
    previous['members']['monthlyHonors']={'2026-12':{'tag':'#P1'}}
    previous['members']['cwlGroup']=old; c.archive_own(old,previous['wars'],OWN)
    c.apply_archive_metrics(previous['members'],previous['wars'],OWN,old)
    quick=live.war_from_full(previous)
    quick['checkedAt']=T2;quick['cwlGroup']=recovered
    return previous,quick

class FallbackIntegrity(unittest.TestCase):
    def test_export_recovered_coverage_and_no_writes(self):
        previous,quick=data()
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);live.write_files(root,previous)
            store=MemoryStore({'full':previous,'war':quick})
            with patch.object(sync,'CLAN_TAG',OWN):
                self.assertEqual(live.export_confirmed(store,root),'exported')
            saved=live.read_files(root)
            self.assertEqual(saved['members']['updatedAt'],T1)
            self.assertEqual(saved['members']['cwlCoverage']['all']['archivedAttacks'],10)
            self.assertEqual(saved['members']['members'][0]['cwlStars'],3)
            self.assertEqual(saved['members']['members'][1]['cwlStars'],0)
            self.assertEqual(saved['members']['members'][0]['warStats'],{'netStars':19})
            self.assertEqual(saved['members']['monthlyHonors'],previous['members']['monthlyHonors'])
            self.assertEqual(len(saved['wars']['cwl:#W1']['attacks']),10)
            self.assertEqual(store.writes,[])
    def test_final_score_and_raw_ownership_immutable(self):
        previous,quick=data()
        with patch.object(sync,'CLAN_TAG',OWN): merged=live.merge_archive(previous,quick)
        live.validate_preserved(previous,merged)
        broken=copy.deepcopy(merged);broken['wars']['cwl:#W1']['summary']['clan']['stars']-=1
        with self.assertRaises(RuntimeError):live.validate_preserved(merged,broken)
        broken=copy.deepcopy(merged);broken['wars']['cwl:#W1']['attacks']['1']['tag']='#OTHER'
        with self.assertRaises(RuntimeError):live.validate_preserved(merged,broken)
        # Recomputed netStars are allowed after recovering earlier attacks.
        changed=copy.deepcopy(merged);changed['wars']['cwl:#W1']['attacks']['1']['netStars']=2
        live.validate_preserved(merged,changed)
    def test_conflicting_new_score_does_not_enrich_final(self):
        previous,quick=data()
        conflict=copy.deepcopy(quick['cwlGroup']);conflict['matches']['#W1']['clan']['stars']=23
        c.archive_own(conflict,previous['wars'],OWN)
        self.assertEqual(previous['wars']['cwl:#W1']['summary']['clan']['stars'],24)
        self.assertEqual(previous['wars']['cwl:#W1']['attacks'],{})

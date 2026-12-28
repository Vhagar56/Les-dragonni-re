import copy,json,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
from test_live_sync import full
import cwl_group as c
import sync_live as live
import sync_clan as sync
ROOT=Path(__file__).parent.parent
OWN="#2U02QL99C"
SEED=json.loads((ROOT/"cwl_historical_seed.json").read_text())
class HistoricalSeed(unittest.TestCase):
 def test_reconciled_actual_archive_counts_and_screenshot(self):
  self.assertEqual(set(SEED["cwlHistory"]),{"2026-09","2026-10","2026-11","2026-12"})
  self.assertEqual(len(SEED["cwlWars"]),14)
  self.assertEqual(sum(len(w["attacks"]) for w in SEED["cwlWars"].values()),250)
  self.assertEqual(sum(x["officialSummary"]["totalStars"] for x in SEED["cwlHistory"].values()),1137)
  self.assertEqual(sum(x["officialSummary"]["gameDestruction"] for x in SEED["cwlHistory"].values()),38151)
  for month in ("2026-09","2026-10"):
   r=SEED["cwlHistory"][month];self.assertTrue(r['complete']);self.assertEqual(len(r["matches"]),28)
   official=r["officialSummary"];self.assertEqual(r["ownSummary"]["rank"],official["rank"])
   self.assertEqual(r["ownSummary"]["totalStars"],official["totalStars"])
   raw=0
   for m in r["matches"].values():
    a,b=m["clan"],m["opponent"]
    if b["tag"]==OWN:a,b=b,a
    if a["tag"]==OWN:raw+=round(a["destructionPercentage"]*m["teamSize"])
   self.assertEqual(raw,official["gameDestruction"])
  for month in ("2026-11","2026-12"):
   r=SEED["cwlHistory"][month];self.assertFalse(r["complete"]);self.assertEqual(r["matches"],{});self.assertEqual(r["standings"],[]);self.assertTrue(r["verifiedOwnSummaryInGame"])
 def test_idempotent_seed_and_monthly_honor_unchanged(self):
  start=full();start['members']['clan']['tag']=OWN;start['members']['monthlyHonors']={'2026-12':{'tag':'#A'}}
  one=c.import_historical_seed(start,SEED,OWN)
  two=c.import_historical_seed(one,SEED,OWN)
  self.assertEqual(one,two)
  self.assertEqual(one["members"]["monthlyHonors"],start["members"]["monthlyHonors"])
  live.validate_preserved(start,one)
  self.assertEqual(len([k for k in one['wars'] if k.startswith('cwl:')]),14)
  c.apply_archive_metrics(two['members'],two['wars'],OWN)
  cov=two['members']['cwlCoverage']['all']
  self.assertEqual(cov['archivedAttacks'],250);self.assertEqual(cov['expectedAttacks'],250);self.assertEqual(cov['incompleteMatches'],0);self.assertEqual(two["members"]["cwlCoverage"]["partialSeasons"],["2026-11","2026-12"])
 def test_wrong_clan_and_conflicting_reimport_refused(self):
  start=full();start['members']['clan']['tag']=OWN
  altered=copy.deepcopy(SEED);altered['clanTag']='#OTHER'
  with self.assertRaises(ValueError):c.import_historical_seed(start,altered,OWN)
  merged=c.import_historical_seed(start,SEED,OWN)
  altered=copy.deepcopy(SEED);altered['cwlHistory']['2026-11']['officialSummary']['rank']=1
  with self.assertRaises(ValueError):c.import_historical_seed(merged,altered,OWN)
 def test_three_historical_maintains_confirmed_not_december(self):
  p=c.division_progress(None,{"id":48000006,"name":"Silver League I"},{},SEED['cwlHistory'],"2026-12-28T01:00:00+00:00")
  self.assertEqual(p["counts"],{"promotion":0,"maintien":3,"relegation":0})
  self.assertEqual(p["pendingSeasons"],["2026-12"])
 def test_partial_official_summary_is_immutable_in_publication_guard(self):
  start=full();start['members']['clan']['tag']=OWN
  merged=c.import_historical_seed(start,SEED,OWN)
  altered=copy.deepcopy(merged);altered['members']['cwlHistory']['2026-11']['officialSummary']['totalStars']=1
  with self.assertRaises(RuntimeError):live.validate_preserved(merged,altered)

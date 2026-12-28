import copy
import unittest
import cwl_group as c
from test_live_sync import full
import sync_live as live
def league(name,id):return {"name":name+" League" if name=="Legend" else name.split()[0]+" League "+name.split()[1],"id":id}
BRONZE=league("Bronze III",1);GOLD=league("Gold I",9);CR3=league("Crystal III",10);CR2=league("Crystal II",11);CR1=league("Crystal I",12);LEGEND=league("Legend",22)
T="2027-01-10T12:00:00+00:00";C="2027-01-09T12:00:00+00:00"
def archive(season,division,closed=C):return {season:{"season":season,"division":division,"closedAt":closed,"complete":True}}
def group(season,state,division=None):
 return {"season":season,"status":"active" if state in ("inWar","preparation") else "inactive","groupState":state,"division":division}
class DivisionProgress(unittest.TestCase):
 def test_order_and_names(self):
  self.assertLess(c.division_order(BRONZE),c.division_order(GOLD))
  self.assertLess(c.division_order(CR3),c.division_order(CR2))
  self.assertLess(c.division_order(CR1),c.division_order(LEGEND))
  self.assertEqual(c.division_order({"name":"Ligue de cristal II"}),c.division_order(CR2))
  self.assertIsNone(c.division_order({"name":"Unranked"}))
 def test_current_and_best_only_official(self):
  first=c.division_progress(None,CR2,{}, {},T)
  second=c.division_progress(first,CR1,{}, {},T)
  lower=c.division_progress(second,CR3,{}, {},T)
  self.assertEqual(lower["current"],CR3);self.assertEqual(lower["best"],CR1)
  self.assertEqual(lower["counts"],{"promotion":0,"maintien":0,"relegation":0})
  unavailable=c.division_progress(lower,None,{}, {},T)
  self.assertFalse(unavailable["currentConfirmed"]);self.assertEqual(unavailable["best"],CR1)
 def test_promotion_after_official_closure_repeat_and_relegation(self):
  h=archive("2027-01",CR2)
  p=c.division_progress(None,CR1,group("2027-01","ended",CR2),h,T)
  self.assertEqual(p["counts"]["promotion"],1);self.assertEqual(p["transitions"]["2027-01"]["proof"],"officialDivisionAfterClosure")
  repeat=c.division_progress(p,CR1,group("2027-01","notInWar",CR2),h,T)
  self.assertEqual(repeat["transitions"],p["transitions"])
  h.update(archive("2027-02",CR1,"2027-02-08T12:00:00+00:00"))
  lower=c.division_progress(repeat,CR2,group("2027-02","ended",CR1),h,"2027-02-09T12:00:00+00:00")
  self.assertEqual(lower["counts"],{"promotion":1,"relegation":1,"maintien":0})
  self.assertEqual(lower["best"],CR1)
 def test_same_division_is_pending_until_next_consecutive_season(self):
  h=archive("2027-01",CR2)
  pending=c.division_progress(None,CR2,group("2027-01","ended",CR2),h,T)
  self.assertEqual(pending["counts"]["maintien"],0);self.assertEqual(pending["pendingSeasons"],["2027-01"])
  verified=c.division_progress(pending,CR2,group("2027-02","preparation",CR2),h,"2027-02-01T12:00:00+00:00")
  self.assertEqual(verified["counts"]["maintien"],1);self.assertEqual(verified["transitions"]["2027-01"]["proof"],"nextConsecutiveSeason")
  self.assertEqual(verified["pendingSeasons"],[])
 def test_skipped_season_no_inference(self):
  h=archive("2027-01",CR2)
  p=c.division_progress(None,CR2,group("2027-03","inWar",CR2),h,"2027-03-01T12:00:00+00:00")
  self.assertEqual(p["counts"]["maintien"],0);self.assertIn("2027-01",p["pendingSeasons"])
 def test_projection_or_unavailable_cannot_count(self):
  h=archive("2027-01",CR2);g=group("2027-01","inWar",CR2);g["standings"]=[{"rank":1,"tag":"#A"}]
  p=c.division_progress(None,CR2,g,h,T)
  self.assertFalse(p["transitions"])
  g["status"]="unavailable";p=c.division_progress(p,CR1,g,h,T)
  self.assertFalse(p["transitions"])
 def test_guard_does_not_allow_best_or_official_movement_to_disappear(self):
  h=archive("2027-01",CR2);p=c.division_progress(None,CR1,group("2027-01","ended",CR2),h,T)
  snapshot=full();snapshot['members']['cwlDivisionProgress']=p
  altered=copy.deepcopy(snapshot);altered['members']['cwlDivisionProgress']['transitions']={}
  with self.assertRaises(RuntimeError):live.validate_preserved(snapshot,altered)
  altered=copy.deepcopy(snapshot);altered['members']['cwlDivisionProgress']['best']=CR2
  with self.assertRaises(RuntimeError):live.validate_preserved(snapshot,altered)

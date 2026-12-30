import copy,json,unittest
import closure_evidence as c
import defense_archive as d
import defense_private_store as private
import sync_clan as sync
import sync_live as live
import cwl_group as cwl
from test_cwl_defense_archive import battle,snapshot,fake_fetch,group,OWN,OPP,KEY,END
AFTER="2026-12-30T17:09:00+00:00"
BEFORE="2026-12-30T17:07:00+00:00"

class ClosureEvidence(unittest.TestCase):
    def collect(self,raw,stamp=AFTER):
        calls=[]
        result=live.update_war(live.war_from_full(snapshot()),fake_fetch(raw,calls),stamp)
        self.assertEqual(len([p for p in calls if p.endswith("/currentwar")]),1)
        return result
    def test_terminal_complete(self):
        row=self.collect(battle())
        item=row["closureSchedule"][0]
        self.assertEqual((item["state"],item["offenseFinal"],item["defenseFinal"]),("warEnded",True,True))
        self.assertEqual(set(item),{"key","start","end","observed","state","offenseFinal","defenseFinal","retryAt","retryExhausted"})
        exported=private.strip(row);private.assert_public(exported)
        for t in ("#A1","#B1","defenseArchive","finalEvidence","roster","attacks"):
            self.assertNotIn(t,json.dumps(exported["closureSchedule"]))
    def test_commit_receipt_agrees_with_private_transaction(self):
        from test_cwl_private_defense_store import MockPrivate
        f=snapshot();store=MockPrivate({"full":f,"war":live.war_from_full(f)})
        old=store.read("war")
        row=live.update_war(old["war"],fake_fetch(battle(),[]),AFTER)
        store.publish({"war":row})
        self.assertTrue(store.records[KEY]["archive"]["coverage"]["final"])
        self.assertTrue(store.public_store.row["war"]["closureSchedule"][0]["defenseFinal"])
        private.assert_public(store.public_store.row)
        self.assertEqual(len(store.calls),2)
    def test_receipt_not_certified_when_private_conflict(self):
        from test_cwl_private_defense_store import MockPrivate
        f=snapshot();store=MockPrivate({"full":f,"war":live.war_from_full(f)})
        old=store.read("war")
        row=live.update_war(old["war"],fake_fetch(battle(),[]),AFTER)
        self.assertTrue(row["closureSchedule"][0]["defenseFinal"])
        # Conflicting facts in the final payload must be reflected after merge,
        # not certified from the provisional receipt.
        row["delta"][KEY][d.FIELD]["conflict"]=True
        store.publish({"war":row})
        self.assertFalse(store.records[KEY]["archive"]["coverage"]["final"])
        self.assertFalse(store.public_store.row["war"]["closureSchedule"][0]["defenseFinal"])
    def test_terminal_missing_defense(self):
        raw=battle();raw["opponent"]["members"][1]["attacks"]=[]
        item=self.collect(raw)["closureSchedule"][0]
        self.assertTrue(item["offenseFinal"]);self.assertFalse(item["defenseFinal"])
    def test_terminal_missing_offense(self):
        raw=battle();raw["clan"]["members"][1]["attacks"]=[]
        item=self.collect(raw)["closureSchedule"][0]
        self.assertFalse(item["offenseFinal"]);self.assertTrue(item["defenseFinal"])
    def test_missing_raw_count_not_inherited(self):
        raw=battle();del raw["clan"]["attacks"]
        item=self.collect(raw)["closureSchedule"][0]
        self.assertFalse(item["offenseFinal"])
    def test_state_before_end_not_certified(self):
        item=self.collect(battle(),BEFORE)["closureSchedule"][0]
        self.assertFalse(item["offenseFinal"]);self.assertFalse(item["defenseFinal"])
    def test_live_and_transition(self):
        row=self.collect(battle("inWar"),BEFORE);self.assertEqual(row["closureSchedule"][0]["state"],"inWar")
        row=live.update_war(row,fake_fetch({"state":"notInWar"},[]),AFTER);self.assertEqual(row["closureSchedule"],[])
        self.assertIn(KEY,row["delta"])
    def test_unavailable_never_certifies(self):
        from urllib.error import URLError
        old=self.collect(battle("inWar"),BEFORE)
        def fail(_):raise URLError("unavailable")
        row=live.update_war(old,fail,AFTER)
        self.assertEqual(row["closureSchedule"],old["closureSchedule"]);self.assertFalse(row["closureSchedule"][0]["defenseFinal"]);self.assertIn(KEY,row["delta"])
    def test_full_unavailable_retains_old_observation(self):
        old=self.collect(battle("inWar"),BEFORE)
        full=snapshot();full["members"].update(warStatus="unavailable",updatedAt=AFTER)
        row=live.war_from_full(full,old)
        self.assertEqual(row["closureSchedule"],old["closureSchedule"])
    def test_cwl_final_on_opponent_side(self):
        raw=battle(apm=1);raw["clan"],raw["opponent"]=raw["opponent"],raw["clan"]
        g=group(raw,time=AFTER)
        schedule=c.schedule({"cwlGroup":g},OWN)
        self.assertEqual(len(schedule),1);self.assertEqual(schedule[0]["key"],"LGC:#W")
        self.assertTrue(schedule[0]["offenseFinal"]);self.assertTrue(schedule[0]["defenseFinal"])
    def test_unrelated_cwl_not_reported(self):
        raw=battle(apm=1);g=group(raw,time=AFTER)
        g["matches"]["#W"]["clan"]["tag"]="#OTHER"
        self.assertEqual(c.schedule({"cwlGroup":g},OWN),[])
    def test_full_war_receipt_retains_certification(self):
        row=self.collect(battle())
        full=snapshot();full["members"].update(currentWar=row["currentWar"],updatedAt=AFTER,warUpdatedAt=AFTER)
        full["wars"]=row["delta"]
        self.assertEqual(live.war_from_full(full)["closureSchedule"],row["closureSchedule"])
    def test_retry_metadata_matches_collector(self):
        raw=battle(apm=1);g=group(raw,time=AFTER)
        m=g["matches"]["#W"];m["detailRetry"]={"attempts":3,"lastAt":AFTER}
        item=c.schedule({"cwlGroup":g},OWN)[0]
        self.assertTrue(item["retryExhausted"]);self.assertEqual(item["retryAt"],"2026-12-30T17:24:00+00:00")
    def test_real_cwl_retries_defense_only_on_existing_cooldown(self):
        raw=battle(apm=1)
        raw["opponent"]["members"][1]["attacks"]=[]
        group_raw={"state":"inWar","season":"2027-01","clans":[{"tag":OWN,"name":"A"},{"tag":OPP,"name":"B"}],"rounds":[{"warTags":["#W"]}]}
        calls=[]
        def fetch(path):
            calls.append(path)
            return copy.deepcopy(group_raw if path.endswith("leaguegroup") else raw)
        old=cwl.collect(fetch,OWN,clock=lambda:AFTER)
        self.assertTrue(cwl.details_complete(old["matches"]["#W"],OWN));self.assertFalse(c.defense_complete(old["matches"]["#W"],old["matches"]["#W"],OWN))
        raw=battle(apm=1)
        recovered=cwl.collect(fetch,OWN,old,clock=lambda:"2026-12-30T17:10:00+00:00")
        self.assertTrue(c.defense_complete(recovered["matches"]["#W"],recovered["matches"]["#W"],OWN))
        count=len([p for p in calls if p.endswith("%23W")])
        cwl.collect(fetch,OWN,recovered,clock=lambda:"2026-12-30T17:11:00+00:00")
        self.assertEqual(len([p for p in calls if p.endswith("%23W")]),count)

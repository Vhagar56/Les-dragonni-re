"""Private fixtures only; automatic suite uses the existing test_cwl*.py glob."""
import copy
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.error import URLError

import defense_archive as d
import cwl_group as c
import sync_clan as sync
import sync_live as live
from test_live_sync import MemoryStore

OWN = sync.CLAN_TAG.strip().upper()
OPP = "#TEST"
KEY = "20261229T170816.000Z"
END = "20261230T170816.000Z"
T0 = "2026-12-30T08:00:00+00:00"
T1 = "2026-12-30T08:05:00+00:00"
T2 = "2026-12-30T08:10:00+00:00"

def attack(order, attacker, defender, stars, destruction):
    return dict(order=order, attackerTag=attacker, defenderTag=defender,
                stars=stars, destructionPercentage=destruction)

def member(tag, th, attacks=()):
    return dict(tag=tag, name=tag, townhallLevel=th, attacks=list(attacks))

def battle(state="warEnded", apm=2, own=OWN, other=OPP):
    return dict(state=state, startTime=KEY, endTime=END, teamSize=2, attacksPerMember=apm,
        clan=dict(tag=own, name="Clan fictif", attacks=2, stars=5, destructionPercentage=90,
                  members=[member("#A1",13,[attack(1,"#A1","#B1",2,80)]),
                           member("#A2",14,[attack(3,"#A2","#B2",3,100)])]),
        opponent=dict(tag=other, name="Adversaire fictif", attacks=2, stars=3, destructionPercentage=50,
                      members=[member("#B1",15,[attack(2,"#B1","#A1",1,65)]),
                               member("#B2",14,[attack(4,"#B2","#A1",3,100)])]))

def snapshot(raw=None):
    raw=raw or battle("inWar")
    return {"members":{"updatedAt":T0,"clan":{"tag":OWN,"members":2},
              "members":[{"tag":"#A1"},{"tag":"#A2"}],"currentWar":sync.war_summary(raw),
              "warStatus":"available","warUpdatedAt":T0},
            "progress":{},"wars":{KEY:{"state":raw["state"],"summary":sync.war_summary(raw),"attacks":{}}}}

def fake_fetch(raw, calls):
    def fetch(path):
        calls.append(path)
        if path.endswith("/currentwar"):return copy.deepcopy(raw)
        if path.endswith("/leaguegroup"):return {"state":"notInWar"}
        if path.endswith("/warlog?limit=50"):return {"items":[]}
        if "/members?" in path:return {"items":[{"tag":"#A1","name":"A","trophies":100,"townHallLevel":13},{"tag":"#A2","name":"B","trophies":200,"townHallLevel":14}]}
        if path.startswith("/clans/"):return {"name":"Clan fictif","tag":OWN,"members":2}
        raise AssertionError("Unexpected call")
    return fetch

def group(raw, season="2027-01", war_tag="#W", time=T1):
    return {"status":"active","groupState":"inWar","season":season,"checkedAt":time,
            "clans":[{"tag":OWN,"name":"Clan fictif"},{"tag":OPP,"name":"Adversaire fictif"}],
            "rounds":[[war_tag]],"matches":{war_tag:c.normalize(raw,war_tag,season,1,{OWN,OPP},OWN,time)}}

class DefenseArchive(unittest.TestCase):
    def test_complete_repeated_target_and_untouched_village(self):
        a=d.capture(battle(),OWN,T1)
        self.assertEqual(a["coverage"],dict(status="complete",recorded=2,expected=2,final=True,attackedVillages=1))
        self.assertEqual(a["roster"]["#A2"]["townHall"],14)
        self.assertEqual(a["attacks"]["2"]["attackerTownHall"],15)
        self.assertNotIn("#B1",a["roster"])
        self.assertEqual({x["defender"] for x in a["attacks"].values()},{"#A1"})
    def test_live_and_zero_vs_unknown(self):
        raw=battle("inWar")
        self.assertFalse(d.capture(raw,OWN,T1)["coverage"]["final"])
        for p in raw["opponent"]["members"]:p["attacks"]=[]
        raw["opponent"].update(attacks=0,stars=0,destructionPercentage=0)
        a=d.capture(raw,OWN,T1)
        self.assertEqual(a["coverage"]["status"],"complete")
        self.assertEqual(a["coverage"]["attackedVillages"],0)
        del raw["opponent"]["attacks"]
        self.assertEqual(d.capture(raw,OWN,T1)["coverage"]["status"],"partial")
        raw["opponent"].pop("members")
        self.assertIsNone(d.capture(raw,OWN,T1))
    def test_partial_recovers_and_idempotent(self):
        raw=battle();raw["opponent"]["members"][1]["attacks"]=[]
        p=d.capture(raw,OWN,T1)
        self.assertEqual(p["coverage"]["status"],"partial")
        raw=battle();raw["opponent"]["members"][0]["attacks"]=[]
        merged=d.merge(p,d.capture(raw,OWN,T2),raw)
        self.assertTrue(merged["coverage"]["final"])
        self.assertEqual(d.merge(merged,merged,raw),merged)
    def test_unknown_hdv_and_score_mismatch(self):
        raw=battle();del raw["clan"]["members"][0]["townhallLevel"]
        self.assertEqual(d.capture(raw,OWN,T1)["coverage"]["status"],"partial")
        raw=battle();raw["opponent"]["stars"]=2
        self.assertEqual(d.capture(raw,OWN,T1)["coverage"]["status"],"partial")
        raw=battle();raw["opponent"]["destructionPercentage"]=49
        self.assertEqual(d.capture(raw,OWN,T1)["coverage"]["status"],"partial")
    def test_conflicting_order_preserves_first_and_excludes(self):
        raw=battle();before=d.capture(raw,OWN,T1)
        raw["opponent"]["members"][0]["attacks"][0]["stars"]=2
        after=d.merge(before,d.capture(raw,OWN,T2),raw)
        self.assertEqual(after["attacks"]["2"],before["attacks"]["2"])
        self.assertEqual(after["coverage"]["status"],"conflict")
        self.assertFalse(after["coverage"]["final"])
        self.assertTrue(d.merge(after,before,battle())["conflict"])
    def test_final_evidence_survives_missing_or_regressed_read(self):
        raw=battle();a=d.capture(raw,OWN,T1)
        self.assertTrue(a["coverage"]["final"])
        later=battle("inWar");later["opponent"].update(attacks=0,stars=0,destructionPercentage=0)
        for p in later["opponent"]["members"]:p["attacks"]=[]
        b=d.merge(a,d.capture(later,OWN,T2),later)
        self.assertTrue(b["coverage"]["final"])
        self.assertEqual(b["finalEvidence"],a["finalEvidence"])
        self.assertEqual(b["attacks"],a["attacks"])
        contradictory=battle();contradictory["opponent"]["stars"]=2
        conflict=d.merge(a,d.capture(contradictory,OWN,T2),contradictory)
        self.assertEqual(conflict["coverage"]["status"],"conflict")
        self.assertEqual(conflict["finalEvidence"],a["finalEvidence"])
    def test_duplicate_war_order_and_per_village_mismatch(self):
        raw=battle();raw["opponent"]["members"][0]["attacks"][0]["order"]=1
        self.assertTrue(d.capture(raw,OWN,T1)["conflict"])
        raw=battle();raw["clan"]["members"][0]["opponentAttacks"]=1
        self.assertTrue(d.capture(raw,OWN,T1)["conflict"])
        raw=battle();raw["clan"]["members"][1]["opponentAttacks"]=0
        self.assertTrue(d.capture(raw,OWN,T1)["coverage"]["final"])
    def test_fast_merge_never_replaces_final_evidence_with_regressed_score(self):
        base=snapshot()
        q=live.update_war(live.war_from_full(base),fake_fetch(battle(),[]),T1)
        ended=live.merge_archive(base,q)
        raw=battle("inWar")
        raw["opponent"].update(attacks=0,stars=0,destructionPercentage=0)
        for p in raw["opponent"]["members"]:p["attacks"]=[]
        q2=live.update_war(live.war_from_full(base),fake_fetch(raw,[]),T2)
        final=live.merge_archive(ended,q2)
        self.assertTrue(final["wars"][KEY][d.FIELD]["coverage"]["final"])
        self.assertEqual(final["wars"][KEY][d.FIELD]["finalEvidence"],ended["wars"][KEY][d.FIELD]["finalEvidence"])
    def test_reverse_orientation(self):
        raw=battle(apm=1);raw["clan"],raw["opponent"]=raw["opponent"],raw["clan"]
        a=d.capture(raw,OWN,T1,1)
        self.assertTrue(a["coverage"]["final"])
        self.assertEqual(a["opponentTag"],OPP)
    def test_invalid_attacks_and_extra_attacks_not_complete(self):
        for k,v in [("attackerTag","#INVALID"),("order",999),("stars",True),("destructionPercentage",101),("defenderTag",None)]:
            raw=battle();raw["opponent"]["members"][0]["attacks"][0][k]=v
            self.assertFalse(d.capture(raw,OWN,T1)["coverage"]["final"],k)
        raw=battle();raw["opponent"]["members"][0]["attacks"].append(attack(5,"#B1","#A2",0,0))
        self.assertFalse(d.capture(raw,OWN,T1)["coverage"]["final"])
    def test_quick_delta_recovery_and_next_war(self):
        base=snapshot();old=live.war_from_full(base)
        raw=battle("inWar");raw["opponent"]["members"][1]["attacks"]=[]
        calls=[];p=live.update_war(old,fake_fetch(raw,calls),T1)
        self.assertEqual(len(calls),2)
        self.assertEqual(p["delta"][KEY][d.FIELD]["coverage"]["status"],"partial")
        raw=battle();raw["opponent"]["members"][0]["attacks"]=[]
        q=live.update_war(p,fake_fetch(raw,[]),T2)
        self.assertTrue(q["delta"][KEY][d.FIELD]["coverage"]["final"])
        both=live.merge_archive(base,q)
        self.assertEqual(both["wars"][KEY][d.FIELD],q["delta"][KEY][d.FIELD])
        self.assertEqual(set(both["wars"][KEY]["attacks"]),{"1","3"})
        self.assertEqual(live.merge_archive(both,q),both)
        def fail(_):raise URLError("offline")
        failed=live.update_war(q,fail,"2026-12-30T08:15:00+00:00")
        self.assertEqual(failed["delta"],q["delta"])
        new=live.update_war(q,fake_fetch({"state":"notInWar"},[]),"2026-12-30T08:20:00+00:00")
        self.assertEqual(new["delta"],q["delta"])
    def test_full_reuses_quick_before_next_war_and_backup(self):
        base=snapshot();q=live.update_war(live.war_from_full(base),fake_fetch(battle(),[]),T1)
        store=MemoryStore({"full":base,"war":q})
        with tempfile.TemporaryDirectory() as folder:
            p=Path(folder);live.write_files(p,base)
            calls=[]
            with patch.object(sync,"API_TOKEN","fake"),patch.object(sync,"api_get",side_effect=fake_fetch({"state":"notInWar"},calls)):
                live.run("backup",store,p)
            self.assertEqual(len(calls),5)
            self.assertEqual(len(store.writes),1)
            actual=store.row["full"]["wars"][KEY]
            self.assertTrue(actual[d.FIELD]["coverage"]["final"])
            self.assertEqual(live.read_files(p)["wars"][KEY],actual)
            self.assertEqual(set(actual["attacks"]),{"1","3"})
            # Export/rollback preserves even when fast delta is empty.
            live.export_confirmed(store,p)
            self.assertEqual(live.read_files(p)["wars"][KEY][d.FIELD],actual[d.FIELD])
    def test_full_capture_preserves_active_defenses_and_offense_title(self):
        base=snapshot()
        with tempfile.TemporaryDirectory() as folder:
            p=Path(folder);live.write_files(p,base)
            calls=[]
            with patch.object(sync,"OUT",p/"members.json"),patch.object(sync,"API_TOKEN","fake"),patch.object(sync,"api_get",side_effect=fake_fetch(battle(),calls)):
                sync.main(public_only=False)
            full=live.read_files(p)
            a=full["wars"][KEY]
            self.assertTrue(a[d.FIELD]["coverage"]["final"])
            self.assertEqual(len(calls),5)
            self.assertEqual(sum(v["netStars"] for v in a["attacks"].values()),5)
            self.assertEqual([x.get("warStats",{}).get("attacks") for x in full["members"]["members"]],[1,1])
            stripped=copy.deepcopy(full);stripped["wars"][KEY].pop(d.FIELD)
            self.assertEqual(sync.honor_rank(full["wars"],"2026-12",full["members"]["members"]),sync.honor_rank(stripped["wars"],"2026-12",full["members"]["members"]))
    def test_defense_guard_refuses_lost_or_altered_facts(self):
        a=live.merge_archive(snapshot(),live.update_war(live.war_from_full(snapshot()),fake_fetch(battle(),[]),T1))
        live.validate_preserved(a,a)
        for field in ("roster","attacks"):
            b=copy.deepcopy(a);b["wars"][KEY][d.FIELD][field].clear()
            with self.assertRaises(RuntimeError):live.validate_preserved(a,b)
    def test_league_no_extra_fetch_and_no_other_clan_details(self):
        raw=battle(apm=1)
        g={"state":"ended","season":"2027-01","clans":[{"tag":OWN,"name":"Clan fictif"},{"tag":OPP,"name":"Adversaire fictif"}],"rounds":[{"warTags":["#W"]}]}
        calls=[]
        def fetch(path):
            calls.append(path)
            return copy.deepcopy(g if path.endswith("leaguegroup") else raw)
        first=c.collect(fetch,OWN,clock=lambda:T1)
        self.assertEqual(len(calls),2)
        self.assertTrue(first["matches"]["#W"][d.FIELD]["coverage"]["final"])
        calls.clear();second=c.collect(fetch,OWN,first,clock=lambda:T2)
        self.assertEqual(len(calls),1)
        self.assertEqual(first["matches"],second["matches"])
        outsider=c.normalize(raw,"#W","2027-01",1,{OWN,OPP},"#NOTOURS",T1)
        self.assertNotIn(d.FIELD,outsider)
    def test_league_archives_defense_even_when_existing_attack_complete(self):
        raw=battle(apm=1);g=group(raw)
        wars={};c.archive_own(g,wars,OWN)
        self.assertTrue(wars["cwl:#W"][d.FIELD]["coverage"]["final"])
        original=copy.deepcopy(wars);original["cwl:#W"].pop(d.FIELD)
        c.archive_own(g,original,OWN)
        self.assertEqual(original,wars)
        self.assertNotIn(KEY,wars)
        history=c.archive_closed_seasons({},None,{**g,"status":"inactive","groupState":"ended"},OWN)
        self.assertNotIn(d.FIELD,history["2027-01"]["matches"]["#W"])
    def test_league_fast_rollover_before_full(self):
        raw=battle(apm=1)
        jan=group(raw);feb=group(raw,season="2027-02",war_tag="#WF",time=T2)
        base=snapshot();old=live.war_from_full(base)
        old["cwlGroup"]=jan
        with patch.object(c,"collect",return_value=feb):
            quick=live.update_war(old,fake_fetch({"state":"notInWar"},[]),T2)
        self.assertIn(d.FIELD,quick["cwlClosedDetails"]["2027-01"]["matches"]["#W"])
        merged=live.merge_archive(base,quick)
        self.assertTrue(merged["wars"]["cwl:#W"][d.FIELD]["coverage"]["final"])
        self.assertTrue(merged["wars"]["cwl:#WF"][d.FIELD]["coverage"]["final"])
        self.assertEqual(merged["wars"]["cwl:#W"]["season"],"2027-01")
    def test_final_league_detail_retry_existing_only(self):
        raw=battle(apm=1)
        raw["clan"]["members"][1]["attacks"]=[]
        raw["opponent"]["members"][1]["attacks"]=[]
        g={"state":"ended","season":"2027-01","clans":[{"tag":OWN,"name":"Clan fictif"},{"tag":OPP,"name":"Adversaire fictif"}],"rounds":[{"warTags":["#W"]}]}
        calls=[]
        def fetch(path):
            calls.append(path);return copy.deepcopy(g if path.endswith("leaguegroup") else raw)
        first=c.collect(fetch,OWN,clock=lambda:T1)
        self.assertEqual(first["matches"]["#W"][d.FIELD]["coverage"]["status"],"partial")
        raw=battle(apm=1)
        calls.clear();second=c.collect(fetch,OWN,first,clock=lambda:T2)
        self.assertEqual(len(calls),2)
        self.assertTrue(second["matches"]["#W"][d.FIELD]["coverage"]["final"])
        calls.clear();c.collect(fetch,OWN,second,clock=lambda:T2)
        self.assertEqual(len(calls),1)

class IndependentAuditRegressions(unittest.TestCase):
    def test_p0_final_missing_count_fast_and_full(self):
        active = battle("inWar")
        partial_final = battle()
        del partial_final["opponent"]["attacks"]
        base = snapshot(active)
        first = live.update_war(live.war_from_full(base), fake_fetch(active, []), T1)
        second = live.update_war(first, fake_fetch(partial_final, []), T2)
        archive = second["delta"][KEY][d.FIELD]
        self.assertEqual(second["delta"][KEY]["summary"]["opponent"]["attacks"], 2)
        self.assertEqual(archive["coverage"]["status"], "partial")
        self.assertIsNone(archive["coverage"]["expected"])
        self.assertFalse(archive["coverage"]["final"])
        self.assertNotIn("finalEvidence", archive)
        combined = live.merge_archive(base, second)
        self.assertFalse(combined["wars"][KEY][d.FIELD]["coverage"]["final"])
        # Exact same missing-count case through the full collector and file backup.
        with tempfile.TemporaryDirectory() as folder:
            p = Path(folder)
            live.write_files(p, live.merge_archive(base, first))
            with patch.object(sync, "OUT", p/"members.json"), patch.object(sync, "API_TOKEN", "fake"), patch.object(sync, "api_get", side_effect=fake_fetch(partial_final, [])):
                sync.main(public_only=False)
            archive = live.read_files(p)["wars"][KEY][d.FIELD]
            self.assertEqual(archive["coverage"]["status"], "partial")
            self.assertNotIn("finalEvidence", archive)
        # A later explicit final observation confirms three attacks, one of
        # which produced 0 stars and 0% and would not change the aggregate.
        final = battle()
        final["opponent"]["members"][0]["attacks"].append(attack(5,"#B1","#A2",0,0))
        final["opponent"]["attacks"] = 3
        recovered = live.update_war(second, fake_fetch(final, []), "2026-12-30T08:15:00+00:00")
        a = recovered["delta"][KEY][d.FIELD]
        self.assertEqual(a["coverage"]["recorded"],3)
        self.assertTrue(a["coverage"]["final"])
        self.assertEqual(a["finalEvidence"]["expected"],3)

    def test_r3_audit_missing_opponents_preserves_zero_hit_proof(self):
        partial=battle("inWar")
        del partial["opponent"]["members"]
        partial["opponent"].update(attacks=1,stars=0,destructionPercentage=0)
        partial["clan"]["members"][1].update(opponentAttacks=1,
            bestOpponentAttack=attack(4,"#B2","#A2",0,0))
        first=d.capture(partial,OWN,T1)
        self.assertEqual(first["coverage"]["status"],"partial")
        self.assertEqual(first["coverage"]["recorded"],0)
        self.assertEqual(first["villageEvidence"]["#A2"]["countLowerBound"],1)
        self.assertEqual(first["villageEvidence"]["#A2"]["bestLowerBound"],[0,0])
        final=battle()
        for p in final["opponent"]["members"]:p["attacks"]=[]
        final["opponent"].update(attacks=0,stars=0,destructionPercentage=0)
        alone=d.capture(final,OWN,T2)
        self.assertTrue(alone["coverage"]["final"])
        merged=d.merge(first,alone,final)
        self.assertEqual(merged["coverage"]["status"],"conflict")
        self.assertFalse(merged["coverage"]["final"])
        base=snapshot()
        q=live.update_war(live.war_from_full(base),fake_fetch(partial,[]),T1)
        q2=live.update_war(q,fake_fetch(final,[]),T2)
        a=live.merge_archive(base,q2)["wars"][KEY][d.FIELD]
        self.assertEqual(a["coverage"]["status"],"conflict")
        self.assertFalse(a["coverage"]["final"])

    def test_r3_best_reference_order_cannot_be_substituted(self):
        partial=battle("inWar")
        del partial["opponent"]["members"]
        partial["clan"]["members"][0]["bestOpponentAttack"]=attack(5,"#B1","#A1",1,65)
        a=d.capture(partial,OWN,T1)
        self.assertEqual(a["bestReferences"]["5"]["attacker"],"#B1")
        final=battle()
        merged=d.merge(a,d.capture(final,OWN,T2),final)
        self.assertFalse(merged["coverage"]["final"])
        self.assertEqual(merged["coverage"]["status"],"conflict")
        bad=copy.deepcopy(a);bad["bestReferences"].clear()
        with self.assertRaises(RuntimeError):d.validate_preserved({KEY:{d.FIELD:a}},{KEY:{d.FIELD:bad}})

    def test_r3_individual_proof_without_hdv_is_still_saved(self):
        raw=battle("inWar")
        del raw["opponent"]["members"]
        raw["clan"]["members"]=[{"tag":"#A1","opponentAttacks":1,"bestOpponentAttack":attack(2,"#B1","#A1",0,0)}]
        a=d.capture(raw,OWN,T1)
        self.assertEqual(a["coverage"]["status"],"partial")
        self.assertEqual(a["villageEvidence"]["#A1"]["countLowerBound"],1)
        self.assertFalse(a["coverage"]["final"])

    def test_p0_explicit_final_proof_without_rosters_can_confirm_or_conflict(self):
        active=battle("inWar")
        a=d.capture(active,OWN,T1)
        ended=battle()
        del ended["clan"]["members"]; del ended["opponent"]["members"]
        b=d.capture(ended,OWN,T2)
        self.assertEqual(b["coverage"]["status"],"partial")
        self.assertTrue(d.merge(a,b,ended)["coverage"]["final"])
        changed=copy.deepcopy(ended)
        changed["opponent"]["attacks"]=3
        c=d.merge(d.merge(a,b,ended),d.capture(changed,OWN,T2),changed)
        self.assertFalse(c["coverage"]["final"])
        self.assertEqual(c["coverage"]["status"],"conflict")

    def test_p0_warlog_or_inherited_summary_cannot_certify(self):
        active = battle("inWar")
        archive = {"summary":sync.war_summary(active),"attacks":{}}
        d.retain(archive,d.capture(active,OWN,T1))
        # A presentation summary closed by the existing journal has inherited counts.
        archive["summary"]["state"] = "warEnded"
        d.retain(archive)
        self.assertFalse(archive[d.FIELD]["coverage"]["final"])
        self.assertEqual(archive[d.FIELD]["coverage"]["status"],"partial")
        self.assertNotIn("finalEvidence",archive[d.FIELD])

    def test_p0_partial_final_village_count_contradiction_after_merge(self):
        first = battle()
        first["opponent"]["members"][1]["attacks"] = []
        first["clan"]["members"][0]["opponentAttacks"] = 1
        second = battle()
        second["opponent"]["members"][0]["attacks"] = []
        p = d.capture(first,OWN,T1)
        q = d.capture(second,OWN,T2)
        self.assertEqual(p["coverage"]["status"],"partial")
        self.assertEqual(q["coverage"]["status"],"partial")
        a = d.merge(p,q,second)
        self.assertEqual(a["coverage"]["status"],"conflict")
        self.assertFalse(a["coverage"]["final"])
        self.assertEqual(a["villageEvidence"]["#A1"]["finalCount"],1)
        self.assertEqual(a["coverage"]["recorded"],2)

    def test_p0_best_on_unattacked_village_is_conflict_even_zero(self):
        for stars,destruction in [(2,77),(0,0)]:
            raw = battle()
            raw["clan"]["members"][1]["bestOpponentAttack"] = attack(6,"#B1","#A2",stars,destruction)
            a = d.capture(raw,OWN,T1)
            self.assertFalse(a["coverage"]["final"])
            self.assertEqual(a["coverage"]["status"],"conflict")

    def test_p0_partial_best_contradiction_after_merge(self):
        first = battle()
        first["opponent"]["members"][1]["attacks"] = []
        first["clan"]["members"][1]["bestOpponentAttack"] = attack(5,"#B1","#A2",0,0)
        second = battle()
        second["opponent"]["members"][0]["attacks"] = []
        a=d.merge(d.capture(first,OWN,T1),d.capture(second,OWN,T2),second)
        self.assertFalse(a["coverage"]["final"])
        self.assertEqual(a["coverage"]["status"],"conflict")

    def test_p0_good_partial_claims_and_live_growth_merge(self):
        first=battle("inWar")
        first["opponent"]["members"][1]["attacks"]=[]
        first["opponent"].update(attacks=1,stars=1,destructionPercentage=32.5)
        first["clan"]["members"][0].update(opponentAttacks=1,bestOpponentAttack=attack(2,"#B1","#A1",1,65))
        second=battle()
        second["opponent"]["members"][0]["attacks"]=[]
        second["clan"]["members"][0].update(opponentAttacks=2,bestOpponentAttack=attack(4,"#B2","#A1",3,100))
        second["clan"]["members"][1]["opponentAttacks"]=0
        a=d.merge(d.capture(first,OWN,T1),d.capture(second,OWN,T2),second)
        self.assertTrue(a["coverage"]["final"])
        self.assertEqual(a["villageEvidence"]["#A1"]["finalCount"],2)
        self.assertEqual(a["villageEvidence"]["#A1"]["bestLowerBound"],[3,100])
        self.assertEqual(d.merge(a,a,second),a)
        # The old live claim is not treated as an exact final value.
        self.assertEqual(a["coverage"]["status"],"complete")

    def test_p1_missing_defender_roster_keeps_rows(self):
        raw=battle()
        del raw["clan"]["members"]
        a=d.capture(raw,OWN,T1)
        self.assertEqual(a["coverage"]["recorded"],2)
        self.assertFalse(a["coverage"]["final"])
        self.assertEqual(a["roster"],{})
        full=battle();full["opponent"]["members"][0]["attacks"]=[]
        self.assertTrue(d.merge(a,d.capture(full,OWN,T2),full)["coverage"]["final"])

    def test_p0_guard_prevents_loss_of_individual_evidence(self):
        raw=battle()
        raw["clan"]["members"][0]["opponentAttacks"]=2
        a=d.capture(raw,OWN,T1)
        old={KEY:{d.FIELD:a}}
        for field in ("countLowerBound","finalCount"):
            new=copy.deepcopy(old)
            del new[KEY][d.FIELD]["villageEvidence"]["#A1"][field]
            with self.assertRaises(RuntimeError):d.validate_preserved(old,new)

    def test_cwl_final_cache_does_not_invent_complete_defense(self):
        raw=battle(apm=1)
        raw["opponent"]["members"][1]["attacks"]=[]
        g={"state":"ended","season":"2027-01","clans":[{"tag":OWN,"name":"Clan fictif"},{"tag":OPP,"name":"Adversaire fictif"}],"rounds":[{"warTags":["#W"]}]}
        calls=[]
        def fetch(path):
            calls.append(path)
            return copy.deepcopy(g if path.endswith("leaguegroup") else raw)
        first=c.collect(fetch,OWN,clock=lambda:T1)
        self.assertTrue(c.details_complete(first["matches"]["#W"],OWN))
        self.assertFalse(first["matches"]["#W"][d.FIELD]["coverage"]["final"])
        calls.clear()
        raw=battle(apm=1)
        second=c.collect(fetch,OWN,first,clock=lambda:T2)
        self.assertEqual(len(calls),1)
        wars={}
        c.archive_own(second,wars,OWN)
        self.assertEqual(wars["cwl:#W"][d.FIELD]["coverage"]["status"],"partial")
        self.assertFalse(wars["cwl:#W"][d.FIELD]["coverage"]["final"])

if __name__ == "__main__":
    unittest.main()

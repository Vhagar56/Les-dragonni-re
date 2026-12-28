import copy
import unittest
from urllib.error import HTTPError, URLError
from urllib.parse import unquote
import cwl_group as c
import sync_clan as sync
import sync_live as live
from unittest.mock import patch

T="2027-01-03T10:00:00+00:00"
OWN="#A"
def team(tag,stars=0,destruction=0,attacks=0):
    return {"tag":tag,"name":{"#A":"Dragonnière"}.get(tag,tag),"stars":stars,"destructionPercentage":destruction,"attacks":attacks,"members":[]}
def war(a,b,as_=20,bs=18,ad=60,bd=55,state="warEnded"):
    return {"state":state,"teamSize":15,"startTime":"20270102T070000.000Z","endTime":"20270103T070000.000Z","clan":team(a,as_,ad,10),"opponent":team(b,bs,bd,10)}
def fixture():
    group={"state":"inWar","season":"2027-01","clans":[team(x) for x in ["#A","#B","#C","#D"]],"rounds":[{"warTags":["#W1","#W2"]},{"warTags":["#W3","#W4"]},{"warTags":["#0","#0"]}]}
    wars={"#W1":war("#A","#B",24,24,80,70),"#W2":war("#C","#D",27,25,90,82),"#W3":war("#A","#C",10,8,35,25,"inWar"),"#W4":war("#B","#D",0,0,0,0,"preparation")}
    return group,wars
class Collector:
    def __init__(self):self.g,self.w=fixture();self.calls=[]
    def __call__(self,path):
        self.calls.append(path)
        if path.endswith("leaguegroup"):return copy.deepcopy(self.g)
        w=self.w[unquote(path.rsplit("/",1)[1])]
        if isinstance(w,Exception):raise w
        return copy.deepcopy(w)

def collect(f,old=None,ts=T,force=True):
    return c.collect(f,OWN,old,clock=lambda:ts,force=force)

class TestCWL(unittest.TestCase):
    def test_all_known_wars_and_actual_round(self):
        f=Collector();g=collect(f)
        self.assertTrue(g["complete"]);self.assertEqual(len(g["matches"]),4)
        self.assertFalse(any("%230" in p for p in f.calls))
        self.assertEqual(g["matches"]["#W3"]["round"],2)
        self.assertEqual(g["matches"]["#W2"]["observedAt"],T)
        self.assertEqual(g["standings"][0]["tag"],"#C") # other-clan result counts
        self.assertEqual(g["standings"][0]["totalStars"],45)
        a=next(x for x in g["standings"] if x["tag"]==OWN)
        self.assertEqual((a["stars"],a["bonus"],a["totalStars"]),(34,10,44))
        self.assertFalse(g["verifiedInGame"])
    def test_final_immutable_and_refresh_active(self):
        f=Collector();g=collect(f);f.calls=[]
        f.w["#W2"]=URLError("must not fetch")
        nextg=collect(f,g,"2027-01-03T10:05:00+00:00")
        self.assertEqual(nextg["matches"]["#W2"],g["matches"]["#W2"])
        self.assertFalse(any("%23W2" in p for p in f.calls))
        self.assertTrue(any("%23W3" in p for p in f.calls))
    def test_missing_known_hides_ranks_and_retains_score(self):
        f=Collector();g=collect(f);f.w["#W3"]=URLError("off")
        partial=collect(f,g,"2027-01-03T10:05:00+00:00")
        self.assertFalse(partial["complete"]);self.assertEqual(partial["standings"],[])
        self.assertEqual(partial["matches"]["#W3"],g["matches"]["#W3"])
    def test_partial_round_with_placeholders(self):
        f=Collector();f.g["rounds"][1]["warTags"][1]="#0"
        self.assertFalse(collect(f)["complete"])
    def test_bonus_only_final_and_draw(self):
        f=Collector();f.w["#W1"]=war("#A","#B",20,20,60,60)
        g=collect(f);a=next(x for x in g["standings"] if x["tag"]==OWN)
        self.assertEqual(a["bonus"],0)
        self.assertEqual(a["totalStars"],30)
    def test_destruction_tiebreak_and_shared_rank(self):
        f=Collector();f.w["#W1"]=war("#A","#B",20,20,60,60)
        f.w["#W2"]=war("#C","#D",20,20,50,45,"inWar")
        f.w["#W3"]=war("#A","#C",0,0,0,0,"preparation")
        g=collect(f)
        self.assertEqual([r["tag"] for r in g["standings"]],["#A","#B","#C","#D"])
        self.assertEqual([r["rank"] for r in g["standings"]],[1,1,3,4])
    def test_duplicate_pair_rejected(self):
        f=Collector();f.w["#W3"]=war("#A","#B")
        self.assertEqual(collect(f)["status"],"unavailable")
    def test_end_and_inactive_throttle(self):
        f=Collector();g=collect(f)
        f.g["state"]="notInWar"
        end=collect(f,g);self.assertEqual(end["status"],"inactive");self.assertEqual(end["matches"],g["matches"])
        f.calls=[];self.assertEqual(collect(f,end,force=False),end);self.assertEqual(f.calls,[])
    def test_error_not_false_end(self):
        f=Collector();g=collect(f)
        def fail(_):raise URLError("off")
        failed=collect(fail,g);self.assertEqual(failed["status"],"unavailable");self.assertEqual(failed["groupState"],"inWar")
    def test_404_requires_confirmation_after_active_group(self):
        f=Collector();g=collect(f)
        def fail(path):raise HTTPError(path,404,"none",None,None)
        self.assertEqual(collect(fail)["status"],"inactive")
        first=collect(fail,g,"2027-01-03T10:05:00+00:00")
        self.assertEqual(first["status"],"unavailable")
        self.assertEqual(first["groupState"],"inWar")
        self.assertEqual(first["matches"],g["matches"])
        immediate=collect(fail,first,"2027-01-03T10:05:10+00:00")
        self.assertEqual(immediate["status"],"unavailable")
        second=collect(fail,immediate,"2027-01-03T10:10:00+00:00")
        self.assertEqual(second["status"],"inactive")
    def test_403_429_break_absence_confirmation(self):
        f=Collector();g=collect(f)
        def fail(code):
            def request(path):raise HTTPError(path,code,"none",None,None)
            return request
        first=collect(fail(404),g,"2027-01-03T10:05:00+00:00")
        for code in (403,429):
            failed=collect(fail(code),first,"2027-01-03T10:10:00+00:00")
            self.assertEqual(failed["status"],"unavailable")
            self.assertEqual(failed["absenceChecks"],0)
            again=collect(fail(404),failed,"2027-01-03T10:15:00+00:00")
            self.assertEqual(again["status"],"unavailable")
    def test_recovery_after_missing_group_keeps_active_and_final_cache(self):
        f=Collector();g=collect(f)
        def fail(path):raise HTTPError(path,404,"none",None,None)
        first=collect(fail,g,"2027-01-03T10:05:00+00:00")
        recovered=collect(f,first,"2027-01-03T10:10:00+00:00")
        self.assertEqual(recovered["status"],"active")
        self.assertTrue(recovered["complete"])
        self.assertEqual({k:v for k,v in recovered["matches"]["#W1"].items() if k != "detailRetry"},g["matches"]["#W1"])
    def test_incomplete_preparation_is_not_a_score(self):
        f=Collector();f.w["#W4"].get("clan").pop("stars")
        self.assertFalse(collect(f)["complete"])
    def test_classic_archive_preserved(self):
        f=Collector();g=collect(f);classic={"classic":{"state":"warEnded","attacks":{"1":{"stars":3,"netStars":3}}}}
        original=copy.deepcopy(classic);c.archive_own(g,classic,OWN)
        self.assertEqual(classic["classic"],original["classic"])
        self.assertEqual(set(classic),{"classic","cwl:#W1","cwl:#W3"})
        self.assertNotIn("cwl:#W2",classic)
    def test_finished_season_must_be_complete(self):
        f=Collector();f.g["state"]="ended";g=collect(f)
        self.assertEqual(g["status"],"inactive");self.assertFalse(g["complete"])
    def test_quick_merge_only_cwl(self):
        f=Collector();g=collect(f)
        full={"members":{"updatedAt":T,"clan":{"tag":OWN},"members":[],"monthlyHonors":{"2026-12":{"winner":"x"}}},"wars":{},"progress":{}}
        war={"delta":{},"cwlGroup":g}
        with patch.object(sync,"CLAN_TAG",OWN):
            merged=live.merge_archive(full,war)
        self.assertEqual(merged["members"]["monthlyHonors"],full["members"]["monthlyHonors"])
        self.assertTrue(all(k.startswith("cwl:") for k in merged["wars"]))
        self.assertEqual(merged["members"]["cwlGroup"],g)

class TestDivision(unittest.TestCase):
    def test_api_league_confirmed_from_clan_only(self):
        league={"id":123,"name":"Crystal League II"}
        self.assertEqual(sync.official_war_league(league),league)
        self.assertIsNone(sync.official_war_league({"id":123,"name":""}))
        self.assertIsNone(sync.official_war_league({"league":{"id":123,"name":"Crystal League II"}}))

    def test_only_official_icon_url_permitted(self):
        league={"id":123,"name":"Titan League II","iconUrls":{"medium":"https://example.com/fake.png","small":"https://api-assets.clashofclans.com/leagues/fixture.png"}}
        self.assertEqual(sync.official_war_league(league)["iconUrl"],league["iconUrls"]["small"])
        league["iconUrls"]={"medium":"https://[malformed"}
        self.assertNotIn("iconUrl",sync.official_war_league(league))

    def test_group_division_is_not_rewritten_by_quick_refresh(self):
        f=Collector();g=collect(f)
        g["division"]={"id":123,"name":"Crystal League II"}
        refreshed=collect(f,g,"2027-01-03T10:05:00+00:00")
        self.assertEqual(refreshed["division"],g["division"])
        f.g["season"]="2027-02"
        self.assertNotIn("division",collect(f,refreshed,"2027-02-03T10:00:00+00:00"))

if __name__=="__main__":unittest.main()

class ExactDestruction(unittest.TestCase):
    def test_rounding_does_not_invent_a_tiebreak(self):
        # 30-player wars: 33.33+33.33+33.34 and 33.33+33.33+33.33
        # correspond to the same three integer scores of 1000 per war.
        clans=[{"tag":"#A","name":"A"},{"tag":"#B","name":"B"}]
        matches={}
        for i,pct in enumerate([33.33,33.33,33.34]):
            matches[str(i)]={"state":"warEnded","teamSize":30,
                "clan":{"tag":"#A","stars":10,"destructionPercentage":pct},
                "opponent":{"tag":"#B","stars":10,"destructionPercentage":33.33}}
        rows=c.ranking(clans,matches)
        self.assertEqual([x["rank"] for x in rows],[1,1])
        self.assertEqual([x["destructionTotal"] for x in rows],[100,100])
        self.assertEqual([x["bonus"] for x in rows],[0,0])

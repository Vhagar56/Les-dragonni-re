import json, tempfile, unittest
from pathlib import Path
from unittest.mock import patch
import sync_clan as sync

class CommandementSync(unittest.TestCase):
    def test_summary_status_score_zero_and_missing(self):
        full = {"state":"preparation","startTime":"20261222T090000.000Z","endTime":"20261223T090000.000Z","teamSize":10,"attacksPerMember":2,"clan":{"name":"Clan A","stars":0,"attacks":0,"destructionPercentage":0},"opponent":{"name":"Clan B","badgeUrls":{"medium":"https://api-assets.clashofclans.com/badges/200/test.png"}}}
        summary = sync.war_summary(full)
        self.assertEqual(summary["clan"]["stars"], 0)
        self.assertNotIn("stars",summary["opponent"])
        self.assertEqual(summary["opponent"]["badgeUrl"], full["opponent"]["badgeUrls"]["medium"])
        self.assertEqual(sync.war_summary({"state":"notInWar"})["state"],"notInWar")
        self.assertNotIn("badgeUrl",sync.war_summary({"clan":{"badgeUrls":{"medium":"https://example.com/a.png"}}})["clan"])
    def test_sync_archive_preparation_and_offline(self):
        war={"state":"preparation","startTime":"20261222T090000.000Z","endTime":"20261223T090000.000Z","teamSize":10,"attacksPerMember":2,"clan":{"name":"Clan A","stars":0,"members":[]},"opponent":{"name":"Clan B"}}
        def api(path):
            if path.endswith("/currentwar"):return war
            if path.endswith("/leaguegroup"):return {"rounds":[]}
            if "/members?" in path:return {"items":[{"name":"A","tag":"#A","trophies":4}]}
            return {"name":"Clan A","members":1,"clanPoints":40}
        with tempfile.TemporaryDirectory() as d:
            out=Path(d)/"members.json"
            out.write_text(json.dumps({"updatedAt":"2026-12-20T20:00:00Z","clan":{"members":2,"clanPoints":45}}))
            with patch.object(sync,"OUT",out),patch.object(sync,"API_TOKEN","test"),patch.object(sync,"api_get",side_effect=api):
                sync.main()
            prev=json.loads(out.read_text());self.assertEqual(prev["currentWar"]["opponent"]["name"],"Clan B");self.assertEqual(prev["clanHistory"]["2026-12-20"]["members"],2)
            archived=json.loads((Path(d)/"wars.json").read_text());self.assertEqual(archived[war["startTime"]]["summary"]["state"],"preparation");self.assertEqual(archived[war["startTime"]]["attacks"],{})
            def offline(path):
                if path.endswith("/currentwar"):raise TimeoutError()
                return api(path)
            with patch.object(sync,"OUT",out),patch.object(sync,"API_TOKEN","test"),patch.object(sync,"api_get",side_effect=offline):
                sync.main()
            result=json.loads(out.read_text());self.assertEqual(result["warStatus"],"unavailable");self.assertNotIn("currentWar",result)
            self.assertEqual(json.loads((Path(d)/"wars.json").read_text()),archived)

    def test_warlog_exact_match_unmatched_and_retention(self):
        tag = sync.CLAN_TAG.strip().upper()
        start = "20261210T183133.000Z"
        match = {"result":"win","endTime":"20261211T183133.000Z","teamSize":20,
                 "clan":{"tag":tag,"name":"Clan de test","stars":51,"destructionPercentage":90.1},
                 "opponent":{"tag":"#TEST1","name":"Adversaire fictif A","stars":48,"destructionPercentage":89.0}}
        unmatched = dict(match, endTime="20261212T183134.000Z", opponent={"tag":"#TEST2","name":"Adversaire fictif B","stars":50})
        invalid = dict(match, endTime="20261213T183133.000Z", clan={"tag":"#OTHER"}, opponent={"tag":"#BAD","name":"Mauvais clan"})
        league = dict(match, endTime="20261214T183133.000Z", result=None)
        attacks = {"1":{"tag":"#P","stars":3,"netStars":3}}
        wars = {start:{"state":"inWar","attacks":attacks.copy()},
                "20261211T183133.000Z":{"state":"inWar","attacks":{}}}
        result=sync.reconcile_warlog(wars, [], [match, unmatched,invalid,league], tag)
        self.assertEqual(len(result),2)
        self.assertEqual(wars[start]["summary"]["opponent"]["name"],"Adversaire fictif A")
        self.assertEqual(wars[start]["summary"]["clan"]["stars"],51)
        self.assertEqual(wars[start]["state"],"warEnded")
        self.assertEqual(wars[start]["attacks"],attacks)
        self.assertNotIn("summary",wars["20261211T183133.000Z"])
        self.assertNotIn("archiveStartTime",result[0])
        self.assertEqual(result[1]["archiveStartTime"],start)
        self.assertEqual(sync.reconcile_warlog(wars,result,[],tag),result)

    def test_warlog_does_not_override_conflicting_opponent(self):
        tag=sync.CLAN_TAG.strip().upper()
        start="20261210T183133.000Z"
        wars={start:{"state":"inWar","attacks":{},"summary":{"opponent":{"tag":"#KNOWN","name":"Nom déjà vérifié"}}}}
        log={"endTime":"20261211T183133.000Z","result":"lose","clan":{"tag":tag},"opponent":{"tag":"#DIFFERENT","name":"Autre clan"}}
        result=sync.reconcile_warlog(wars,[],[log],tag)
        self.assertNotIn("archiveStartTime",result[0])
        self.assertEqual(wars[start]["summary"]["opponent"]["name"],"Nom déjà vérifié")

    def test_one_second_rounding_requires_corroborating_score_and_attacks(self):
        tag=sync.CLAN_TAG.strip().upper()
        start="20261210T183133.000Z"
        wars={start:{"state":"inWar","attacks":{"1":{"netStars":3}}}}
        match={"endTime":"20261211T183134.000Z","result":"win","clan":{"tag":tag,"stars":3,"attacks":1},"opponent":{"tag":"#B","name":"Adversaire fictif"}}
        result=sync.reconcile_warlog(wars,[],[match],tag)
        self.assertEqual(result[0]["archiveStartTime"],start)
        bad={start:{"state":"inWar","attacks":{"1":{"netStars":2}}}}
        self.assertNotIn("archiveStartTime",sync.reconcile_warlog(bad,[],[match],tag)[0])

    def test_delayed_end_requires_complete_fingerprint_and_unique_match(self):
        tag = sync.CLAN_TAG.strip().upper()
        start = "20261210T180000.000Z"
        def archive():
            return {start: {"state": "inWar", "attacks": {
                "1": {"tag": "#P", "defender": "#D1", "stars": 2, "destruction": 80, "netStars": 2},
                "2": {"tag": "#P", "defender": "#D1", "stars": 3, "destruction": 100, "netStars": 1},
                "3": {"tag": "#Q", "defender": "#D2", "stars": 2, "destruction": 92, "netStars": 2},
            }}}
        entry = {"endTime": "20261211T185300.000Z", "result": "win", "teamSize": 2,
                 "clan": {"tag": tag, "name": "Clan test", "stars": 5, "attacks": 3, "destructionPercentage": 96},
                 "opponent": {"tag": "#RIVAL", "name": "Adversaire vérifié", "stars": 4}}
        wars = archive()
        result = sync.reconcile_warlog(wars, [], [entry], tag)
        self.assertEqual(result[0]["archiveStartTime"], start)
        self.assertEqual(wars[start]["summary"]["opponent"]["name"], "Adversaire vérifié")
        self.assertEqual(wars[start]["state"], "warEnded")
        self.assertEqual(sync.reconcile_warlog(wars, result, [], tag), result)
        for changes in ({"destructionPercentage": 95.5}, {"attacks": 4}, {"stars": 4}):
            with self.subTest(changes=changes):
                invalid = dict(entry, clan={**entry["clan"], **changes})
                bad = archive()
                self.assertNotIn("archiveStartTime", sync.reconcile_warlog(bad, [], [invalid], tag)[0])
                self.assertNotIn("summary", bad[start])
        incomplete = archive()
        incomplete[start]["attacks"].pop("3")
        self.assertNotIn("archiveStartTime", sync.reconcile_warlog(incomplete, [], [entry], tag)[0])
        too_late = dict(entry, endTime="20261211T200100.000Z")
        self.assertNotIn("archiveStartTime", sync.reconcile_warlog(archive(), [], [too_late], tag)[0])
        ambiguous = dict(entry, endTime="20261211T190000.000Z", opponent={"tag": "#RIVAL2", "name": "Autre adversaire"})
        bad = archive()
        self.assertTrue(all("archiveStartTime" not in row for row in sync.reconcile_warlog(bad, [], [entry, ambiguous], tag)))
        self.assertNotIn("summary", bad[start])

    def test_two_second_clock_skew_with_partial_attacks(self):
        tag = sync.CLAN_TAG.strip().upper()
        start = "20261221T010412.000Z"
        wars = {start: {"state": "warEnded", "attacks": {"1": {"netStars": 3}}}}
        entry = {"endTime": "20261222T010414.000Z", "result": "win",
                 "clan": {"tag": tag, "stars": 3, "attacks": 2},
                 "opponent": {"tag": "#RIVAL", "name": "Adversaire vérifié"}}
        result = sync.reconcile_warlog(wars, [], [entry], tag)
        self.assertEqual(result[0]["archiveStartTime"], start)
        self.assertEqual(wars[start]["summary"]["opponent"]["name"], "Adversaire vérifié")
        self.assertEqual(len(wars[start]["attacks"]), 1)

class MonthlyHonors(unittest.TestCase):
    def test_timezone_boundary_finalization_and_immutability(self):
        from datetime import datetime
        members=[{"tag":"#A","name":"A"},{"tag":"#B","name":"B"}]
        attacks={str(i):{"tag":"#A","stars":3,"netStars":3,"destruction":100} for i in range(1,5)}
        old={"state":"warEnded","summary":{"endTime":"20261231T225900.000Z","clan":{"attacks":4}},"attacks":attacks}
        next_month={"state":"warEnded","summary":{"endTime":"20261231T230000.000Z","clan":{"attacks":4}},"attacks":{str(i):{"tag":"#B","stars":3,"netStars":3,"destruction":100} for i in range(1,5)}}
        wars={"20261230T225900.000Z":old,"20261230T230000.000Z":next_month}
        def payload(ts,ok=True):
            return {"updatedAt":ts,"members":members,"warStatus":"available","warLogStatus":"available" if ok else "unavailable","warLog":[]}
        prev={"updatedAt":"2026-12-31T22:59:00+00:00","members":members}
        early=payload("2027-01-01T18:59:00+00:00")
        sync.settle_honors(prev,early,wars,datetime.fromisoformat(early["updatedAt"]))
        self.assertEqual(early["monthlyHonors"],{})
        offline=payload("2027-01-01T19:00:00+00:00",False)
        sync.settle_honors(early,offline,wars,datetime.fromisoformat(offline["updatedAt"]))
        self.assertEqual(offline["monthlyHonors"],{})
        official=payload("2027-01-01T19:01:00+00:00")
        sync.settle_honors(offline,official,wars,datetime.fromisoformat(official["updatedAt"]))
        result=official["monthlyHonors"]["2026-12"]
        self.assertEqual(result["rows"][0]["tag"],"#A")
        self.assertEqual(result["rows"][0]["score"],100)
        self.assertEqual(result["wars"],1)
        later=payload("2027-01-02T00:00:00+00:00")
        sync.settle_honors(official,later,{},datetime.fromisoformat(later["updatedAt"]))
        self.assertEqual(later["monthlyHonors"]["2026-12"],result)

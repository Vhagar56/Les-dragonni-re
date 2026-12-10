import unittest, tempfile, json
from pathlib import Path
from unittest.mock import patch
import sync_clan as sync

class SyncTest(unittest.TestCase):
    def test_war_contributions(self):
        members=[{"tag":"#A","name":"A","trophies":100},{"tag":"#B","name":"B","trophies":200}]
        war={"state":"warEnded","startTime":"20261209T120000.000Z","clan":{"members":[
            {"tag":"#A","attacks":[{"order":1,"stars":2,"destructionPercentage":80,"defenderTag":"#X"}]},
            {"tag":"#B","attacks":[{"order":2,"stars":3,"destructionPercentage":100,"defenderTag":"#X"}]}
        ]}}
        def api(path):
            if path.endswith("/currentwar"): return war
            if path.endswith("/leaguegroup"): return {"rounds":[]}
            if "/members?" in path: return {"items":members}
            return {"name":"Test","members":2}
        with tempfile.TemporaryDirectory() as d:
            out=Path(d)/"members.json"
            with patch.object(sync,"OUT",out),patch.object(sync,"API_TOKEN","test"),patch.object(sync,"api_get",side_effect=api):
                sync.main()
                sync.main()
            result=json.loads(out.read_text())
            a,b=result["members"]
            self.assertEqual(a["warStats"]["netStars"],2)
            self.assertEqual(b["warStats"]["netStars"],1)
            self.assertEqual(b["warStats"]["stars"],3)
            self.assertEqual(b["warStats"]["attacks"],1)
            self.assertEqual(b["warStats"]["triples"],1)
            self.assertTrue((Path(d)/"progress.json").exists())
            self.assertTrue((Path(d)/"wars.json").exists())

if __name__=="__main__":
    unittest.main()

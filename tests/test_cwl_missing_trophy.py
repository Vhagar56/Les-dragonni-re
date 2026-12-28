"""Regression: an otherwise valid snapshot without trophy observations must not
crash because a datetime import only happened inside the trophy loop."""
import json,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
import sync_clan as sync
from test_live_sync import battle,full,T1

class MissingTrophies(unittest.TestCase):
    def test_war_and_archives_survive_missing_trophy_observation(self):
        prev=full(T1)
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            for name,obj in prev.items():(root/(name+'.json')).write_text(json.dumps(obj))
            def api(path):
                if path.endswith('/members?limit=50'):return {'items':[{'tag':'#A','name':'A'}]}
                if path.endswith('/currentwar'):return battle()
                if path.endswith('/warlog?limit=50'):return {'items':[]}
                if path.endswith('/currentwar/leaguegroup'):return {'state':'notInWar'}
                if path.startswith('/clans/'):return {'tag':sync.CLAN_TAG,'name':'Dragonnière','members':1}
                raise AssertionError(path)
            with patch.object(sync,'OUT',root/'members.json'),patch.object(sync,'API_TOKEN','fixture-only'),patch.object(sync,'api_get',side_effect=api):
                sync.main()
            result=json.loads((root/'members.json').read_text())
            self.assertEqual(result['warStatus'],'available')
            self.assertEqual(result['members'][0]['warStats']['attacks'],1)
            self.assertNotIn('weeklyProgress',result['members'][0])
            self.assertEqual(json.loads((root/'progress.json').read_text()),prev['progress'])

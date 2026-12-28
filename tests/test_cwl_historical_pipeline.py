"""Private end-to-end harness: real collector logic, local files and in-memory store.
Only the official API transport and database are substituted, never production."""
import copy
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from datetime import datetime, timedelta, timezone
from test_live_sync import full, MemoryStore, KEY
from test_cwl_historical_seed import ROOT, OWN, SEED
import cwl_group as c
import sync_clan as sync
import sync_live as live

class HistoricalPipeline(unittest.TestCase):
    def exercise(self, seed):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d); directory=root/'data'; directory.mkdir()
            if seed:
                (root/'cwl_historical_seed.json').write_bytes((ROOT/'cwl_historical_seed.json').read_bytes())
            base=full("2026-12-23T08:00:00+00:00")
            base['members']['clan']['tag']=OWN
            base['members']['monthlyHonors']={'2026-11':{'month':'2026-11','status':'awarded','rows':[{'tag':'#A'}]}}
            live.write_files(directory, base)
            db=MemoryStore({'full':base,'war':live.war_from_full(base)})
            calls=[]
            def fetch(path):
                calls.append(path)
                if path.endswith('/members?limit=50'):
                    return {'items':[{'tag':'#A','name':'Test','trophies':1200}]}
                if path.endswith('/currentwar'):
                    return {'state':'notInWar'}
                if path.endswith('/warlog?limit=50'):
                    return {'items':[]}
                if path.endswith('/currentwar/leaguegroup'):
                    return {'state':'notInWar'}
                if path.startswith('/clans/') and '/' not in path[len('/clans/'):]:
                    return {'tag':OWN,'name':'Dragonnière','clanLevel':7,'members':1,'clanPoints':1200,'warLeague':{'id':48000006,'name':'Silver League I'}}
                raise AssertionError('Unexpected API request '+path)
            real_update=live.update_war
            def quicker(old):
                ts=(datetime.fromisoformat(old['checkedAt'])+timedelta(microseconds=1)).isoformat()
                return real_update(old,fetch=fetch,stamp=ts)
            with patch.object(sync,'API_TOKEN','fixture-only'), patch.object(sync,'api_get',side_effect=fetch), patch.object(live,'update_war',side_effect=quicker):
                self.assertEqual(live.run('full',db,directory),'available')
                first=copy.deepcopy(db.row['full'])
                self.assertEqual(len(db.writes),1)
                self.assertEqual(live.run('war',db,directory),'available')
                self.assertEqual(len(db.writes),2)
                self.assertEqual(set(db.writes[-1][0]),{'war'})
                self.assertEqual(live.run('export-confirmed',db,directory),'exported')
                self.assertEqual(len(db.writes),2)
                self.assertEqual(live.read_files(directory)['members']['monthlyHonors'],base['members']['monthlyHonors'])
                self.assertEqual(live.run('backup',db,directory),'available')
                self.assertEqual(len(db.writes),3)
            return first, db.row['full'], calls

    def test_seed_survives_full_fast_backup_and_export_without_extra_requests(self):
        first,last,calls=self.exercise(True)
        control_first,control_last,control_calls=self.exercise(False)
        self.assertEqual(calls,control_calls)
        self.assertFalse(any('clanwarleagues/wars' in p for p in calls))
        self.assertEqual(len(calls),12)
        for actual,control in ((first,control_first),(last,control_last)):
            self.assertEqual(actual['members']['monthlyHonors'],control['members']['monthlyHonors'])
            self.assertEqual(actual['members']['warLog'],control['members']['warLog'])
            self.assertEqual({k:v for k,v in actual['wars'].items() if not k.startswith('cwl:')},control['wars'])
            self.assertEqual(actual['members']['members'][0].get('warStats'),control['members']['members'][0].get('warStats'))
            self.assertEqual(actual['members']['cwlHistory'],SEED['cwlHistory'])
            self.assertEqual(len([k for k in actual['wars'] if k.startswith('cwl:')]),14)
            self.assertEqual(sum(len(w['attacks']) for k,w in actual['wars'].items() if k.startswith('cwl:')),250)
            self.assertEqual(actual['members']['cwlCoverage']['partialSeasons'],['2026-11','2026-12'])
            self.assertEqual(sum(r['officialSummary']['totalStars'] for r in actual['members']['cwlHistory'].values()),1137)
        self.assertEqual(first['members']['cwlHistory'],last['members']['cwlHistory'])

if __name__=='__main__':unittest.main()

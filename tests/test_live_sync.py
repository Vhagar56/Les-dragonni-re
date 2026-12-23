import copy
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.error import URLError
import sync_live as live
import sync_clan as sync

TAG = sync.CLAN_TAG.strip().upper()
T0 = "2026-12-23T08:00:00+00:00"
T1 = "2026-12-23T08:05:00+00:00"
T2 = "2026-12-23T08:10:00+00:00"
T3 = "2026-12-23T08:15:00+00:00"
KEY = "20261223T070000.000Z"
END = "20261224T070000.000Z"

def battle(state="inWar", key=KEY, attacks=(1,)):
    return {"state": state, "startTime": key, "endTime": END,
            "clan": {"tag": TAG, "name": "Dragonnière", "stars": len(attacks)*3, "members": [
              {"tag":"#A","name":"A","attacks":[{"order": n,"stars":3,"destructionPercentage":100,"defenderTag":"#B"} for n in attacks]}]},
            "opponent":{"tag":"#X","name":"Adversaire de test","stars":0}}

def full(stamp=T0):
    return {"members":{"updatedAt":stamp,"clan":{"tag":TAG,"members":1},"members":[{"tag":"#A"}],
                       "currentWar":sync.war_summary(battle()),"warStatus":"available","warUpdatedAt":stamp},
            "progress":{"#A":{"2026-12-23":1}},
            "wars":{KEY:{"state":"inWar","summary":sync.war_summary(battle()),"attacks":{"1":{"tag":"#A","stars":3,"destruction":100,"defender":"#B","netStars":3}}}}}

class MemoryStore:
    def __init__(self,row): self.row=copy.deepcopy(row);self.writes=[]
    def read(self,columns="full,war"): return None if self.row is None else {k:copy.deepcopy(self.row[k]) for k in columns.split(",")}
    def publish(self,row,bootstrap=False):
        self.writes.append((copy.deepcopy(row),bootstrap))
        if self.row is None:self.row={}
        self.row.update(copy.deepcopy(row))

class LiveSync(unittest.TestCase):
    def test_quick_relevé_keeps_existing_attacks_and_full_version(self):
        old=live.war_from_full(full())
        updated=live.update_war(old,lambda _:battle(attacks=(2,)),T1)
        self.assertEqual(updated["fullUpdatedAt"],T0)
        self.assertEqual(updated["warUpdatedAt"],T1)
        self.assertEqual(set(updated["delta"][KEY]["attacks"]),{"1","2"})
        self.assertEqual(updated["delta"][KEY]["attacks"]["2"]["netStars"],0)
        self.assertEqual(set(old["delta"][KEY]["attacks"]),{"1"})
        merged=live.merge_archive(full(),updated)
        self.assertEqual(set(merged["wars"][KEY]["attacks"]),{"1","2"})
    def test_failure_retains_delta_and_never_fabricates_live_score(self):
        old=live.update_war(live.war_from_full(full()),lambda _:battle(attacks=(1,2)),T1)
        def fail(_):raise URLError("unavailable")
        result=live.update_war(old,fail,T2)
        self.assertEqual(result["warStatus"],"unavailable")
        self.assertNotIn("currentWar",result)
        self.assertNotIn("warUpdatedAt",result)
        self.assertEqual(result["delta"],old["delta"])
        recovery=live.update_war(result,lambda _:battle(attacks=(3,)),T3)
        self.assertEqual(set(recovery["delta"][KEY]["attacks"]),{"1","2","3"})
    def test_new_war_carries_previous_archive(self):
        old=live.update_war(live.war_from_full(full()),lambda _:battle("warEnded",attacks=(1,2)),T1)
        newkey="20261224T070000.000Z"
        new=live.update_war(old,lambda _:battle("preparation",key=newkey,attacks=()),T2)
        self.assertEqual(new["currentWar"]["startTime"],newkey)
        self.assertEqual(new["delta"][KEY]["state"],"warEnded")
        self.assertEqual(old["delta"][KEY],new["delta"][KEY])
    def test_rejects_wrong_clan_and_regressing_clock(self):
        old=live.war_from_full(full())
        wrong=battle();wrong["clan"]["tag"]="#WRONG"
        result=live.update_war(old,lambda _:wrong,T1)
        self.assertEqual(result["warStatus"],"unavailable")
        with self.assertRaises(ValueError): live.update_war(old,lambda _:battle(),"2026-12-23T07:00:00Z")
    def test_bootstrap_full_and_archive_fail_closed(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d);live.write_files(path,full());db=MemoryStore(None)
            def sync_ok():
                fixture=live.read_files(path);fixture["members"]["updatedAt"]=T3;fixture["members"]["warUpdatedAt"]=T3;live.write_files(path,fixture)
            with patch.object(sync,"main",side_effect=sync_ok):
                live.run("full",db,path)
            self.assertTrue(db.writes[0][1]);self.assertEqual(db.row["full"]["members"]["updatedAt"],T3)
            # Restore Git backup at older time; quick archive contains new attack.
            live.write_files(path,full())
            db.row["war"]=live.update_war(db.row["war"],lambda _:battle(attacks=(2,)),"2026-12-23T08:20:00Z")
            def broken_sync():
                fixture=live.read_files(path);fixture["members"]["updatedAt"]="2026-12-23T08:30:00Z";fixture["wars"]={};live.write_files(path,fixture)
            original=copy.deepcopy(db.row);writes=len(db.writes)
            with patch.object(sync,"main",side_effect=broken_sync):
                with self.assertRaises(RuntimeError):live.run("full",db,path)
            self.assertEqual(db.row,original);self.assertEqual(len(db.writes),writes)
    def test_store_outage_does_not_fall_back_to_old_git(self):
        class Offline:
            def read(self,*a):raise URLError("offline")
        with tempfile.TemporaryDirectory() as d:
            path=Path(d);live.write_files(path,full())
            with patch.object(sync,"main") as main:
                with self.assertRaises(URLError):live.run("full",Offline(),path)
                main.assert_not_called()
            self.assertEqual(live.read_files(path),full())
    def test_war_only_needs_no_full_download(self):
        db=MemoryStore({"full":full(),"war":live.war_from_full(full())})
        with patch.object(live,"update_war",return_value=live.update_war(db.row["war"],lambda _:battle(attacks=(2,)),T1)):
            with patch.object(sync,"main") as main:
                live.run("war",db,Path("unused"));main.assert_not_called()
        self.assertEqual(set(db.writes[0][0]),{"war"})
        self.assertEqual(db.row["full"],full())

    def test_confirmed_store_never_calls_direct_cache_writer(self):
        row={"war":live.war_from_full(full())}
        store=object.__new__(live.Store)
        with patch.object(store,"request") as request, patch.object(store,"read",return_value=row) as read, patch.dict(live.os.environ,{"CLAN_KV_ENABLED":"true","CF_KV_TOKEN":"test-only"}), patch("subprocess.run") as publish:
            store.publish(row)
            request.assert_called_once()
            read.assert_called_once_with("war",public=True)
            publish.assert_not_called()

    def test_unconfirmed_store_never_publishes_cache(self):
        row={"war":live.war_from_full(full())}
        store=object.__new__(live.Store)
        with patch.object(store,"request"), patch.object(store,"read",return_value=None), patch("subprocess.run") as publish:
            with self.assertRaises(RuntimeError):store.publish(row)
            publish.assert_not_called()

    def test_rollback_export_keeps_quick_war_and_full_timestamp(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d);live.write_files(path,full(T0))
            latest=full(T1);latest["members"]["monthlyHonors"]={"2026-11":{"tag":"#A"}}
            war=live.update_war(live.war_from_full(latest),lambda _:battle(attacks=(2,)),T2)
            db=MemoryStore({"full":latest,"war":war})
            self.assertEqual(live.run("export-confirmed",db,path),"exported")
            saved=live.read_files(path)
            self.assertEqual(saved["members"]["updatedAt"],T1)
            self.assertEqual(saved["members"]["warUpdatedAt"],T2)
            self.assertEqual(saved["members"]["currentWar"],war["currentWar"])
            self.assertEqual(set(saved["wars"][KEY]["attacks"]),{"1","2"})
            self.assertEqual(saved["members"]["monthlyHonors"],latest["members"]["monthlyHonors"])
            self.assertFalse(db.writes)

    def test_rollback_export_refuses_older_source_and_incompatible_war(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d);latest=full(T2);live.write_files(path,latest)
            old=full(T1);db=MemoryStore({"full":old,"war":live.war_from_full(old)})
            with self.assertRaises(RuntimeError):live.run("export-confirmed",db,path)
            self.assertEqual(live.read_files(path),latest)
            db.row={"full":latest,"war":live.war_from_full(old)}
            with self.assertRaises(RuntimeError):live.run("export-confirmed",db,path)
            self.assertEqual(live.read_files(path),latest)
            self.assertFalse(db.writes)

if __name__=="__main__":unittest.main()

"""Private wire/checkout checks, fabricated data only."""
import copy
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.error import URLError

import defense_archive as d
import defense_private_store as private
import sync_live as live
import sync_clan as sync
from test_cwl_defense_archive import OWN,KEY,T0,T1,T2,battle,snapshot,fake_fetch,group,attack


class FakePublic:
    def __init__(self,row):
        self.row=copy.deepcopy(row)
        self.read_count=0
    def read(self,columns="full,war",public=False):
        assert public
        self.read_count+=1
        return {k:copy.deepcopy(self.row[k]) for k in columns.split(",")}


class MockPrivate(private.PrivateStore):
    def __init__(self, row):
        super().__init__(FakePublic(row),"https://example.invalid","fictitious")
        self.records={}
        self.calls=[]
        self.fail=False
    def rpc(self,name,args):
        self.calls.append((name,copy.deepcopy(args)))
        public=self.public_store.row
        expected={"fullAt":public["full"]["members"]["updatedAt"],"warAt":public["war"]["checkedAt"]}
        if self.fail:
            raise URLError("offline")
        if name.endswith("_read"):
            row=copy.deepcopy(public if args["p_include_full"] else {"war":public["war"]})
            return {"row":row,"expected":expected,"archives":copy.deepcopy(self.records)}
        assert args["p_expected"]==expected
        private.assert_public(args["p_row"])
        updates=args["p_archives"]
        for key,entry in updates.items():
            prior=self.records.get(key)
            assert entry["expectedRevision"]==(prior["revision"] if prior else None)
        for key,entry in updates.items():
            self.records[key]={"archive":entry["archive"],"revision":(entry["expectedRevision"] or 0)+1}
        self.public_store.row.update(copy.deepcopy(args["p_row"]))
        return {"updated":len(updates),"committed":True}


class PrivateDefense(unittest.TestCase):
    def setup_db(self):
        full=snapshot()
        return MockPrivate({"full":full,"war":live.war_from_full(full)})
    def test_quick_private_wire_and_final_readback(self):
        store=self.setup_db()
        raw=battle("inWar")
        raw["opponent"]["members"][1]["attacks"]=[]
        raw["clan"]["members"][0]["opponentAttacks"]=2
        old=store.read("war")
        active=live.update_war(old["war"],fake_fetch(raw,[]),T1)
        store.publish({"war":active})
        self.assertIn(KEY,store.records)
        self.assertEqual(store.records[KEY]["archive"]["coverage"]["status"],"partial")
        private.assert_public(store.public_store.row)
        self.assertEqual(store.public_store.read_count,1)
        self.assertEqual(len(store.calls),2)
        again=store.read("war")
        final=live.update_war(again["war"],fake_fetch(battle(),[]),T2)
        store.publish({"war":final})
        self.assertTrue(store.records[KEY]["archive"]["coverage"]["final"])
        self.assertEqual(store.records[KEY]["revision"],2)
        private.assert_public(store.public_store.row)
        self.assertEqual(store.public_store.read_count,2)

    def test_full_and_backup_keep_private_out_of_git_checkout(self):
        store=self.setup_db()
        old=store.read("war")
        final=live.update_war(old["war"],fake_fetch(battle(),[]),T1)
        store.publish({"war":final})
        previous=copy.deepcopy(store.records[KEY])
        with tempfile.TemporaryDirectory() as folder:
            p=Path(folder)
            live.write_files(p,snapshot())
            old_out=sync.OUT
            raw=battle()
            with patch.object(sync,"API_TOKEN","fake"),patch.object(sync,"api_get",side_effect=fake_fetch({"state":"notInWar"},[])):
                out=private.run_isolated("backup",store,p,live.run,live.read_files,live.write_files)
            self.assertEqual(out,"available")
            self.assertEqual(sync.OUT,old_out)
            private.assert_public(live.read_files(p))
            private.assert_public(store.public_store.row)
            self.assertEqual(store.records[KEY],previous)
            self.assertNotIn(d.FIELD,(p/"wars.json").read_text())
            self.assertEqual(set(live.read_files(p)["wars"][KEY]["attacks"]),{"1","3"})

    def test_private_stage_failure_leaves_checkout_and_public_intact(self):
        store=self.setup_db()
        original=copy.deepcopy(store.public_store.row)
        with tempfile.TemporaryDirectory() as folder:
            p=Path(folder)
            live.write_files(p,snapshot())
            before=live.read_files(p)
            store.fail=True
            with patch.object(sync,"main") as main:
                with self.assertRaises(URLError):private.run_isolated("full",store,p,live.run,live.read_files,live.write_files)
                main.assert_not_called()
            self.assertEqual(live.read_files(p),before)
            self.assertEqual(store.public_store.row,original)

    def test_public_preview_cli_does_not_save_defense_data(self):
        with tempfile.TemporaryDirectory() as folder:
            p=Path(folder)
            live.write_files(p,snapshot())
            with patch.object(sync,"OUT",p/"members.json"),patch.object(sync,"API_TOKEN","fake"),patch.object(sync,"api_get",side_effect=fake_fetch(battle(),[])):
                sync.main(public_only=True)
            out=live.read_files(p)
            private.assert_public(out)
            self.assertEqual(set(out["wars"][KEY]["attacks"]),{"1","3"})

    def test_cwl_group_rollover_copies_are_deduplicated_and_stripped(self):
        raw=battle(apm=1)
        g=group(raw)
        row={"full":snapshot(),"war":live.war_from_full(snapshot())}
        row["full"]["members"]["cwlGroup"]=copy.deepcopy(g)
        row["war"]["cwlGroup"]=copy.deepcopy(g)
        row["war"]["cwlClosedDetails"]={"2027-01":{"season":"2027-01","matches":copy.deepcopy(g["matches"])}}
        c=private.changes(row,{})
        self.assertEqual(set(c),{"cwl:#W"})
        self.assertTrue(c["cwl:#W"]["archive"]["coverage"]["final"])
        pub=private.strip(row)
        private.assert_public(pub)
        self.assertNotIn(d.FIELD,json.dumps(pub))
        hydrated=private.hydrate(pub,{"cwl:#W":{"revision":1,"archive":c["cwl:#W"]["archive"]}})
        self.assertEqual(private.changes(hydrated,{"cwl:#W":{"revision":1,"archive":c["cwl:#W"]["archive"]}}),{})
        self.assertEqual(private.strip(hydrated),pub)

    def test_git_backup_guard_refuses_raw_nested_data_before_push(self):
        import test_commit_backup
        fixture=test_commit_backup.CommitBackup()
        fixture.setUp()
        try:
            fixture.set_data(5)
            old=fixture.run_git("rev-parse","origin/main")
            path=fixture.repo/"data"/"wars.json"
            path.write_text(json.dumps({KEY:{"nested":[{d.FIELD:d.capture(battle(),OWN,T1)}]}}))
            result=fixture.backup("false")
            self.assertNotEqual(result.returncode,0)
            self.assertIn("interdite dans Git",result.stderr)
            self.assertEqual(fixture.run_git("rev-parse","origin/main"),old)
            self.assertEqual(fixture.run_git("rev-parse","HEAD"),old)
        finally:
            fixture.tearDown()

    def test_unrecognized_private_location_fails_closed(self):
        a=d.capture(battle(),OWN,T1)
        with self.assertRaises(RuntimeError):private.changes({"war":{"unexpected":{d.FIELD:a}}},{})
        with self.assertRaises(RuntimeError):private.assert_public({"list":[{d.FIELD:a}]})

    def test_private_archives_absent_from_row_are_not_deleted(self):
        a=d.capture(battle(),OWN,T1)
        prev={KEY:{"revision":7,"archive":a}}
        self.assertEqual(private.changes({"full":snapshot()},prev),{})


if __name__=="__main__":unittest.main()

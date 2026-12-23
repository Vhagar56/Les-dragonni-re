import os
import shutil
import subprocess
import tempfile
import unittest
from datetime import datetime,timezone
from pathlib import Path
from sync_schedule import latest_daily_slot

ROOT=Path(__file__).resolve().parents[1]
class CommitBackup(unittest.TestCase):
    def run_git(self,*args):
        return subprocess.run(['git',*args],cwd=self.repo,check=True,capture_output=True,text=True).stdout.strip()
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.root=Path(self.temp.name);self.repo=self.root/"checkout";self.repo.mkdir()
        subprocess.run(["git","init","--bare",str(self.root/"origin")],check=True,capture_output=True)
        self.run_git("init","-b","main")
        self.run_git("config","user.name","fixture")
        self.run_git("config","user.email","fixture@example.invalid")
        self.run_git("remote","add","origin",str(self.root/"origin"))
        for d in ("data","qa"):(self.repo/d).mkdir()
        for f in ("members","wars","progress"):(self.repo/"data"/(f+".json")).write_text('{"baseline":true}')
        (self.repo/"sync_clan.py").write_text("# original\n")
        shutil.copy(ROOT/"sync_schedule.py",self.repo/"sync_schedule.py")
        shutil.copy(ROOT/"qa"/"commit_backup.sh",self.repo/"qa"/"commit_backup.sh")
        self.run_git("add",".");self.run_git("commit","-m","fixture genesis");self.run_git("push","-u","origin","main")
    def tearDown(self):self.temp.cleanup()
    def set_data(self,value):
        for f in ("members","wars","progress"):(self.repo/"data"/(f+".json")).write_text('{"snapshot":'+str(value)+'}')
        (self.repo/"sync_clan.py").write_text("# proxy temporary\n")
    def backup(self,publish,attempts=0):
        env={**os.environ,"PAGES_PUBLISH":publish,"DAILY_SLOT":latest_daily_slot(datetime.now(timezone.utc)).isoformat(),"TRANSITION_ATTEMPTS":str(attempts)}
        return subprocess.run(["sh","qa/commit_backup.sh"],cwd=self.repo,env=env,capture_output=True,text=True)
    def test_skip_then_publish_then_skip_preserves_origin_and_marker(self):
        self.set_data(1);r=self.backup("false");self.assertEqual(r.returncode,0,r.stderr)
        self.assertTrue(self.run_git("log","-1","--format=%s").startswith("[CF-Pages-Skip]"))
        self.assertFalse((self.repo/"qa"/"pages_fallback_attempt.json").exists())
        self.assertEqual(self.run_git("show","origin/main:data/members.json"),'{"snapshot":1}')
        self.set_data(2);r=self.backup("true",1);self.assertEqual(r.returncode,0,r.stderr)
        self.assertFalse(self.run_git("log","-1","--format=%s").startswith("[CF-Pages-Skip]"))
        payload=self.run_git("show","origin/main:qa/pages_fallback_attempt.json")
        self.assertIn('"transition_attempts": 1',payload)
        self.set_data(3);r=self.backup("false");self.assertEqual(r.returncode,0,r.stderr)
        self.assertEqual(self.run_git("show","origin/main:qa/pages_fallback_attempt.json"),payload)
        for f in ("members","wars","progress"):
            self.assertEqual(self.run_git("show","origin/main:data/"+f+".json"),'{"snapshot":3}')
        self.assertEqual(self.run_git("show","origin/main:sync_clan.py"),"# original")
    def test_invalid_decision_fails_without_commit(self):
        self.set_data(4);before=self.run_git("rev-parse","HEAD")
        self.assertNotEqual(self.backup("unknown").returncode,0)
        self.assertEqual(self.run_git("rev-parse","HEAD"),before)

if __name__=="__main__":unittest.main()

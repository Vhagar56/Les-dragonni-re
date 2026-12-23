import unittest
from datetime import datetime, timezone, timedelta
from sync_schedule import decide, latest_slot,latest_daily_slot,plan,WAR,FULL,BACKUP

def utc(v):return datetime.fromisoformat(v).astimezone(timezone.utc)
def marker(now,attempts=0):return {"daily_slot":latest_daily_slot(now).isoformat(),"transition_attempts":attempts}

class Schedule(unittest.TestCase):
    def simulate(self,policy):
        count={"war":0,"full":0,"backup":0,"publish":0}
        at=utc("2026-12-23T00:00:00+00:00")
        gitstamp=latest_slot(at,policy).isoformat()
        m=marker(at) if policy=="quota-conserving" else None
        for h in range(24):
            for minute in (2,7,12,17,22,27,32,37,42,47,52,57):
                cron=WAR if minute in (2,12,17,27,32,42,47,57) else BACKUP if minute==52 else next(iter(FULL))
                now=datetime(2026,12,23,h,minute,tzinfo=timezone.utc)
                result=plan(cron,None,now,gitstamp,m,policy)
                mode=result["mode"];count[mode]+=1
                if mode=="backup":
                    gitstamp=(now+timedelta(seconds=30)).isoformat()
                    if result["pages_publish"]:
                        count["publish"]+=1
                        m={"daily_slot":result["daily_slot"],"transition_attempts":result["transition_attempts"]}
        return count
    def test_exact_cadence_and_caps(self):
        for policy,expected in [("hourly-transition",{"war":192,"full":72,"backup":24,"publish":2}),("quota-conserving",{"war":192,"full":92,"backup":4,"publish":1})]:
            got=self.simulate(policy)
            self.assertEqual(got,expected)
            self.assertEqual(got["war"]+(got["full"]+got["backup"])*2,384)
    def test_missed_backup_recovered_at_next_full_not_war(self):
        now=utc("2026-12-23T19:07:00+00:00")
        old="2026-12-23T12:55:00+00:00"
        previous=marker(utc("2026-12-22T19:00:00+00:00"),2)
        p=plan(next(iter(FULL)),None,now,old,previous,"quota-conserving")
        self.assertEqual(p["mode"],"backup");self.assertTrue(p["pages_publish"])
        self.assertEqual(decide(WAR,None,now,old,"quota-conserving"),"war")
    def test_missed_daily_recovers_next_backup_and_no_repeat_attempt(self):
        now=utc("2026-12-24T00:52:00+00:00")
        previous=marker(utc("2026-12-22T19:00:00+00:00"),2)
        p=plan(BACKUP,None,now,"2026-12-23T18:55:00+00:00",previous,"quota-conserving")
        self.assertEqual(p["mode"],"backup");self.assertTrue(p["pages_publish"])
        attempted={"daily_slot":p["daily_slot"],"transition_attempts":p["transition_attempts"]}
        p=plan(BACKUP,None,utc("2026-12-24T06:52:00+00:00"),"2026-12-24T00:53:00+00:00",attempted,"quota-conserving")
        self.assertEqual(p["mode"],"backup");self.assertFalse(p["pages_publish"])
    def test_midnight_and_manual(self):
        now=utc("2026-12-23T00:07:00+00:00")
        self.assertEqual(latest_slot(now,"hourly-transition"),utc("2026-12-22T23:52:00+00:00"))
        self.assertEqual(latest_slot(now,"quota-conserving"),utc("2026-12-22T18:52:00+00:00"))
        self.assertTrue(plan("","backup",now,"bad",marker(now,2),"quota-conserving")["pages_publish"])
        self.assertFalse(plan("","full",now,"bad",marker(now,2),"quota-conserving")["pages_publish"])
        with self.assertRaises(ValueError):decide("","unknown",now,"bad")
    def test_missing_marker_fail_closed_and_no_automatic_monthly_reset(self):
        now=utc("2027-01-01T18:52:00+00:00")
        p=plan(BACKUP,None,now,"2027-01-01T12:53:00+00:00",None,"quota-conserving")
        self.assertEqual(p["mode"],"backup");self.assertFalse(p["pages_publish"])
        p=plan(BACKUP,None,now,"2027-01-01T12:53:00+00:00",marker(now,2),"hourly-transition")
        self.assertFalse(p["pages_publish"])
        invalid=plan(BACKUP,None,now,"2027-01-01T12:53:00+00:00",marker(now,-1),"quota-conserving")
        self.assertEqual(invalid["mode"],"backup");self.assertFalse(invalid["pages_publish"]);self.assertFalse(invalid["marker_valid"])
        self.assertEqual(plan(WAR,None,now,"bad",{},"quota-conserving")["mode"],"war")

if __name__=="__main__":unittest.main()

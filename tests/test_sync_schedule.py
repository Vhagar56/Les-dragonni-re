import unittest
from datetime import datetime, timezone
from sync_schedule import decide, latest_slot, WAR, FULL, BACKUP

def utc(v):return datetime.fromisoformat(v).astimezone(timezone.utc)

class Schedule(unittest.TestCase):
    def test_exact_nominal_cadence(self):
        expected={"war":0,"full":0,"backup":0}
        for h in range(24):
            for m in (2,7,12,17,22,27,32,37,42,47,52,57):
                cron=WAR if m in (2,12,17,27,32,42,47,57) else BACKUP if m==52 and h in (0,6,12,18) else next(iter(FULL))
                at=datetime(2026,12,23,h,m,tzinfo=timezone.utc)
                mode=decide(cron,None,at,latest_slot(at).isoformat())
                expected[mode]+=1
        self.assertEqual(expected,{"war":192,"full":92,"backup":4})
        self.assertEqual(expected["war"]+(expected["full"]+expected["backup"])*2,384)

    def test_missed_backup_recovered_at_next_full_not_war(self):
        now=utc("2026-12-23T07:07:00+00:00")
        old="2026-12-23T00:55:00+00:00"
        new="2026-12-23T06:55:00+00:00"
        self.assertEqual(decide(next(iter(FULL)),None,now,old),"backup")
        self.assertEqual(decide(WAR,None,now,old),"war")
        self.assertEqual(decide(next(iter(FULL)),None,now,new),"full")

    def test_midnight_and_manual(self):
        self.assertEqual(latest_slot(utc("2026-12-23T00:07:00+00:00")),utc("2026-12-22T18:52:00+00:00"))
        self.assertEqual(decide("","full",utc("2026-12-23T00:07:00+00:00"),"bad"),"full")
        with self.assertRaises(ValueError):decide("","unknown",utc("2026-12-23T00:07:00+00:00"),"bad")

if __name__=="__main__":unittest.main()

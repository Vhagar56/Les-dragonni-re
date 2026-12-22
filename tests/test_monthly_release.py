"""Regression tests for the monthly award on an isolated copy; no API/network."""
import unittest
from datetime import datetime
import sync_clan as s

def sample_war(end, players, state="warEnded"):
    attacks = {}
    for tag in players:
        for i in range(4):
            attacks[str(len(attacks)+1)] = {"tag":tag, "name":tag, "stars":3,"netStars":3,"destruction":100}
    return {"state":state,"summary":{"endTime":end,"clan":{"attacks":len(attacks)}},"attacks":attacks}

class MonthlyRelease(unittest.TestCase):
    def setUp(self):
        self.members = [{"tag":"#A","name":"A"}, {"tag":"#B","name":"B"}]
    def payload(self,stamp,available=True):
        return {"updatedAt":stamp,"members":self.members,"warStatus":"available","warLogStatus":"available" if available else "unavailable","warLog":[]}
    def settle(self,previous,payload,wars):
        s.settle_honors(previous,payload,wars,datetime.fromisoformat(payload["updatedAt"]))
        return payload
    def test_tied_winners_and_two_months_retained(self):
        dec={"20261230T180000.000Z":sample_war("20261231T180000.000Z",["#A","#B"])}
        old=self.payload("2026-12-31T22:00:00+00:00")
        jan=self.settle(old,self.payload("2027-01-01T19:00:00+00:00"),dec)
        first=jan["monthlyHonors"]["2026-12"]
        self.assertEqual([p["rank"] for p in first["rows"]],[1,1])
        jan["updatedAt"]="2027-01-31T22:00:00+00:00"
        feb=self.settle(jan,self.payload("2027-02-01T19:00:00+00:00"),{
          **dec,"20270130T180000.000Z":sample_war("20270131T180000.000Z",["#B"])})
        self.assertEqual(feb["monthlyHonors"]["2026-12"],first)
        self.assertEqual([p["tag"] for p in feb["monthlyHonors"]["2027-01"]["rows"]],["#B"])
    def test_active_war_and_retry(self):
        wars={"20261230T180000.000Z":sample_war("20261231T180000.000Z",["#A"],"inWar")}
        old=self.payload("2026-12-31T22:00:00+00:00")
        jan=self.settle(old,self.payload("2027-01-01T19:00:00+00:00"),wars)
        self.assertEqual(jan["monthlyHonors"],{})
        self.assertIn("2026-12",jan["monthlyHonorPending"])
        wars[next(iter(wars))]["state"]="warEnded"
        next_sync=self.settle(jan,self.payload("2027-01-02T07:00:00+00:00"),wars)
        self.assertEqual(next_sync["monthlyHonors"]["2026-12"]["status"],"awarded")
    def test_summer_time_first_day_and_partial_archive(self):
        wars={"20270629T170000.000Z":sample_war("20270630T170000.000Z",["#A"])}
        wars[next(iter(wars))]["summary"]["clan"]["attacks"]=5
        old=self.payload("2027-06-30T21:59:00+00:00")
        early=self.settle(old,self.payload("2027-07-01T17:59:00+00:00"),wars)
        self.assertFalse(early["monthlyHonors"])
        done=self.settle(early,self.payload("2027-07-01T18:00:00+00:00"),wars)
        self.assertEqual(done["monthlyHonors"]["2027-06"]["partialWars"],1)
    def test_empty_source_no_fabricated_award(self):
        old=self.payload("2026-12-31T22:00:00+00:00")
        jan=self.settle(old,self.payload("2027-01-01T19:00:00+00:00"),{})
        self.assertFalse(jan["monthlyHonors"])
        self.assertIn("2026-12",jan["monthlyHonorPending"])
if __name__=="__main__":unittest.main()

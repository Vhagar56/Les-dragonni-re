import copy
import json
import unittest
from unittest.mock import patch
from urllib.parse import unquote
from test_cwl_group import team,war,OWN,T
from test_live_sync import full,T1,T2
import cwl_group as c
import sync_clan as sync
import sync_live as live

def round_robin(season="2027-01",size=8,closed=True):
    tags=['#'+x for x in 'ABCDEFGH'[:size]]
    rotating=tags[:]; rounds=[]; wars={}
    for i in range(size-1):
        assigned=[]
        for j in range(size//2):
            a,b=rotating[j],rotating[-1-j]
            tag=f'#W{i}{j}';assigned.append(tag)
            w=war(a,b,24,21,80,70,'warEnded')
            for side in ('clan','opponent'):
                if w[side]['tag']==OWN:
                    w[side]['members']=[dict(tag=f'#P{k}',name=f'P{k}',attacks=[dict(order=k,stars=2,destructionPercentage=70,defenderTag=f'#D{k}')]) for k in range(1,11)]
            wars[tag]=w
        rounds.append({'warTags':assigned})
        rotating=[rotating[0],rotating[-1],*rotating[1:-1]]
    g={'state':'ended' if closed else 'inWar','season':season,'clans':[team(t) for t in tags],'rounds':rounds}
    def fetch(path):return copy.deepcopy(g if path.endswith('leaguegroup') else wars[unquote(path.rsplit('/',1)[1])])
    result=c.collect(fetch,OWN,clock=lambda:T)
    result["division"]={"id":123,"name":"Crystal League II"}
    return result

class SeasonArchive(unittest.TestCase):
    def test_complete_8_clan_archive_and_own_results(self):
        group=round_robin()
        self.assertTrue(group["complete"])
        history=c.archive_closed_seasons({},None,group,OWN)
        r=history['2027-01']
        self.assertTrue(r['complete']);self.assertEqual(r['expectedMatches'],28);self.assertEqual(r['finalMatches'],28)
        self.assertEqual(len(r['standings']),8);self.assertEqual(r['ownSummary']['played'],7)
        self.assertEqual(r['ownSummary']['wins']+r['ownSummary']['losses']+r['ownSummary']['ties'],7)
        self.assertEqual(r['ownSummary']['attacks'],70)
        own=next(row for row in r['standings'] if row['tag']==OWN)
        self.assertEqual(r['ownSummary']['rank'],own['rank'])
        self.assertEqual(r['ownSummary']['totalStars'],own['totalStars'])
        self.assertEqual(r['division']['name'],'Crystal League II')
        self.assertFalse(any('ownAttacks' in m for m in r['matches'].values()))
        self.assertFalse(r['verifiedInGame'])
        # Repeat inactive/recovery observations do not rewrite final history.
        later={**group,'checkedAt':'2027-01-03T11:00:00+00:00','status':'inactive','groupState':'notInWar','complete':False}
        self.assertEqual(c.archive_closed_seasons(history,group,later,OWN),history)
        print('Archive 8 clans/28 matchs:',len(json.dumps(r,separators=(',',':'),ensure_ascii=False).encode()),'octets')
    def test_no_archive_while_active_or_unavailable(self):
        active=round_robin(closed=False)
        self.assertEqual(c.archive_closed_seasons({},None,active,OWN),{})
        unavailable={**active,'status':'unavailable','complete':False}
        self.assertEqual(c.archive_closed_seasons({},active,unavailable,OWN),{})
    def test_partial_archive_then_late_enrichment(self):
        group=round_robin()
        missing=copy.deepcopy(group);missing['matches'].pop('#W00');missing['complete']=False
        history=c.archive_closed_seasons({},None,missing,OWN)
        self.assertFalse(history['2027-01']['complete'])
        self.assertEqual(history['2027-01']['finalMatches'],27)
        self.assertEqual(history['2027-01']['standings'],[])
        self.assertIsNone(history['2027-01']['ownSummary']['rank'])
        updated=c.archive_closed_seasons(history,missing,group,OWN)
        self.assertTrue(updated['2027-01']['complete'])
        self.assertEqual(updated['2027-01']['finalMatches'],28)
        self.assertEqual(updated['2027-01']['closedAt'],history['2027-01']['closedAt'])
    def test_conflicting_known_final_result_is_not_overwritten(self):
        group=round_robin()
        missing=copy.deepcopy(group);missing['matches'].pop('#W00');missing['complete']=False
        history=c.archive_closed_seasons({},None,missing,OWN)
        altered=copy.deepcopy(group);altered['matches']['#W01']['clan']['stars']-=1
        updated=c.archive_closed_seasons(history,missing,altered,OWN)
        self.assertTrue(updated['2027-01']['conflict']);self.assertFalse(updated['2027-01']['complete'])
        self.assertEqual(updated['2027-01']['matches']['#W01']['clan']['stars'],24)
    def test_group_reduced_and_new_season_preserves_old(self):
        jan=round_robin(size=6)
        history=c.archive_closed_seasons({},None,jan,OWN)
        feb=round_robin('2027-02',8)
        updated=c.archive_closed_seasons(history,jan,feb,OWN)
        self.assertEqual(set(updated),{'2027-01','2027-02'})
        self.assertEqual(updated['2027-01']['expectedMatches'],15)
        self.assertEqual(updated['2027-01']['ownSummary']['played'],5)
        self.assertEqual(updated['2027-01'],history['2027-01'])
    def test_fast_to_full_and_guard_of_ended_history(self):
        group=round_robin()
        snapshot=full(T1);snapshot['members']['clan']['tag']=OWN
        quick=live.war_from_full(snapshot)
        quick['cwlGroup']=group;quick['checkedAt']=T2
        with patch.object(sync,'CLAN_TAG',OWN):
            merged=live.merge_archive(snapshot,quick)
        self.assertTrue(merged['members']['cwlHistory']['2027-01']['complete'])
        self.assertEqual(snapshot['members'].get('cwlHistory'),None)
        broken=copy.deepcopy(merged);broken['members']['cwlHistory']={}
        with self.assertRaises(RuntimeError):live.validate_preserved(merged,broken)
        altered=copy.deepcopy(merged);altered['members']['cwlHistory']['2027-01']['ownSummary']['wins']=999
        with self.assertRaises(RuntimeError):live.validate_preserved(merged,altered)

    def test_rollover_before_full_collection_retains_previous_season(self):
        jan=round_robin("2027-01");feb=round_robin("2027-02",closed=False)
        previous=full(T1);previous["members"]["clan"]["tag"]=OWN
        previous["members"]["cwlGroup"]=jan;war=live.war_from_full(previous)
        # A mocked new CWL season arrives in the rapid channel before full.
        from test_live_sync import battle
        with patch.object(sync,"CLAN_TAG",OWN),patch.object(c,"collect",return_value=feb):
            rapid=live.update_war(war,lambda _: {**battle(),"clan":{**battle()["clan"],"tag":OWN}},T2)
            self.assertTrue(rapid["cwlClosedArchive"]["2027-01"]["complete"])
            merged=live.merge_archive(previous,rapid)
        self.assertTrue(merged["members"]["cwlHistory"]["2027-01"]["complete"])
        self.assertEqual(merged["members"]["cwlGroup"]["season"],"2027-02")
        self.assertNotIn("2027-02",merged["members"]["cwlHistory"])

    def test_rollover_retains_last_quick_details_even_if_full_never_saw_season(self):
        jan=round_robin("2027-01");feb=round_robin("2027-02",closed=False)
        # War tags are globally unique in the real API. Ensure fixture uniqueness.
        feb['matches']={tag+'F':{**m,'tag':tag+'F'} for tag,m in feb['matches'].items()}
        feb['rounds']=[[tag+'F' for tag in r] for r in feb['rounds']]
        previous=full(T1);previous["members"]["clan"]["tag"]=OWN
        previous["members"]["monthlyHonors"]={"2026-12":{"tag":"#A"}}
        quick=live.war_from_full(previous)
        quick['cwlGroup']=jan
        from test_live_sync import battle
        fetch=lambda _: {**battle(),"clan":{**battle()["clan"],"tag":OWN}}
        with patch.object(sync,"CLAN_TAG",OWN),patch.object(c,"collect",return_value=feb):
            rapid=live.update_war(quick,fetch,T2)
            self.assertEqual(len(rapid["cwlClosedDetails"]["2027-01"]["matches"]),7)
            # Multiple quick observations before a full collection retain the buffer.
            second=live.update_war(rapid,fetch,"2026-12-23T08:20:00+00:00")
            self.assertEqual(second['cwlClosedDetails'],rapid['cwlClosedDetails'])
            merged=live.merge_archive(previous,second)
            self.assertEqual(merged['members']['cwlHistory']['2027-01']['ownSummary']['played'],7)
            self.assertEqual(merged['members']['cwlCoverage']['seasons']['2027-01']['archivedAttacks'],70)
            self.assertEqual(merged['members']['monthlyHonors'],previous['members']['monthlyHonors'])
            self.assertEqual(len([v for v in merged['wars'].values() if v.get('season')=='2027-01']),7)
            live.validate_preserved(previous,merged)
            # After confirmed full write, the temporary rapid buffer is no longer necessary.
            self.assertNotIn('cwlClosedDetails',live.war_from_full(merged))
            self.assertEqual(merged['members']['cwlCoverage']['seasons']['2027-01']['expectedAttacks'],70)
    def test_partial_closed_season_flags_individual_coverage_without_official_summary(self):
        g=round_robin();g['matches'].pop('#W00');g['complete']=False
        history=c.archive_closed_seasons({},None,g,OWN)
        m={'cwlHistory':history,'members':[]};wars={}
        c.archive_own(g,wars,OWN)
        c.apply_archive_metrics(m,wars,OWN)
        self.assertIn('2027-01',m['cwlCoverage']['partialSeasons'])
    def test_rollover_buffer_cannot_rewrite_official_final_score(self):
        g=round_robin();history=c.archive_closed_seasons({},None,g,OWN)
        tag=next(k for k,m in g['matches'].items() if 'ownAttacks' in m)
        corrupt=copy.deepcopy(g);corrupt['matches'][tag]['clan']['stars']-=1
        self.assertNotIn(tag,c.retained_details(corrupt,history['2027-01'])['matches'])
        self.assertIn(tag,c.retained_details(g,history['2027-01'])['matches'])
    def test_exact_tie_range_and_verified_game_rank(self):
        g=round_robin("2027-01",size=2)
        m=next(iter(g["matches"].values()))
        m["clan"].update(stars=20,destructionPercentage=60)
        m["opponent"].update(stars=20,destructionPercentage=60)
        history=c.archive_closed_seasons({},None,g,OWN)
        r=history["2027-01"]
        self.assertTrue(r["complete"])
        self.assertIsNone(r["ownSummary"]["rank"])
        self.assertEqual((r["ownSummary"]["rankFrom"],r["ownSummary"]["rankTo"]),(1,2))
        self.assertTrue(r["ownSummary"]["rankPending"])
        self.assertTrue(c.official_rank_matches(r["ownSummary"],2))
        self.assertFalse(c.official_rank_matches(r["ownSummary"],3))
        g["officialSummary"]={"rank":2,"totalStars":20,"gameDestruction":900}
        g["verifiedOwnSummaryInGame"]=True
        confirmed=c.archive_closed_seasons({},None,g,OWN)["2027-01"]
        self.assertTrue(confirmed["complete"])
        self.assertEqual(confirmed["officialSummary"]["rank"],2)
        bad=copy.deepcopy(g);bad["officialSummary"]["gameDestruction"]=899
        self.assertFalse(c.archive_closed_seasons({},None,bad,OWN)["2027-01"]["complete"])

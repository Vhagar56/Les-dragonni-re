"""CWL group snapshot. No private player data for other clans; no new DB/table/job.
Group data is separate from the classic-war archive. Every match has its own
UTC observation timestamp; final results are immutable and reused.
"""
import copy
import defense_archive as defense
import closure_evidence as closure
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone, timedelta
from decimal import Decimal, ROUND_HALF_UP
from fractions import Fraction
from urllib.error import HTTPError, URLError
from urllib.parse import quote

STATES = {"preparation", "inWar", "warEnded"}
ACTIVE = {"preparation", "inWar"}
ERRORS = (HTTPError, URLError, TimeoutError, ValueError, TypeError, KeyError, AttributeError)

def now_iso():
    return datetime.now(timezone.utc).isoformat()

def stamp(value):
    dt = datetime.fromisoformat(value)
    if dt.tzinfo is None:
        raise ValueError("Missing timezone")
    return dt

def badge(value):
    return value if isinstance(value, str) and value.startswith("https://api-assets.clashofclans.com/badges/") else None

def integer(v, low, high):
    return isinstance(v, int) and not isinstance(v, bool) and low <= v <= high

def side(s, size):
    tag, name = s["tag"], s["name"]
    stars, destruction, attacks = s["stars"], s["destructionPercentage"], s["attacks"]
    if not isinstance(tag, str) or not tag.startswith("#") or not isinstance(name, str) or not name:
        raise ValueError("Invalid clan")
    if not integer(stars, 0, size*3) or not integer(attacks, 0, size) or not isinstance(destruction, (int,float)) or isinstance(destruction,bool) or not 0 <= destruction <= 100:
        raise ValueError("Incomplete score")
    return dict(tag=tag,name=name,stars=stars,destructionPercentage=destruction,attacks=attacks,badgeUrl=badge((s.get("badgeUrls") or {}).get("medium")))

def war_date(value):
    return datetime.strptime(value, "%Y%m%dT%H%M%S.%fZ").replace(tzinfo=timezone.utc)

def normalize(raw, tag, season, round_number, group_tags, own, observed):
    state, size = raw["state"], raw["teamSize"]
    if state not in STATES or not integer(size, 1, 50):
        raise ValueError("Invalid league war")
    a,b = side(raw["clan"],size),side(raw["opponent"],size)
    if a["tag"] == b["tag"] or not {a["tag"],b["tag"]} <= group_tags:
        raise ValueError("War outside group")
    start,end=raw["startTime"],raw["endTime"]
    if war_date(start) >= war_date(end):
        raise ValueError("Invalid war time")
    match=dict(tag=tag,season=season,round=round_number,state=state,teamSize=size,startTime=start,endTime=end,clan=a,opponent=b,observedAt=observed)
    # Own-clan attacks only, to preserve the existing CWL player archive even
    # when the quick observation sees the final score before the full run.
    if own in (a["tag"],b["tag"]):
        source=raw["clan"] if a["tag"]==own else raw["opponent"]
        attacks={}
        for player in source.get("members",[]):
            for attack in player.get("attacks",[]):
                order=attack.get("order")
                if not integer(order,1,size*2) or not integer(attack.get("stars"),0,3) or not isinstance(attack.get("destructionPercentage"),(int,float)) or not 0 <= attack["destructionPercentage"] <= 100:
                    raise ValueError("Invalid attack")
                attacks[str(order)]={"tag":player["tag"],"name":player.get("name"),"stars":attack["stars"],"destruction":attack["destructionPercentage"],"defender":attack.get("defenderTag")}
        match["ownAttacks"]=attacks
        defense.retain(match, defense.capture(raw, own, observed, attacks_per_member=1))
    return match

def details_complete(match, own):
    """Collective results and individual archive completeness are independent."""
    side = next((match[k] for k in ("clan", "opponent") if match[k]["tag"] == own), None)
    if side is None:
        return True
    attacks = match.get("ownAttacks", {})
    return len(attacks) == side["attacks"] and all(a.get("defender") and a.get("tag") for a in attacks.values())

def detail_retry_due(match, checked):
    retry = match.get("detailRetry") or {}
    if retry.get("attempts", 0) >= 3:
        return False
    try:
        return not retry.get("lastAt") or stamp(checked) - stamp(retry["lastAt"]) >= timedelta(minutes=15)
    except ERRORS:
        return False

def raw_destruction(percentage, team_size):
    # The API's percentage is rounded for display. The in-game aggregate is
    # the sum of villages' integer destruction percentages; at sizes <=50
    # rounding the product recovers the raw score. Avoid accumulated float error.
    return int((Decimal(str(percentage))*team_size).to_integral_value(rounding=ROUND_HALF_UP))

def ranking(clans, matches):
    rows={c["tag"]:{**c,"stars":0,"bonus":0,"destructionTotal":Fraction(0),"wars":0,"wins":0} for c in clans}
    for match in matches.values():
        if match["state"] not in ("inWar","warEnded"):
            continue
        a,b=match["clan"],match["opponent"]
        for s in (a,b):
            r=rows[s["tag"]];r["stars"]+=s["stars"]
            r["destructionTotal"]+=Fraction(raw_destruction(s["destructionPercentage"],match["teamSize"]),match["teamSize"])
            if match["state"]=="warEnded":r["wars"]+=1
        if match["state"]=="warEnded":
            ka=(a["stars"],raw_destruction(a["destructionPercentage"],match["teamSize"]))
            kb=(b["stars"],raw_destruction(b["destructionPercentage"],match["teamSize"]))
            if ka!=kb:
                winner=rows[(a if ka>kb else b)["tag"]]
                winner["bonus"]+=10;winner["wins"]+=1
    ordered=sorted(rows.values(),key=lambda r:(-(r["stars"]+r["bonus"]),-r["destructionTotal"],r["tag"]))
    last=None
    for i,r in enumerate(ordered,1):
        key=(r["stars"]+r["bonus"],r["destructionTotal"])
        rank=i if key!=last else ordered[i-2]["rank"]
        r.update(rank=rank,totalStars=key[0],destructionTotal=float(r["destructionTotal"]))
        last=key
    return ordered

def recent(group, when, minutes=30):
    try:return timedelta(0)<=stamp(when)-stamp(group["checkedAt"])<timedelta(minutes=minutes)
    except ERRORS:return False

def reuse_distant_preparation(match, own, checked):
    """Reuse only an empty, far-future match of OTHER clans for up to 30 min.
    Own matches, live wars and the half-hour before departure always refresh.
    The league group schedule itself is still rechecked every active cycle.
    """
    if not match or match.get("state")!="preparation":return False
    try:
        if own in (match["clan"]["tag"],match["opponent"]["tag"]):return False
        if any(match[side][field]!=0 for side in ("clan","opponent") for field in ("stars","attacks","destructionPercentage")):return False
        at=stamp(checked)
        return timedelta(0)<=at-stamp(match["observedAt"])<timedelta(minutes=30) and war_date(match["startTime"])-at>timedelta(minutes=30)
    except ERRORS:return False

def season_diagnostic(value):
    """Classify a season without logging arbitrary input."""
    if value is None:
        return "null"
    if not isinstance(value, str):
        return "non_string"
    if len(value) > 32:
        return "oversized"
    if re.fullmatch(r"[0-9]{4}-(0[1-9]|1[0-2])", value):
        return "canonical:" + value
    if re.fullmatch(r"[0-9]{4}-[1-9]", value):
        return "unpadded_month:" + value
    if re.fullmatch(r"[0-9]{4}(0[1-9]|1[0-2])", value):
        return "compact_month:" + value
    if re.fullmatch(r"[0-9]{4}-(0[1-9]|1[0-2])-[0-9]{2}", value):
        try:
            datetime.strptime(value, "%Y-%m-%d")
        except ValueError:
            return "invalid_date_shape"
        # This is a validated, bounded calendar date, not arbitrary input.
        return "date_shape:" + value
    if re.fullmatch(r"[0-9]{4}-(0[1-9]|1[0-2])", value.strip(" \t\r\n")):
        return "whitespace"
    return "unknown"

def normalize_group_season(value):
    """Only normalize an unambiguous ISO first-day season identifier.
    Archived season keys and their strict validation remain unchanged.
    """
    if not isinstance(value, str):
        raise ValueError("Invalid season")
    if re.fullmatch(r"[0-9]{4}-(0[1-9]|1[0-2])", value):
        datetime.strptime(value, "%Y-%m")
        return value
    if re.fullmatch(r"[0-9]{4}-(0[1-9]|1[0-2])-01", value):
        # Validate the actual calendar date (including a nonzero year).
        datetime.strptime(value, "%Y-%m-%d")
        return value[:7]
    raise ValueError("Invalid season")

def collect(fetch, own, previous=None, clock=now_iso, force=True):
    """Reuse completed matches. Only refresh named wars, never #0 placeholders.
    Off-season quick cycles reuse a 30-minute check; full cycles always check.
    A failure is not evidence that the league has ended.
    """
    previous=previous or {}
    checked=clock()
    if not force and previous.get("status")=="inactive" and recent(previous,checked):
        return copy.deepcopy(previous)
    path="/clans/"+quote(own,safe="")+"/currentwar/leaguegroup"
    def unavailable():
        return {**copy.deepcopy(previous),"status":"unavailable","checkedAt":clock(),"complete":False,"absenceChecks":0}
    stage="fetch_group"
    observed=None
    def diagnostic(error):
        # Structured, bounded diagnostics only. Never log the body, URL,
        # request headers, tokens, names, clan tags or exception messages.
        try:
            group=observed if isinstance(observed,dict) else {}
            state=group.get("state")
            safe_state=state if isinstance(state,str) and state in ACTIVE|{"ended","warEnded","notInWar"} else "unknown"
            roster=group.get("clans")
            rounds_raw=group.get("rounds")
            n=len(roster) if isinstance(roster,list) else -1
            r=len(rounds_raw) if isinstance(rounds_raw,list) else -1
            widths=[]
            if isinstance(rounds_raw,list):
                for entry in rounds_raw[:12]:
                    tags_raw=entry.get("warTags") if isinstance(entry,dict) else None
                    widths.append(len(tags_raw) if isinstance(tags_raw,list) else -1)
            code=error.code if isinstance(error,HTTPError) else None
            season_info = ""
            if stage == "validate_season":
                season_info = " season_format=" + (season_diagnostic(group.get("season")) if "season" in group else "missing")
            print(("CWL_DIAG stage=%s error=%s http=%s state=%s clans=%s rounds=%s widths=%s" %
                  (stage,type(error).__name__,code,safe_state,n,r,",".join(map(str,widths)))) + season_info,flush=True)
        except Exception:
            pass # A diagnostic must never change collection behavior.
    try:
        g=fetch(path)
        observed=g
        stage="validate_group_state"
        state=g["state"]
        if state=="notInWar":
            return {**copy.deepcopy(previous),"status":"inactive","groupState":"notInWar","checkedAt":clock(),"complete":False,"absenceChecks":0}
        if state not in ACTIVE|{"ended","warEnded"}:
            raise ValueError("Unknown group state")
        stage="validate_season"
        raw_season=g["season"]
        season=normalize_group_season(raw_season)
        if raw_season!=season:
            try:
                print("CWL_SEASON_NORMALIZED format=iso_first_day season="+season,flush=True)
            except Exception:
                pass
        stage="validate_roster"
        clans=[dict(tag=c["tag"],name=c["name"],badgeUrl=badge((c.get("badgeUrls") or {}).get("medium"))) for c in g["clans"]]
        tags={c["tag"] for c in clans}
        if len(clans)!=len(tags) or own not in tags or len(tags)<2 or len(tags)>8 or len(tags)%2 or any(not isinstance(c["tag"],str) or not c["tag"].startswith("#") or not isinstance(c["name"],str) for c in clans):
            raise ValueError("Invalid group")
        stage="validate_rounds"
        rounds=[list(r["warTags"]) for r in g["rounds"]]
        if len(rounds)!=len(tags)-1 or any(len(r)!=len(tags)//2 for r in rounds):raise ValueError("Invalid schedule")
        stage="validate_schedule_tags"
        assigned=[(i,t) for i,r in enumerate(rounds,1) for t in r if t!="#0"]
        if any(not isinstance(t,str) or not t.startswith("#") for _,t in assigned) or len({t for _,t in assigned})!=len(assigned):
            raise ValueError("Invalid schedule tags")
        # Never erase earlier assigned matches because of a regressing API response.
        stage="reconcile_previous"
        same_season=previous.get("season")==season
        old=previous.get("matches",{}) if same_season else {}
        if any(t not in dict((t,i) for i,t in assigned) for t in old):raise ValueError("Schedule regressed")
        matches={}
        errors=[]
        def retrieve(item):
            i,t=item
            cached=old.get(t)
            if cached and cached.get("state")=="warEnded" and cached.get("round")==i:
                final = copy.deepcopy(cached)
                defensive_due = (own in (final["clan"]["tag"],final["opponent"]["tag"])
                    and timedelta(0)<=stamp(checked)-war_date(final["endTime"])<=timedelta(minutes=45)
                    and not closure.defense_complete(final,final,own))
                if (details_complete(final, own) and not defensive_due) or not detail_retry_due(final, checked):
                    return t, final, False
                retry = final.get("detailRetry") or {}
                final["detailRetry"] = {"attempts": retry.get("attempts", 0)+1, "lastAt": checked}
                try:
                    fresh = normalize(fetch("/clanwarleagues/wars/"+quote(t,safe="")),t,season,i,tags,own,clock())
                    if fresh["state"] != "warEnded" or any(fresh[k] != final[k] for k in ("teamSize","startTime","endTime")):
                        raise ValueError("Final match changed")
                    for k in ("clan","opponent"):
                        if any(fresh[k][field] != final[k][field] for field in ("tag","stars","attacks","destructionPercentage")):
                            raise ValueError("Final score changed")
                    defense.retain(final, fresh.get(defense.FIELD))
                    merged = dict(final.get("ownAttacks", {}))
                    for order, attack in fresh.get("ownAttacks", {}).items():
                        if order in merged and any(merged[order].get(field) is not None and attack.get(field) is not None and merged[order].get(field) != attack.get(field) for field in ("tag","stars","destruction","defender")):
                            raise ValueError("Conflicting final attack")
                        merged[order] = {**merged.get(order, {}), **{k:v for k,v in attack.items() if v is not None}}
                    expected = next(final[k]["attacks"] for k in ("clan","opponent") if final[k]["tag"] == own)
                    if len(merged) > expected:
                        raise ValueError("Too many attacks")
                    final["ownAttacks"] = merged
                except ERRORS:
                    pass  # Failure in the details must not invalidate official final scores.
                return t, final, False
            if cached and cached.get("round")==i and reuse_distant_preparation(cached,own,checked):
                return t,copy.deepcopy(cached),False
            try:
                raw=fetch("/clanwarleagues/wars/"+quote(t,safe=""))
                fresh=normalize(raw,t,season,i,tags,own,clock())
                if cached:
                    if {cached["clan"]["tag"],cached["opponent"]["tag"]}!={fresh["clan"]["tag"],fresh["opponent"]["tag"]}:raise ValueError("Opponents changed")
                    if cached.get("round")!=i or cached["state"]=="inWar" and fresh["state"]=="preparation":raise ValueError("Match regressed")
                    if "ownAttacks" in fresh:
                        fresh["ownAttacks"]={**cached.get("ownAttacks",{}),**fresh["ownAttacks"]}
                        defense.retain(fresh, fresh.get(defense.FIELD), previous=cached.get(defense.FIELD) or {})
                return t,fresh,False
            except ERRORS:
                return t,copy.deepcopy(cached),True
        stage="fetch_matches"
        with ThreadPoolExecutor(max_workers=4) as pool:
            for t,m,bad in pool.map(retrieve,assigned):
                if m:matches[t]=m
                if bad:errors.append(t)
        # Ensure a clan cannot appear twice in a round or replay the same rival.
        stage="validate_pairings"
        seen=set();pairings=set()
        for m in matches.values():
            pair=tuple(sorted([m["clan"]["tag"],m["opponent"]["tag"]]))
            if pair in pairings or any((m["round"],tag) in seen for tag in pair):
                raise ValueError("Duplicate pairing")
            pairings.add(pair);seen.update((m["round"],tag) for tag in pair)
        stage="build_result"
        complete=bool(assigned) and not errors and len(matches)==len(assigned)
        started_rounds={m["round"] for m in matches.values() if m["state"] in ("inWar","warEnded")}
        if any("#0" in rounds[i-1] for i in started_rounds):complete=False
        if state in ("ended","warEnded") and (len(assigned)!=len(tags)*(len(tags)-1)//2 or any(m["state"]!="warEnded" for m in matches.values())):complete=False
        active=state in ACTIVE
        result = dict(status="active" if active else "inactive",season=season,groupState=state,checkedAt=clock(),clans=clans,rounds=rounds,matches=matches,complete=complete,missing=errors,standings=ranking(clans,matches) if complete else [],verifiedInGame=False,ownDetailsIncomplete=[t for t,m in matches.items() if m["state"]=="warEnded" and not details_complete(m,own)])
        # Bind the division to the observed season once confirmed by a full clan
        # response. A later real promotion must not rewrite this group's rules.
        if same_season and isinstance(previous.get("division"), dict):
            result["division"] = copy.deepcopy(previous["division"])
        return result
    except HTTPError as e:
        diagnostic(e)
        if e.code==404:
            # First missing-group response after an active CWL may be transient.
            # Require two distinct consecutive observations (at least a minute
            # apart), or an explicit notInWar/ended state, before switching.
            if previous.get("groupState") in ACTIVE:
                at=clock()
                first=previous.get("absenceSince")
                try: confirmed=previous.get("absenceChecks",0)>=1 and stamp(at)-stamp(first)>=timedelta(minutes=1)
                except ERRORS: confirmed=False
                if not confirmed:
                    since=first if previous.get("absenceChecks",0)>=1 and first else at
                    return {**unavailable(),"absenceChecks":1,"absenceSince":since}
            return {**copy.deepcopy(previous),"status":"inactive","groupState":"notInWar","checkedAt":clock(),"complete":False,"absenceChecks":0}
        return unavailable()
    except ERRORS as e:
        diagnostic(e)
        return unavailable()

def archive_own(group, wars, own):
    """Maintain existing player CWL statistics; never write a classic-war key."""
    for tag,m in group.get("matches",{}).items():
        if m["state"] not in ("inWar","warEnded") or "ownAttacks" not in m:continue
        key="cwl:"+tag
        prior=wars.get(key,{})
        a,b=m["clan"],m["opponent"]
        if b["tag"]==own:a,b=b,a
        if a["tag"]!=own:continue
        if prior.get("state")=="warEnded":
            # Never regress a completed archive; enrich only missing orders.
            if m["state"]!="warEnded":continue
            old_summary=prior.get("summary",{})
            if any(old_summary.get(side,{}).get(field) is not None and old_summary[side][field]!=current.get(field)
                   for side,current in (("clan",a),("opponent",b)) for field in ("tag","stars","attacks","destructionPercentage")):
                continue
            defense.retain(prior, m.get(defense.FIELD))
            existing=dict(prior.get("attacks",{}))
            if any(order in existing and any(existing[order].get(field) is not None and attack.get(field) is not None and existing[order][field]!=attack[field]
                   for field in ("tag","stars","destruction","defender")) for order,attack in m["ownAttacks"].items()):
                continue
            official_count=prior.get("summary",{}).get("clan",{}).get("attacks")
            if not integer(official_count,0,50):official_count=a["attacks"]
            if len(existing)>=official_count and all(a.get("defender") and a.get("tag") for a in existing.values()):continue
            merged={**m["ownAttacks"],**existing}
            for order,attack in existing.items():
                if order in m["ownAttacks"]:
                    merged[order]={**m["ownAttacks"][order],**{k:v for k,v in attack.items() if v is not None}}
            if len(merged)>official_count:continue
            prior["attacks"]=merged
            continue
        summary={k:m[k] for k in ("state","teamSize","startTime","endTime")}
        summary.update(clan={k:v for k,v in a.items() if v is not None},opponent={k:v for k,v in b.items() if v is not None},attacksPerMember=1)
        wars[key]={"state":m["state"],"season":m["season"],"startTime":m["startTime"],"summary":{**prior.get("summary",{}),**summary},"attacks":{**prior.get("attacks",{}),**m["ownAttacks"]}}
        defense.retain(wars[key], m.get(defense.FIELD), previous=prior.get(defense.FIELD) or {})

def archive_metrics(wars, own):
    """Metrics for known CWL archives, separate from classic wars.
    Unknown historic coverage is reported, never assumed complete."""
    totals, seasons, coverage = {}, {}, {}
    def bucket():
        return dict(matches=0, expectedAttacks=0, archivedAttacks=0,
                    incompleteMatches=0, unknownMatches=0, activeMatches=0)
    all_coverage = bucket()
    for key, entry in wars.items():
        if not key.startswith("cwl:") or entry.get("state") not in ("inWar","warEnded"):
            continue
        season=entry["season"] if _season(entry.get("season")) else "unknown"
        summary=entry.get("summary",{})
        side=summary.get("clan",{})
        if side.get("tag") not in (None, own):
            continue
        expected=side.get("attacks")
        attacks=entry.get("attacks",{})
        best={}
        observed=0
        for order,attack in sorted(attacks.items(),key=lambda item:int(item[0])):
            if not attack.get("tag") or not attack.get("defender") or not integer(attack.get("stars"),0,3):
                continue
            observed+=1
            player,defender,stars=attack["tag"],attack["defender"],attack["stars"]
            net=max(0,stars-best.get(defender,0))
            best[defender]=max(best.get(defender,0),stars)
            totals[player]=totals.get(player,0)+net
            if season!="unknown":
                scores=seasons.setdefault(player,{})
                scores[season]=scores.get(season,0)+net
        for row in (all_coverage,coverage.setdefault(season,bucket())):
            row["matches"]+=1
            row["archivedAttacks"]+=observed
            row["activeMatches"]+=int(entry["state"]=="inWar")
            if not integer(expected,0,50):
                row["unknownMatches"]+=1
            else:
                row["expectedAttacks"]+=expected
                row["incompleteMatches"]+=int(observed!=expected)
    return totals,seasons,{"all":all_coverage,"seasons":coverage}

def apply_archive_metrics(payload, wars, own, group=None):
    """Apply the exact same CWL calculation to complete, fast-merged and
    exported fallback snapshots. Never write classical stats or awards."""
    totals,seasons,coverage = archive_metrics(wars, own)
    group=group or {}
    if group.get("groupState") in ACTIVE and group.get("season"):
        coverage["activeSeason"]=group["season"]
    # A verified season summary without full encounter detail must not make
    # the individual archive look complete simply because known attacks agree.
    coverage["partialSeasons"]=[s for s,r in sorted((payload.get("cwlHistory") or {}).items()) if not r.get("complete")]
    payload["cwlCoverage"]=coverage
    for member in payload.get("members", []):
        if not isinstance(member,dict):continue
        member.pop("cwlStars",None)
        member.pop("cwlSeasons",None)
        if member.get("tag") in totals:
            member["cwlStars"]=totals[member["tag"]]
            member["cwlSeasons"]=seasons.get(member["tag"],{})
    return coverage

# Season summaries are durable in the existing full snapshot. Individual
# attack details remain in wars["cwl:<tag>"] and are not duplicated here.
def _season(value):
    return isinstance(value,str) and re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])",value) is not None

def _closed_match(m, season):
    if not isinstance(m,dict) or m.get("season")!=season or m.get("state")!="warEnded":
        return None
    size=m.get("teamSize")
    if not integer(size,1,50) or not integer(m.get("round"),1,7):
        return None
    try:
        # Keep the verified collective side fields and original official badge
        # URLs from the collector; never carry ownAttacks or player names.
        raw_a,raw_b=m["clan"],m["opponent"]
        for raw in (raw_a,raw_b):
            if (not isinstance(raw.get("tag"),str) or not raw["tag"].startswith("#")
                or not isinstance(raw.get("name"),str) or not raw["name"]
                or not integer(raw.get("stars"),0,size*3) or not integer(raw.get("attacks"),0,size)
                or not isinstance(raw.get("destructionPercentage"),(int,float))
                or isinstance(raw["destructionPercentage"],bool)
                or not 0<=raw["destructionPercentage"]<=100):
                return None
        if raw_a["tag"]==raw_b["tag"] or war_date(m["startTime"])>=war_date(m["endTime"]):return None
        out={k:copy.deepcopy(m[k]) for k in ("tag","season","round","state","teamSize","startTime","endTime","observedAt")}
        for name,raw in (("clan",raw_a),("opponent",raw_b)):
            out[name]={k:copy.deepcopy(raw[k]) for k in ("tag","name","stars","attacks","destructionPercentage","badgeUrl") if k in raw}
        return out
    except ERRORS:
        return None

def _match_facts(m):
    return (m.get("round"),m.get("teamSize"),m.get("startTime"),m.get("endTime"),
            tuple(sorted((m[k]["tag"],m[k]["stars"],m[k]["attacks"],m[k]["destructionPercentage"]) for k in ("clan","opponent"))))

def retained_details(group, record):
    """The temporary rollover buffer can enrich only its matching season.
    Do not let contradictory raw matches bypass the confirmed compact scores."""
    season=record.get("season")
    if group.get("season")!=season:return {"season":season,"matches":{}}
    matches={}
    for tag,m in (group.get("matches") or {}).items():
        if m.get("season")!=season or "ownAttacks" not in m:continue
        final=record.get("matches",{}).get(tag)
        if m.get("state")=="warEnded":
            normalized=_closed_match(m,season)
            if not normalized or not final or _match_facts(normalized)!=_match_facts(final):continue
        elif m.get("state")!="inWar" or final:continue
        matches[tag]=m
    return {"season":season,"matches":matches}

def _own_results(matches, own, rows, complete, expected):
    result=dict(played=0,expected=expected,wins=0,losses=0,ties=0,stars=0,bonus=0,
                totalStars=0,attacks=0,destructionTotal=0.0,rank=None)
    destruction=Fraction(0);game_destruction=0
    for m in matches.values():
        a,b=m["clan"],m["opponent"]
        if b["tag"]==own:a,b=b,a
        if a["tag"]!=own:continue
        result["played"]+=1;result["stars"]+=a["stars"];result["attacks"]+=a["attacks"]
        raw=raw_destruction(a["destructionPercentage"],m["teamSize"]);game_destruction+=raw
        destruction+=Fraction(raw,m["teamSize"])
        ka=(a["stars"],raw_destruction(a["destructionPercentage"],m["teamSize"]))
        kb=(b["stars"],raw_destruction(b["destructionPercentage"],m["teamSize"]))
        outcome="wins" if ka>kb else "losses" if ka<kb else "ties"
        result[outcome]+=1
    result["bonus"]=result["wins"]*10
    result["totalStars"]=result["stars"]+result["bonus"]
    result["destructionTotal"]=float(destruction)
    result["gameDestruction"]=game_destruction
    if complete:
        row=next((r for r in rows if r["tag"]==own),None)
        if row:
            tied=[r for r in rows if r["rank"]==row["rank"]]
            if len(tied)>1:
                # The official ranking can randomly resolve an exact tie.
                # All match data may be complete, but the exact position is not.
                result["rankFrom"]=row["rank"]
                result["rankTo"]=row["rank"]+len(tied)-1
                result["rankPending"]=True
            else:
                result["rank"]=row["rank"]
    return result

def official_rank_matches(own_result,rank):
    if own_result.get("rankPending"):
        return integer(rank,own_result["rankFrom"],own_result["rankTo"])
    return own_result.get("rank")==rank

def archive_season(history, group, own, closure_reason, closed_at=None):
    """Persist an independently observed season, complete or explicitly partial.
    Final scores are immutable; a partial archive may gain missing final matches.
    Never label a season as final from a projected rank or transient request error."""
    if not isinstance(group,dict) or not _season(group.get("season")):
        return history
    season=group["season"]
    prior=history.get(season) or {}
    # Once the full round-robin is known and safely stored it is immutable.
    if prior.get("archiveVersion")==1 and prior.get("complete") is True:
        return history
    source_clans=group.get("clans") or prior.get("clans") or []
    clans=[{k:copy.deepcopy(clan[k]) for k in ("tag","name","badgeUrl") if k in clan}
           for clan in source_clans if isinstance(clan,dict) and isinstance(clan.get("tag"),str) and isinstance(clan.get("name"),str)]
    prior_clans=prior.get("clans") or []
    conflict=bool(prior.get("conflict",False) or group.get("conflict",False))
    if prior_clans and {x.get("tag") for x in prior_clans}!={x.get("tag") for x in clans}:
        clans=copy.deepcopy(prior_clans);conflict=True
    tags={x["tag"] for x in clans}
    n=len(clans)
    valid_group=n in (2,4,6,8) and len(tags)==n and own in tags and all(t.startswith("#") for t in tags) and all(c["name"].strip() for c in clans)
    expected=n*(n-1)//2 if valid_group else None
    matches={}
    # Preserve the first official final observation. Later observations can
    # only add distinct final matches; conflicting data cannot certify a season.
    for source in (prior.get("matches",{}),group.get("matches",{})):
        if not isinstance(source,dict):continue
        for tag,value in source.items():
            m=_closed_match(value,season)
            if not m or m["tag"]!=tag:continue
            if valid_group and not {m["clan"]["tag"],m["opponent"]["tag"]}<=tags:
                conflict=True;continue
            if tag in matches:
                if _match_facts(matches[tag])!=_match_facts(m):conflict=True
            else:
                matches[tag]=m
    # Check round memberships and every distinct pair, not just the count.
    rounds=copy.deepcopy(group.get("rounds") or prior.get("rounds") or [])
    assigned={}
    valid_schedule=valid_group and isinstance(rounds,list) and len(rounds)==n-1
    if valid_schedule:
        for i,roster in enumerate(rounds,1):
            if not isinstance(roster,list) or len(roster)!=n//2:
                valid_schedule=False;break
            for tag in roster:
                if not isinstance(tag,str) or not tag.startswith("#") or tag=="#0" or tag in assigned:
                    valid_schedule=False;break
                assigned[tag]=i
    pairings=set();used=set()
    for tag,m in matches.items():
        a,b=m["clan"]["tag"],m["opponent"]["tag"]
        pair=tuple(sorted((a,b)))
        if pair in pairings or (m["round"],a) in used or (m["round"],b) in used:
            conflict=True
        pairings.add(pair);used.update(((m["round"],a),(m["round"],b)))
        if valid_schedule and assigned.get(tag)!=m["round"]:
            conflict=True
    complete=bool(valid_schedule and not conflict and len(matches)==expected and set(matches)==set(assigned))
    rows=ranking(clans,matches) if complete else []
    division=copy.deepcopy(prior.get("division") or group.get("division"))
    # Season division must not change after it was established.
    other_div=group.get("division")
    if prior.get("division") and other_div and prior["division"].get("id")!=other_div.get("id"):
        conflict=True;complete=False;rows=[]
    record={"archiveVersion":1,"season":season,"status":"complete" if complete else "partial",
            "complete":complete,"conflict":conflict,"closedAt":prior.get("closedAt") or closed_at or group.get("checkedAt"),
            "sourceCheckedAt":group.get("checkedAt") or group.get("sourceCheckedAt") or prior.get("sourceCheckedAt"),"closureReason":prior.get("closureReason") or closure_reason,
            "clans":clans,"rounds":rounds,"expectedMatches":expected,"finalMatches":len(matches),
            "matches":matches,"standings":rows,"verifiedInGame":False,
            "ownSummary":_own_results(matches,own,rows,complete,n-1 if valid_group else None)}
    if division:record["division"]=division
    official=prior.get("officialSummary") or group.get("officialSummary")
    if official:
        record["officialSummary"]=copy.deepcopy(official)
        record["verifiedOwnSummaryInGame"]=bool(prior.get("verifiedOwnSummaryInGame") or group.get("verifiedOwnSummaryInGame"))
        if record["complete"] and (not official_rank_matches(record["ownSummary"],official.get("rank")) or record["ownSummary"].get("totalStars")!=official.get("totalStars") or (integer(official.get("gameDestruction"),0,35000) and record["ownSummary"].get("gameDestruction")!=official.get("gameDestruction"))):
            record.update(complete=False,status="partial",conflict=True,standings=[])
            record["ownSummary"]["rank"]=None
    if prior.get("source") or group.get("source"):record["source"]=copy.deepcopy(prior.get("source") or group.get("source"))
    history[season]=record
    return history

def archive_closed_seasons(history, previous, current, own):
    """Called from both full collection and merge. Inactive off-season checks
    are idempotent and do not advance a season's rank or dates."""
    history=copy.deepcopy(history or {})
    previous=previous or {};current=current or {}
    prev_season,current_season=previous.get("season"),current.get("season")
    if _season(prev_season) and _season(current_season) and current_season!=prev_season and current.get("status")!="unavailable":
        archive_season(history,previous,own,"seasonChanged",current.get("checkedAt"))
    if current.get("status")=="inactive" and current.get("groupState") in ("ended","warEnded","notInWar") and _season(current_season):
        if previous.get("season")==current_season:
            # First retain the predecessor's final observations in case the
            # terminal API response omitted already known matches.
            archive_season(history,previous,own,current.get("groupState"),current.get("checkedAt"))
        archive_season(history,current,own,current.get("groupState"),current.get("checkedAt"))
    return history

# Division history is derived only from the official clan warLeague object
# and confirmed season divisions, never the projected movement zones.
_DIVISION_ORDER=[family+" "+tier for family in ("bronze","silver","gold","crystal","master","champion","titan") for tier in ("iii","ii","i")]+["legend"]

def division_order(division):
    import unicodedata
    if not isinstance(division,dict) or not isinstance(division.get("name"),str):
        return None
    name="".join(ch for ch in unicodedata.normalize("NFD",division["name"].lower()) if unicodedata.category(ch)!="Mn")
    name=re.sub(r"^ligue\s+(?:de\s+|d['’]\s*)?","",name.strip())
    name=re.sub(r"\s+league\b","",name)
    french={"argent":"silver","or":"gold","cristal":"crystal","maitre":"master","maitres":"master","legende":"legend"}
    parts=name.split()
    if not parts:return None
    parts[0]=french.get(parts[0],parts[0])
    key=" ".join(parts)
    try:return _DIVISION_ORDER.index(key)
    except ValueError:return None

def _previous_month(season):
    if not _season(season):return None
    year,month=map(int,season.split("-"))
    return f"{year-1:04d}-12" if month==1 else f"{year:04d}-{month-1:02d}"

def division_progress(previous, current, group, history, observed_at):
    """Retain official current/best league and confirmed movements per season.
    Same-division after season end is provisional until the next consecutive
    league starts in the same division. A changed official division following
    a confirmed closure can be recorded immediately; no reliance on ranking.
    """
    result=copy.deepcopy(previous or {})
    old_best=result.get("best")
    old_current=result.get("current")
    group=group or {};history=history or {}
    moves=copy.deepcopy(result.get("transitions") or {})
    if isinstance(current,dict) and isinstance(current.get("name"),str):
        result["current"]=copy.deepcopy(current)
        result["currentObservedAt"]=observed_at
        result["currentConfirmed"]=True
        result.setdefault("observedSince",observed_at)
    else:
        result["currentConfirmed"]=False
    bests=[old_best,old_current,current]+[r.get("division") for r in history.values() if isinstance(r,dict)]
    eligible=[d for d in bests if division_order(d) is not None]
    if eligible:
        result["best"]=copy.deepcopy(max(eligible,key=division_order))
        result.setdefault("observedSince",observed_at)
    def confirm(season,division,proof,allow_same=False):
        if season in moves or season not in history:return
        before=history[season].get("division")
        old_rank,new_rank=division_order(before),division_order(division)
        if old_rank is None or new_rank is None:return
        if new_rank==old_rank and not allow_same:return
        try:
            if history[season].get("closedAt") and stamp(observed_at)<stamp(history[season]["closedAt"]):
                return
        except ERRORS:return
        moves[season]={"from":copy.deepcopy(before),"to":copy.deepcopy(division),
                       "outcome":"promotion" if new_rank>old_rank else "relegation" if new_rank<old_rank else "maintien",
                       "proof":proof,"confirmedAt":observed_at}
    if result.get("currentConfirmed") and division_order(current) is not None:
        season=group.get("season")
        if _season(season) and group.get("status")=="inactive" and group.get("groupState") in ("ended","warEnded","notInWar"):
            confirm(season,current,"officialDivisionAfterClosure")
        elif _season(season) and group.get("status")=="active":
            # The next league's starting division independently confirms the
            # preceding consecutive season; a skipped/unobserved month cannot
            # be attributed to an earlier one.
            starting=group.get("division")
            if division_order(starting)==division_order(current):
                confirm(_previous_month(season),current,"nextConsecutiveSeason",allow_same=True)
    for season,record in sorted(history.items()):
        prior_season=_previous_month(season)
        previous_archive=history.get(prior_season,{})
        if record.get("verifiedOwnSummaryInGame") and previous_archive.get("verifiedOwnSummaryInGame"):
            confirm(prior_season,record.get("officialSummary",{}).get("division"),"consecutiveHistoricalGameSummaries",allow_same=True)
    result["transitions"]=moves
    result["counts"]={kind:sum(m.get("outcome")==kind for m in moves.values()) for kind in ("promotion","maintien","relegation")}
    result["pendingSeasons"]=[s for s,r in sorted(history.items()) if _season(s) and division_order(r.get("division")) is not None and s not in moves]
    return result

def import_historical_seed(full, seed, own):
    """One-time, idempotent local augmentation of the existing confirmed full
    snapshot. No network or DB writes. Called by the authorised full pipeline
    only when an explicitly reviewed seed file is present in the release.
    Never overwrite a previously recorded official result or raw attack."""
    if not isinstance(seed,dict) or seed.get("clanTag")!=own or full.get("members",{}).get("clan",{}).get("tag")!=own:
        raise ValueError("Archive historique attribuée à un autre clan")
    copy_full=copy.deepcopy(full)
    members=copy_full["members"]
    history=members.setdefault("cwlHistory",{})
    for season,record in (seed.get("cwlHistory") or {}).items():
        if not _season(season) or record.get("season")!=season or record.get("archiveVersion")!=1:
            raise ValueError("Saison historique invalide")
        official=record.get("officialSummary") or {}
        if official and (not integer(official.get("rank"),1,8) or not integer(official.get("totalStars"),0,2000) or not integer(official.get("gameDestruction"),0,35000)):
            raise ValueError("Résumé historique officiel invalide")
        prior=history.get(season)
        if prior==record:continue
        if not prior:
            history[season]=copy.deepcopy(record)
        elif prior.get("complete") and prior.get("archiveVersion")==1:
            # An already complete record is immutable. A source comparison is
            # performed privately before any future import, not an overwrite.
            if official and (prior.get("officialSummary") or (record.get("complete") and prior.get("ownSummary") and
               (not official_rank_matches(prior["ownSummary"],official["rank"]) or prior["ownSummary"].get("totalStars")!=official["totalStars"]))):
                old_official=prior.get("officialSummary")
                if old_official and any(old_official.get(k)!=official.get(k) for k in ("rank","totalStars","gameDestruction")):
                    raise ValueError("Résumé historique contredit une archive confirmée")
                if not old_official and record.get("complete") and (not official_rank_matches(prior["ownSummary"],official["rank"]) or prior["ownSummary"].get("totalStars")!=official["totalStars"]):
                    raise ValueError("Résumé historique contredit une archive confirmée")
            continue
        else:
            old_official=prior.get("officialSummary")
            if old_official and official and any(old_official.get(k)!=official.get(k) for k in ("rank","totalStars","gameDestruction")):
                raise ValueError("Résumés historiques incompatibles")
            if old_official and official and all(tag in prior.get("matches",{}) and _match_facts(prior["matches"][tag])==_match_facts(match) for tag,match in record.get("matches",{}).items()):
                continue
            archive_season(history,record,own,record.get("closureReason","historicalSourceImport"),record.get("closedAt"))
            if official:
                history[season]["officialSummary"]=copy.deepcopy(official)
                history[season]["verifiedOwnSummaryInGame"]=True
            if record.get("source"):history[season].setdefault("source",copy.deepcopy(record["source"]))
    for key,entry in (seed.get("cwlWars") or {}).items():
        if not key.startswith("cwl:") or not _season(entry.get("season")) or entry.get("state")!="warEnded" or entry.get("summary",{}).get("clan",{}).get("tag")!=own:
            raise ValueError("Attaque historique hors périmètre CWL")
        prior=copy_full["wars"].get(key)
        if not prior:
            copy_full["wars"][key]=copy.deepcopy(entry);continue
        if prior.get("state")!="warEnded":
            raise ValueError("Archive historique contredit une guerre non terminée")
        for side in ("clan","opponent"):
            old=prior.get("summary",{}).get(side,{})
            new=entry.get("summary",{}).get(side,{})
            if any(old.get(k) is not None and new.get(k) is not None and old[k]!=new[k] for k in ("tag","stars","attacks","destructionPercentage")):
                raise ValueError("Scores historiques incompatibles")
        for order,attack in entry.get("attacks",{}).items():
            old=prior.setdefault("attacks",{}).get(order)
            if old and any(old.get(k) is not None and attack.get(k) is not None and old[k]!=attack[k] for k in ("tag","stars","destruction","defender")):
                raise ValueError("Attaques historiques incompatibles")
            prior["attacks"][order]={**attack,**{k:v for k,v in (old or {}).items() if v is not None}}
    return copy_full

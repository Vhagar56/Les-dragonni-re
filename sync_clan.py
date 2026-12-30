#!/usr/bin/env python3
"""Synchronise le clan Dragonnière depuis l'API officielle Clash of Clans."""
import json, os, sys
import cwl_group as cwl
import donation_history as donation
import defense_archive as defense
import closure_evidence as closure
import defense_private_store as private_defense
from datetime import date, datetime, timezone, timedelta
from pathlib import Path
from urllib.parse import quote
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError

CLAN_TAG = os.environ.get("CLAN_TAG", "#2U02QL99C")  # zéro, pas la lettre O
API_TOKEN = os.environ.get("COC_API_TOKEN")
OUT = Path(__file__).parent / "data" / "members.json"
PRIVATE_EXPORT = False  # raw facts may only be written by isolated collector

def api_get(path):
    url = "https://api.clashofclans.com/v1" + path
    req = Request(url, headers={
        "Authorization": "Bearer " + API_TOKEN,
        "Accept": "application/json",
        "User-Agent": "DragonniereClanWebsite/1.0"
    })
    with urlopen(req, timeout=30) as response:
        return json.loads(response.read().decode("utf-8"))

def official_war_league(league):
    """Only the clan's official warLeague object, never a player's ranking."""
    if not isinstance(league, dict) or type(league.get("id")) is not int or not isinstance(league.get("name"), str) or not league["name"].strip():
        return None
    result = {"id": league["id"], "name": league["name"]}
    # The current WarLeague schema normally exposes only id/name. Do not guess
    # a crest or substitute a player league/clan badge. Future iconUrls may be
    # used only if provided by this exact official object on its approved CDN.
    from urllib.parse import urlsplit
    urls = league.get("iconUrls")
    if isinstance(urls, dict):
        for size in ("medium", "small", "large", "tiny"):
            url = urls.get(size)
            if not isinstance(url, str):
                continue
            try:
                parts = urlsplit(url)
            except ValueError:
                continue
            if (parts.scheme == "https" and parts.netloc == "api-assets.clashofclans.com"
                and parts.path.startswith("/leagues/") and parts.path.endswith(".png")
                and not parts.query and not parts.fragment and ".." not in parts.path):
                result["iconUrl"] = url
                break
    return result


def war_summary(war):
    """Expose uniquement les champs du relevé officiel, sans déduire un score absent."""
    def side(value):
        if not isinstance(value, dict):
            return {}
        result = {k: value.get(k) for k in ("name", "tag", "clanLevel", "stars", "destructionPercentage", "attacks") if value.get(k) is not None}
        badge = (value.get("badgeUrls") or {}).get("medium")
        if isinstance(badge, str) and badge.startswith("https://api-assets.clashofclans.com/badges/"):
            result["badgeUrl"] = badge
        return result
    return {
        **{k: war.get(k) for k in ("state", "teamSize", "attacksPerMember", "preparationStartTime", "startTime", "endTime") if war.get(k) is not None},
        "clan": side(war.get("clan")),
        "opponent": side(war.get("opponent")),
    }


def war_timestamp(value):
    """Parse only official UTC timestamps; never match wars on approximate dates."""
    if not isinstance(value, str):
        return None
    for fmt in ("%Y%m%dT%H%M%S.%fZ", "%Y%m%dT%H%M%SZ"):
        try:
            return datetime.strptime(value, fmt).replace(tzinfo=timezone.utc)
        except ValueError:
            pass
    return None

def merge_summary(old, new):
    # Missing fields in a later snapshot must not erase a verified opponent.
    merged = {**(old or {}), **new}
    for side in ("clan", "opponent"):
        merged[side] = {**((old or {}).get(side) or {}), **(new.get(side) or {})}
    return merged

def archive_fingerprint(archive, entry):
    """Match a delayed result only if the complete recorded battle agrees."""
    own = entry.get("clan") or {}
    attacks = list((archive.get("attacks") or {}).values())
    size = entry.get("teamSize")
    if not isinstance(size, int) or size <= 0 or own.get("attacks") != len(attacks) or not attacks:
        return False
    # Compare one best result per opposing village (stars first, then destruction).
    best = {}
    for attack in attacks:
        defender = attack.get("defender")
        stars, destruction = attack.get("stars"), attack.get("destruction")
        if not defender or not isinstance(stars, (int, float)) or not isinstance(destruction, (int, float)):
            return False
        if not 0 <= stars <= 3 or not 0 <= destruction <= 100:
            return False
        best[defender] = max(best.get(defender, (0, 0)), (stars, destruction))
    if len(best) != size or sum(v[0] for v in best.values()) != own.get("stars"):
        return False
    official_destruction = own.get("destructionPercentage")
    calculated_destruction = sum(v[1] for v in best.values()) / size
    # Allow only rounding at the official hundredth of a percentage point.
    return isinstance(official_destruction, (int, float)) and abs(calculated_destruction - official_destruction) <= 0.005000001


def reconcile_warlog(wars, old_log, log, clan_tag):
    """Preserve official results; enrich only one-to-one classic-war matches.

    First use the recorded UTC end, or nominal start + 24 hours for older
    archives. A few seconds of clock skew require corroborating stars and
    attack count. An official end reported later than the nominal end can
    match an old archive only within two hours and with a complete matching
    fingerprint: total attacks, all opposing villages, stars and destruction.
    These are verification rules, not a reconstruction from dates alone.
    No attacks are invented for war-log-only results.
    """
    entries = {}
    for item in [*(old_log if isinstance(old_log, list) else []), *log]:
        if not isinstance(item, dict) or item.get("result") not in ("win", "lose", "tie"):
            continue  # CWL results may have no classic outcome.
        end = war_timestamp(item.get("endTime"))
        own, other = item.get("clan") or {}, item.get("opponent") or {}
        if end is None or own.get("tag") != clan_tag or not other.get("tag") or not other.get("name"):
            continue
        summary = war_summary(item)
        # war_summary reads badgeUrls from API, but previous normalized entries already have badgeUrl.
        for side in ("clan", "opponent"):
            badge = (item.get(side) or {}).get("badgeUrl")
            if isinstance(badge, str) and badge.startswith("https://api-assets.clashofclans.com/badges/"):
                summary[side]["badgeUrl"] = badge
        summary.update(state="warEnded", result=item["result"])
        identity = end.isoformat()
        entries[identity] = merge_summary(entries.get(identity), summary)

    # Build both directions BEFORE modifying archives. A result cannot be
    # assigned to multiple wars, or a war to multiple possible results.
    matches_by_result, matches_by_archive = {}, {}
    for identity, entry in entries.items():
        end = war_timestamp(entry.get("endTime"))
        for key, archive in wars.items():
            if key.startswith("cwl:") or not isinstance(archive, dict):
                continue
            start = war_timestamp(key)
            if start is None:
                continue
            existing = archive.get("summary") or {}
            stored_end = war_timestamp(existing.get("endTime"))
            expected = stored_end or (start + timedelta(hours=24))
            if (existing.get("clan") or {}).get("tag") not in (None, clan_tag):
                continue
            if (existing.get("opponent") or {}).get("tag") not in (None, entry["opponent"]["tag"]):
                continue
            delta = (end - expected).total_seconds()
            if delta != 0:
                if abs(delta) <= 5:
                    # Small timestamp skew still requires verified archived stars
                    # and an official attack count covering the archived attacks.
                    attacks = list((archive.get("attacks") or {}).values())
                    totals = sum(a.get("netStars", 0) for a in attacks)
                    if not attacks or entry["clan"].get("stars") != totals or not isinstance(entry["clan"].get("attacks"), int) or entry["clan"]["attacks"] < len(attacks):
                        continue
                elif stored_end is None and 0 < delta <= 2 * 3600:
                    if not archive_fingerprint(archive, entry):
                        continue
                else:
                    continue
            matches_by_result.setdefault(identity, []).append(key)
            matches_by_archive.setdefault(key, []).append(identity)

    for identity, keys in matches_by_result.items():
        if len(keys) != 1 or len(matches_by_archive[keys[0]]) != 1:
            continue
        key = keys[0]
        entry = entries[identity]
        entry["archiveStartTime"] = key
        summary = dict(entry, startTime=key)
        wars[key]["summary"] = merge_summary(wars[key].get("summary"), summary)
        wars[key]["state"] = "warEnded"
        defense.retain(wars[key])
    # Keep every official result; truncation would erase the lifetime win-streak record.
    return sorted(entries.values(), key=lambda item: war_timestamp(item["endTime"]), reverse=True)


from zoneinfo import ZoneInfo
PARIS = ZoneInfo("Europe/Paris")

def month_of(dt):
    return dt.astimezone(PARIS).strftime("%Y-%m")

def previous_month(dt):
    local = dt.astimezone(PARIS)
    return (local.replace(day=1) - timedelta(days=1)).strftime("%Y-%m")

def honor_rank(wars, month, members):
    """Use only individual attack records of classic wars with a confirmed end in Paris."""
    member_names = {m["tag"]: m.get("name") or m["tag"] for m in members if m.get("tag")}
    players, included, partial = {}, 0, 0
    for key, war in wars.items():
        if key.startswith("cwl:") or war.get("state") != "warEnded":
            continue
        summary = war.get("summary") or {}
        end = war_timestamp(summary.get("endTime"))
        if not end or month_of(end) != month:
            continue
        attacks = list((war.get("attacks") or {}).values())
        included += 1
        official = (summary.get("clan") or {}).get("attacks")
        if not isinstance(official, int) or official != len(attacks):
            partial += 1
        for a in attacks:
            if not isinstance(a.get("stars"), (int, float)) or not a.get("tag"):
                continue
            tag = a["tag"]
            row = players.setdefault(tag, dict(tag=tag, name=member_names.get(tag, a.get("name") or tag), attacks=0, stars=0, netStars=0, triples=0, destruction=0, destructionCount=0))
            row["attacks"] += 1
            row["stars"] += a["stars"]
            row["netStars"] += a.get("netStars") or 0
            row["triples"] += int(a["stars"] == 3)
            if isinstance(a.get("destruction"), (int, float)):
                row["destruction"] += a["destruction"]
                row["destructionCount"] += 1
    rows = [r for r in players.values() if r["tag"] in member_names and r["attacks"] >= 4 and r["destructionCount"] == r["attacks"]]
    max_net = max([1]+[r["netStars"] for r in rows])
    max_attacks = max([1]+[r["attacks"] for r in rows])
    for r in rows:
        r["score"] = 50*r["netStars"]/max_net + 25*r["triples"]/r["attacks"] + 15*r["destruction"]/r["attacks"]/100 + 10*r["attacks"]/max_attacks
    rows.sort(key=lambda r: (-r["score"], -r["netStars"], -r["destruction"]/r["attacks"], r["name"].casefold(), r["tag"]))
    last = None
    for i, r in enumerate(rows):
        if last and abs(r["score"]-last["score"]) <= 1e-8 and r["netStars"] == last["netStars"] and r["destruction"]/r["attacks"] == last["destruction"]/last["attacks"]:
            r["rank"] = last["rank"]
        else:
            r["rank"] = i+1
        last = r
    return rows, included, partial, len(players)

def monthly_honor_coverage(wars, month, war_log, clan):
    """Confirm complete individual classic-war evidence before sealing a future title.
    Never infer missing individual attacks. Return public aggregate counts only.
    """
    official = {}
    issues = set()
    own = CLAN_TAG.strip().upper()
    # Global official counters detect a war absent from BOTH the log and archive.
    # Fail closed if inventory is incomplete, without inventing missing dates.
    from collections import Counter
    counters = {"win":"warWins","lose":"warLosses","tie":"warTies"}
    observed_results=Counter()
    identities=set()
    for entry in war_log or []:
        if not isinstance(entry,dict):
            issues.add("invalid_official_identity")
            continue
        end=war_timestamp(entry.get("endTime"))
        a,b=entry.get("clan") or {},entry.get("opponent") or {}
        result=entry.get("result")
        if (not end or entry.get("state")!="warEnded" or a.get("tag")!=own
                or not closure.tag(b.get("tag")) or b.get("tag")==own or result not in counters):
            issues.add("invalid_official_identity")
            continue
        # A terminal result must agree with the official collective score.
        import math
        try:
            size=entry.get("teamSize")
            if not defense.integer(size,1,50):raise ValueError("invalid team")
            for side in (a,b):
                if not defense.integer(side.get("stars"),0,size*3) or type(side.get("destructionPercentage")) not in (int,float) or not math.isfinite(side["destructionPercentage"]) or not 0<=side["destructionPercentage"]<=100:
                    raise ValueError("invalid score")
            va=(a["stars"],a["destructionPercentage"]);vb=(b["stars"],b["destructionPercentage"])
            if result!=("win" if va>vb else "lose" if va<vb else "tie"):raise ValueError("contradictory result")
        except (ValueError,TypeError,KeyError):
            issues.add("official_result_score_conflict")
        identity=end
        if identity in identities:
            issues.add("duplicate_official_result")
            continue
        identities.add(identity)
        observed_results[result]+=1
    if not isinstance(clan,dict) or any(type(clan.get(field)) is not int or clan[field]<0
            or clan[field]!=observed_results[result] for result,field in counters.items()):
        issues.add("official_inventory_gap")
    for entry in war_log or []:
        end = war_timestamp(entry.get("endTime")) if isinstance(entry, dict) else None
        if not end:
            issues.add("invalid_official_end")
            continue
        if month_of(end) != month:
            continue
        key = entry.get("archiveStartTime")
        if not isinstance(key, str) or not war_timestamp(key) or war_timestamp(key)>=end or key in official:
            issues.add("unlinked_or_duplicate_war")
            continue
        official[key] = entry
    archives = {
        key: war for key, war in wars.items()
        if not key.startswith("cwl:") and war.get("state") == "warEnded"
        and (end := war_timestamp((war.get("summary") or {}).get("endTime")))
        and month_of(end) == month
    }
    if not official or set(official) != set(archives):
        issues.add("war_log_archive_mismatch")
    expected = recorded = 0
    for key, entry in official.items():
        w = archives.get(key)
        count = (entry.get("clan") or {}).get("attacks")
        score = (entry.get("clan") or {}).get("stars")
        if type(count) is not int or count < 0 or type(score) is not int or score < 0:
            issues.add("official_totals_missing")
            continue
        expected += count
        if not w:
            continue
        summary = w.get("summary") or {}
        if war_timestamp(summary.get("endTime")) != war_timestamp(entry.get("endTime")) or (summary.get("clan") or {}).get("attacks") != count or (summary.get("clan") or {}).get("stars") != score:
            issues.add("summary_mismatch")
        if (summary.get("startTime")!=key or any(
                (summary.get(side) or {}).get("tag")!=(entry.get(side) or {}).get("tag") for side in ("clan","opponent"))
                or any(summary.get(field)!=entry.get(field) for field in ("teamSize","attacksPerMember"))
                or (summary.get("clan") or {}).get("destructionPercentage")!=(entry.get("clan") or {}).get("destructionPercentage")):
            issues.add("summary_identity_mismatch")
        if not closure.offensive_complete(entry,w.get("attacks"),own,require_net=True):
            issues.add("invalid_attack_evidence")
        attacks = w.get("attacks") or {}
        if not isinstance(attacks, dict):
            issues.add("invalid_attack")
            continue
        recorded += len(attacks)
        if len(attacks) != count:
            issues.add("attack_count_mismatch")
        try:
            keys = sorted(attacks, key=int)
            if any(not isinstance(order,str) or not order.isdigit() or int(order) <= 0 or str(int(order)) != order for order in keys):
                raise ValueError("invalid order")
            from math import isfinite
            best, total = {}, 0
            for order in keys:
                a = attacks[order]
                stars, damage, defender = a.get("stars"), a.get("destruction"), a.get("defender")
                if not a.get("tag") or not defender or type(stars) is not int or not 0 <= stars <= 3 or type(damage) not in (int,float) or not isfinite(damage) or not 0 <= damage <= 100:
                    raise ValueError("invalid attack")
                prev = best.get(defender,0)
                net = max(0,stars-prev)
                if type(a.get("netStars")) is not int or a["netStars"] != net:
                    raise ValueError("net mismatch")
                best[defender] = max(prev,stars)
                total += net
            if total != score:
                issues.add("star_total_mismatch")
        except (ValueError,TypeError,AttributeError,OverflowError):
            issues.add("invalid_attack")
    return {"status":"complete" if not issues else "incomplete", "officialWars":len(official),
            "archivedWars":len(archives), "expectedAttacks":expected, "recordedAttacks":recorded,
            "issues":sorted(issues)}


def settle_honors(previous, payload, wars, now):
    """Archive each month once, after 20:00 Paris on the first following day.
    If feeds are unavailable, wait for the next successful sync; never overwrite a settled title.
    """
    records = dict(previous.get("monthlyHonors") or {})
    pending = dict(previous.get("monthlyHonorPending") or {})
    local = now.astimezone(PARIS)
    target = previous_month(now)
    if target >= "2026-12" and target not in records and target not in pending:
        # Prefer the last recorded roster before closing; do not use mutable public nicknames.
        old = previous.get("updatedAt")
        old_month = None
        try:
            old_month = month_of(datetime.fromisoformat(old.replace("Z","+00:00")))
        except (AttributeError, ValueError):
            pass
        roster = previous.get("members") if old_month == target else payload.get("members")
        pending[target] = {"members": [{"tag":m.get("tag"), "name":m.get("name")} for m in (roster or []) if m.get("tag")], "rosterAt":old if old_month==target else payload["updatedAt"]}
    ready = payload.get("warStatus") == "available" and payload.get("warLogStatus") == "available"
    for month, snapshot in list(pending.items()):
        if month in records:
            pending.pop(month)
            continue
        if month >= month_of(now) or (month == target and local.day == 1 and local.hour < 20) or not ready:
            continue
        # A war with end in the closed month but still reported active needs another verified update.
        if any(not k.startswith("cwl:") and w.get("state") in ("preparation","inWar") and (end:=war_timestamp((w.get("summary") or {}).get("endTime"))) and month_of(end)==month for k,w in wars.items()):
            continue
        rows, count, partial, players = honor_rank(wars, month, snapshot["members"])
        if not count or not snapshot["members"]:
            continue  # no reliable basis for a final decision
        official_count=sum(1 for w in payload.get("warLog",[]) if (end:=war_timestamp(w.get("endTime"))) and month_of(end)==month)
        # Forward-only guard: December 2026 stays under its already agreed
        # process; from January 2027 require full official coverage before a title
        # can become immutable. Keep the closure roster in pending for retries.
        if month >= "2027-01":
            coverage = monthly_honor_coverage(wars, month, payload.get("warLog", []), payload.get("clan"))
            if coverage["status"] != "complete" or partial:
                pending[month] = {**snapshot, "coverage": coverage}
                continue
        status="awarded" if rows else "unawarded"
        records[month] = {"month":month,"status":status,"finalizedAt":now.isoformat(),"rosterAt":snapshot["rosterAt"],"rows":rows,"wars":count,"partialWars":partial,"officialWars":official_count,"players":players,"rule":"classic-end-paris-v1"}
        pending.pop(month)
    payload["monthlyHonors"] = records
    payload["monthlyHonorPending"] = pending


def main(public_only=None):
    if public_only is None:
        public_only = not PRIVATE_EXPORT
    if not API_TOKEN:
        print("ERREUR: variable COC_API_TOKEN absente.", file=sys.stderr)
        sys.exit(2)
    tag = quote(CLAN_TAG.strip().upper(), safe="")
    try:
        clan = api_get("/clans/" + tag)
        members_data = api_get("/clans/" + tag + "/members?limit=50")
        payload = {
            "updatedAt": datetime.now(timezone.utc).isoformat(),
            "clan": {
                "name": clan.get("name"),
                "tag": clan.get("tag"),
                "clanLevel": clan.get("clanLevel"),
                "members": clan.get("members"),
                "clanPoints": clan.get("clanPoints"),
                "warWins": clan.get("warWins"),
                "warLosses": clan.get("warLosses"),
                "warTies": clan.get("warTies"),
                **({"warWinStreak": clan["warWinStreak"]} if type(clan.get("warWinStreak")) is int and clan["warWinStreak"] >= 0 else {})
            },
            "members": [{
                "tag": m.get("tag"),
                "name": m.get("name"),
                "role": m.get("role"),
                "expLevel": m.get("expLevel"),
                "trophies": m.get("trophies"),
                "builderBaseTrophies": m.get("builderBaseTrophies"),
                "townHallLevel": m.get("townHallLevel"),
                "donations": m.get("donations"),
                "donationsReceived": m.get("donationsReceived")
            } for m in members_data.get("items", [])]
        }
        league = official_war_league(clan.get("warLeague"))
        if league:
            payload["clan"]["warLeague"] = league
        # Conserve une mesure quotidienne par joueur pour la progression.
        history_path = OUT.parent / "progress.json"
        history = json.loads(history_path.read_text(encoding="utf-8")) if history_path.exists() else {}
        today = datetime.now(timezone.utc).date().isoformat()
        for member in payload["members"]:
            if not member.get("tag") or not isinstance(member.get("trophies"), int):
                continue
            points = history.setdefault(member["tag"], {})
            points[today] = member["trophies"]
            dates = sorted(points)
            cutoff = (date.fromisoformat(today) - timedelta(days=7)).isoformat()
            baseline = [d for d in dates if d <= cutoff]
            if baseline:
                member["weeklyProgress"] = member["trophies"] - points[baseline[-1]]
            history[member["tag"]] = {d: points[d] for d in dates[-90:]}
        OUT.parent.mkdir(parents=True, exist_ok=True)
        history_tmp = history_path.with_suffix(".tmp")
        history_tmp.write_text(json.dumps(history, ensure_ascii=False), encoding="utf-8")
        history_tmp.replace(history_path)
        # Conserve le total officiel du clan et son effectif, un point par jour.
        # Amorçage par le dernier relevé réel déjà présent, jamais par extrapolation.
        previous = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {}
        previous_payload = previous
        clan_history = dict(previous.get("clanHistory") or {})
        def record_clan(snapshot):
            stamp = snapshot.get("updatedAt", "")[:10]
            values = snapshot.get("clan", {})
            if len(stamp) == 10 and isinstance(values.get("clanPoints"), int) and isinstance(values.get("members"), int):
                clan_history[stamp] = {"clanPoints": values["clanPoints"], "members": values["members"]}
        record_clan(previous)
        record_clan(payload)
        payload["clanHistory"] = {d: clan_history[d] for d in sorted(clan_history)[-90:]}
        # Archive les attaques par guerre et ordre, sans double comptage.
        archive = OUT.parent / "wars.json"
        wars = json.loads(archive.read_text(encoding="utf-8")) if archive.exists() else {}
        try:
            war = api_get("/clans/" + tag + "/currentwar")
            payload["currentWar"] = war_summary(war)
            payload["warUpdatedAt"] = payload["updatedAt"]
            if war.get("state") in ("preparation", "inWar", "warEnded") and war.get("startTime"):
                key = war["startTime"]
                attacks = {}
                for member in war.get("clan", {}).get("members", []):
                    for attack in member.get("attacks", []):
                        if attack.get("order") is not None:
                            attacks[str(attack["order"])] = {
                                "tag": member.get("tag"), "name": member.get("name"),
                                "stars": attack.get("stars", 0),
                                "destruction": attack.get("destructionPercentage", 0),
                                "defender": attack.get("defenderTag")
                            }
                prior = wars.get(key, {})
                wars[key] = {"state": war["state"], "summary": merge_summary(prior.get("summary"), payload["currentWar"]), "attacks": {**prior.get("attacks", {}), **attacks}}
                wars[key]["closureOffenseFinal"] = war["state"]=="warEnded" and closure.offensive_complete(war_summary(war),wars[key]["attacks"],CLAN_TAG.strip().upper())
                defense.retain(wars[key], defense.capture(war, CLAN_TAG.strip().upper(), payload["updatedAt"]), previous=prior.get(defense.FIELD) or {})
                payload["currentWar"] = wars[key]["summary"]
            payload["warStatus"] = "available"
        except (HTTPError, URLError, TimeoutError, ValueError):
            payload["warStatus"] = "unavailable"
        # Journal officiel : indépendant de currentwar. Il complète les anciens
        # adversaires/scores sans modifier ni inventer les attaques individuelles.
        previous_log = previous.get("warLog") or []
        try:
            log_response = api_get("/clans/" + tag + "/warlog?limit=50")
            log_items = log_response.get("items")
            if not isinstance(log_items, list):
                raise ValueError("Journal de guerre sans liste exploitable")
            payload["warLog"] = reconcile_warlog(wars, previous_log, log_items, CLAN_TAG.strip().upper())
            payload["warLogStatus"] = "available"
            payload["warLogUpdatedAt"] = payload["updatedAt"]
        except (HTTPError, URLError, TimeoutError, ValueError):
            payload["warLog"] = reconcile_warlog(wars, previous_log, [], CLAN_TAG.strip().upper())
            payload["warLogStatus"] = "unavailable"
            if previous.get("warLogUpdatedAt"):
                payload["warLogUpdatedAt"] = previous["warLogUpdatedAt"]
        # Ligue : snapshot de groupe indépendant, y compris les autres clans.
        group = cwl.collect(api_get, CLAN_TAG.strip().upper(), previous.get("cwlGroup"))
        if group.get("status") == "active" and not group.get("division") and league:
            group["division"] = league
        payload["cwlGroup"] = group
        payload["cwlStatus"] = "available" if group.get("status") == "active" else "unavailable"
        if group.get("season"):
            payload["cwlSeason"] = group["season"]
        old_group = previous.get("cwlGroup") or {}
        cwl_history = cwl.archive_closed_seasons(previous.get("cwlHistory"), old_group, group, CLAN_TAG.strip().upper())
        if cwl_history:
            payload["cwlHistory"] = cwl_history
        # The clan's official warLeague alone can establish a division change.
        payload["cwlDivisionProgress"] = cwl.division_progress(previous.get("cwlDivisionProgress"), league, group, cwl_history, payload["updatedAt"])
        cwl.archive_own(group, wars, CLAN_TAG.strip().upper())
        # Les étoiles brutes ne sont pas toutes des étoiles nouvelles pour le clan.
        totals = {}
        for recorded in wars.values():
            best = {}
            for order, attack in sorted(recorded["attacks"].items(), key=lambda item: int(item[0])):
                defender = attack.get("defender")
                stars = attack.get("stars", 0)
                previous = best.get(defender, 0)
                attack["netStars"] = max(0, stars - previous) if defender else 0
                if defender:
                    best[defender] = max(previous, stars)

        cwl.apply_archive_metrics(payload, wars, CLAN_TAG.strip().upper(), group)
        for key, war in wars.items():
            if key.startswith("cwl:"):
                continue
            for attack in war["attacks"].values():
                row = totals.setdefault(attack["tag"], {"attacks": 0, "stars": 0, "triples": 0, "destruction": 0, "netStars": 0})
                row["attacks"] += 1
                row["stars"] += attack["stars"]
                row["netStars"] += attack["netStars"]
                row["triples"] += int(attack["stars"] == 3)
                row["destruction"] += attack["destruction"]
        for member in payload["members"]:
            row = totals.get(member["tag"])
            if row:
                member["warStats"] = dict(row, averageStars=round(row["stars"]/row["attacks"], 2), averageDestruction=round(row["destruction"]/row["attacks"], 2))
        # Périodes calculées à partir de la date de début des guerres.
        now = datetime.now(timezone.utc)
        for period, days in (("week", 7), ("month", 30)):
            grouped = {}
            for key, war in wars.items():
                if key.startswith("cwl:"):
                    continue
                try:
                    started = datetime.strptime(key, "%Y%m%dT%H%M%S.%fZ").replace(tzinfo=timezone.utc)
                except ValueError:
                    continue
                if not now - timedelta(days=days) <= started <= now:
                    continue
                for attack in war["attacks"].values():
                    row = grouped.setdefault(attack["tag"], {"attacks":0,"stars":0,"netStars":0,"triples":0,"destruction":0})
                    row["attacks"] += 1
                    row["stars"] += attack["stars"]
                    row["netStars"] += attack["netStars"]
                    row["triples"] += int(attack["stars"] == 3)
                    row["destruction"] += attack["destruction"]
            for member in payload["members"]:
                row = grouped.get(member["tag"])
                if row:
                    member.setdefault("warPeriods", {})[period] = dict(row, averageStars=round(row["stars"]/row["attacks"],2), averageDestruction=round(row["destruction"]/row["attacks"],2))
        settle_honors(previous_payload, payload, wars, datetime.fromisoformat(payload["updatedAt"]))
        if previous_payload.get("donationHistory") is not None:
            donation.advance(payload, previous_payload["donationHistory"])
        OUT.parent.mkdir(parents=True, exist_ok=True)
        archive_tmp = archive.with_suffix(".tmp")
        if public_only:
            wars, payload = private_defense.strip(wars), private_defense.strip(payload)
        archive_tmp.write_text(json.dumps(wars, ensure_ascii=False, indent=2), encoding="utf-8")
        archive_tmp.replace(archive)
        OUT.parent.mkdir(parents=True, exist_ok=True)
        tmp = OUT.with_suffix(".tmp")
        tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(OUT)
        print(f"OK: {len(payload['members'])} membres synchronisés à {payload['updatedAt']}")
    except HTTPError as e:
        # Do not publish raw service bodies in GitHub Actions logs.
        print(f"Erreur API HTTP {e.code}", file=sys.stderr)
        sys.exit(1)
    except (URLError, TimeoutError, ValueError) as e:
        print(f"Erreur de synchronisation: {type(e).__name__}", file=sys.stderr)
        sys.exit(1)

if __name__ == "__main__":
    main(public_only=True)


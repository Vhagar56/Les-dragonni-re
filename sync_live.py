#!/usr/bin/env python3
"""Publish verified public clan snapshots independently of the website's code.

All writes are through the existing server-side service role. Reads/writes fail
closed: a database outage must never replace a newer snapshot with old Git data.
"""
import copy
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen

import sync_clan as sync
import cwl_group as cwl
import donation_history as donation
import defense_archive as defense
import closure_evidence as closure
import defense_private_store as private_defense

ROOT = Path(__file__).parent
FILES = ("members", "wars", "progress")
TABLE = "clan_public_live"
PROJECT = "https://inspbckspdpgcjgatqls.supabase.co"


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def parse_stamp(stamp):
    try:
        dt = datetime.fromisoformat(stamp)
        if dt.tzinfo is None:
            raise ValueError("Relevé sans fuseau")
        return dt
    except (TypeError, ValueError):
        raise ValueError("Date de relevé invalide") from None


def read_files(directory):
    return {name: json.loads((directory / (name + ".json")).read_text(encoding="utf-8")) for name in FILES}


def write_files(directory, snapshot):
    for name in FILES:
        path = directory / (name + ".json")
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(snapshot[name], ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(path)


def validate_full(full):
    if not isinstance(full, dict) or set(full) != set(FILES):
        raise ValueError("Relevé complet invalide")
    members = full["members"]
    if not isinstance(members, dict) or not isinstance(members.get("members"), list):
        raise ValueError("Effectif invalide")
    if members.get("clan", {}).get("tag") != sync.CLAN_TAG.strip().upper():
        raise ValueError("Clan différent de la source officielle")
    parse_stamp(members.get("updatedAt"))
    if not isinstance(full["wars"], dict) or not isinstance(full["progress"], dict):
        raise ValueError("Historique invalide")
    return full


def validate_war(war):
    if not isinstance(war, dict) or war.get("warStatus") not in ("available", "unavailable"):
        raise ValueError("Relevé guerre invalide")
    parse_stamp(war.get("checkedAt"))
    parse_stamp(war.get("fullUpdatedAt"))
    if war["warStatus"] == "available":
        parse_stamp(war.get("warUpdatedAt"))
        if war.get("currentWar", {}).get("state") not in ("preparation", "inWar", "warEnded", "notInWar"):
            raise ValueError("État guerre invalide")
    if not isinstance(war.get("delta"), dict):
        raise ValueError("Archive intermédiaire invalide")
    return war


class Store:
    def __init__(self):
        cfg = json.loads((ROOT / "chat-config.json").read_text(encoding="utf-8"))
        if cfg.get("url") != PROJECT or not cfg.get("publishableKey"):
            raise RuntimeError("Configuration de données publiques invalide")
        self.public = cfg["publishableKey"]
        self.secret = os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
        if not self.secret:
            raise RuntimeError("Secret serveur absent (aucune écriture)")
        self.url = PROJECT + "/rest/v1/" + TABLE

    def request(self, method="GET", columns="full,war", data=None, public=False):
        key = self.public if public else self.secret
        url = self.url + "?id=eq.clan&select=" + columns if method != "POST" else self.url
        headers = {"apikey": key, "Accept": "application/json", "Content-Type": "application/json"}
        if not public:
            headers["Authorization"] = "Bearer " + key
        if method == "POST":
            headers["Prefer"] = "return=minimal"
        elif method == "PATCH":
            headers["Prefer"] = "return=minimal"
        req = Request(url, data=json.dumps(data, ensure_ascii=False).encode() if data is not None else None,
                      headers=headers, method=method)
        with urlopen(req, timeout=20) as res:
            return json.load(res) if method == "GET" else None

    def read(self, columns="full,war", public=False):
        rows = self.request(columns=columns, public=public)
        if not isinstance(rows, list) or len(rows) > 1:
            raise ValueError("Réponse de stockage invalide")
        return rows[0] if rows else None

    def publish(self, row, bootstrap=False):
        private_defense.assert_public(row)
        self.request("POST" if bootstrap else "PATCH", data={"id": "clan", **row} if bootstrap else row)
        actual = self.read(",".join(row), public=True)
        if actual != row:
            raise RuntimeError("Relevé écrit mais lecture publique non confirmée")
        # No direct KV writer here. The private scheduled Worker reads only
        # committed public snapshots and reserves its own durable write budget.
        # This avoids a second publisher and any Cloudflare token in GitHub.


def net_stars(entry):
    best = {}
    for _, attack in sorted(entry["attacks"].items(), key=lambda item: int(item[0])):
        defender = attack.get("defender")
        stars = attack.get("stars", 0)
        previous = best.get(defender, 0)
        attack["netStars"] = max(0, stars - previous) if defender else 0
        if defender:
            best[defender] = max(previous, stars)


def war_from_full(full, previous_war=None):
    m = full["members"]
    current = m.get("currentWar")
    result = {"checkedAt": m["updatedAt"], "fullUpdatedAt": m["updatedAt"], "warStatus": m.get("warStatus", "unavailable"), "delta": {}}
    if result["warStatus"] == "available" and current:
        result.update(currentWar=current, warUpdatedAt=m.get("warUpdatedAt", m["updatedAt"]))
        key = current.get("startTime")
        if key in full["wars"]:
            result["delta"][key] = copy.deepcopy(full["wars"][key])
    else:
        result["warStatus"] = "unavailable"
    if isinstance(m.get("cwlGroup"), dict):
        result["cwlGroup"] = copy.deepcopy(m["cwlGroup"])
    result["closureSchedule"] = closure.schedule(result, sync.CLAN_TAG.strip().upper(), previous_war)
    return validate_war(result)


def update_war(old, fetch=sync.api_get, stamp=None):
    """Fetch only currentwar. Keep attacks already observed even across war transitions."""
    validate_war(old)
    stamp = stamp or now_iso()
    if parse_stamp(stamp) < parse_stamp(old["checkedAt"]):
        raise ValueError("Un relevé ancien ne peut pas écraser le dernier")
    delta = copy.deepcopy(old["delta"])
    out = {"checkedAt": stamp, "fullUpdatedAt": old["fullUpdatedAt"], "warStatus": "unavailable", "delta": delta}
    try:
        war = fetch("/clans/" + quote(sync.CLAN_TAG.strip().upper(), safe="") + "/currentwar")
        state = war.get("state")
        if state not in ("preparation", "inWar", "warEnded", "notInWar"):
            raise ValueError("État officiel absent")
        if state != "notInWar":
            if war.get("clan", {}).get("tag") != sync.CLAN_TAG.strip().upper() or not sync.war_timestamp(war.get("startTime")):
                raise ValueError("Guerre non attribuable au clan")
        summary = sync.war_summary(war)
        if state != "notInWar":
            key = war["startTime"]
            entry = copy.deepcopy(delta.get(key, {"attacks": {}, "summary": {}}))
            # Never regress a completed battle or erase already observed attacks.
            if entry.get("state") == "warEnded" and state != "warEnded":
                raise ValueError("État de guerre en régression")
            for player in war.get("clan", {}).get("members", []):
                for a in player.get("attacks", []):
                    if a.get("order") is not None:
                        if not isinstance(a.get("stars"), int) or not isinstance(a.get("destructionPercentage"), (int, float)):
                            raise ValueError("Attaque incomplète")
                        entry["attacks"][str(a["order"])] = {"tag": player.get("tag"), "name": player.get("name"),
                            "stars": a["stars"], "destruction": a["destructionPercentage"], "defender": a.get("defenderTag")}
            entry.update(state=state, summary=sync.merge_summary(entry.get("summary"), summary))
            net_stars(entry)
            entry["closureOffenseFinal"] = state=="warEnded" and closure.offensive_complete(sync.war_summary(war),entry["attacks"],sync.CLAN_TAG.strip().upper())
            defense.retain(entry, defense.capture(war, sync.CLAN_TAG.strip().upper(), stamp))
            delta[key] = entry
            summary = entry["summary"]
        out.update(warStatus="available", warUpdatedAt=stamp, currentWar=summary)
    except (HTTPError, URLError, TimeoutError, ValueError, AttributeError, TypeError):
        # Keep the last complete archive, not partially parsed changes.
        out["delta"] = copy.deepcopy(old["delta"])
    # Independent from classic war success: no second job, no extra DB write.
    own=sync.CLAN_TAG.strip().upper()
    out["cwlGroup"] = cwl.collect(fetch, own, old.get("cwlGroup"), clock=(lambda: stamp) if fetch is not sync.api_get else cwl.now_iso, force=False)
    # The fast row already keeps the closed group until full collection.
    # Preserve the last closed season only if a new season arrives before a
    # complete collection can archive the predecessor. No extra DB write.
    closed=copy.deepcopy(old.get("cwlClosedArchive") or {})
    closed_details=copy.deepcopy(old.get("cwlClosedDetails") or {})
    previous_group=old.get("cwlGroup") or {}
    if previous_group.get("season") and out["cwlGroup"].get("season") and previous_group["season"]!=out["cwlGroup"]["season"] and out["cwlGroup"].get("status")!="unavailable":
        closed=cwl.archive_closed_seasons(closed,previous_group,out["cwlGroup"],own)
        # Compact season archives omit individual attacks by design. Retain the
        # outgoing group's own raw matches until the next complete collection.
        # Otherwise a final observation made only by the quick channel is lost.
        season=previous_group["season"]
        if season in closed:
            own_matches={tag:copy.deepcopy(m) for tag,m in previous_group.get("matches",{}).items()
                         if m.get("season")==season and "ownAttacks" in m and
                         own in (m.get("clan",{}).get("tag"),m.get("opponent",{}).get("tag"))}
            if own_matches:closed_details[season]={"season":season,"matches":own_matches}
    if closed:out["cwlClosedArchive"]=closed
    if closed_details:out["cwlClosedDetails"]=closed_details
    out["closureSchedule"] = closure.schedule(out,own,old)
    return validate_war(out)


def merge_archive(full, war):
    """Merge a more recent, independently observed delta before a full recomputation."""
    combined = copy.deepcopy(full)
    for key, entry in war["delta"].items():
        previous = combined["wars"].get(key, {})
        merged = {**previous, **entry, "summary": sync.merge_summary(previous.get("summary"), entry.get("summary", {})),
                  "attacks": {**previous.get("attacks", {}), **entry["attacks"]}}
        if previous.get("state") == "warEnded":
            merged["state"] = "warEnded"
            merged["summary"]["state"] = "warEnded"
        defense_summary = previous.get("summary", {}) if previous.get("state") == "warEnded" and entry.get("state") != "warEnded" else merged["summary"]
        defense.retain(merged, entry.get(defense.FIELD), previous=previous.get(defense.FIELD) or {}, summary=defense_summary)
        net_stars(merged)
        combined["wars"][key] = merged
    group = war.get("cwlGroup")
    if isinstance(group, dict):
        old = combined["members"].get("cwlGroup") or {}
        if not old.get("checkedAt") or parse_stamp(group["checkedAt"]) >= parse_stamp(old["checkedAt"]):
            history=copy.deepcopy(combined["members"].get("cwlHistory") or {})
            for record in (war.get("cwlClosedArchive") or {}).values():
                cwl.archive_season(history,record,sync.CLAN_TAG.strip().upper(),record.get("closureReason","seasonChanged"),record.get("closedAt"))
            history=cwl.archive_closed_seasons(history,old,group,sync.CLAN_TAG.strip().upper())
            if history:combined["members"]["cwlHistory"]=history
            combined["members"]["cwlGroup"] = copy.deepcopy(group)
            own=sync.CLAN_TAG.strip().upper()
            # Recover own attack details from a season that rolled over before
            # the full snapshot, and retain the prior full group's known detail.
            for season,details in (war.get("cwlClosedDetails") or {}).items():
                if season in history and details.get("season")==season:
                    cwl.archive_own(cwl.retained_details(details,history[season]),combined["wars"],own)
            if old.get("season") in history and old.get("season")!=group.get("season"):
                cwl.archive_own(cwl.retained_details(old,history[old["season"]]),combined["wars"],own)
            cwl.archive_own(group, combined["wars"], own)
            for key, entry in combined["wars"].items():
                if key.startswith("cwl:"):
                    net_stars(entry)
            # The fallback exporter and the full collector must start from the
            # same recalculated CWL totals as the rapid browser channel.
            if any(key.startswith("cwl:") for key in combined["wars"]) or group.get("season") or "cwlCoverage" in combined["members"]:
                cwl.apply_archive_metrics(combined["members"], combined["wars"], sync.CLAN_TAG.strip().upper(), group)
    return combined


def validate_preserved(baseline, full):
    defense.validate_preserved(baseline["wars"], full["wars"])
    # Refuse accidental loss of any already verified attack or official award.
    for key, entry in baseline["wars"].items():
        attacks = full["wars"].get(key, {}).get("attacks", {})
        if not set(entry.get("attacks", {})).issubset(attacks):
            raise RuntimeError("Historique d'attaques incomplet")
        # A final CWL match is immutable: recovering earlier missing orders can
        # change derived netStars, but never a known raw attack or final score.
        if key.startswith("cwl:") and entry.get("state")=="warEnded":
            current=full["wars"].get(key,{})
            if current.get("state")!="warEnded":
                raise RuntimeError("État final CWL altéré")
            for order,attack in entry.get("attacks",{}).items():
                for field in ("tag","stars","destruction","defender"):
                    if attack.get(field) is not None and attack[field]!=attacks[order].get(field):
                        raise RuntimeError("Attaque CWL finale altérée")
            for side in ("clan","opponent"):
                old_side=entry.get("summary",{}).get(side,{})
                new_side=current.get("summary",{}).get(side,{})
                for field in ("tag","stars","attacks","destructionPercentage"):
                    if old_side.get(field) is not None and old_side[field]!=new_side.get(field):
                        raise RuntimeError("Score CWL final altéré")
    # Full official classic results are the basis for the lifetime win streak.
    # A missing or contradictory result must not silently erase the record.
    def classic_results(payload):
        tag=payload.get("clan",{}).get("tag")
        rows={}
        for w in payload.get("warLog") or []:
            if not isinstance(w,dict) or w.get("result") not in ("win","lose","tie") or w.get("state")!="warEnded" or w.get("clan",{}).get("tag")!=tag or not tag:
                continue
            end=sync.war_timestamp(w.get("endTime"))
            if end is None or not w.get("opponent",{}).get("tag"):continue
            key=end.isoformat()
            if key in rows and rows[key].get("result")!=w["result"]:raise RuntimeError("Résultats officiels de guerre contradictoires")
            rows[key]=w
        return rows
    old_results=classic_results(baseline["members"])
    if old_results:
        new_results=classic_results(full["members"])
        for key,old in old_results.items():
            current=new_results.get(key)
            if not current:raise RuntimeError("Résultat officiel de guerre perdu")
            for field in ("result","teamSize","attacksPerMember"):
                if old.get(field) is not None and current.get(field)!=old[field]:raise RuntimeError("Résultat officiel de guerre altéré")
            for side in ("clan","opponent"):
                for field in ("tag","stars","destructionPercentage"):
                    if old.get(side,{}).get(field) is not None and current.get(side,{}).get(field)!=old[side][field]:raise RuntimeError("Score officiel de guerre altéré")
    old_history=baseline["members"].get("cwlHistory",{})
    new_history=full["members"].get("cwlHistory",{})
    if not set(old_history).issubset(new_history):
        raise RuntimeError("Archive de saison CWL perdue")
    for season,record in old_history.items():
        if record.get("officialSummary") and new_history.get(season,{}).get("officialSummary")!=record["officialSummary"]:
            raise RuntimeError("Résumé officiel historique altéré")
        if record.get("archiveVersion")==1 and record.get("complete") and new_history.get(season)!=record:
            raise RuntimeError("Archive de saison CWL finale altérée")
    old_progress=baseline["members"].get("cwlDivisionProgress") or {}
    new_progress=full["members"].get("cwlDivisionProgress") or {}
    old_moves=old_progress.get("transitions") or {}
    new_moves=new_progress.get("transitions") or {}
    if any(new_moves.get(season)!=record for season,record in old_moves.items()):
        raise RuntimeError("Progression officielle de ligue altérée")
    old_best=cwl.division_order(old_progress.get("best"))
    new_best=cwl.division_order(new_progress.get("best"))
    if old_best is not None and (new_best is None or new_best<old_best):
        raise RuntimeError("Meilleure division connue perdue")
    donation.validate_preserved(baseline["members"], full["members"])
    old_awards = baseline["members"].get("monthlyHonors", {})
    new_awards = full["members"].get("monthlyHonors", {})
    if any(new_awards.get(k) != v for k, v in old_awards.items()):
        raise RuntimeError("Distinction officielle altérée")


def export_confirmed(store, directory):
    """Rollback preparation only. Save latest confirmed source locally, no remote writes."""
    baseline = validate_full(read_files(directory))
    row = store.read()
    if row is None:
        raise RuntimeError("Aucun relevé confirmé à exporter")
    full = validate_full(row["full"])
    war = validate_war(row["war"])
    full_stamp = parse_stamp(full["members"]["updatedAt"])
    if full_stamp < parse_stamp(baseline["members"]["updatedAt"]):
        raise RuntimeError("Le secours Git est plus récent : intervention requise")
    if parse_stamp(war["fullUpdatedAt"]) != full_stamp or parse_stamp(war["checkedAt"]) < full_stamp:
        raise RuntimeError("Versions guerre et relevé complet incompatibles")
    merged = merge_archive(full, war)
    members = merged["members"]
    # Preserve the last full timestamp; only the war fields come from the quick observation.
    members["warStatus"] = war["warStatus"]
    if war["warStatus"] == "available":
        members["currentWar"] = copy.deepcopy(war["currentWar"])
        members["warUpdatedAt"] = war["warUpdatedAt"]
    else:
        members.pop("currentWar", None)
        members.pop("warUpdatedAt", None)
    validate_preserved(baseline, merged)
    write_files(directory, merged)
    return "exported"


def run(mode, store, directory):
    if isinstance(store, Store):
        raise RuntimeError("Utiliser uniquement la collecte privée isolée")
    if mode == "export-confirmed":
        return export_confirmed(store, directory)

    if mode == "war":
        row = store.read("war")
        if row is None:
            raise RuntimeError("Amorçage complet requis avant le premier relevé de guerre")
        updated = update_war(row["war"])
        store.publish({"war": updated})
        return updated["warStatus"]
    if mode not in ("full", "backup"):
        raise ValueError("Mode inconnu")
    row = store.read()
    baseline = validate_full(read_files(directory))
    if row:
        full = validate_full(row["full"])
        war = validate_war(row["war"])
        if parse_stamp(full["members"]["updatedAt"]) < parse_stamp(baseline["members"]["updatedAt"]):
            raise RuntimeError("Le secours Git est plus récent : intervention requise")
        baseline = merge_archive(full, war)
    # Reviewed historical seed, released only with Dan's explicit approval.
    # No recurring third-party calls: all imported facts are in the local file.
    seed_path = directory.parent / "cwl_historical_seed.json"
    if seed_path.is_file():
        seed=json.loads(seed_path.read_text(encoding="utf-8"))
        before_seed=baseline
        baseline=cwl.import_historical_seed(baseline,seed,sync.CLAN_TAG.strip().upper())
        validate_preserved(before_seed,baseline)
    donation_seed = directory.parent / "donation_history_seed.json"
    if donation_seed.is_file():
        before_seed=baseline
        baseline=donation.import_seed(baseline,json.loads(donation_seed.read_text(encoding="utf-8")),sync.CLAN_TAG.strip().upper())
        validate_preserved(before_seed,baseline)
    write_files(directory, baseline)
    old_out = sync.OUT
    old_private = sync.PRIVATE_EXPORT
    try:
        sync.OUT = directory / "members.json"
        sync.PRIVATE_EXPORT = True
        sync.main()
    finally:
        sync.OUT = old_out
        sync.PRIVATE_EXPORT = old_private
    full = validate_full(read_files(directory))
    if parse_stamp(full["members"]["updatedAt"]) <= parse_stamp(baseline["members"]["updatedAt"]):
        raise RuntimeError("Le relevé complet n'est pas plus récent")
    validate_preserved(baseline, full)
    store.publish({"full": full, "war": war_from_full(full, row.get("war") if row else None)}, bootstrap=row is None)
    return "available"


if __name__ == "__main__":
    try:
        public_store = Store()
        private_store = private_defense.PrivateStore(public_store, PROJECT, public_store.secret)
        print("Publication publique et archivage privé confirmés :", private_defense.run_isolated(
            sys.argv[1], private_store, ROOT / "data", run, read_files, write_files))
    except Exception as exc:
        # Never log HTTP bodies, headers, keys or raw credentials.
        print("Échec du relevé : " + type(exc).__name__ + " — publication non confirmée.", file=sys.stderr)
        sys.exit(1)


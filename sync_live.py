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


def war_from_full(full):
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
            delta[key] = entry
            summary = entry["summary"]
        out.update(warStatus="available", warUpdatedAt=stamp, currentWar=summary)
    except (HTTPError, URLError, TimeoutError, ValueError, AttributeError, TypeError):
        # Keep the last complete archive, not partially parsed changes.
        out["delta"] = copy.deepcopy(old["delta"])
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
        net_stars(merged)
        combined["wars"][key] = merged
    return combined


def validate_preserved(baseline, full):
    # Refuse accidental loss of any already verified attack or official award.
    for key, entry in baseline["wars"].items():
        attacks = full["wars"].get(key, {}).get("attacks", {})
        if not set(entry.get("attacks", {})).issubset(attacks):
            raise RuntimeError("Historique d'attaques incomplet")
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
    write_files(directory, baseline)
    old_out = sync.OUT
    try:
        sync.OUT = directory / "members.json"
        sync.main()
    finally:
        sync.OUT = old_out
    full = validate_full(read_files(directory))
    if parse_stamp(full["members"]["updatedAt"]) <= parse_stamp(baseline["members"]["updatedAt"]):
        raise RuntimeError("Le relevé complet n'est pas plus récent")
    validate_preserved(baseline, full)
    store.publish({"full": full, "war": war_from_full(full)}, bootstrap=row is None)
    return "available"


if __name__ == "__main__":
    try:
        print("Publication publique confirmée :", run(sys.argv[1], Store(), ROOT / "data"))
    except Exception as exc:
        # Never log HTTP bodies, headers, keys or raw credentials.
        print("Échec du relevé : " + type(exc).__name__ + " — publication non confirmée.", file=sys.stderr)
        sys.exit(1)

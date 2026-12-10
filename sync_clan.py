#!/usr/bin/env python3
"""Synchronise le clan Dragonnière depuis l'API officielle Clash of Clans."""
import json, os, sys
from datetime import datetime, timezone, timedelta
from pathlib import Path
from urllib.parse import quote
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError

CLAN_TAG = os.environ.get("CLAN_TAG", "#2U02QL99C")  # zéro, pas la lettre O
API_TOKEN = os.environ.get("COC_API_TOKEN")
OUT = Path(__file__).parent / "data" / "members.json"

def api_get(path):
    url = "https://api.clashofclans.com/v1" + path
    req = Request(url, headers={
        "Authorization": "Bearer " + API_TOKEN,
        "Accept": "application/json",
        "User-Agent": "DragonniereClanWebsite/1.0"
    })
    with urlopen(req, timeout=30) as response:
        return json.loads(response.read().decode("utf-8"))

def main():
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
                "warTies": clan.get("warTies")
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
            from datetime import date, timedelta
            cutoff = (date.fromisoformat(today) - timedelta(days=7)).isoformat()
            baseline = [d for d in dates if d <= cutoff]
            if baseline:
                member["weeklyProgress"] = member["trophies"] - points[baseline[-1]]
            history[member["tag"]] = {d: points[d] for d in dates[-90:]}
        OUT.parent.mkdir(parents=True, exist_ok=True)
        history_tmp = history_path.with_suffix(".tmp")
        history_tmp.write_text(json.dumps(history, ensure_ascii=False), encoding="utf-8")
        history_tmp.replace(history_path)
        # Archive les attaques par guerre et ordre, sans double comptage.
        archive = OUT.parent / "wars.json"
        wars = json.loads(archive.read_text(encoding="utf-8")) if archive.exists() else {}
        try:
            war = api_get("/clans/" + tag + "/currentwar")
            if war.get("state") in ("inWar", "warEnded") and war.get("startTime"):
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
                wars[key] = {"state": war["state"], "attacks": {**wars.get(key, {}).get("attacks", {}), **attacks}}
            payload["warStatus"] = "available"
        except (HTTPError, URLError, TimeoutError, ValueError):
            payload["warStatus"] = "unavailable"
        # Ligue de guerre : archive distincte, sans écraser les guerres classiques.
        try:
            group = api_get("/clans/" + tag + "/currentwar/leaguegroup")
            payload["cwlSeason"] = group.get("season")
            payload["cwlStatus"] = "available"
            for round_data in group.get("rounds", []):
                for war_tag in round_data.get("warTags", []):
                    if war_tag == "#0":
                        continue
                    key = "cwl:" + war_tag
                    if wars.get(key, {}).get("state") == "warEnded":
                        continue
                    league_war = api_get("/clanwarleagues/wars/" + quote(war_tag, safe=""))
                    if league_war.get("state") not in ("inWar", "warEnded"):
                        continue
                    side = next((s for s in (league_war.get("clan", {}), league_war.get("opponent", {})) if s.get("tag") == CLAN_TAG.strip().upper()), None)
                    if side is None:
                        continue
                    attacks = dict(wars.get(key, {}).get("attacks", {}))
                    for member in side.get("members", []):
                        for attack in member.get("attacks", []):
                            if attack.get("order") is not None:
                                attacks[str(attack["order"])] = {"tag": member.get("tag"), "name": member.get("name"), "stars": attack.get("stars", 0), "destruction": attack.get("destructionPercentage", 0), "defender": attack.get("defenderTag")}
                    wars[key] = {"state": league_war["state"], "season": group.get("season"), "startTime": league_war.get("startTime"), "attacks": attacks}
        except (HTTPError, URLError, TimeoutError, ValueError):
            payload["cwlStatus"] = "unavailable"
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

        cwl_totals = {}
        cwl_seasons = {}
        for key, war in wars.items():
            if key.startswith("cwl:"):
                for attack in war["attacks"].values():
                    player = attack["tag"]
                    cwl_totals[player] = cwl_totals.get(player, 0) + attack["netStars"]
                    season = war.get("season")
                    if season:
                        seasons = cwl_seasons.setdefault(player, {})
                        seasons[season] = seasons.get(season, 0) + attack["netStars"]
                continue
            for attack in war["attacks"].values():
                row = totals.setdefault(attack["tag"], {"attacks": 0, "stars": 0, "triples": 0, "destruction": 0, "netStars": 0})
                row["attacks"] += 1
                row["stars"] += attack["stars"]
                row["netStars"] += attack["netStars"]
                row["triples"] += int(attack["stars"] == 3)
                row["destruction"] += attack["destruction"]
        for member in payload["members"]:
            if member["tag"] in cwl_totals:
                member["cwlStars"] = cwl_totals[member["tag"]]
                member["cwlSeasons"] = cwl_seasons.get(member["tag"], {})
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
        OUT.parent.mkdir(parents=True, exist_ok=True)
        archive_tmp = archive.with_suffix(".tmp")
        archive_tmp.write_text(json.dumps(wars, ensure_ascii=False, indent=2), encoding="utf-8")
        archive_tmp.replace(archive)
        OUT.parent.mkdir(parents=True, exist_ok=True)
        tmp = OUT.with_suffix(".tmp")
        tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(OUT)
        print(f"OK: {len(payload['members'])} membres synchronisés à {payload['updatedAt']}")
    except HTTPError as e:
        detail = e.read().decode("utf-8", "replace")
        print(f"Erreur API HTTP {e.code}: {detail}", file=sys.stderr)
        sys.exit(1)
    except (URLError, TimeoutError, ValueError) as e:
        print(f"Erreur de synchronisation: {e}", file=sys.stderr)
        sys.exit(1)

if __name__ == "__main__":
    main()

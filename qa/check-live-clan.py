"""Vérifie un relevé réel dans un répertoire temporaire, sans API ni écriture en production."""
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

root = Path(sys.argv[1])
read = lambda path: json.loads(path.read_text(encoding="utf-8"))
old = read(root / "baseline/members.json")
old_wars = read(root / "baseline/wars.json")
payload = read(root / "data/members.json")
wars = read(root / "data/wars.json")
progress = read(root / "data/progress.json")
issues = []

def check(condition, message):
    if not condition:
        issues.append(message)

def official_time(value):
    if not isinstance(value, str):
        return None
    for fmt in ("%Y%m%dT%H%M%S.%fZ", "%Y%m%dT%H%M%SZ"):
        try:
            return datetime.strptime(value, fmt).replace(tzinfo=timezone.utc)
        except ValueError:
            pass
    return None

def side_is_named(side):
    return isinstance(side, dict) and bool(side.get("tag")) and bool(side.get("name"))

def score_is_valid(side):
    return isinstance(side.get("stars"), int) and side["stars"] >= 0

now = datetime.now(timezone.utc)
stamp = datetime.fromisoformat(payload["updatedAt"])
roster = payload["members"]
tags = [row.get("tag") for row in roster]
clan = payload["clan"]
check(timedelta(0) <= now - stamp <= timedelta(minutes=15), "Relevé absent ou trop ancien")
check(stamp >= datetime.fromisoformat(old["updatedAt"]), "Le relevé a régressé dans le temps")
check(clan.get("tag") == old.get("clan", {}).get("tag"), "Le clan ne correspond pas au site officiel")
check(0 < len(tags) <= 50 and all(tags) and len(set(tags)) == len(tags), "Effectif vide, doublons ou tags manquants")
check(clan.get("members") == len(tags), "Effectif différent entre deux lectures API ; vérifier une nouvelle synchronisation")
check(all(row.get("name") for row in roster), "Pseudo d'un membre manquant")
check(all(tag in progress for tag in tags), "Progression manquante pour un membre")

current = payload.get("currentWar") or {}
state = current.get("state")
check(payload.get("warStatus") == "available", "API de guerre actuelle indisponible")
check(payload.get("warUpdatedAt") == payload.get("updatedAt"), "Relevé de guerre non actualisé")
check(state in {"notInWar", "preparation", "inWar", "warEnded"}, "État de guerre non reconnu")
if state in {"preparation", "inWar", "warEnded"}:
    own, other = current.get("clan") or {}, current.get("opponent") or {}
    check(side_is_named(own) and side_is_named(other), "Clan ou adversaire non identifié dans la guerre actuelle")
    check(own.get("tag") == clan.get("tag") and other.get("tag") != clan.get("tag"), "Camps de la guerre incohérents")
    if state in {"inWar", "warEnded"}:
        check(score_is_valid(own) and score_is_valid(other), "Score officiel incomplet pour la guerre en cours ou terminée")

log = payload.get("warLog") or []
check(payload.get("warLogStatus") == "available", "Journal de guerre réel inaccessible")
check(payload.get("warLogUpdatedAt") == payload.get("updatedAt"), "Journal de guerre non actualisé")
check(bool(log) or not old_wars, "Journal officiel vide malgré les guerres archivées")
seen = set()
for row in log:
    other = row.get("opponent") or {}
    own = row.get("clan") or {}
    end = official_time(row.get("endTime"))
    check(end is not None and end not in seen, "Date de résultat manquante ou dupliquée")
    seen.add(end)
    check(side_is_named(own) and side_is_named(other), "Adversaire historique non renseigné")
    check(own.get("tag") == clan.get("tag") and own.get("tag") != other.get("tag"), "Guerre historique attribuée au mauvais clan")
    check(score_is_valid(own) and score_is_valid(other), "Score historique officiel incomplet")
    check(row.get("result") in {"win", "lose", "tie"}, "Issue de guerre non reconnue")

check(set(old_wars) <= set(wars), "Une guerre de l'archive officielle a été perdue")
unresolved = []
totals = {}
attack_count = 0
for key, entry in wars.items():
    attacks = entry.get("attacks") or {}
    original = (old_wars.get(key) or {}).get("attacks") or {}
    check(set(original) <= set(attacks), f"Attaques historiques perdues pour {key}")
    is_cwl = key.startswith("cwl:")
    start = official_time(key)
    if not is_cwl and start and start + timedelta(hours=25) < stamp:
        if not side_is_named((entry.get("summary") or {}).get("opponent")):
            unresolved.append(key)
    for attack in attacks.values():
        attack_count += 1
        stars, net = attack.get("stars"), attack.get("netStars")
        if not isinstance(stars, (int, float)) or not isinstance(net, (int, float)):
            issues.append("Attaque sans étoiles brutes ou nettes")
            continue
        check(0 <= net <= stars <= 3, "Étoiles nettes incohérentes")
        if not is_cwl:
            sums = totals.setdefault(attack.get("tag"), [0, 0, 0])
            sums[0] += 1
            sums[1] += stars
            sums[2] += net
for row in roster:
    if row["tag"] in totals:
        stats = row.get("warStats") or {}
        check([stats.get("attacks"), stats.get("stars"), stats.get("netStars")] == totals[row["tag"]], "Statistiques non concordantes avec les attaques archivées")

# Une absence de correspondance historique est un défaut à examiner, pas un
# prétexte pour inventer les adversaires ni une déduction approximative.
check(not unresolved, f"{len(unresolved)} guerre(s) passée(s) sans adversaire vérifié")
month = stamp.astimezone(ZoneInfo("Europe/Paris")).strftime("%Y-%m")
check(not any(m >= month for m in (payload.get("monthlyHonors") or {})), "Titre mensuel remis avant la clôture")
report = {
    "source_main_commit": (root / "baseline/main-commit.txt").read_text().strip(),
    "observed_at": payload["updatedAt"],
    "roster_count": len(roster),
    "war_state": state,
    "war_available": payload.get("warStatus"),
    "current_opponent": (current.get("opponent") or {}).get("name"),
    "current_clan_stars": (current.get("clan") or {}).get("stars"),
    "current_opponent_stars": (current.get("opponent") or {}).get("stars"),
    "official_war_log_count": len(log),
    "war_log_status": payload.get("warLogStatus"),
    "archive_war_count": len(wars),
    "archive_wars_without_verified_opponent": unresolved,
    "archive_attack_count": attack_count,
    "issues": sorted(set(issues)),
}
(root / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
print(json.dumps(report, ensure_ascii=False, indent=2))
if issues:
    raise SystemExit("Recette des données réelles : points à corriger, voir le rapport.")
print("Recette des données réelles : contrôles validés.")

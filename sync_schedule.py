#!/usr/bin/env python3
"""Rapid 5/15 collection with bounded transition and quota-conserving backups.

GitHub schedule delivery is best effort. Git backups remain independent of Pages
publication. A Pages attempt marker prevents automated retries from exhausting
the monthly limit; it records intent, never claims a successful deployment.
"""
import json
import sys
from datetime import datetime, timezone, timedelta
from pathlib import Path

WAR = "2,12,17,27,32,42,47,57 * * * *"
FULL = {"7,22,37 * * * *"}
BACKUP = "52 * * * *"
BACKUP_POLICY = "hourly-transition"  # switch explicitly after real transition proof
POLICIES = {"hourly-transition", "quota-conserving"}
TRANSITION_MAX_PAGES_ATTEMPTS = 2
ROOT = Path(__file__).parent
MARKER = ROOT / "qa" / "pages_fallback_attempt.json"


def latest_slot(now, policy=BACKUP_POLICY):
    if now.tzinfo is None or policy not in POLICIES:
        raise ValueError("UTC time and backup policy required")
    now = now.astimezone(timezone.utc)
    day = now.replace(hour=0, minute=0, second=0, microsecond=0)
    hours = range(24) if policy == "hourly-transition" else (0, 6, 12, 18)
    slots = [day + timedelta(hours=h, minutes=52) for h in hours]
    slots.append(day-timedelta(minutes=8) if policy == "hourly-transition" else day-timedelta(hours=5,minutes=8))
    return max(slot for slot in slots if slot <= now)


def latest_daily_slot(now):
    if now.tzinfo is None:
        raise ValueError("UTC time required")
    now=now.astimezone(timezone.utc)
    today=now.replace(hour=18,minute=52,second=0,microsecond=0)
    return today if now>=today else today-timedelta(days=1)


def decide(schedule, requested, now, git_stamp, policy=BACKUP_POLICY):
    if policy not in POLICIES:
        raise ValueError("Politique de sauvegarde inconnue")
    if not schedule:
        if requested not in ("war", "full", "backup"):
            raise ValueError("Mode manuel inconnu")
        return requested
    if schedule == WAR:
        return "war"
    if schedule not in FULL|{BACKUP}:
        raise ValueError("Cron inconnu")
    stamp = datetime.fromisoformat(git_stamp)
    if stamp.tzinfo is None or stamp > now + timedelta(minutes=1):
        raise ValueError("Date du secours Git invalide")
    # Same cron expression at :52 for both modes. A full cycle only becomes
    # a backup when the intended slot has not yet been committed.
    return "backup" if stamp < latest_slot(now,policy) else "full"


def validate_marker(marker, now):
    if marker is None:
        return None,0
    value=datetime.fromisoformat(marker["daily_slot"])
    attempts=marker["transition_attempts"]
    if value.tzinfo is None or value.utcoffset()!=timedelta(0) or (value.hour,value.minute,value.second,value.microsecond)!=(18,52,0,0):
        raise ValueError("Créneau Pages invalide")
    if value>latest_daily_slot(now) or type(attempts) is not int or attempts<0:
        raise ValueError("Marqueur Pages invalide")
    return value,attempts


def plan(schedule, requested, now, git_stamp, marker, policy=BACKUP_POLICY):
    mode=decide(schedule,requested,now,git_stamp,policy)
    daily=latest_daily_slot(now)
    # A missing marker is legitimate only at the beginning of transition.
    # In quota mode, fail closed: keep Git backup, don't issue a surprise build.
    try:
        last,attempts=validate_marker(marker,now)
        marker_valid=marker is not None or policy=="hourly-transition"
    except (ValueError,TypeError,KeyError,AttributeError):
        last,attempts,marker_valid=None,0,False
    publish=False
    if mode=="backup" and marker_valid:
        if not schedule:
            publish=True  # explicit operator backup, not a recurrent retry
        elif policy=="hourly-transition":
            publish=attempts<TRANSITION_MAX_PAGES_ATTEMPTS
        else:
            publish=last is not None and last<daily
    return {"mode":mode,"pages_publish":publish,"daily_slot":daily.isoformat(),
            "transition_attempts":attempts+(1 if publish and policy=="hourly-transition" else 0),
            "marker_valid":marker_valid}


def read_marker():
    if not MARKER.exists():return None
    try:return json.loads(MARKER.read_text(encoding="utf-8"))
    except (OSError,ValueError):return {}


def record_attempt(slot,attempts):
    marker={"daily_slot":slot,"transition_attempts":int(attempts)}
    validate_marker(marker,datetime.now(timezone.utc))
    MARKER.parent.mkdir(parents=True,exist_ok=True)
    MARKER.write_text(json.dumps(marker,indent=2)+"\n",encoding="utf-8")


if __name__ == "__main__":
    if len(sys.argv)==4 and sys.argv[1]=="--record-attempt":
        record_attempt(sys.argv[2],sys.argv[3])
    else:
        data=json.loads((ROOT/"data/members.json").read_text(encoding="utf-8"))
        p=plan(sys.argv[1],sys.argv[2],datetime.now(timezone.utc),data["updatedAt"],read_marker())
        for key,value in p.items():
            value=str(value).lower() if isinstance(value,bool) else value
            print(f"{key}={value}")

#!/usr/bin/env python3
"""Select the original 5/15 cadence and catch a missed six-hourly Git backup.

GitHub may delay or replace queued runs; cron times are objectives, not SLAs.
The backup catch-up promotes only a scheduled full cycle, never war-only.
"""
import json
import sys
from datetime import datetime, timezone, timedelta
from pathlib import Path

WAR = "2,12,17,27,32,42,47,57 * * * *"
FULL = {"7,22,37 * * * *", "52 1-5,7-11,13-17,19-23 * * *"}
BACKUP = "52 0,6,12,18 * * *"


def latest_slot(now):
    if now.tzinfo is None:
        raise ValueError("UTC time required")
    now = now.astimezone(timezone.utc)
    day = now.replace(hour=0, minute=0, second=0, microsecond=0)
    slots = [day + timedelta(hours=h, minutes=52) for h in (0, 6, 12, 18)]
    slots.append(day - timedelta(hours=5, minutes=8))  # previous day 18:52
    return max(slot for slot in slots if slot <= now)


def decide(schedule, requested, now, git_stamp):
    if not schedule:
        if requested not in ("war", "full", "backup"):
            raise ValueError("Mode manuel inconnu")
        return requested
    if schedule == WAR:
        return "war"
    if schedule == BACKUP:
        return "backup"
    if schedule not in FULL:
        raise ValueError("Cron inconnu")
    stamp = datetime.fromisoformat(git_stamp)
    if stamp.tzinfo is None or stamp > now + timedelta(minutes=1):
        raise ValueError("Date du secours Git invalide")
    return "backup" if stamp < latest_slot(now) else "full"


if __name__ == "__main__":
    data = json.loads((Path(__file__).parent / "data/members.json").read_text(encoding="utf-8"))
    print(decide(sys.argv[1], sys.argv[2], datetime.now(timezone.utc), data["updatedAt"]))

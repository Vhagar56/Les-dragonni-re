"""Vérifie que les trois relevés JSON synchronisés sont effectivement en ligne."""
import argparse
import json
import time
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

FILES = ("members.json", "wars.json", "progress.json")

def expected_snapshots(directory):
    return {name: json.loads((directory / name).read_text(encoding="utf-8")) for name in FILES}

def read_public_snapshot(base_url, name, stamp):
    url = base_url.rstrip("/") + "/data/" + name + "?" + urlencode({"verification_sync": stamp})
    request = Request(url, headers={"Accept": "application/json", "Cache-Control": "no-cache", "User-Agent": "DragonniereSyncVerification/1.0"})
    with urlopen(request, timeout=10) as response:
        return json.load(response)

def check_published(expected, base_url, fetch=read_public_snapshot):
    mismatches = []
    stamp = str(expected["members.json"].get("updatedAt", "unknown"))
    for name in FILES:
        try:
            actual = fetch(base_url, name, stamp)
            if actual != expected[name]:
                mismatches.append(name + " : relevé en ligne différent")
        except Exception as error:
            mismatches.append(name + " : " + type(error).__name__)
    return mismatches

def wait_for_publication(expected, base_url, timeout, interval=8, fetch=read_public_snapshot, now=time.monotonic, sleep=time.sleep):
    deadline = now() + timeout
    while True:
        mismatches = check_published(expected, base_url, fetch)
        if not mismatches:
            return []
        remaining = deadline - now()
        if remaining <= 0:
            return mismatches
        sleep(min(interval, remaining))

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--base-url", required=True)
    parser.add_argument("--timeout", type=int, default=180)
    args = parser.parse_args()
    expected = expected_snapshots(args.directory)
    errors = wait_for_publication(expected, args.base_url, args.timeout)
    if errors:
        for error in errors:
            print("::error::" + error)
        raise SystemExit("La synchronisation locale est terminée mais sa publication n'a pas été confirmée.")
    print("Publication confirmée pour les trois relevés à " + str(expected["members.json"].get("updatedAt")))
    if expected["members.json"].get("warStatus") == "unavailable":
        print("::warning::L'API de guerre est indisponible : la page doit afficher cet état et la synchronisation suivante réessaiera.")
    if expected["members.json"].get("warLogStatus") == "unavailable":
        print("::warning::Le journal officiel est indisponible : le site ne doit pas inventer de résultat.")

if __name__ == "__main__":
    main()

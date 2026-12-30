#!/bin/sh
# Invoked only after a verified collector backup in the main workflow.
set -eu
test "$(git branch --show-current)" = main
if [ "${MARKER_VALID:-true}" != "true" ]; then
  echo "::warning::Marqueur Pages illisible : sauvegarde Git seulement, aucune construction automatique."
fi
# Fail closed if a future regression puts private defense data in tracked files.
python - <<'PY_GUARD'
import json
from pathlib import Path
def guard(value):
    if isinstance(value, dict):
        if "defenseArchive" in value:
            raise RuntimeError("Archive défensive privée interdite dans Git")
        for child in value.values():
            guard(child)
    elif isinstance(value, list):
        for child in value:
            guard(child)
for p in (Path("data") / n for n in ("members.json", "wars.json", "progress.json")):
    guard(json.loads(p.read_text(encoding="utf-8")))
PY_GUARD
case "${PAGES_PUBLISH:-}" in
  true)
    python sync_schedule.py --record-attempt "$DAILY_SLOT" "$TRANSITION_ATTEMPTS"
    message="Sauvegarde des données du clan"
    ;;
  false)
    message="[CF-Pages-Skip] Sauvegarde des données du clan"
    ;;
  *)
    echo "Décision Pages invalide"; exit 1
    ;;
esac
git restore sync_clan.py
git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git add data/members.json data/wars.json data/progress.json
if [ -f qa/pages_fallback_attempt.json ]; then
  git add qa/pages_fallback_attempt.json
fi
if git diff --cached --quiet; then
  echo "Sauvegarde non modifiée : intervention requise"; exit 1
fi
git commit -m "$message"
git pull --rebase origin main
git push origin HEAD:main
git fetch origin main
git diff --exit-code origin/main -- data/members.json data/wars.json data/progress.json qa/pages_fallback_attempt.json
echo "Sauvegarde Git distante vérifiée"

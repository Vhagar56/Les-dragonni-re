"""Defensive facts from already-fetched official war responses.

Separate from offensive "attacks". No network, ranking, or database writes.
A missing or inconsistent observation cannot be interpreted as a successful defense.
"""
import copy
import math

FIELD = "defenseArchive"
ACTIVE = {"preparation", "inWar", "warEnded"}


def integer(value, lo, hi):
    return type(value) is int and lo <= value <= hi


def tag(value):
    return isinstance(value, str) and value.startswith("#") and len(value) > 1


def hdv(player):
    value = player.get("townhallLevel", player.get("townHallLevel"))
    return value if integer(value, 1, 99) else None


def sides(war, own):
    a, b = war.get("clan") or {}, war.get("opponent") or {}
    if not isinstance(a, dict) or not isinstance(b, dict):
        return None, None
    if b.get("tag") == own:
        a, b = b, a
    if a.get("tag") != own or not tag(b.get("tag")) or b["tag"] == own:
        return None, None
    return a, b


def capture(raw, own, observed, attacks_per_member=None):
    """Keep factual rows only; a partial roster or omitted attack list is not zero."""
    a, b = sides(raw, own)
    size = raw.get("teamSize")
    apm = attacks_per_member if attacks_per_member is not None else raw.get("attacksPerMember")
    start = raw.get("startTime")
    if (a is None or raw.get("state") not in ACTIVE or not integer(size, 1, 50)
            or not integer(apm, 1, 2) or not isinstance(start, str) or not start):
        return None
    if attacks_per_member is not None and raw.get("attacksPerMember") not in (None, apm):
        return None
    final_score = raw.get("state") == "warEnded" and valid_score(b, size, apm)
    defenders = a.get("members") if isinstance(a.get("members"), list) else []
    opponents = b.get("members") if isinstance(b.get("members"), list) else []
    roster, hits, seen = {}, {}, set()
    offensive_orders = set()
    conflict = False
    for p in defenders:
        if not isinstance(p, dict) or not tag(p.get("tag")):
            continue
        t = p["tag"]
        if t in roster:
            conflict = True
            continue
        facts = {}
        if hdv(p) is not None:
            facts["townHall"] = hdv(p)
        if isinstance(p.get("name"), str) and p["name"]:
            facts["name"] = p["name"]
        roster[t] = facts
        if isinstance(p.get("attacks"), list):
            offensive_orders.update(str(h["order"]) for h in p["attacks"] if isinstance(h, dict) and integer(h.get("order"), 1, size * apm * 2))
    for p in opponents:
        if not isinstance(p, dict) or not tag(p.get("tag")):
            continue
        t = p["tag"]
        if t in seen or t in roster:
            conflict = True
            continue
        seen.add(t)
        if not isinstance(p.get("attacks", []), list):
            continue
        for hit in p.get("attacks", []):
            if not isinstance(hit, dict):
                continue
            order, defender = hit.get("order"), hit.get("defenderTag")
            stars, destruction = hit.get("stars"), hit.get("destructionPercentage")
            if (not integer(order, 1, size * apm * 2) or not tag(defender)
                    or hit.get("attackerTag") != t or not integer(stars, 0, 3)
                    or not integer(destruction, 0, 100)):
                continue
            row = {"attacker": t, "defender": defender, "stars": stars, "destruction": destruction}
            if hdv(p) is not None:
                row["attackerTownHall"] = hdv(p)
            key = str(order)
            if key in offensive_orders:
                conflict = True
                continue
            if key in hits:
                if hits[key] != row:
                    conflict = True
                continue
            hits[key] = row
    result = {"version": 1, "source": "officialWarResponse", "ownTag": own, "opponentTag": b["tag"],
              "startTime": start, "teamSize": size, "attacksPerMember": apm,
              "observedAt": observed, "roster": roster, "attacks": hits,
              "opponentRosterObserved": len(seen) == size, "conflict": conflict}
    # Keep explicit final evidence from this raw response, never from a
    # presentation summary that has inherited fields from earlier observations.
    if final_score:
        result["finalEvidence"] = {"expected": b["attacks"], "stars": b["stars"],
                                   "destructionPercentage": b["destructionPercentage"]}
    # Per-village counts/best hits are facts even in a partial response. Live
    # observations are lower bounds; explicit ended observations are exact.
    facts, best_references = {}, {}
    ended = raw.get("state") == "warEnded"
    for p in defenders:
        if not isinstance(p, dict) or not tag(p.get("tag")) or p["tag"] not in roster:
            continue
        t = p["tag"]
        f = {}
        count = p.get("opponentAttacks")
        if integer(count, 0, size * apm):
            f["countLowerBound"] = count
            if ended:
                f["finalCount"] = count
        best = p.get("bestOpponentAttack")
        if isinstance(best, dict) and integer(best.get("stars"), 0, 3) and integer(best.get("destructionPercentage"), 0, 100):
            pair = [best["stars"], best["destructionPercentage"]]
            f["bestLowerBound"] = pair
            if ended:
                f["finalBest"] = pair
            # The best-attack object may carry an exact order and attacker.
            # Retain this factual reference even without the opponent roster.
            order, attacker = best.get("order"), best.get("attackerTag")
            target = best.get("defenderTag")
            if target is not None and target != t:
                result["conflict"] = True
            if tag(attacker) and attacker in roster:
                result["conflict"] = True
            if integer(order, 1, size * apm * 2) and tag(attacker) and target == t:
                key = str(order)
                ref = {"attacker":attacker,"defender":t,"stars":pair[0],"destruction":pair[1]}
                if key in offensive_orders or key in best_references and best_references[key] != ref:
                    result["conflict"] = True
                best_references.setdefault(key, ref)
        if f:
            facts[t] = f
        # The same raw response cannot claim fewer hits or a worse best hit
        # than the rows included in it. A higher claim may mean missing rows.
        rows = [v for v in hits.values() if v["defender"] == t]
        if ("countLowerBound" in f and len(rows) > f["countLowerBound"]
                or "bestLowerBound" in f and rows and
                list(max((v["stars"], v["destruction"]) for v in rows)) > f["bestLowerBound"]):
            result["conflict"] = True
    if facts:
        result["villageEvidence"] = facts
    if best_references:
        result["bestReferences"] = best_references
    # A missing opponent list is not permission to discard independent
    # defender observations, even a zero-star/zero-percent best attack.
    if not isinstance(b.get("members"), list) and not final_score and not facts:
        return None
    if not hits and not any("townHall" in p for p in roster.values()) and not final_score and not facts:
        return None
    return assess(result, raw, raw_observation=True)


def valid_score(side, size, apm):
    if not side:
        return False
    expected, stars, destruction = side.get("attacks"), side.get("stars"), side.get("destructionPercentage")
    return (integer(expected, 0, size * apm) and integer(stars, 0, size * 3)
            and type(destruction) in (float, int) and 0 <= destruction <= 100 and math.isfinite(destruction))


def merge_village_evidence(out, incoming):
    for t, facts in incoming.get("villageEvidence", {}).items():
        old = out.setdefault("villageEvidence", {}).setdefault(t, {})
        for k, v in facts.items():
            if k.startswith("final"):
                if k in old and old[k] != v:
                    out["conflict"] = True
                old.setdefault(k, copy.deepcopy(v))
            elif k in ("countLowerBound", "bestLowerBound"):
                old[k] = copy.deepcopy(max(old.get(k, v), v))


def assess(archive, summary, raw_observation=False):
    """Compare known unique incoming attacks with the official opposing score."""
    out = copy.deepcopy(archive)
    a, b = sides(summary, out["ownTag"])
    size, apm = out["teamSize"], out["attacksPerMember"]
    roster, hits = out["roster"], out["attacks"]
    expected = b.get("attacks") if b else None
    stars = b.get("stars") if b else None
    destruction = b.get("destructionPercentage") if b else None
    official = valid_score(b, size, apm)
    identity = bool(a and b and b.get("tag") == out["opponentTag"]
                    and summary.get("startTime") == out["startTime"]
                    and summary.get("teamSize") == size
                    and summary.get("attacksPerMember", apm) == apm)
    evidence = out.get("finalEvidence")
    ended = summary.get("state") == "warEnded"
    if evidence:
        # A later missing or stale observation cannot erase verified final facts.
        # Contradictory *raw* final scores are handled by merge, not inherited
        # display summary fields.
        if (summary.get("startTime") not in (None, out["startTime"])
                or summary.get("teamSize") not in (None, size)
                or (b and b.get("tag") != out["opponentTag"])):
            out["conflict"] = True
        expected, stars, destruction = evidence["expected"], evidence["stars"], evidence["destructionPercentage"]
        official = True
    elif ended:
        # No authoritative final count. A zero-star missing attack cannot be
        # detected from aggregate score/destruction alone.
        expected = None
        official = False
    best, usage, received = {}, {}, {}
    valid = len(roster) == size and all(integer(p.get("townHall"), 1, 99) for p in roster.values())
    for row in hits.values():
        defender, attacker = row["defender"], row["attacker"]
        valid = valid and defender in roster and attacker not in roster and integer(row.get("attackerTownHall"), 1, 99)
        usage[attacker] = usage.get(attacker, 0) + 1
        received[defender] = received.get(defender, 0) + 1
        best[defender] = max(best.get(defender, (0, 0)), (row["stars"], row["destruction"]))
    valid = valid and len(usage) <= size and all(n <= apm for n in usage.values())
    agrees = (official and len(hits) == expected
              and sum(v[0] for v in best.values()) == stars
              and abs(sum(v[1] for v in best.values()) / size - destruction) <= 0.005000001)
    full_list = official and len(hits) == expected
    authoritative_list = full_list and (bool(evidence) or raw_observation)
    village_agrees = True
    for order, ref in out.get("bestReferences", {}).items():
        row = hits.get(order)
        if row is not None and any(row.get(k) != v for k,v in ref.items()):
            out["conflict"] = True
        elif row is None:
            if authoritative_list:
                out["conflict"] = True
            if full_list:
                village_agrees = False
    for t, f in out.get("villageEvidence", {}).items():
        count = received.get(t, 0)
        pair = list(best[t]) if t in best else None
        lower = f.get("countLowerBound")
        final_count = f.get("finalCount")
        lower_best = f.get("bestLowerBound")
        final_best = f.get("finalBest")
        # A final claim is exact; a live claim is a lower bound. If a truly
        # full list fails a claim, this is a conflict, not a complete archive.
        if (final_count is not None and (count > final_count
                or lower is not None and lower > final_count
                or authoritative_list and count != final_count)
                or lower is not None and authoritative_list and count < lower
                or final_best is not None and (pair is not None and pair > final_best
                or lower_best is not None and lower_best > final_best
                or authoritative_list and pair != final_best)
                or lower_best is not None and authoritative_list and (pair is None or pair < lower_best)):
            out["conflict"] = True
        if full_list and (lower is not None and count < lower
                or lower_best is not None and (pair is None or pair < lower_best)):
            village_agrees = False
    complete = (identity or bool(evidence)) and out["opponentRosterObserved"] and valid and agrees and village_agrees and not out["conflict"]
    final = complete and bool(evidence)
    out["coverage"] = {
        "status": "conflict" if out["conflict"] else "complete" if complete else "partial",
        "recorded": len(hits), "expected": expected if official else None,
        "final": bool(final),
        "attackedVillages": len(best),
    }
    return out


def merge(previous, incoming, summary):
    """Union order-keyed observations, preserve the first conflicting raw fact."""
    if not previous and not incoming:
        return None
    out = copy.deepcopy(previous or incoming)
    if previous and incoming:
        identity = ("version", "source", "ownTag", "opponentTag", "startTime", "teamSize", "attacksPerMember")
        if any(previous.get(k) != incoming.get(k) for k in identity):
            out["conflict"] = True
            return assess(out, summary)
        out["conflict"] = bool(out["conflict"] or incoming["conflict"])
        out["opponentRosterObserved"] |= incoming["opponentRosterObserved"]
        if incoming.get("finalEvidence"):
            if out.get("finalEvidence") and out["finalEvidence"] != incoming["finalEvidence"]:
                out["conflict"] = True
            out.setdefault("finalEvidence", copy.deepcopy(incoming["finalEvidence"]))
        merge_village_evidence(out, incoming)
        for k, ref in incoming.get("bestReferences", {}).items():
            before = out.setdefault("bestReferences", {}).setdefault(k, copy.deepcopy(ref))
            if before != ref:
                out["conflict"] = True
        for t, facts in incoming["roster"].items():
            old = out["roster"].setdefault(t, {})
            for k, v in facts.items():
                if k == "townHall" and k in old and old[k] != v:
                    out["conflict"] = True
                old.setdefault(k, v)
        for order, row in incoming["attacks"].items():
            old = out["attacks"].setdefault(order, {})
            for k, v in row.items():
                if k in old and old[k] != v:
                    out["conflict"] = True
                old.setdefault(k, v)
        # Repeated identical information is not a new factual observation.
        # Keep the original timestamp of cached partial/final facts.
        facts = lambda value: {k: v for k, v in value.items() if k not in ("coverage", "observedAt")}
        if facts(out) != facts(previous):
            out["observedAt"] = max(out["observedAt"], incoming["observedAt"])
    return assess(out, summary)


def retain(entry, incoming=None, previous=None, summary=None):
    """No mutation of offensive data; no field for archives never observed."""
    before = previous if previous is not None else entry.get(FIELD)
    official = summary if summary is not None else entry.get("summary", entry)
    combined = merge(before, incoming, official)
    if combined is not None:
        offensive = entry.get("ownAttacks", entry.get("attacks", {}))
        if (set(combined["attacks"]) | set(combined.get("bestReferences", {}))) & set(offensive):
            combined["conflict"] = True
            combined = assess(combined, official)
        entry[FIELD] = combined
    return entry


def validate_preserved(previous, current):
    """The existing full-publish guard must not allow lost defensive facts."""
    for key, entry in previous.items():
        old = entry.get(FIELD)
        if not old:
            continue
        fresh = current.get(key, {}).get(FIELD)
        if not fresh or any(old[k] != fresh.get(k) for k in ("version", "source", "ownTag", "opponentTag", "startTime", "teamSize", "attacksPerMember")):
            raise RuntimeError("Archive défensive perdue")
        for field in ("roster", "attacks"):
            for ident, facts in old[field].items():
                if any(fresh[field].get(ident, {}).get(k) != v for k, v in facts.items()):
                    raise RuntimeError("Fait défensif archivé altéré")
        if any(fresh.get("bestReferences", {}).get(k) != v for k,v in old.get("bestReferences", {}).items()):
            raise RuntimeError("Référence de meilleure attaque perdue")
        for t, facts in old.get("villageEvidence", {}).items():
            for k, v in facts.items():
                new = fresh.get("villageEvidence", {}).get(t, {}).get(k)
                if new is None or (new != v if k.startswith("final") else new < v):
                    raise RuntimeError("Preuve individuelle défensive perdue")
        if old.get("finalEvidence") and fresh.get("finalEvidence") != old["finalEvidence"]:
            raise RuntimeError("Preuve défensive finale perdue")
        if old.get("conflict") and not fresh.get("conflict"):
            raise RuntimeError("Conflit défensif effacé")
        if old.get("opponentRosterObserved") and not fresh.get("opponentRosterObserved"):
            raise RuntimeError("Couverture de relevé défensif perdue")

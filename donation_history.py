"""Conservative, tag-keyed donation history from existing official roster snapshots.

Counters are season counters, not a per-donation event stream. Store maxima of
observed counters within a confirmed period. Never add a lower counter merely
because a player changed clan or a response was truncated. A mass reset must
remain visible in two distinct full observations at least one minute apart,
after a plausible season interval, with evidence of activity in the new period.
No additional API calls. Closed observations are immutable; totals are lower
bounds of documented counters, not a claim of exact lifetime donations.
"""
from copy import deepcopy
from datetime import datetime, timezone, timedelta
import re

VERSION=1
MIN_PERIOD=timedelta(days=21)
MIN_CONFIRM=timedelta(minutes=1)
TAG=re.compile(r"#[0-9A-Z]{2,20}\Z")

def stamp(value):
    if not isinstance(value,str):return None
    try:
        dt=datetime.fromisoformat(value.replace("Z","+00:00"))
        return dt.astimezone(timezone.utc) if dt.tzinfo else None
    except ValueError:return None

def metric(value):
    return type(value) is int and value>=0

def tag_valid(value):
    return isinstance(value,str) and TAG.fullmatch(value) is not None

def roster(members):
    """Return only exact tag and both nonnegative integer counters."""
    result={}
    if not isinstance(members,list):return result,False
    valid=True
    for m in members:
        if not isinstance(m,dict):valid=False;continue
        tag=m.get("tag");given=m.get("donations");received=m.get("donationsReceived")
        if not tag_valid(tag) or tag in result or not metric(given) or not metric(received):
            valid=False;continue
        result[tag]={"given":given,"received":received}
    return result,valid and len(result)==len(members)

def known_players(players):
    return isinstance(players,dict) and all(tag_valid(k) and isinstance(v,dict) and set(v)=={"given","received"} and all(metric(x) for x in v.values()) for k,v in players.items())

def valid_state(state,clan_tag=None):
    if not isinstance(state,dict) or state.get("version")!=VERSION or not tag_valid(state.get("clanTag")):return False
    if clan_tag and state["clanTag"]!=clan_tag:return False
    if stamp(state.get("firstObservedAt")) is None:return False
    cur=state.get("current")
    if not isinstance(cur,dict) or not isinstance(cur.get("id"),str) or not stamp(cur.get("startedAt")) or not stamp(cur.get("lastObservedAt")) or not known_players(cur.get("players")):return False
    closed=state.get("closed")
    if not isinstance(closed,dict) or cur["id"] in closed or not known_players(state.get("lastRoster")):return False
    for key,record in closed.items():
        if not isinstance(key,str) or not isinstance(record,dict) or not stamp(record.get("startedAt")) or not stamp(record.get("lastObservedAt")) or not stamp(record.get("closedAt")) or not known_players(record.get("players")):return False
    pending=state.get("pending")
    if pending is not None and (not isinstance(pending,dict) or not stamp(pending.get("firstAt")) or not stamp(pending.get("lastAt")) or not known_players(pending.get("players")) or not known_players(pending.get("reference"))):return False
    return True

def maxima(old,new):
    out=deepcopy(old)
    for k,row in new.items():
        prev=out.get(k,{"given":0,"received":0})
        out[k]={field:max(prev[field],row[field]) for field in ("given","received")}
    return out

def totals(state):
    out={}
    for period in [*state["closed"].values(),state["current"]]:
        for tag,row in period["players"].items():
            total=out.setdefault(tag,{"given":0,"received":0})
            for k in total:total[k]+=row[k]
    return out

def project(payload,state):
    """Separate new cumulative fields; retain original current-season values."""
    payload["donationHistory"]=state
    payload["donationCoverage"]={"firstObservedAt":state["firstObservedAt"],"closedPeriods":len(state["closed"]),"boundaryPending":bool(state.get("pending")),"method":"documented_minimum"}
    sums=totals(state)
    for member in payload["members"]:
        v=sums.get(member.get("tag"))
        if v:
            member["donationsTotal"]=v["given"]
            member["donationsReceivedTotal"]=v["received"]
    return payload

def import_seed(full,seed,clan_tag):
    prior=full["members"].get("donationHistory")
    if prior is not None:
        if not valid_state(prior,clan_tag):raise ValueError("Historique des dons déjà présent invalide")
        return full
    if not valid_state(seed,clan_tag):raise ValueError("Graine de dons invalide ou autre clan")
    if full["members"].get("clan",{}).get("tag")!=clan_tag:raise ValueError("Clan de base différent de la graine des dons")
    new=deepcopy(full)
    # The seed is a reviewed historical observation, not a new game reading.
    # Preserve the snapshot's original timestamp and use its newer roster only
    # if it belongs to the confirmed current period.
    state=deepcopy(seed)
    new["members"]=advance(new["members"],state)
    return new

def total_counter(row):
    return row["given"]+row["received"]

def reset_evidence(prior,new):
    """Conservative mass drop in overlapping roster, not an individual reset."""
    positive=[tag for tag,row in prior.items() if total_counter(row)>0]
    common=[tag for tag in positive if tag in new]
    if len(common)<3 or len(common)*5<len(positive)*3:return False
    before=sum(total_counter(prior[t]) for t in common)
    after=sum(total_counter(new[t]) for t in common)
    drops=sum(total_counter(new[t])<total_counter(prior[t]) for t in common)
    return before>0 and drops*5>=len(common)*3 and after*100<=before*35

def advance(payload,previous):
    if not valid_state(previous,payload.get("clan",{}).get("tag")):
        raise ValueError("État des dons incompatible")
    state=deepcopy(previous)
    # A missing clan tag is not an authoritative new observation.
    if payload.get("clan",{}).get("tag")!=state["clanTag"]:
        return project(payload,state)
    at=payload.get("updatedAt");dt=stamp(at)
    cur=state["current"]
    if dt is None or dt<=stamp(cur["lastObservedAt"]):
        return project(payload,state)
    new,well_formed=roster(payload.get("members"))
    declared=payload.get("clan",{}).get("members")
    complete=well_formed and type(declared) is int and declared==len(new) and len(new)>0
    # Partial/malformed or absent roster is never evidence of a reset.
    if not complete:return project(payload,state)
    pending=state.get("pending")
    if pending:
        if dt<=stamp(pending["lastAt"]):return project(payload,state)
        if reset_evidence(pending["reference"],new):
            pending["lastAt"]=at
            pending["players"]=maxima(pending["players"],new)
            if dt-stamp(pending["firstAt"])>=MIN_CONFIRM and any(total_counter(v)>0 for v in pending["players"].values()):
                old=deepcopy(cur);old["closedAt"]=pending["firstAt"]
                state["closed"][cur["id"]]=old
                id=pending["firstAt"][:10]
                if id in state["closed"]:id=pending["firstAt"]
                state["current"]={"id":id,"startedAt":pending["firstAt"],"lastObservedAt":at,"players":pending["players"]}
                state["lastRoster"]=new
                state.pop("pending",None)
            return project(payload,state)
        # Rebounding old counters: not a confirmed reset; discard pending
        # lower counts without creating an extra season.
        state.pop("pending",None)
    # A transient all-zero response must not erase the reference. Restrict
    # period maxima to the last observed roster so departed tags do not drive
    # reset detection. Isolated lower counters never become a new season.
    reference={k:cur["players"].get(k,v) for k,v in state["lastRoster"].items()}
    if dt-stamp(cur["startedAt"])>=MIN_PERIOD and reset_evidence(reference,new):
        state["pending"]={"firstAt":at,"lastAt":at,"reference":deepcopy(reference),"players":new}
        return project(payload,state)
    cur["players"]=maxima(cur["players"],new)
    cur["lastObservedAt"]=at
    state["lastRoster"]=new
    return project(payload,state)

def validate_preserved(old_members,new_members):
    old=old_members.get("donationHistory")
    if old is None:return
    new=new_members.get("donationHistory")
    if not valid_state(old) or not valid_state(new,old["clanTag"]):raise RuntimeError("Historique des dons perdu ou invalide")
    if old["firstObservedAt"]!=new["firstObservedAt"] or old.get("historySource")!=new.get("historySource"):
        raise RuntimeError("Origine des dons cumulés altérée")
    if any(new["closed"].get(key)!=record for key,record in old["closed"].items()):
        raise RuntimeError("Archive des dons altérée")
    prev,after=totals(old),totals(new)
    if any(key not in after or any(after[key][f]<v[f] for f in ("given","received")) for key,v in prev.items()):
        raise RuntimeError("Cumul des dons en régression")

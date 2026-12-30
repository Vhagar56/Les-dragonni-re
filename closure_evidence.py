"""Small closure scheduling receipts from existing official observations.
No network, no player identifiers or incoming attack records in the receipt.
The existing private archive is the only source of defensive certification.
"""
import re
from collections import Counter
import defense_archive as defense
from datetime import datetime, timezone, timedelta

def timestamp(value):
    if not isinstance(value, str):return None
    for fmt in ("%Y%m%dT%H%M%S.%fZ","%Y%m%dT%H%M%SZ"):
        try:return datetime.strptime(value,fmt).replace(tzinfo=timezone.utc)
        except ValueError:pass
    return None

def tag(v):
    return isinstance(v,str) and bool(re.fullmatch(r"#[A-Z0-9]{1,24}",v))

def plausible(stars, damage):
    return (type(stars) is int and 0<=stars<=3 and type(damage) is int and 0<=damage<=100
            and (stars==3)==(damage==100) and (stars!=0 or damage<50)
            and (stars!=2 or damage>=50))

def offensive_complete(summary, attacks, own, apm=None, require_net=False):
    """Check all known distinct hit orders against the exact aggregate score."""
    try:
        a,b=defense.sides(summary,own)
        size=summary.get("teamSize")
        apm=summary.get("attacksPerMember") if apm is None else apm
        if not (a and b and tag(own) and tag(b.get("tag")) and defense.integer(size,1,50)
                and defense.integer(apm,1,2) and defense.valid_score(a,size,apm)
                and isinstance(attacks,dict) and len(attacks)==a["attacks"]):
            return False
        best={}; usage=Counter(); attackers=set(); defenders=set()
        for order in sorted(attacks,key=int):
            if not isinstance(order,str) or str(int(order))!=order or not 1<=int(order)<=size*apm*2:
                return False
            hit=attacks[order]
            player,target=hit.get("tag"),hit.get("defender")
            s,d=hit.get("stars"),hit.get("destruction")
            if not (tag(player) and tag(target) and player!=target and plausible(s,d)):
                return False
            attackers.add(player);defenders.add(target);usage[player]+=1
            prev=best.get(target,(0,0))
            if require_net and (type(hit.get("netStars")) is not int or hit["netStars"]!=max(0,s-prev[0])):
                return False
            best[target]=max(prev,(s,d))
        if (len(attackers)>size or len(defenders)>size or attackers&defenders
                or any(n>apm for n in usage.values())):return False
        return sum(x[0] for x in best.values())==a["stars"] and abs(sum(x[1] for x in best.values())/size-a["destructionPercentage"])<=0.005000001
    except (ValueError,TypeError,AttributeError,KeyError,OverflowError):return False

def defense_complete(entry, summary, own):
    raw=entry.get(defense.FIELD) or {}
    coverage=raw.get("coverage") or {}
    a,b=defense.sides(summary,own)
    return bool(a and b and raw.get("ownTag")==own and raw.get("opponentTag")==b.get("tag")
        and raw.get("startTime")==summary.get("startTime") and raw.get("finalEvidence")
        and coverage.get("final") is True and coverage.get("status")=="complete" and raw.get("conflict") is False)

def receipt(kind,key,summary,entry,obs,own,raw_offensive=False):
    a,b=defense.sides(summary,own)
    start,end=timestamp(summary.get("startTime")),timestamp(summary.get("endTime"))
    if not (a and b and start and end and timedelta(0)<end-start<=timedelta(days=2)
            and summary.get("state") in ("preparation","inWar","warEnded") and isinstance(obs,str)):
        return None
    try:
        observed=datetime.fromisoformat(obs.replace("Z","+00:00"))
        if observed.tzinfo is None:return None
    except ValueError:return None
    if summary["state"]=="preparation":return None
    ended=summary["state"]=="warEnded" and observed>=end
    apm=1 if kind=="LGC" else None
    hits=entry.get("ownAttacks" if kind=="LGC" else "attacks",{})
    retry_at=None
    exhausted=False
    if kind=="LGC" and ended:
        r=entry.get("detailRetry") or {}
        n=r.get("attempts",0)
        exhausted=type(n) is not int or n<0 or n>=3
        if r.get("lastAt"):
            try:
                last=datetime.fromisoformat(r["lastAt"])
                if last.tzinfo is None:raise ValueError("timezone")
                retry_at=(last.astimezone(timezone.utc)+timedelta(minutes=15)).isoformat()
            except (TypeError,ValueError):exhausted=True
    return {"key":kind+":"+key,"start":start.isoformat(),"end":end.isoformat(),
            "observed":observed.astimezone(timezone.utc).isoformat(),"state":summary["state"],
            "offenseFinal":bool(ended and raw_offensive and offensive_complete(summary,hits,own,apm)),
            "defenseFinal":bool(ended and defense_complete(entry,summary,own)),
            "retryAt":retry_at,"retryExhausted":exhausted}

def schedule(war,own,previous=None):
    """Bounded public scheduling metadata only, separate from the private facts.
    All keys and timestamps already public. No player tags, raw scores or counts.
    """
    out=[]
    c=war.get("currentWar") or {}
    if war.get("warStatus")=="available":
        key=c.get("startTime")
        entry=(war.get("delta") or {}).get(key) or {}
        v=receipt("GDC",key,c,entry,war.get("warUpdatedAt"),own,entry.get("closureOffenseFinal") is True)
        if v:out.append(v)
    g=war.get("cwlGroup") or {}
    if g.get("status")=="active":
        for key,m in sorted((g.get("matches") or {}).items()):
            if not tag(key) or m.get("tag")!=key or m.get("season")!=g.get("season"):continue
            v=receipt("LGC",key,m,m,m.get("observedAt"),own,True)
            if v:out.append(v)
    # A transport error is not an authoritative end. Retain the last
    # already-verified *scheduling* identity only; never refresh its timestamp.
    # An explicit new preparation / notInWar or inactive league removes it.
    prior=(previous or {}).get("closureSchedule") or []
    if isinstance(prior,list) and len(prior)<=8:
        for record in prior:
            if not isinstance(record,dict) or set(record)!={"key","start","end","observed","state","offenseFinal","defenseFinal","retryAt","retryExhausted"}:continue
            key=record.get("key")
            if not isinstance(key,str):continue
            if (war.get("warStatus")=="unavailable" and key.startswith("GDC:") or
                    g.get("status")=="unavailable" and key.startswith("LGC:")):
                if not any(x["key"]==key for x in out):out.append(dict(record))
    return out[:8]

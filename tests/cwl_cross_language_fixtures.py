"""Generate deterministic, fictitious CWL archive scenarios. No network."""
import json
import random
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).parent.parent))
import cwl_group as c
rng=random.Random(2862026)
fixtures=[]
for scenario in range(120):
    wars={}
    known_count,known_net=0,0
    for i in range(rng.randrange(1,9)):
        season=rng.choice(["2027-01","2027-02","2026-12",None,"bad"])
        state=rng.choice(["inWar","warEnded","preparation"])
        official_count=rng.choice([None,5,10,15])
        attacks={}
        for order in range(1,rng.randrange(1,12)):
            a={"tag":rng.choice(["#P1","#P2","#P3"]),"defender":rng.choice(["#V1","#V2","#V3",None]),"stars":rng.randrange(4),"destruction":rng.randrange(101)}
            attacks[str(order)]=a
        key=f"cwl:#W{i}"
        wars[key]={"season":season,"state":state,"summary":{"clan":{"tag":"#A","attacks":official_count}},"attacks":attacks}
    # Ordinary wars are never counted in any CWL metric.
    wars["20270101T010000.000Z"]={"state":"warEnded","attacks":{"1":{"tag":"#P1","defender":"#V1","stars":3,"destruction":100}}}
    # UI only displays individual histories with a known season, while archival
    # coverage retains unknown season buckets as such.
    known={k:v for k,v in wars.items() if k.startswith("cwl:") and v.get("season") in ("2027-01","2027-02","2026-12") and v["state"] in ("warEnded","inWar")}
    known_count=sum(len(v["attacks"]) for v in known.values())
    known_totals,_,_=c.archive_metrics(known,"#A")
    totals,seasons,coverage=c.archive_metrics(wars,"#A")
    fixtures.append(dict(wars=wars,totals=totals,seasons=seasons,coverage=coverage,detailCount=known_count,knownNet=sum(known_totals.values())))
print(json.dumps(fixtures,ensure_ascii=False))

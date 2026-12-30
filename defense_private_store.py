"""Private defensive facts: bounded per-war rows, no raw data in public snapshots.

Production uses a service-role-only atomic RPC. Existing public readers and
Cloudflare continue reading clan_public_live; no new API calls to Supercell.
"""
import copy
import json
import shutil
import tempfile
from pathlib import Path
from urllib.request import Request, urlopen

import defense_archive as defense

FIELD = defense.FIELD


def strip(value):
    """Defense field is recursively removed, including CWL rollover copies."""
    if isinstance(value, dict):
        return {k: strip(v) for k, v in value.items() if k != FIELD}
    if isinstance(value, list):
        return [strip(v) for v in value]
    return copy.deepcopy(value)


def assert_public(value):
    if strip(value) != value:
        raise RuntimeError("Données défensives brutes interdites dans un export public")


def entries(row):
    """Yield each supported location, with a single canonical private war key."""
    full, war = row.get("full") or {}, row.get("war") or {}
    for key, entry in (full.get("wars") or {}).items():
        yield key, entry
    for key, entry in (war.get("delta") or {}).items():
        yield key, entry
    for group in ((full.get("members") or {}).get("cwlGroup"), war.get("cwlGroup"),
                  *(war.get("cwlClosedDetails") or {}).values()):
        for tag, entry in ((group or {}).get("matches") or {}).items():
            if "ownAttacks" in entry:
                yield "cwl:" + tag, entry


def hydrate(row, archives):
    assert_public(row)
    result = copy.deepcopy(row)
    for key, entry in entries(result):
        if key in archives:
            entry[FIELD] = copy.deepcopy(archives[key]["archive"])
    return result


def changes(row, previous):
    """Merge each known private fact once; a key not in the read set is new.

    The server CAS refuses any already-existing key not read here. An archived
    record absent from this bounded snapshot is not deleted or rewritten.
    """
    locations = list(entries(row))
    handled = {id(entry) for _, entry in locations}
    def check(value):
        if isinstance(value, dict):
            if FIELD in value and id(value) not in handled:
                raise RuntimeError("Emplacement d'archive défensive non reconnu")
            for k, v in value.items():
                if k != FIELD:
                    check(v)
        elif isinstance(value, list):
            for v in value:
                check(v)
    check(row)
    touched = {}
    for key, entry in locations:
        incoming = entry.get(FIELD)
        if not incoming:
            continue
        old = touched.get(key) or previous.get(key, {}).get("archive")
        touched[key] = defense.merge(old, incoming, entry.get("summary", entry))
    out = {}
    for key, archive in touched.items():
        prior = previous.get(key)
        if prior:
            defense.validate_preserved({key: {FIELD: prior["archive"]}}, {key: {FIELD: archive}})
            if archive == prior["archive"]:
                continue
        out[key] = {"expectedRevision": prior["revision"] if prior else None, "archive": archive}
    return out


class PrivateStore:
    """Adapter over the existing public Store; only the private collector RPC
    ever receives defensive facts. No credential is accepted from a browser.
    """
    def __init__(self, public_store, project, secret):
        self.public_store = public_store
        self.project = project
        self.secret = secret
        self.expected = None
        self.archives = None

    def rpc(self, name, args):
        if name not in ("clan_defense_collector_read", "clan_defense_collector_publish") or not self.secret:
            raise RuntimeError("Accès serveur privé invalide")
        url = self.project + "/rest/v1/rpc/" + name
        req = Request(url, data=json.dumps(args, ensure_ascii=False).encode(),
                      headers={"apikey": self.secret, "Authorization": "Bearer " + self.secret,
                               "Accept": "application/json", "Content-Type": "application/json"}, method="POST")
        with urlopen(req, timeout=30) as res:
            return json.load(res)

    def read(self, columns="full,war", public=False):
        if public:
            return self.public_store.read(columns, public=True)
        if columns not in ("full,war", "war"):
            raise ValueError("Relevé privé inattendu")
        result = self.rpc("clan_defense_collector_read", {"p_include_full": columns == "full,war"})
        if not isinstance(result, dict) or not isinstance(result.get("row"), dict) or not isinstance(result.get("archives"), dict):
            raise RuntimeError("Relevé privé absent ou invalide")
        expected = result.get("expected")
        if not isinstance(expected, dict) or set(expected) != {"fullAt", "warAt"} or not all(isinstance(v, str) and v for v in expected.values()):
            raise RuntimeError("Version privée invalide")
        if set(result["row"]) != set(columns.split(",")):
            raise RuntimeError("Sélection privée invalide")
        for record in result["archives"].values():
            if not isinstance(record,dict) or type(record.get("revision")) is not int or record["revision"] < 1 or not isinstance(record.get("archive"),dict):
                raise RuntimeError("Archive privée invalide")
        self.expected, self.archives = expected, result["archives"]
        return hydrate(result["row"], self.archives)

    def publish(self, row, bootstrap=False):
        if bootstrap or self.expected is None or self.archives is None:
            raise RuntimeError("Le collecteur privé exige un relevé public existant")
        raw = changes(row, self.archives)
        public = strip(row)
        for receipt in public.get("war",{}).get("closureSchedule",[]):
            if receipt.get("defenseFinal") is not True:
                continue
            key=receipt["key"]
            key=key[4:] if key.startswith("GDC:") else "cwl:"+key[4:]
            archived=raw.get(key) or self.archives.get(key) or {}
            archive=archived.get("archive") or {}
            coverage=archive.get("coverage") or {}
            receipt["defenseFinal"]=bool(archive.get("finalEvidence") and
                coverage.get("final") is True and coverage.get("status")=="complete" and archive.get("conflict") is False)
        assert_public(public)
        receipt = self.rpc("clan_defense_collector_publish",
                           {"p_expected":self.expected,"p_row":public,"p_archives":raw})
        if receipt != {"updated":len(raw),"committed":True}:
            raise RuntimeError("Écriture privée non confirmée")
        actual = self.public_store.read(",".join(public),public=True)
        assert_public(actual)
        if actual != public:
            raise RuntimeError("Relevé écrit mais lecture publique non confirmée")
        # Never retry an uncertain commit; next normal read recovers durable rows.


def run_isolated(mode, store, directory, run, read_files, write_files):
    """Private intermediate files only in an OS-private temp directory.
    The checkout receives public-only files, and only after success.
    """
    if mode == "war":
        return run(mode, store, directory)
    directory = Path(directory)
    with tempfile.TemporaryDirectory(prefix="dragonniere-defense-") as root:
        base = Path(root)
        work = base / "data"
        work.mkdir(mode=0o700)
        public = read_files(directory)
        assert_public(public)
        write_files(work, public)
        for name in ("cwl_historical_seed.json", "donation_history_seed.json"):
            source = directory.parent / name
            if source.is_file():
                shutil.copyfile(source, base / name)
        outcome = run(mode, store, work)
        # Existing backup writes the local public files. The raw copy never
        # reaches Git's checkout and TemporaryDirectory removes it on exit.
        public = strip(read_files(work))
        assert_public(public)
        write_files(directory, public)
        return outcome

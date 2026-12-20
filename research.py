"""Owner-only, read-only research index. Original imports remain authoritative."""

import gzip
import revisions
import json
import sqlite3
import sys
import xml.etree.ElementTree as ET
from pathlib import PurePosixPath

from exchange import path_key, records

SCHEMA = "create table if not exists research(batch integer primary key, payload text not null)"
KINDS = {
    "event": "Events",
    "note": "Notes",
    "source": "Sources",
    "citation": "Citations",
}
EVENTS = {
    "BIRT": "Birth",
    "DEAT": "Death",
    "MARR": "Marriage",
    "DIV": "Divorce",
    "RESI": "Residence",
    "BURI": "Burial",
    "BAPM": "Baptism",
    "CHR": "Christening",
    "CENS": "Census",
    "OCCU": "Occupation",
    "ADOP": "Adoption",
    "EMIG": "Emigration",
    "IMMI": "Immigration",
    "EDUC": "Education",
    "EVEN": "Event",
    "FACT": "Fact",
    "GRAD": "Graduation",
    "NATU": "Naturalization",
    "CREM": "Cremation",
    "MARRIAGE": "Marriage",
    "ENGA": "Engagement",
    "RETI": "Retirement",
    "CONF": "Confirmation",
    "BARM": "Bar mitzvah",
    "BASM": "Bat mitzvah",
    "WILL": "Will",
    "PROB": "Probate",
    "ANUL": "Annulment",
    "MILI": "Military service",
}


def item(kind, title, body="", date="", place=""):
    return {
        "kind": KINDS[kind],
        "title": title or kind.title(),
        "body": body,
        "date": date,
        "place": place,
        "people": [],
        "photos": [],
        "links": [],
    }


def connect(rows, a, b):
    if a != b:
        for i, j in [(a, b), (b, a)]:
            if j not in rows[i]["links"]:
                rows[i]["links"].append(j)


def ged(raw, ids):
    """Project ordinary GEDCOM imports without requiring a Gramps installation."""
    roots = records(raw)
    rows = []
    refs = {}
    pending = []

    def text(n):
        return n.value + "".join(
            ("\n" if c.tag == "CONT" else "") + c.value
            for c in n.children
            if c.tag in ("CONT", "CONC")
        )

    def visit(n, people, parent=None, top=False):
        fields = {c.tag: text(c) for c in n.children}
        kind = None
        if n.tag in EVENTS:
            kind = "event"
            title = fields.get("TYPE", EVENTS[n.tag])
        elif n.tag in ("NOTE", "SNOTE"):
            if not top and n.value.startswith("@"):
                pending.append((parent, n.value, people))
                return
            kind, title = "note", "Note"
        elif n.tag == "SOUR":
            kind = "source" if top else "citation"
            title = (
                fields.get("TITL")
                or fields.get("PAGE")
                or ("Citation" if n.value.startswith("@") else n.value)
            )
        if kind:
            body = [text(n)] if not n.value.startswith("@") else []
            for c in n.children:
                if c.tag in (
                    "AUTH",
                    "PUBL",
                    "TEXT",
                    "ABBR",
                    "CAUS",
                    "AGNC",
                    "QUAY",
                    "URL",
                    "CALN",
                ):
                    body.append(text(c))
                if c.tag == "DATA":
                    body.extend(
                        text(t) for t in c.children if t.tag in ("DATE", "TEXT")
                    )
            i = len(rows)
            rows.append(
                item(
                    kind,
                    title,
                    "\n".join(filter(None, body)),
                    fields.get("DATE", ""),
                    fields.get("PLAC", ""),
                )
            )
            rows[i]["people"] = people.copy()
            if top:
                refs[n.ref] = i
            if parent is not None:
                connect(rows, parent, i)
            if kind == "citation" and n.value.startswith("@"):
                pending.append((i, n.value, people))
            parent = i
        for child in n.children:
            visit(child, people, parent)

    for n in roots:
        if n.tag in ("HEAD", "TRLR"):
            continue
        people = (
            [ids[n.ref]]
            if n.tag == "INDI"
            else [
                ids[c.value]
                for c in n.children
                if c.tag in ("HUSB", "WIFE") and c.value in ids
            ]
        )
        visit(n, people, top=True)
    for i, ref, people in pending:
        if ref not in refs:
            continue
        j = refs[ref]
        if i is not None:
            connect(rows, i, j)
        rows[j]["people"] = sorted(set(rows[j]["people"] + people))
    return rows


def gramps(db, batch, stream, linked=False):
    """Attach a trusted matching offline Gramps XML export by UID, never by name."""
    raw, mapping = db.execute(
        "select raw,mapping from imports where id=?", (batch,)
    ).fetchone()
    ids = json.loads(mapping)
    media = dict(db.execute("select path,photo from media_map where batch=?", (batch,)))
    doc = ET.fromstring(gzip.GzipFile(fileobj=stream).read(32_000_001))
    for e in doc.iter():
        e.tag = e.tag.split("}")[-1]
    nodes = {e.attrib["handle"]: e for g in doc for e in g if "handle" in e.attrib}
    families = {}
    persons = {}
    for n in records(raw):
        if n.tag not in ("INDI", "FAM"):
            continue
        uid = n.first("_UID").value
        if not uid or uid in persons or uid in families:
            raise ValueError("Ambiguous UID")
        if n.tag == "INDI":
            persons[uid] = ids[n.ref]
        else:
            families[uid] = [
                ids[c.value] for c in n.children if c.tag in ("HUSB", "WIFE")
            ]

    def uid(e):
        return e.find("attribute[@type='_UID']").attrib["value"]

    by_person = {p.attrib["handle"]: persons.pop(uid(p)) for p in doc.find("people")}
    by_family = {f.attrib["handle"]: families.pop(uid(f)) for f in doc.find("families")}
    if persons or families:
        raise ValueError("Different tree")
    rows = []
    index = {}
    for h, e in nodes.items():
        if e.tag not in KINDS:
            continue
        title = e.findtext(
            {"note": "type", "event": "type", "source": "stitle", "citation": "page"}[
                e.tag
            ]
        ) or e.get("type", "")
        date = e.find("dateval")
        when = (
            ""
            if date is None
            else " ".join(filter(None, [date.get("type"), date.get("val")]))
        )
        place = e.find("place")
        where = (
            nodes[place.attrib["hlink"]].findtext("ptitle", "")
            if place is not None
            else ""
        )
        details = [
            e.findtext(k)
            for k in ("description", "text", "sauthor", "spubinfo", "sabbrev")
        ]
        details.extend(
            f"{a.get('type')}: {a.get('value')}"
            for a in e
            if a.tag in ("attribute", "srcattribute")
        )
        if e.findtext("confidence"):
            details.append("Confidence: " + e.findtext("confidence"))
        index[h] = len(rows)
        rows.append(item(e.tag, title, "\n".join(filter(None, details)), when, where))
        if linked:
            revisions.annotate(rows[-1], e, nodes)
    for h, e in nodes.items():
        people = [by_person[h]] if h in by_person else by_family.get(h, [])
        photos = []
        if e.tag == "object":
            path = PurePosixPath(e.find("file").attrib["src"])
            matches = [
                v
                for k, v in media.items()
                if path_key(str(path).lstrip("/")).endswith("/" + k)
                or path_key(str(path).lstrip("/")) == k
            ]
            if len(matches) != 1:
                raise ValueError("Unmatched media")
            photos = matches
        for ref in e.iter():
            if ref.get("hlink") not in index:
                continue
            i = index[ref.get("hlink")]
            if h in index:
                connect(rows, index[h], i)
            rows[i]["people"].extend(people)
            rows[i]["photos"].extend(photos)
    return rows


def batch_rows(db, batch):
    row = db.execute(
        "select raw,mapping,payload from imports left join research on batch=id where id=?",
        (batch,),
    ).fetchone()
    if not row:
        raise ValueError("Missing import.")
    raw, mapping, payload = row
    rows = json.loads(payload) if payload else ged(raw, json.loads(mapping))
    for r in rows:
        if "fields" not in r:
            r["fields"] = {k: r[k] for k in ("title", "date", "place", "body")}
    return rows


def read(db):
    result = []
    for (batch,) in db.execute("select id from imports order by id"):
        rows = batch_rows(db, batch)
        revision = revisions.version(db, batch)
        prior = db.execute(
            "select payload from gramps_base where batch=?", (batch,)
        ).fetchone()
        base = {r["key"]: r["fields"] for r in json.loads(prior[0])} if prior else {}
        offset = len(result)
        for i, r in enumerate(rows):
            r.update(batch=batch, index=i, version=revision)
            if "key" in r:
                r["pending"] = r["fields"] != base.get(r["key"])
            r["links"] = [offset + j for j in r["links"]]
        result.extend(rows)
    return result


if __name__ == "__main__":
    from collections import Counter

    with sqlite3.connect("/data/archive.db") as db:
        db.execute("begin immediate")
        db.execute(SCHEMA)
        batch = int(sys.argv[1])
        rows = gramps(db, batch, sys.stdin.buffer)
        print(dict(Counter(r["kind"] for r in rows)), flush=True)
        if sys.argv[2:] == ["--apply"]:
            db.execute("insert into research values(?,?)", (batch, json.dumps(rows)))

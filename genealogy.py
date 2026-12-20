"""Small GEDCOM projection. Preserve the full input, including unsupported tags."""

import json
import re
import unicodedata
from collections import defaultdict

from fastapi import HTTPException


def check(ok, why):
    if not ok:
        raise HTTPException(422, why)


def decode_ged(raw):
    encoding = "utf-8-sig"
    if raw.startswith((b"\xff\xfe", b"\xfe\xff")):
        encoding = "utf-16"
    elif re.search(rb"(?im)^1 CHAR (ANSI|WINDOWS-1252|CP1252)\s*$", raw[:4096]):
        encoding = "cp1252"
    try:
        return raw.decode(encoding)
    except UnicodeError:
        raise HTTPException(
            422, "Convert the file to UTF-8 before importing."
        ) from None


def parse(raw):
    lines = decode_ged(raw).splitlines()
    check(len(lines) <= 175000, "Split the tree into smaller files before import.")
    records = {}
    stack = []
    photos = []
    extras = set()
    version = ""
    check(lines and lines[0].strip() == "0 HEAD", "Missing GEDCOM header.")
    for number, line in enumerate(lines, 1):
        if not line.strip():
            continue
        match = re.fullmatch(
            r"(\d{1,2}) +(?:(@[^@ ]+@) +)?([\w-]+)(?: +(.*))?", line.strip()
        )
        check(match, f"Invalid GEDCOM line {number}.")
        level, xref, tag, value = match.groups()
        level = int(level)
        check(level <= len(stack), f"Invalid level on line {number}.")
        stack = stack[:level]
        stack.append(tag)
        if level == 0:
            key = xref or str(number)
            check(key not in records, "Repeated record identifier.")
            record = records[key] = defaultdict(list)
            record["type"] = tag
        else:
            path = ".".join(stack[1:])
            check(path != "type", "Invalid GEDCOM tag.")
            record[path].append(value or "")
            if stack == ["HEAD", "GEDC", "VERS"]:
                version = value
            if tag == "FILE" and stack[0] != "HEAD":
                photos.append(value or "")
            if tag.startswith("_"):
                extras.add(tag)
    check(stack == ["TRLR"], "Missing GEDCOM trailer.")
    check(
        version and (version.startswith("5.5") or version.split(".")[0] == "7"),
        "Expected GEDCOM 5.5.x or 7.",
    )
    people = {}
    edges = set()

    def first(row, key):
        return (row.get(key) or [""])[0]

    for key, r in records.items():
        if r["type"] == "INDI":
            name = " ".join(first(r, "NAME").replace("/", " ").split()) or "Unknown"
            ref = first(r, "BIRT.SOUR")
            title = first(records.get(ref, {}), "TITL") or ref
            people[key] = [
                name,
                first(r, "BIRT.DATE"),
                first(r, "BIRT.PLAC"),
                first(r, "DEAT.DATE"),
                " · ".join(filter(None, [title, first(r, "BIRT.SOUR.PAGE")])),
            ]
        if r["type"] == "FAM":
            parents = r["HUSB"] + r["WIFE"]
            check(
                all(
                    k in records and records[k]["type"] == "INDI"
                    for k in parents + r["CHIL"]
                ),
                "Missing family member.",
            )
            check(len(parents) <= 2, "This family needs manual review before import.")
            if len(parents) == 2:
                edges.add((*sorted(parents), "partner"))
            for parent in parents:
                for child in r["CHIL"]:
                    edges.add((parent, child, "parent"))
    check(0 < len(people) <= 10000, "Import between 1 and 10,000 people.")
    check(
        all(a in people and b in people and a != b for a, b, _ in edges),
        "Missing or self-referencing family member.",
    )
    return people, edges, photos, sorted(extras), version


def normalized(text):
    return "".join(
        c for c in unicodedata.normalize("NFKD", text.casefold()) if c.isalnum()
    )


def preview(db, tree):
    people, edges, media, extras, version = tree
    known = defaultdict(list)
    for row in db.execute("select id,name,birth,place from people"):
        known[normalized(row["name"])].append(dict(row))
    matches = []
    for i, (ref, p) in enumerate(people.items()):
        key = normalized(p[0])
        if key and key != "unknown" and known[key]:
            check(
                len(matches) < 300,
                "Too many matches for one review. Split this file into smaller branches.",
            )
            matches.append(
                dict(i=i, name=p[0], birth=p[1], place=p[2], choices=known[key][:20])
            )
        known[key].append(dict(id=-i - 1, name=p[0], birth=p[1], place=p[2]))
    return dict(
        count=len(people),
        links=len(edges),
        media=len(media),
        extras=extras,
        version=version,
        matches=matches,
    )


def accept(db, tree, plan, raw, decisions):
    people, edges, *_ = tree
    allowed = {
        str(m["i"]): [0] + [v["id"] for v in m["choices"]] for m in plan["matches"]
    }
    check(
        isinstance(decisions, dict) and set(decisions) == set(allowed),
        "Review each match again before saving.",
    )
    ids = []
    mapping = {}
    added = 0
    for i, (ref, p) in enumerate(people.items()):
        choice = decisions.get(str(i), 0)
        check(
            type(choice) is int and choice in allowed.get(str(i), [0]), "Invalid match."
        )
        if choice < 0:
            choice = ids[-choice - 1]
        if not choice:
            choice = db.execute(
                "insert into people(name,birth,place,death,source) values(?,?,?,?,?)", p
            ).lastrowid
            added += 1
        ids.append(choice)
        mapping[ref] = choice
    for left, right, kind in edges:
        a, b = mapping[left], mapping[right]
        check(
            a != b, "This match would link a person to themselves. Keep them separate."
        )
        if kind == "partner":
            a, b = sorted((a, b))
        db.execute("insert or ignore into links values(?,?,?)", (a, b, kind))
    children = defaultdict(list)
    parents = defaultdict(int)
    for a, b in db.execute("select a,b from links where kind='parent'"):
        children[a].append(b)
        parents[b] += 1
    roots = [a for a in children if a not in parents]
    while roots:
        for b in children[roots.pop()]:
            parents[b] -= 1
            if parents[b] == 0:
                roots.append(b)
    check(
        not any(parents.values()),
        "This selection creates an ancestry loop. Check the matches.",
    )
    db.execute(
        "insert into imports(raw,mapping) values(?,?)", (raw, json.dumps(mapping))
    )
    return {"added": added}

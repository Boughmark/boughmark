"""Private comparisons. Never merge, import or grant access from a match."""

import json
import re
import unicodedata
from collections import defaultdict
from fastapi import HTTPException

SCHEMA = """
CREATE TABLE IF NOT EXISTS comparisons(
 id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT, digest BLOB UNIQUE, expires INTEGER, snapshot TEXT
);
CREATE TABLE IF NOT EXISTS decisions(
 family INTEGER, local INTEGER, other INTEGER, status TEXT,
 PRIMARY KEY(family,local,other)
);
"""


def validate(data):
    def check(ok):
        if not ok:
            raise HTTPException(
                422, "Choose a valid tree with up to 5,000 named people."
            )

    check(isinstance(data, dict) and set(data) == {"people", "links"})
    people, links = data["people"], data["links"]
    check(
        isinstance(people, list)
        and 0 < len(people) <= 5000
        and isinstance(links, list)
        and len(links) <= 15000
    )
    for p in people:
        check(
            isinstance(p, list) and len(p) == 2 and all(isinstance(s, str) for s in p)
        )
        check(0 < len(p[0].strip()) <= 150 and re.fullmatch(r"[0-9]{4}|", p[1]))
    for edge in links:
        check(
            isinstance(edge, list)
            and len(edge) == 3
            and edge[2] in ("parent", "partner")
        )
        check(
            all(type(i) is int and 0 <= i < len(people) for i in edge[:2])
            and edge[0] != edge[1]
        )
    return json.dumps(data, ensure_ascii=False)


def key(name):
    words = "".join(
        c
        for c in unicodedata.normalize("NFKD", name.casefold())
        if not unicodedata.combining(c)
    )
    return tuple(re.findall(r"[^\W_]+", words))


def index(rows, links):
    people = {}
    for i, name, birth in rows:
        year = re.search(r"\b\d{4}\b", birth or "")
        people[i] = (name, year[0] if year else "", key(name))
    kin = defaultdict(set)
    for a, b, kind in links:
        if a in people and b in people:
            kin[a].add(("Partner" if kind == "partner" else "Child", b))
            kin[b].add(("Partner" if kind == "partner" else "Parent", a))
    return people, kin


def suggestions(db, family, snapshot=None):
    local, edges = index(
        db.execute("select id,name,birth from people order by id"),
        db.execute("select a,b,kind from links"),
    )
    other, rel = local, edges
    if family:
        data = json.loads(snapshot)
        other, rel = index(
            ((i, *p) for i, p in enumerate(data["people"])), data["links"]
        )
    names = defaultdict(list)
    for j, (_, _, k) in other.items():
        if k:
            names[k].append(j)
    reviewed = {
        (i, j): s
        for i, j, s in db.execute(
            "select local,other,status from decisions where family=?", (family,)
        )
    }
    result = []
    # Co-parents can be connected through a child without a partner record.
    # Do not infer a partnership or treat namesakes here as duplicate people.
    coparents = defaultdict(list)
    if not family:
        for child in local:
            parents = sorted(n for role, n in edges[child] if role == "Parent")
            if len(parents) == 2:
                i, j = parents
                if ("Partner", j) not in edges[i]:
                    coparents[i, j].append("Co-parents of " + local[child][0])
        for (i, j), facts in coparents.items():
            result.append(
                dict(
                    local=i,
                    other=j,
                    name=local[j][0],
                    birth=local[j][1],
                    evidence=facts[:5],
                    branch=[],
                    connection=True,
                    status=reviewed.get((i, j), "pending"),
                )
            )
            if len(result) >= 500:
                return result
    for i, (_, year, k) in local.items():
        relatives = {(r, local[n][2]) for r, n in edges[i]}
        for j in names[k]:
            if not family and (
                i >= j or (i, j) in coparents or any(n == j for _, n in edges[i])
            ):
                continue
            name, birth, _ = other[j]
            if year and birth and year != birth:
                continue
            shared = [
                r.lower() + " " + other[n][0]
                for r, n in sorted(rel[j])
                if (r, other[n][2]) in relatives
            ]
            if len(k) < 2 and not shared and not (year and birth):
                continue
            evidence = ["Same name"]
            if year and birth:
                evidence.append("Born " + year)
            evidence.extend("Shared " + s for s in shared[:5])
            branch = [
                r + " · " + other[n][0]
                for r, n in sorted(rel[j])
                if (r, other[n][2]) not in relatives
            ]
            result.append(
                dict(
                    local=i,
                    other=j,
                    name=name,
                    birth=birth,
                    evidence=evidence,
                    branch=branch[:12],
                    status=reviewed.get((i, j), "pending"),
                )
            )
            if len(result) >= 500:
                break
        if len(result) >= 500:
            break
    return sorted(result, key=lambda m: -len(m["evidence"]))

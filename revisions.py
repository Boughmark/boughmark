"""Research revisions and three-way merge. No automatic insert, delete or re-key."""

import calendar
import json
import re

SCHEMA = """
create table if not exists research_revision(
 batch integer, version integer, previous text, reason text,
 changed text default current_timestamp, primary key(batch,version));
create table if not exists gramps_base(batch integer primary key, payload text);
"""
TAGS = {
    "event": {"type": "type", "description": "description"},
    "source": {
        "title": "stitle",
        "author": "sauthor",
        "publication": "spubinfo",
        "abbreviation": "sabbrev",
    },
    "citation": {"page": "page", "confidence": "confidence"},
    "note": {"text": "text"},
}


def annotate(r, e, nodes):
    fields = {k: e.findtext(tag, "") for k, tag in TAGS[e.tag].items()}
    if e.tag in ("citation", "event"):
        dates = [c for c in e if c.tag.startswith("date")]
        if not dates or (
            len(dates) == 1
            and dates[0].tag == "dateval"
            and set(dates[0].attrib) == {"val"}
        ):
            fields["date"] = r["date"]
        elif dates:
            r["date"] = " ".join(dates[0].attrib.values())
    if e.tag == "event":
        r["places"] = {
            h: n.findtext("ptitle", "") for h, n in nodes.items() if n.tag == "placeobj"
        }
        fields["location"] = (
            e.find("place").get("hlink") if e.find("place") is not None else ""
        )
    r.update(
        key=e.attrib["handle"],
        fields=fields,
        styled=e.find("style") is not None,
        extra=[
            f"{a.get('type')}: {a.get('value')}"
            for a in e
            if a.tag in ("attribute", "srcattribute")
        ],
    )


def display(r):
    f = r["fields"]
    if "key" not in r:
        r.update(f)
        return
    if "type" in f:
        r["title"] = f["type"]
    if "title" in f:
        r["title"] = f["title"]
    if "page" in f:
        r["title"] = f["page"] or "Citation"
    if "date" in f:
        r["date"] = f["date"]
    if "location" in f:
        r["place"] = r["places"].get(f["location"], "")
    body = [
        f.get(k)
        for k in ("description", "text", "author", "publication", "abbreviation")
    ]
    body.extend(r["extra"])
    if "confidence" in f:
        body.append("Confidence: " + f["confidence"])
    r["body"] = "\n".join(filter(None, body))


def validate(row, changes):
    if (
        not isinstance(changes, dict)
        or not changes
        or changes.keys() - row["fields"].keys()
    ):
        raise ValueError("Unknown record field.")
    for key, v in changes.items():
        if (
            not isinstance(v, str)
            or len(v) > 500000
            or re.search(r"[\x00-\x08\x0b-\x1f\ufffe\uffff\ud800-\udfff]", v)
        ):
            raise ValueError("Invalid text or record too long.")
        if v == row["fields"][key]:
            continue
        if key in ("title", "type") and not v.strip():
            raise ValueError("A title or type is required.")
        if key == "confidence" and v not in list("01234"):
            raise ValueError("Choose confidence from 0 to 4.")
        if key == "location" and v and v not in row["places"]:
            raise ValueError("Select an existing place.")
        if key == "text" and row.get("styled") and not v.startswith(row["fields"][key]):
            raise ValueError(
                "Append to this formatted note or edit its existing text in Gramps."
            )
        if key == "date" and v and "key" in row:
            if not re.fullmatch(r"[0-9]{4}(-[0-9]{2}){0,2}", v):
                raise ValueError("Use YYYY, YYYY-MM or YYYY-MM-DD.")
            y, m, d = ([int(i) for i in v.split("-")] + [1, 1])[:3]
            if not y or not 1 <= m <= 12 or not 1 <= d <= calendar.monthrange(y, m)[1]:
                raise ValueError("Invalid calendar date.")


def version(db, batch):
    return db.execute(
        "select coalesce(max(version),0) from research_revision where batch=?", (batch,)
    ).fetchone()[0]


def save(db, batch, old, rows, reason):
    db.execute(
        "insert into research_revision(batch,version,previous,reason) values(?,?,?,?)",
        (batch, version(db, batch) + 1, json.dumps(old), reason),
    )
    db.execute("insert or replace into research values(?,?)", (batch, json.dumps(rows)))


def edit(db, data):
    import research

    if not isinstance(data, dict) or any(
        type(data.get(k)) != int or data[k] < 0 for k in ("batch", "index", "version")
    ):
        raise ValueError("Invalid record.")
    batch = data["batch"]
    if version(db, batch) != data["version"]:
        raise RuntimeError(
            "The archive changed. Copy your draft and reload before saving."
        )
    rows = research.batch_rows(db, batch)
    if data["index"] >= len(rows):
        raise ValueError("Record missing.")
    old = json.loads(json.dumps(rows))
    row = rows[data["index"]]
    validate(row, data.get("changes"))
    row["fields"].update(data["changes"])
    display(row)
    if rows != old:
        save(db, batch, old, rows, "Owner edit")


def merge(base, local, remote):
    def keyed(rows):
        result = {r["key"]: r for r in rows}
        if len(result) != len(rows):
            raise ValueError("Duplicate record identifiers.")
        return result

    a, b, c = map(keyed, (base, local, remote))
    if a.keys() != b.keys() or b.keys() != c.keys():
        raise ValueError(
            "Records added, removed or re-keyed. Reconcile before syncing."
        )
    patches = []
    conflicts = []
    for h, row in a.items():
        before, ours, theirs = [items[h]["fields"] for items in (a, b, c)]
        changes = {}
        for k, v in before.items():
            if ours[k] == v or ours[k] == theirs.get(k):
                continue
            if theirs.get(k) != v:
                conflicts.append((row["kind"], local.index(b[h]) + 1, k))
            else:
                changes[k] = ours[k]
        if changes:
            validate(c[h], changes)
            patches.append({"key": h, "kind": row["kind"], "changes": changes})
    return patches, conflicts


def history(db, batch, index):
    import research

    rows = research.batch_rows(db, batch)
    if not 0 <= index < len(rows):
        raise ValueError("Missing record.")
    current = rows[index]
    result = []
    last = current["fields"]
    for rev, reason, prior, changed in db.execute(
        "select version,reason,previous,changed from research_revision where batch=? order by version desc",
        (batch,),
    ):
        old = json.loads(prior)
        if "key" in current:
            prev = next((x for x in old if x.get("key") == current["key"]), None)
        else:
            prev = old[index]
        if prev and prev.get("fields") and prev["fields"] != last:
            last = prev["fields"]
            result.append(
                {"version": rev, "reason": reason, "changed": changed, "fields": last}
            )
    return result

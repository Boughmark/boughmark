"""Loss-aware GEDCOM interchange. Never extract a member onto the host."""

import io
import json
import re
import zipfile
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import PurePosixPath
from urllib.parse import unquote

from PIL import Image

from genealogy import accept, check, decode_ged, parse, preview

MAX = 128_000_000


def path_key(path):
    path = unquote(path).replace("\\", "/")
    while path.startswith("./"):
        path = path[2:]
    return path


def unpack(raw):
    if not raw.startswith(b"PK"):
        return raw, {}
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            names = {}
            check(
                len(z.infolist()) <= 3000
                and sum(i.file_size for i in z.infolist()) <= MAX,
                "Bundle exceeds 128 MB or 3,000 entries.",
            )
            for i in z.infolist():
                key = path_key(i.filename)
                check(
                    key
                    and ":" not in key
                    and not key.startswith("/")
                    and ".." not in key.split("/")
                    and not i.flag_bits & 1,
                    "Unsafe or encrypted file in bundle.",
                )
                if i.is_dir():
                    continue
                check(
                    key not in names and i.file_size <= 16_000_000,
                    "Duplicate path or file over 16 MB.",
                )
                names[key] = i
            files = [
                name for name in names if name.lower().endswith((".ged", ".gedcom"))
            ]
            check(len(files) == 1, "Include exactly one GEDCOM file.")
            ged = files[0]
            prefix = ged.rpartition("/")[0]
            data = z.read(names.pop(ged))
            media = {}
            for name, entry in names.items():
                if prefix and name.startswith(prefix + "/"):
                    name = name[len(prefix) + 1 :]
                check(name not in media, "Ambiguous media paths.")
                if name.lower().endswith(
                    (".jpg", ".jpeg", ".png", ".webp", ".gif", ".tif", ".tiff", ".bmp")
                ):
                    media[name] = z.read(entry)
            return data, media
    except (
        zipfile.BadZipFile,
        RuntimeError,
        ValueError,
        NotImplementedError,
        EOFError,
    ):
        check(False, "Invalid ZIP or GEDZIP archive.")


@dataclass
class Node:
    tag: str
    value: str = ""
    ref: str = ""
    children: list = field(default_factory=list)

    def add(self, tag, value="", ref=""):
        item = Node(tag, value, ref)
        self.children.append(item)
        return item

    def first(self, tag):
        return next((x for x in self.children if x.tag == tag), None)

    def get(self, tag):
        return self.first(tag) or self.add(tag)

    def set(self, tag, value):
        if value:
            self.get(tag).value = value
        elif self.first(tag):
            self.children.remove(self.first(tag))

    def walk(self):
        yield self
        for c in self.children:
            yield from c.walk()

    def lines(self, n=0):
        yield " ".join(x for x in [str(n), self.ref, self.tag, self.value] if x)
        for c in self.children:
            yield from c.lines(n + 1)


def records(raw):
    root = Node("")
    stack = [root]
    for num, line in enumerate(decode_ged(raw).splitlines(), 1):
        if not line.strip():
            continue
        match = re.fullmatch(
            r"(\d{1,2}) +(?:(@[^@ ]+@) +)?([\w-]+)(?: +(.*))?", line.strip()
        )
        check(match, "Invalid record.")
        level, ref, tag, value = match.groups()
        level = int(level)
        stack = stack[: level + 1]
        item = stack[-1].add(tag, value or "", ref or (str(num) if level == 0 else ""))
        stack.append(item)
    return root.children


def file_links(nodes):
    objects = {n.ref: n for n in nodes if n.tag == "OBJE"}
    for person in nodes:
        if person.tag != "INDI":
            continue
        for obj in person.children:
            if obj.tag != "OBJE":
                continue
            for file in objects.get(obj.value, obj).walk():
                if file.tag == "FILE":
                    yield person.ref, path_key(file.value)


def ingest(db, raw, apply, choices, store):
    data, media = unpack(raw)
    check(0 < len(data) <= 8_000_000, "GEDCOM limit is 8 MB.")
    prior = db.execute("select id,mapping from imports where raw=?", (data,)).fetchone()
    if prior and not media:
        return {"replay": True}
    tree = parse(data)
    paths = {path_key(p) for p in tree[2]}
    if prior:
        mapped = {
            r[0]
            for r in db.execute("select path from media_map where batch=?", (prior[0],))
        }
        for name in mapped & media.keys():
            stored = db.execute(
                "select original from photos join media_map on photos.id=media_map.photo where batch=? and path=?",
                (prior[0], name),
            ).fetchone()
            check(
                stored and stored[0] == media[name],
                "A previously imported media path now contains different bytes. Upload the replacement separately.",
            )
        media = {k: v for k, v in media.items() if k not in mapped}
        if not media:
            return {"replay": True}
    plan = (
        preview(db, tree)
        if not prior
        else dict(
            count=0,
            links=0,
            matches=[],
            version=tree[4],
            extras=tree[3],
            media=len(paths),
        )
    )
    plan.update(
        found=len(media),
        missing=len(paths - media.keys() - (mapped if prior else set())),
    )
    if not apply:
        return plan
    result = accept(db, tree, plan, data, choices) if not prior else {"added": 0}
    batch, mapping = db.execute(
        "select id,mapping from imports where raw=?", (data,)
    ).fetchone()
    ids = json.loads(mapping)
    linked = defaultdict(set)
    for ref, path in file_links(records(data)):
        linked[path].add(ids[ref])
    for name, pixels in media.items():
        pid = store(db, pixels, PurePosixPath(name).stem[:120])["id"]
        db.execute("insert into media_map values(?,?,?)", (batch, name, pid))
        db.executemany(
            "insert or ignore into tags values(?,?)", [(pid, i) for i in linked[name]]
        )
    return {**result, "photos": len(media)}


def clean(value):
    return " ".join(value.splitlines()).strip()


def export(db, version, bundle):
    seven = version == "7"
    header = Node("HEAD")
    header.add("GEDC").add("VERS", "7.0" if seven else "5.5.1")
    header.add("SOUR", "Boughmark")
    if not seven:
        header.get("GEDC").add("FORM", "LINEAGE-LINKED")
        header.add("CHAR", "UTF-8")
    header.add("SUBM", "@SUB@")
    submitter = Node("SUBM", ref="@SUB@")
    submitter.add("NAME", "Boughmark")
    others = [submitter]
    people = {
        r["id"]: Node("INDI", ref=f"@I{r['id']}@")
        for r in db.execute("select id from people")
    }
    original = {}
    paths = {}
    library = {}
    for pid, title, blob in db.execute("select id,title,original from photos"):
        fmt = Image.open(io.BytesIO(blob)).format.lower()
        paths[pid] = f"media/{pid}.{fmt}"
        library[pid] = (title, fmt)
    tags = {(a, b) for a, b in db.execute("select photo,person from tags")}
    seen = set()
    covered = set()
    for batch, raw, encoded in db.execute("select * from imports order by id"):
        mapping = json.loads(encoded)
        nodes = records(raw)
        indexed = {
            n.ref: f"@R{batch}_{i}@"
            for i, n in enumerate(nodes)
            if n.ref.startswith("@")
        }
        indexed.update({key: people[pid].ref for key, pid in mapping.items()})
        files = dict(
            db.execute("select path,photo from media_map where batch=?", (batch,))
        )
        original_people = parse(raw)[0]
        obj_files = {
            n.ref: [path_key(x.value) for x in n.walk() if x.tag == "FILE"]
            for n in nodes
            if n.tag == "OBJE"
        }
        for n in nodes:
            if n.tag == "HEAD":
                for child in n.children:
                    if child.tag.startswith("_") or child.tag in (
                        "NOTE",
                        "SCHMA",
                        "LANG",
                        "PLAC",
                        "COPR",
                    ):
                        for element in child.walk():
                            element.value = indexed.get(element.value, element.value)
                        if child not in header.children:
                            header.children.append(child)
            if n.tag in ("HEAD", "TRLR"):
                continue
            old = n.ref
            if n.tag == "INDI":
                pid = mapping[old]
                original.setdefault(pid, original_people[old])
                kept = []
                for c in n.children:
                    if c.tag == "OBJE":
                        related = obj_files.get(
                            c.value,
                            [path_key(x.value) for x in c.walk() if x.tag == "FILE"],
                        )
                        linked = {files[x] for x in related if x in files}
                        if linked and not any((k, pid) in tags for k in linked):
                            continue
                        seen.update((k, pid) for k in linked)
                    kept.append(c)
                n.children = kept
            if n.tag == "FAM":
                parents = [
                    mapping[c.value] for c in n.children if c.tag in ("HUSB", "WIFE")
                ]
                kids = [mapping[c.value] for c in n.children if c.tag == "CHIL"]
                if len(parents) == 2:
                    covered.add((*sorted(parents), "partner"))
                covered.update((a, b, "parent") for a in parents for b in kids)
            for x in n.walk():
                x.ref = indexed.get(x.ref, "")
                x.value = indexed.get(x.value, x.value)
                if x.tag == "FILE" and path_key(x.value) in files:
                    pic = files[path_key(x.value)]
                    x.value = paths[pic]
                    x.set("FORM", ("image/" if seven else "") + library[pic][1])
            if n.tag == "INDI":
                target = people[pid]
                if not target.children:
                    target.children = n.children
                else:
                    for part in n.children:
                        if part not in target.children:
                            target.children.append(part)
            else:
                others.append(n)
    for pid, name, birth, place, death, source in db.execute("select * from people"):
        n = people[pid]
        old = original.get(pid, [""] * 5)
        if name != old[0]:
            n.set("NAME", clean(name))
            current = n.get("NAME")
            current.children = [
                c
                for c in current.children
                if c.tag not in ("GIVN", "SURN", "NSFX", "NPFX", "SPFX")
            ]
        if birth != old[1]:
            n.get("BIRT").set("DATE", clean(birth))
        if place != old[2]:
            n.get("BIRT").set("PLAC", clean(place))
        if death != old[3]:
            n.get("DEAT").set("DATE", clean(death))
        if source != old[4]:
            n.get("BIRT").set("SOUR", f"@S{pid}@" if source else "")
            if source:
                citation = Node("SOUR", ref=f"@S{pid}@")
                citation.add("TITL", clean(source))
                others.append(citation)
    for index, (a, b, kind) in enumerate(db.execute("select * from links")):
        if (a, b, kind) in covered:
            continue
        fam = Node("FAM", ref=f"@F{index}@")
        others.append(fam)
        sex = people[a].first("SEX")
        role = "WIFE" if sex and sex.value == "F" else "HUSB"
        fam.add(role, people[a].ref)
        fam.add(
            "CHIL" if kind == "parent" else ("HUSB" if role == "WIFE" else "WIFE"),
            people[b].ref,
        )
        people[a].add("FAMS", fam.ref)
        people[b].add("FAMC" if kind == "parent" else "FAMS", fam.ref)
    for pid, (title, fmt) in library.items():
        if pid in {k for k, _ in seen} and not any(k == pid for k, _ in tags - seen):
            continue
        obj = Node("OBJE", ref=f"@P{pid}@")
        file = obj.add("FILE", paths[pid])
        file.add("FORM", ("image/" if seven else "") + fmt)
        file.add("TITL", clean(title))
        others.append(obj)
        for p, i in sorted(tags - seen):
            if p == pid:
                people[i].add("OBJE", obj.ref)
    roots = [header, *people.values(), *others, Node("TRLR")]
    if seven:
        # In 7.0 media links reference level-zero objects.
        for n in list(roots):
            for x in list(n.walk()):
                if x.tag == "OBJE" and not x.ref and not x.value and x.children:
                    ref = f"@M{len(roots)}@"
                    roots.insert(-1, Node("OBJE", ref=ref, children=x.children))
                    x.value = ref
                    x.children = []
    data = ("".join(line + "\r\n" for n in roots for line in n.lines())).encode()
    check(len(data) <= 8_000_000, "This export exceeds the GEDCOM file limit.")
    if not bundle:
        return data
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_STORED) as z:
        z.writestr("gedcom.ged", data)
        for pid, blob in db.execute("select id,original from photos"):
            check(
                output.tell() + len(blob) < MAX,
                "Archive exceeds the 128 MB bundle limit.",
            )
            z.writestr(paths[pid], blob)
    check(
        output.tell() <= MAX and len(paths) < 3000, "Export exceeds the bundle limits."
    )
    return output.getvalue()

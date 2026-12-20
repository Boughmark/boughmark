"""Offline Gramps Desktop bridge. Run from the desktop with Gramps closed."""

import argparse
import gzip
import json
import os
import shutil
import sqlite3
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path


def canonical(data, patches=()):
    doc = ET.fromstring(gzip.decompress(data))
    tags = {
        "title": "stitle",
        "author": "sauthor",
        "publication": "spubinfo",
        "abbreviation": "sabbrev",
        "location": "place",
        "date": "dateval",
    }
    skip = {p["key"]: {tags.get(k, k) for k in p["changes"]} for p in patches}

    def element(e, ignore=()):
        return (
            e.tag,
            tuple(sorted((k, v) for k, v in e.attrib.items() if k != "change")),
            e.text if not len(e) else None,
            tuple(element(c) for c in e if c.tag.split("}")[-1] not in ignore),
        )

    return sorted(
        (g.tag, element(n, skip.get(n.get("handle"), ())))
        for g in doc
        if not g.tag.endswith("}header")
        for n in g
    )


def check(tree):
    if (tree / "lock").exists() or not (tree / "sqlite.db").is_file():
        raise RuntimeError("Close Gramps and check the tree directory.")


def backup(tree, dest):
    check(tree)
    shutil.copytree(tree, dest)
    check(tree)
    for f in tree.iterdir():
        if f.is_file() and (dest / f.name).read_bytes() != f.read_bytes():
            raise RuntimeError("Tree changed during backup.")
    with sqlite3.connect((dest / "sqlite.db").as_uri() + "?mode=ro", uri=True) as db:
        if db.execute("pragma integrity_check").fetchall() != [("ok",)]:
            raise RuntimeError("Backup integrity failed.")


def sync(tree, work, call, apply, backups):
    for name in ("gramps_worker.py", "gramps_sync.py"):
        shutil.copy(Path(__file__).with_name(name), work / name)

    def run(target, *args):
        check(target)
        subprocess.run(
            [
                "flatpak",
                "run",
                "--unshare=network",
                "--nofilesystem=host",
                "--nofilesystem=home",
                "--filesystem=" + str(work),
                "--filesystem=" + str(target),
                "--env=GRAMPSHOME=" + str(work / "profile"),
                "--env=LANG=C.UTF-8",
                "--command=python3",
                "org.gramps_project.Gramps",
                str(work / "gramps_worker.py"),
                str(target),
                str(work),
                *args,
            ],
            cwd=work,
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        return (work / "output").read_bytes()

    clone = work / "tree"
    backup(tree, clone)
    before = run(clone)
    plan = call(before)
    print(
        "Records",
        plan["records"],
        "Pending Gramps writes",
        len(plan["patches"]),
        "Differences",
        plan["changed"],
    )
    if plan["conflicts"]:
        for kind, index, field in plan["conflicts"]:
            print("Conflict", kind, index, field)
        raise RuntimeError("Reconcile the listed fields on both sides. No writes made.")
    if not plan["changed"]:
        return
    patches = plan["patches"]
    if patches:
        (work / "before").write_bytes(before)
        (work / "changes").write_text(json.dumps(patches))
        tested = run(clone, "test")
        if canonical(before, patches) != canonical(tested, patches):
            raise RuntimeError("Unexpected change in rehearsal.")
        (work / "tested").write_bytes(tested)
        again = call(tested)
        if (
            again["patches"]
            or again["conflicts"]
            or again["version"] != plan["version"]
        ):
            raise RuntimeError("Rehearsal could not reproduce requested edits.")
    if not apply:
        print("Preview only. Run with --apply to synchronize.")
        return
    check(tree)
    call(None)
    if patches:
        backups.mkdir(parents=True, exist_ok=True, mode=0o700)
        recovery = Path(tempfile.mkdtemp(dir=backups, prefix="before-sync-")) / "tree"
        backup(tree, recovery)
        after = run(tree, "live")
        if canonical(after) != canonical(tested):
            raise RuntimeError("Unexpected result. Keep both backups.")
    else:
        backup(tree, work / "confirm")
        after = run(work / "confirm")
        if canonical(before) != canonical(after):
            raise RuntimeError("Tree changed. Retry.")
    call(after, plan["version"])
    final = call(after)
    if final["changed"]:
        raise RuntimeError("Pending changes. Recheck both sides.")
    print("Synchronized and verified.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tree", type=Path)
    parser.add_argument("host")
    parser.add_argument("--batch", type=int, default=1)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument(
        "--backups", type=Path, default=Path.home() / "Documents" / "Boughmark-recovery"
    )
    args = parser.parse_args()

    def call(data, version=None):
        cmd = "export PATH=/usr/local/bin:/opt/homebrew/bin:$PATH; cd ~/Containers/boughmark && docker compose exec -T "
        if data is None:
            cmd += "backup python backup.py now"
        else:
            cmd += "app python bridge.py " + str(args.batch)
            if version is not None:
                cmd += " " + str(version)
        reply = subprocess.run(
            ["ssh", "-o", "BatchMode=yes", "--", args.host, cmd],
            input=data or b"",
            capture_output=True,
            check=True,
        )
        if data is not None:
            return json.loads(reply.stdout)

    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix="boughmark-") as d:
        sync(args.tree.resolve(), Path(d), call, args.apply, args.backups.resolve())


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError:
        raise SystemExit(
            "Sync stopped. Check Gramps, SSH and the matching import. Retry after checking both archives."
        ) from None

"""Online SQLite snapshots. Never replace an active archive."""

import os
import sqlite3
import sys
import tempfile
import time
from contextlib import closing
from pathlib import Path

DATA = Path("/data/archive.db")
STORE = Path("/backups")
os.umask(0o077)
INTERVAL = max(3600, int(os.environ.get("SNAPSHOT_SECONDS", "86400")))


def copy(source, target):
    if target.exists() or not source.is_file():
        raise ValueError("Source missing or destination already exists")
    with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)) as src:
        with closing(sqlite3.connect(target)) as dst:
            src.backup(dst, pages=256)
            if (
                dst.execute("pragma integrity_check").fetchall() != [("ok",)]
                or dst.execute("pragma foreign_key_check").fetchone()
            ):
                raise ValueError("Integrity check failed")
            for table in (
                "people",
                "links",
                "accounts",
                "devices",
                "photos",
                "tags",
                "imports",
                "recovery",
                "media_map",
                "shared",
            ):
                dst.execute(f"select count(*) from {table}").fetchone()
            for query in [
                "select 1 from tags t left join photos p on t.photo=p.id left join people i on t.person=i.id where p.id is null or i.id is null",
                "select 1 from links l left join people p on l.a=p.id left join people q on l.b=q.id where p.id is null or q.id is null",
            ]:
                if dst.execute(query).fetchone():
                    raise ValueError("Broken archive relationships")


def snapshots():
    return sorted(STORE.glob("archive-*.sqlite"))


def restore(source, dest):
    if dest.exists():
        raise ValueError("Restore requires an empty destination")
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        target = Path(tmp) / "restored"
        copy(source, target)
        os.link(target, dest)


def snapshot():
    with tempfile.TemporaryDirectory(dir=STORE) as tmp:
        target = Path(tmp) / "stage"
        copy(DATA, target)
        restore(target, Path(tmp) / "probe")
        os.replace(target, STORE / f"archive-{time.time_ns()}.sqlite")
    for old in snapshots()[:-14]:
        old.unlink()
    print("Snapshot and isolated restore verified", flush=True)


def schedule():
    while True:
        try:
            if DATA.exists():
                previous = snapshots()
                if (
                    not previous
                    or time.time() - previous[-1].stat().st_mtime >= INTERVAL
                ):
                    snapshot()
        except (sqlite3.Error, OSError, ValueError):
            print(
                "Backup failed. Previous snapshots retained. Retrying in one minute.",
                file=sys.stderr,
                flush=True,
            )
        time.sleep(60)


if __name__ == "__main__":
    cmd = sys.argv[1]
    if cmd == "schedule":
        schedule()
    elif cmd == "now":
        snapshot()
    elif cmd == "check":
        with tempfile.TemporaryDirectory(dir=STORE) as temp:
            restore(snapshots()[-1], Path(temp) / "restored")
        print("Latest restore verified")
    elif cmd == "restore":
        source = (
            snapshots()[-1] if len(sys.argv) == 2 else STORE / Path(sys.argv[2]).name
        )
        if source not in snapshots():
            raise ValueError("Choose a known backup")
        restore(source, DATA)
        print("Restored into empty volume")
    else:
        raise ValueError("Expected schedule, now, check or restore")

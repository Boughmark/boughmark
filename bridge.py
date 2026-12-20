"""Private SSH-side synchronization endpoint, run only inside the app container."""

import io
import json
import sqlite3
import sys

import research
import revisions


def exchange(db, batch, stream, commit=None):
    raw = stream.read(32_000_001)
    if len(raw) > 32_000_000:
        raise ValueError("File too large.")
    remote = research.gramps(db, batch, io.BytesIO(raw), linked=True)
    local = research.batch_rows(db, batch)
    prior = db.execute(
        "select payload from gramps_base where batch=?", (batch,)
    ).fetchone()
    rev = revisions.version(db, batch)
    if commit is not None and commit != rev:
        raise ValueError("Concurrent edit.")
    if not prior:
        original = research.gramps(db, batch, io.BytesIO(raw))
        if [{k: v for k, v in r.items() if k != "fields"} for r in local] != original:
            raise ValueError("Initial projection mismatch.")
        changes, conflicts = [], []
    else:
        changes, conflicts = revisions.merge(json.loads(prior[0]), local, remote)
    changed = local != remote or not prior or json.loads(prior[0]) != remote
    if commit is not None:
        if changes or conflicts:
            raise ValueError("Outstanding differences.")
        if changed:
            revisions.save(
                db, batch, local, remote, "Gramps sync" if prior else "Gramps baseline"
            )
            db.execute(
                "insert or replace into gramps_base values(?,?)",
                (batch, json.dumps(remote)),
            )
    return {
        "patches": changes,
        "conflicts": conflicts,
        "version": rev,
        "changed": changed,
        "linked": bool(prior),
        "records": len(remote),
    }


if __name__ == "__main__":
    with sqlite3.connect("/data/archive.db") as db:
        db.execute("begin immediate")
        response = exchange(
            db,
            int(sys.argv[1]),
            sys.stdin.buffer,
            int(sys.argv[2]) if len(sys.argv) > 2 else None,
        )
    json.dump(response, sys.stdout)

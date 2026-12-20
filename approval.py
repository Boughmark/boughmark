"""Approve exactly one browser's initial owner enrollment from the container console."""

import os
import re
import secrets
import sys
import time
from pathlib import Path

ROOT = Path("/tmp/owner-requests")
LIFETIME = 300


def request_id():
    ROOT.mkdir(mode=0o700, exist_ok=True)
    for item in ROOT.glob("*.request"):
        if time.time() - item.stat().st_mtime > LIFETIME:
            item.unlink(missing_ok=True)
    ref = f"{secrets.randbelow(10**12):012d}"
    (ROOT / f"{ref}.request").touch(mode=0o600, exist_ok=False)
    return ref


def valid(ref):
    if not isinstance(ref, str) or not re.fullmatch(r"[0-9]{12}", ref):
        return False
    file = ROOT / f"{ref}.request"
    return file.is_file() and time.time() - file.stat().st_mtime < LIFETIME


def approved(ref):
    return valid(ref) and (ROOT / f"{ref}.request").read_text() == "approved"


if __name__ == "__main__":
    ref = (
        sys.argv[1]
        if len(sys.argv) == 2
        else input("Number shown in your own setup browser: ").strip()
    )
    if not valid(ref):
        raise SystemExit("No matching active request. Start again in your browser.")
    with os.fdopen(
        os.open(ROOT / f"{ref}.request", os.O_WRONLY | os.O_TRUNC | os.O_NOFOLLOW), "w"
    ) as f:
        f.write("approved")
    print("Approved. Return to this browser and complete enrollment.")

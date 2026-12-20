"""Run inside an isolated copy of the image with the tests directory mounted."""

import sqlite3
import unittest
from pathlib import Path

from fastapi import HTTPException

from genealogy import accept, parse, preview

raw = Path(__file__).with_name("orchard.ged").read_bytes()


class Records(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""
        create table people(id integer primary key,name,birth,place,death,source);
        create table links(a,b,kind,primary key(a,b,kind));
        create table imports(raw,mapping);
        """)

    def apply(self, data, choices):
        tree = parse(data)
        with self.db:
            return accept(self.db, tree, preview(self.db, tree), data, choices)

    def test_extensions(self):
        result = preview(self.db, parse(raw))
        self.assertIn("_POSITION", result["extras"])
        self.assertEqual(result["media"], 1)
        self.apply(raw.replace(b"5.5.1", b"7.0"), {})
        self.assertEqual(
            self.db.execute("select source from people where id=1").fetchone()[0],
            "Imaginary parish register · Folio 17",
        )

    def test_invalid(self):
        for data in [
            b"oops",
            raw[:-7],
            raw.replace(b"CHIL @I2@", b"CHIL @I3@"),
            raw.replace(b"ABT", b"\xff"),
        ]:
            with self.assertRaises(HTTPException):
                parse(data)

    def test_unresolved(self):
        self.apply(raw, {})
        with self.assertRaises(HTTPException):
            self.apply(raw, {})
        with self.assertRaises(HTTPException):
            self.apply(raw, {"0": 99, "1": 2})
        self.assertEqual(
            self.apply(raw.replace("Zoë".encode(), b"Zoe"), {"0": 1, "1": 2})["added"],
            0,
        )

    def test_self_merge_and_rollback(self):
        same = raw.replace(b"Eli", "Zoë".encode())
        with self.assertRaises(HTTPException):
            self.apply(same, {"1": -1})
        self.assertEqual(
            self.db.execute("select count(*) from people").fetchone()[0], 0
        )
        self.assertEqual(self.apply(same, {"1": 0})["added"], 2)

    def test_cycle(self):
        self.apply(raw, {})
        reverse = raw.replace(b"WIFE @I1@", b"WIFE @I2@").replace(
            b"CHIL @I2@", b"CHIL @I1@"
        )
        with self.assertRaises(HTTPException):
            self.apply(reverse, {"0": 1, "1": 2})
        self.assertEqual(self.db.execute("select count(*) from links").fetchone()[0], 1)


if __name__ == "__main__":
    unittest.main()

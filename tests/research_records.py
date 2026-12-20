"""Synthetic import projections, including a Gramps-linked media note."""

import gzip
import io
import sqlite3
import unittest
from pathlib import Path

import revisions
from research import SCHEMA, ged, gramps, read

RAW = Path(__file__).with_name("orchard.ged").read_bytes()
IDS = {"@I1@": 17, "@I2@": 30}


class Research(unittest.TestCase):
    def test_pointers(self):
        rows = ged(
            RAW.replace(b"1 SEX F", b"1 SEX F\n1 NOTE @N@").replace(
                b"0 TRLR", b"0 @N@ NOTE First\n1 CONT Second\n0 TRLR"
            ),
            IDS,
        )
        self.assertEqual(
            [r["kind"] for r in rows], ["Events", "Citations", "Sources", "Notes"]
        )
        self.assertEqual(rows[1]["links"], [0, 2])
        self.assertEqual(rows[3]["body"], "First\nSecond")
        self.assertTrue(all(r["people"] == [17] for r in rows))

    def test_gramps(self):
        import json

        db = sqlite3.connect(":memory:")
        db.executescript(revisions.SCHEMA)
        db.executescript(
            SCHEMA
            + ";create table imports(id,raw,mapping);create table media_map(batch,path,photo);insert into media_map values(1,'media/portrait.png',9);"
        )
        data = (
            RAW.replace(b"@I1@ INDI", b"@I1@ INDI\n1 _UID a")
            .replace(b"@I2@ INDI", b"@I2@ INDI\n1 _UID b")
            .replace(b"@F1@ FAM", b"@F1@ FAM\n1 _UID c")
        )
        db.execute("insert into imports values(1,?,?)", (data, json.dumps(IDS)))
        doc = b"""<database><people>
        <person handle="p"><attribute type="_UID" value="b"/></person>
        <person handle="q"><attribute type="_UID" value="a"/><citationref hlink="c"/></person>
        </people><families><family handle="f"><attribute type="_UID" value="c"/><eventref hlink="e"/></family></families>
        <events><event handle="e"><type>Marriage</type><place hlink="l"/></event></events>
        <places><placeobj handle="l"><ptitle>Bay</ptitle></placeobj></places>
        <citations><citation handle="c"><sourceref hlink="s"/><page>17</page></citation></citations>
        <sources><source handle="s"><stitle>Register</stitle></source></sources>
        <objects><object handle="o"><file src="/tmp/media/portrait.png"/><noteref hlink="n"/></object></objects>
        <notes><note handle="n" type="Media Note"><text>Portrait</text></note></notes></database>"""
        rows = gramps(db, 1, io.BytesIO(gzip.compress(doc)))
        self.assertEqual(rows[0]["people"], [17])
        self.assertEqual(rows[0]["place"], "Bay")
        self.assertEqual(rows[2]["links"], [1])
        self.assertEqual(rows[3]["photos"], [9])
        db.execute("insert into research values(1,?)", (json.dumps(rows),))
        db.execute("insert into imports values(2,?,?)", (RAW, json.dumps(IDS)))
        self.assertEqual(read(db)[5]["links"], [4, 6])
        with self.assertRaises((KeyError, ValueError)):
            gramps(
                db,
                1,
                io.BytesIO(gzip.compress(doc.replace(b'value="b"', b'value="d"'))),
            )


if __name__ == "__main__":
    unittest.main()

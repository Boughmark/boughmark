import sqlite3
import unittest
from fastapi import HTTPException
from connections import SCHEMA, suggestions, validate


class Comparison(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript(
            SCHEMA
            + """
        create table people(id,name,birth);
        create table links(a,b,kind);
        insert into people values (1,'Zoë Orchard','1902'),(2,'Zoe Orchard','1902'),(3,'Zoe Orchard','2002'),(4,'Eli Orchard','1932'),(5,'Robin Grove','1904');
        insert into links values (1,4,'parent'),(5,4,'parent');
        """
        )

    def test_duplicates_and_coparents(self):
        rows = suggestions(self.db, 0)
        self.assertEqual({(r["local"], r["other"]) for r in rows}, {(1, 2), (1, 5)})
        self.assertTrue(next(r for r in rows if r["other"] == 5)["connection"])
        self.db.execute("insert into links values(5,1,'partner')")
        self.assertEqual(len(suggestions(self.db, 0)), 1)

    def test_minimal_snapshot(self):
        tree = dict(
            people=[["Zoe Orchard", "1902"], ["Robin Grove", "1904"]],
            links=[[0, 1, "partner"]],
        )
        rows = suggestions(self.db, 1, validate(tree))
        self.assertEqual(len(rows), 3)
        self.assertIn("Partner · Robin Grove", rows[0]["branch"])
        for bad in [
            dict(tree, notes="Private"),
            dict(tree, links=[[0, 9, "parent"]]),
            dict(tree, people=[["Example", "abc"]]),
        ]:
            with self.assertRaises(HTTPException):
                validate(bad)

import copy
import json
import sqlite3
import unittest

import research
import revisions


class Synchronization(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.executescript(
            revisions.SCHEMA
            + research.SCHEMA
            + ";create table imports(id, raw, mapping);insert into imports values(1,null,null);"
        )
        self.base = [
            {
                "key": "a",
                "kind": "Sources",
                "fields": {"title": "Book", "author": "First"},
                "links": [],
                "extra": [],
            }
        ]
        self.db.execute("insert into research values(1,?)", (json.dumps(self.base),))

    def test_merge_and_history(self):
        edit = {"index": 0, "version": 0, "batch": 1, "changes": {"title": "Updated"}}
        revisions.edit(self.db, edit)
        with self.assertRaises(RuntimeError):
            revisions.edit(self.db, edit)
        self.assertEqual(revisions.history(self.db, 1, 0)[0]["fields"]["title"], "Book")
        local = research.batch_rows(self.db, 1)
        remote = copy.deepcopy(self.base)
        remote[0]["fields"]["author"] = "Second"
        changes, conflicts = revisions.merge(self.base, local, remote)
        self.assertEqual(changes[0]["changes"], edit["changes"])
        self.assertFalse(conflicts)
        remote[0]["fields"]["title"] = "Different"
        self.assertTrue(revisions.merge(self.base, local, remote)[1])
        remote[0]["fields"]["title"] = "Updated"
        self.assertEqual(revisions.merge(self.base, local, remote), ([], []))
        with self.assertRaises(ValueError):
            revisions.merge(self.base, local, [])

    def test_protect_styles_fields_dates(self):
        row = {
            "key": "n",
            "styled": True,
            "fields": {"text": "Styled", "date": "", "confidence": "2"},
        }
        revisions.validate(row, {"text": "Styled\nMore", "date": "2000-02-29"})
        for changes in [
            {"text": "Removed"},
            {"date": "1900-02-29"},
            {"confidence": "9"},
            {"key": "x"},
            {"links": []},
        ]:
            with self.assertRaises(ValueError):
                revisions.validate(row, changes)

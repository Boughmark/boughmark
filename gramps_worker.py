"""Executed by Gramps' Flatpak Python, never by the web service."""

import io
import json
import os
import sys
from pathlib import Path

from gramps.cli.grampscli import CLIDbLoader
from gramps.gen.const import PLUGINS_DIR
from gramps.gen.db import DbTxn
from gramps.gen.dbstate import DbState
from gramps.gen.lib import Date
from gramps.gen.plug import BasePluginManager

from gramps_sync import canonical


def dump(db):
    from gramps.plugins.export.exportxml import GrampsXmlWriter

    output = io.BytesIO()
    GrampsXmlWriter(db, user=type("Quiet", (), {"callback": None})).write_handle(output)
    return output.getvalue()


def apply(db, txn, patch):
    kind = {
        "Events": "event",
        "Notes": "note",
        "Citations": "citation",
        "Sources": "source",
    }[patch["kind"]]
    record = getattr(db, "get_" + kind + "_from_handle")(patch["key"].removeprefix("_"))
    for name, value in patch["changes"].items():
        if name == "text":
            text = record.get_styledtext()
            if text.get_tags() and not value.startswith(record.get()):
                raise ValueError("Protected formatting")
            text.set_string(value)
            record.set_styledtext(text)
        elif name == "type":
            record.get_type().set_from_xml_str(value)
        elif name == "location":
            record.set_place_handle(value.removeprefix("_") or None)
        elif name == "date":
            date = Date()
            if value:
                date.set_yr_mon_day(*([int(i) for i in value.split("-")] + [0, 0])[:3])
            record.set_date_object(date)
        elif name == "confidence":
            record.set_confidence_level(int(value))
        elif name == "publication":
            record.set_publication_info(value)
        elif name in ("description", "title", "author", "abbreviation", "page"):
            getattr(record, "set_" + name)(value)
        else:
            raise ValueError("Unsupported change")
    getattr(db, "commit_" + kind)(record, txn)


if __name__ == "__main__":
    BasePluginManager.get_instance().reg_plugins(PLUGINS_DIR)
    state = DbState()
    tree, work = map(Path, sys.argv[1:3])
    if (tree / "lock").exists():
        raise RuntimeError("Busy")
    CLIDbLoader(state).read_file(os.fspath(tree), None, None)
    db = state.db
    try:
        if len(sys.argv) > 3:
            if canonical(dump(db)) != canonical((work / "before").read_bytes()):
                raise RuntimeError("Concurrent change")
            with DbTxn("Boughmark research sync", db) as txn:
                for patch in json.loads((work / "changes").read_text()):
                    apply(db, txn, patch)
                if sys.argv[3] == "live" and canonical(dump(db)) != canonical(
                    (work / "tested").read_bytes()
                ):
                    raise RuntimeError("Different write result")
        (work / "output").write_bytes(dump(db))
    finally:
        db.close()

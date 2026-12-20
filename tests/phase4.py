"""Isolated two-archive test. No real family records or saved authentication data."""

import base64
import io
import json
import os
import secrets
import subprocess
import time
import zipfile
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import pyotp
import zxingcpp
from PIL import Image
from playwright.sync_api import sync_playwright

os.chdir(Path(__file__).resolve().parents[1])
port = int(os.environ.get("TEST_PORT", 18743))
prefix = "bmcheck" + secrets.token_hex(4)
projects = [prefix + str(i) for i in range(3)]


def docker(*args):
    subprocess.run(["docker", *args], check=True, stdout=subprocess.DEVNULL)


def compose(i, *args):
    docker("compose", "-p", projects[i], *args)


def archive(files):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        for name, content in files.items():
            z.writestr(name, content)
    return out.getvalue()


def setup_client(browser, i):
    url = "http://localhost:" + str(port + i)
    c = browser.new_context()
    for _ in range(45):
        try:
            if c.request.get(url + "/api/status").ok:
                break
        except Exception:
            pass
        time.sleep(1)

    def call(path, body=None, status=200, extra=None):
        headers = {"Origin": url, **(extra or {})}
        r = c.request.fetch(
            url + "/api/" + path,
            method="GET" if body is None else "POST",
            data=body,
            headers=headers,
        )
        assert r.status == status, (path, r.status, status)
        return (
            r.body()
            if r.headers.get("content-type", "").startswith(
                ("image", "application/octet-stream")
            )
            else r.json()
        )

    return c, call


def enroll(api, kind="setup", ticket=""):
    opts = api("security/" + ("begin" if kind == "setup" else kind), {"ticket": ticket})
    image = Image.open(io.BytesIO(base64.b64decode(opts["qr"])))
    code = zxingcpp.read_barcode(image).text
    factor = pyotp.TOTP(parse_qs(urlparse(code).query)["secret"][0])
    password = secrets.token_urlsafe(24)
    if time.time() % 30 > 27:
        time.sleep(3)
    api(
        "security/" + ("setup" if kind == "setup" else kind + "-finish"),
        {"password": password, "code": factor.now()},
    )
    return factor, password


def trial(browser):
    context, a = setup_client(browser, 0)
    assert a("status")["setup"]
    factor, pw = enroll(a)
    _, guest = setup_client(browser, 0)
    token = a("connections/invite", {"label": "Example"})["token"]
    submission = {"token": token, "tree": {"people": [["Example", ""]], "links": []}}
    guest("connections/submit", submission, 400)
    submission["consent"] = True
    guest("connections/submit", submission)
    guest("connections/submit", submission, 410)
    guest("connections/list", {}, 401)
    a("connections/remove", {"family": 1})
    submission["token"] = a("connections/invite", {"label": "Example"})["token"]
    a("connections/remove", {"family": 2})
    guest("connections/submit", submission, 410)
    ged = (
        Path("tests/orchard.ged")
        .read_bytes()
        .replace(b"1 WIFE", b"1 MARR\n2 DATE 12 MAY 1925\n2 PLAC Bay\n1 WIFE")
    )
    image = Path("static/album.png").read_bytes()
    bundle = archive({"gedcom.ged": ged, "media/portrait.png": image})
    a("import/preview", archive({"gedcom.ged": ged, "../bad.png": image}), 422)
    plan = a("import/preview", bundle)
    assert plan["found"] == 1 and not plan["missing"]
    assert a("import/apply", bundle)["photos"] == 1
    assert a("import/apply", bundle)["replay"]
    assert a("archive")["tags"] == [dict(photo=1, person=1)]
    a(
        "person",
        dict(
            id=1,
            name="Zoë Orchard",
            birth="ABT 1902",
            place="New Bay",
            source="Imaginary parish register · Folio 17",
        ),
    )
    outputs = {}
    for version in ["7", "5.5.1"]:
        data = a("export?version=" + version)
        outputs[version] = data
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            text = z.read("gedcom.ged")
            assert z.read("media/1.png") == image
            for field in [
                b"New Bay",
                b"Folio 17",
                b"12 MAY 1925",
                b"_POSITION 10 20 30 40",
                b"1 CHIL",
            ]:
                assert field in text, field
            if os.environ.get("SYNTHETIC_OUT"):
                Path(os.environ["SYNTHETIC_OUT"], version + ".ged").write_bytes(text)
    _, b = setup_client(browser, 1)
    enroll(b)
    assert b("import/apply", outputs["7"])["added"] == 2
    assert b("archive")["tags"] == [dict(photo=1, person=1)]
    assert b("photo/1?download=true") == image
    assert (
        b(
            "import/apply",
            outputs["5.5.1"],
            extra={"X-Decisions": json.dumps({"0": 1, "1": 2})},
        )["added"]
        == 0
    )
    assert len(b("archive")["people"]) == 2
    print(
        "PASS GEDCOM 5.5.1 and 7, media bundle, citations, edit, event, extension, replay, unsafe path rejection",
        flush=True,
    )
    page = context.new_page()
    page.set_default_timeout(7000)
    page.goto(f"http://localhost:{port}/")
    page.get_by_role("button", name="Account settings", exact=True).click()
    page.get_by_role("button", name="Security", exact=True).click()
    page.get_by_text("Family access", exact=True).click()
    page.locator("#invite [name=name]").fill("Robin")
    page.locator("#invite button").click()
    ticket = page.locator(".codes code").inner_text()
    page.keyboard.press("Escape")
    page.get_by_role("button", name="Import", exact=True).click()
    with page.expect_download() as downloaded:
        page.get_by_text("GEDCOM 7 + photos", exact=True).click()
    assert downloaded.value.suggested_filename.endswith(".gdz")
    page.close()
    vc, v = setup_client(browser, 0)
    enroll(v, "join", ticket)
    v("security/join", {"ticket": ticket}, 400)
    assert not v("archive")["people"]
    for path in ["photo/1", "original/1", "export", "research"]:
        v(path, status=403)
    v("research", {}, 403)
    v("research/1/0/history", status=403)
    v("person", {"name": "Private"}, 403)
    v("family/list", {}, 403)
    v("connections/list", {}, 403)
    v("security/remove-key", {"ref": 1}, 404)
    v("security/rename-key", {"ref": 1, "label": "Test"}, 404)
    v("connections/invite", {"label": "Guest"}, 403)
    a("family/share", dict(kind="people", item=1, on=True))
    a("family/share", dict(kind="photos", item=1, on=True))
    for invalid in [(-1, 100), (5, 100), (True, 90), (2, 14), (2, 181), (1, False)]:
        v("tree-view", {"depth": invalid[0], "zoom": invalid[1]}, 400)
    v("tree-view", {"depth": 0, "zoom": 90})
    assert v("status")["treeView"] == {"depth": 0, "zoom": 90}
    v("tree-view", {"depth": 1, "zoom": 120})
    assert v("status")["treeView"] == {"depth": 1, "zoom": 120}
    assert a("status")["treeView"] == {"depth": 3, "zoom": None}
    v("home-person", {"person": 2}, 404)
    v("home-person", {"person": True}, 404)
    v("home-person", {"person": 1})
    assert v("status")["homePerson"] == 1
    assert a("status")["homePerson"] is None
    a("family/share", dict(kind="people", item=1, on=False))
    assert v("status")["homePerson"] is None
    v("home-person", {"person": 1}, 404)
    a("family/share", dict(kind="people", item=1, on=True))
    visible = v("archive")
    assert (
        len(visible["people"]) == 1
        and not visible["links"]
        and not visible["people"][0]["source"]
    )
    assert v("photo/1")
    v("photo/1?download=true", status=403)
    _, new = setup_client(browser, 0)
    page = vc.new_page()
    page.set_default_timeout(7000)
    page.on("dialog", lambda d: d.accept())
    page.goto(f"http://localhost:{port}/")
    page.get_by_role("button", name="Account settings", exact=True).click()
    page.get_by_role("button", name="Security", exact=True).click()
    assert not page.get_by_role("button", name="Family access", exact=True).count()
    page.get_by_text("Generate recovery codes", exact=True).click()
    page.locator(".codes code").first.wait_for()
    recovery = page.locator(".codes code").all_text_contents()
    assert len(recovery) == 6
    page.close()
    enroll(new, "recover", recovery[0])
    v("archive", status=401)
    for code in recovery[:2]:
        v("security/recover", {"ticket": code}, 400)
    assert new("status")["role"] == "viewer"
    a("family/revoke", {"name": "Robin"})
    new("archive", status=401)
    _, editor = setup_client(browser, 0)
    enroll(editor, "join", a("family/invite", dict(name="Alex", role="editor"))["code"])
    editor("person", {"name": "Anna Orchard", "relative": 1, "role": "child"})
    editor("export", status=403)
    editor("research", status=403)
    editor("research", {}, 403)
    editor("research/1/0/history", status=403)
    editor("family/invite", {"name": "extra", "role": "editor"}, 403)
    print(
        "PASS restricted viewer, editor, invite replay, session revocation and one-use account recovery",
        flush=True,
    )
    compose(0, "exec", "-T", "backup", "python", "backup.py", "now")
    compose(0, "exec", "-T", "backup", "python", "backup.py", "check")
    volume = projects[2] + "_archive"
    docker(
        "volume",
        "create",
        "--label",
        "com.docker.compose.project=" + projects[2],
        "--label",
        "com.docker.compose.volume=archive",
        volume,
    )
    docker(
        "run",
        "--rm",
        "--network",
        "none",
        "-v",
        volume + ":/data",
        "-v",
        projects[0] + "_backups:/backups:ro",
        projects[0] + "-app",
        "python",
        "backup.py",
        "restore",
    )
    os.environ["BOUGH_PORT"] = str(port + 2)
    compose(2, "up", "--build", "-d", "app")
    _, restored = setup_client(browser, 2)
    time.sleep(31 - time.time() % 30)
    restored("security/login", dict(name="Owner", password=pw, code=factor.now()))
    assert restored("archive") == a("archive")
    assert restored("photo/1?download=true") == image
    assert restored("original/1") == ged
    assert restored("family/list", {}) == a("family/list", {})
    restored("person", {"name": "Restored only"})
    assert len(restored("archive")["people"]) == 4 and len(a("archive")["people"]) == 3
    print(
        "PASS clean volume recovery, fresh sign-in, permissions, original files and isolated write",
        flush=True,
    )


if __name__ == "__main__":
    try:
        for i in (0, 1):
            os.environ["BOUGH_PORT"] = str(port + i)
            compose(i, "up", "-d", "--build")
        with sync_playwright() as pw:
            trial(
                pw.chromium.launch(
                    executable_path=os.getenv("CHROMIUM", "/usr/bin/chromium")
                )
            )
    finally:
        for i in (2, 1, 0):
            compose(i, "down", "-v", "--rmi", "local")

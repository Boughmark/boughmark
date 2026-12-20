"""Destructive only to a newly created, isolated Compose test project."""

import base64
import io
import os
import secrets
import subprocess
import time
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import pyotp
import zxingcpp
from PIL import Image
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
os.chdir(root)
url = "http://localhost:" + os.environ.get("BOUGH_PORT", "8741")
project = "bmtrial" + secrets.token_hex(5)


def compose(*args):
    subprocess.run(
        ["docker", "compose", "-p", project, *args],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


def test(browser):
    context = browser.new_context(viewport={"width": 1400, "height": 940})
    p = context.new_page()
    cdp = context.new_cdp_session(p)
    cdp.send("WebAuthn.enable")
    cdp.send(
        "WebAuthn.addVirtualAuthenticator",
        {
            "options": dict(
                protocol="ctap2",
                transport="internal",
                hasResidentKey=True,
                hasUserVerification=True,
                isUserVerified=True,
                automaticPresenceSimulation=True,
            )
        },
    )
    errors = []
    p.on("pageerror", lambda error: errors.append(error.name))
    p.set_default_timeout(5000)

    def click(text):
        p.get_by_role("button", name=text, exact=True).first.click()

    def see(text):
        p.get_by_text(text, exact=False).first.wait_for()

    def load():
        for _ in range(40):
            try:
                if context.request.get(url + "/api/status").ok:
                    break
            except Exception:
                pass
            time.sleep(0.5)
        p.goto(url)

    load()
    assert context.request.get(url + "/api/archive").status == 401
    assert context.request.get(url + "/api/status").json()["setup"]
    assert (
        context.request.post(
            url + "/api/security/begin",
            headers={"Origin": "https://example.invalid"},
            data={},
        ).status
        == 403
    )
    click("Create my archive →")
    if os.getenv("REQUIRE_OWNER_APPROVAL") == "1":
        click("Continue after approval")
        see("Approve this browser on the server first")
        ref = p.locator(".welcome h2").last.inner_text()
        assert ref.isdigit() and len(ref) == 12
        compose("exec", "-T", "app", "python", "approval.py", ref)
        other = browser.new_context()
        assert (
            other.request.post(
                url + "/api/security/begin", headers={"Origin": url}, data={}
            ).status
            == 403
        )
        other.close()
        click("Continue after approval")
        print("PASS server approval bound to the requesting browser", flush=True)
    qr = p.locator(".qr").get_attribute("src")
    result = zxingcpp.read_barcode(
        Image.open(io.BytesIO(base64.b64decode(qr.split(",")[1])))
    )
    totp = pyotp.TOTP(parse_qs(urlparse(result.text).query)["secret"][0])
    password = secrets.token_urlsafe(24)

    def submit(code, setup=False):
        p.locator("[name=password]").fill(password)
        p.locator("[name=code]").fill(code)
        click("Finish setup →" if setup else "Sign in →")

    if time.time() % 30 > 27:
        time.sleep(3)
    submit(totp.now(), True)
    click("Add passkey")
    see("1 registered passkey")
    click("Sign out")
    click("Sign in with a passkey")
    p.get_by_role("heading", name="Our family", exact=True).wait_for()
    print("PASS registration and passkey login", flush=True)
    click("Import")
    p.locator("#ged").set_input_files("tests/orchard.ged")
    see("2 people · 1 relationships")
    click("Save to archive")
    see("Zoë Orchard")
    p.locator("#list .person", has_text="Zoë Orchard").click()
    p.locator(".focus .person").click()
    see("Show in tree")
    p.locator(".timeline .entry").first.click()
    see("Related records")
    p.keyboard.press("Escape")
    click("Research")
    p.locator("#query").fill("example bay")
    assert p.locator("#results .entry").count() == 1
    p.locator("#results .entry").click()
    p.locator("dialog .entry").first.click()
    see("Folio 17")
    p.locator("dialog .entry", has_text="Imaginary parish").click()
    see("Imaginary parish register")
    click("Edit record")
    p.locator("#revision [name=title]").fill("Parish register revised")
    click("Save changes")
    see("Parish register revised")
    click("History")
    p.locator(".previous summary").click()
    see("Imaginary parish register")
    print("PASS research edits and retained prior versions", flush=True)
    p.keyboard.press("Escape")
    click("Import")
    p.locator("#ged").set_input_files("tests/orchard.ged")
    see("Already imported")
    variant = (
        Path("tests/orchard.ged").read_bytes().replace(b"Example Bay", b"Other Bay")
    )
    p.locator("#ged").set_input_files(
        {"name": "other.ged", "mimeType": "text/plain", "buffer": variant}
    )
    see("2 possible duplicates")
    for s in p.locator("select").all():
        s.select_option(index=2)
    click("Save to archive")
    see("0 people added")
    assert len(context.request.get(url + "/api/archive").json()["people"]) == 2
    print("PASS GEDCOM, replay, review, family tree", flush=True)
    click("Photos")
    p.locator("#image").set_input_files("static/album.png")
    p.locator("select").select_option(label="Zoë Orchard · ABT 1902 #1")
    click("Tag person")
    see("Untag")
    click("Zoom in")
    assert p.locator(".lens img").evaluate(
        "img=>img.width>img.parentElement.clientWidth"
    )
    click("Fit")
    assert (
        context.request.get(url + "/api/photo/1?download=true").body()
        == Path("static/album.png").read_bytes()
    )
    p.locator("dialog .person").click()
    p.locator("summary").click()
    see("Folio 17")
    p.keyboard.press("Escape")
    click("Home")
    for w in [1400, 390, 320]:
        p.set_viewport_size({"width": w, "height": 920})
        for tab in ["Home", "Family tree", "Photos", "Research", "Import"]:
            p.locator("nav").get_by_text(tab, exact=True).click()
            assert p.evaluate("document.documentElement.scrollWidth<=innerWidth"), (
                w,
                tab,
            )
    assert not errors, errors
    print("PASS original photo, tagging, citation, responsive views", flush=True)
    click("Security")
    click("Sign out")
    see("Welcome back")
    assert context.request.get(url + "/api/photo/1").status == 401
    assert context.request.get(url + "/api/original/1").status == 401
    compose("restart")
    load()
    submit("000000" if totp.now() != "000000" else "111111")
    see("Invalid or already used")
    time.sleep(31 - time.time() % 30)
    submit(totp.now())
    p.get_by_role("heading", name="Our family", exact=True).wait_for()
    data = p.evaluate("async()=> (await fetch('/api/archive')).json()")
    assert "people" in data, list(data)
    assert (
        len(data["people"]) == 2 and len(data["links"]) == 1 and len(data["tags"]) == 1
    )
    assert (
        p.evaluate("async()=> (await fetch('/api/original/1')).text()")
        == Path("tests/orchard.ged").read_text()
    )
    click("Family tree")
    p.locator(".focus .person").click()
    click("Add relative")
    p.locator("[name=role]").select_option("child")
    p.locator("[name=name]").fill("Ana Orchard")
    click("Save person")
    p.locator(".focus .person", has_text="Ana Orchard").click()
    click("Edit person")
    p.locator("[name=place]").fill("Example Bay")
    click("Save person")
    p.locator(".focus .person", has_text="Ana Orchard").click()
    see("Born · Example Bay")
    print("PASS add relative and edit person", flush=True)
    print(
        "PASS rejected OTP, valid OTP, restart persistence and access checks",
        flush=True,
    )


if __name__ == "__main__":
    try:
        compose("up", "--build", "-d")
        with sync_playwright() as pw:
            test(
                pw.chromium.launch(
                    executable_path=os.getenv("CHROMIUM", "/usr/bin/chromium")
                )
            )
    finally:
        compose("down", "-v", "--rmi", "local")

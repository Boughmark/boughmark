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
    click("Create my family tree →")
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
    p.locator("#manual summary").click()
    p.wait_for_function("document.querySelector('#manual code').textContent.length > 0")
    assert p.locator("#manual code").text_content() == totp.secret
    assert (
        p.evaluate("getComputedStyle(document.documentElement).colorScheme") == "dark"
    )
    password = secrets.token_urlsafe(24)

    def submit(code, setup=False):
        p.locator("[name=password]").fill(password)
        p.locator("[name=code]").fill(code)
        click("Finish setup →" if setup else "Sign in →")

    if time.time() % 30 > 27:
        time.sleep(3)
    submit(totp.now(), True)
    click("Generate recovery codes")
    click("I saved my codes")
    assert p.locator("dialog .codes").count() == 0
    see("6 unused codes available")
    click("Review recovery codes")
    see("shown only when generated")
    click("Back to Security")
    click("Close")
    p.reload()
    see("Setup 3/4")
    click("Account settings")
    click("Light")
    assert p.evaluate("document.documentElement.dataset.theme") == "light"
    click("Dark")
    p.keyboard.press("Escape")
    assert not p.locator("#settings").is_visible()
    assert not p.locator("dialog").is_visible()
    click("Account settings")
    click("Security")
    stale = browser.new_page()
    stale.set_default_timeout(5000)
    stale.goto(url)
    stale.locator("#credentials").wait_for()
    assert not stale.locator(".passkey").count()
    click("Add passkey")
    see("Passkey added successfully")
    see("1 registered passkey")
    stale.bring_to_front()
    stale.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    stale.locator("#login .passkey").wait_for()
    stale.close()
    p.bring_to_front()
    assert p.locator(".steps").count() == 0
    click("Rename")
    p.locator("#keyLabel input").fill("Test laptop")
    click("Save name")
    see("Test laptop")
    click("Review recovery codes")
    p.once("dialog", lambda d: d.dismiss())
    click("Replace recovery codes")
    click("Back to Security")
    see("6 unused codes available")
    click("Sign out")
    p.locator("#login .passkey").wait_for()
    assert p.locator("[name=password]").is_visible()
    p.evaluate(
        """() => {navigator.credentials.get=async()=>{throw new DOMException('Cancelled','NotAllowedError')}}"""
    )
    click("Sign in with a passkey")
    see("Passkey request cancelled")
    p.evaluate("delete navigator.credentials.get")
    print("PASS stale tab refresh and passkey cancellation fallback", flush=True)
    assert p.locator("[name=password]").is_visible()
    click("Sign in with a passkey")
    p.get_by_role("heading", name="Family tree", exact=True).wait_for()
    assert not p.locator("dialog").is_visible()
    click("Account settings")
    click("Security")
    see("Last used")
    see("Test laptop")
    p.once("dialog", lambda d: d.accept())
    click("Remove")
    see("Passkey removed.")
    see("0 registered passkeys")
    click("Close")
    assert context.request.get(url + "/api/status").json()["remaining"] == 6
    print(
        "PASS registration, rename, recovery review, passkey login and removal",
        flush=True,
    )
    click("Import")
    p.locator("#ged").set_input_files("tests/orchard.ged")
    see("2 people · 1 relationships")
    click("Save to archive")
    see("Zoë Orchard")
    click("Connections")
    click("Invite another family")
    p.locator("#comparisonInvite input").fill("Orchard cousins")
    click("Create private link")
    private_url = p.locator("#inviteURL").input_value()
    guest = browser.new_context()
    g = guest.new_page()
    g.goto(private_url)
    g.locator("#compareFile").set_input_files("tests/orchard.ged")
    g.get_by_text("Review 2 people", exact=False).wait_for()
    assert "#" not in g.url and g.locator("#sendTree").is_disabled()
    assert guest.request.get(url + "/api/archive").status == 401
    g.locator("#consent").check()
    g.locator("#sendTree").click()
    g.get_by_text("Comparison shared").wait_for()
    guest.close()
    p.keyboard.press("Escape")
    click("Connections")
    click("Orchard cousins · Received")
    see("2 suggestions")
    see("Shared child Eli Orchard")
    click("Confirm connection")
    see("1 suggestion")
    click("Undo")
    see("2 suggestions")
    p.once("dialog", lambda d: d.accept())
    click("Remove comparison")
    see("No matches to review.")
    print("PASS private guest comparison, owner review and deletion", flush=True)
    click("Family tree")
    assert not p.locator("#list").is_visible()
    p.locator("#find").fill("Zoe")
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
    p.locator(".lens img").evaluate("img => img.decode()")
    click("Zoom in")
    p.wait_for_function("""() => {const img=document.querySelector(".lens img");
        return img.width>img.parentElement.clientWidth}""")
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
    click("Overview")
    for w in [1400, 390, 320]:
        p.set_viewport_size({"width": w, "height": 920})
        for tab in ["Overview", "Family tree", "Photos", "Research", "Import"]:
            p.locator("nav").get_by_text(tab, exact=True).click()
            assert p.evaluate("document.documentElement.scrollWidth<=innerWidth"), (
                w,
                tab,
            )
    assert not errors, errors
    print("PASS original photo, tagging, citation, responsive views", flush=True)
    click("Family tree")
    p.locator("#find").fill("Eli")
    p.locator("#list .person", has_text="Eli Orchard").click()
    p.locator(".focus .person").click()
    click("Set as home person")
    assert p.evaluate("document.documentElement.scrollWidth <= innerWidth")
    p.locator('[data-do="goHome"]').wait_for()
    p.locator(".node:not(.focus) .person").first.click()
    p.locator(".focus", has_text="Zoë Orchard").wait_for()
    p.locator("#depth").select_option("4")
    click("+")
    click("+")
    preferred = p.locator("#scale").inner_text()
    click("Fit tree")
    click("Home")
    assert p.locator("#scale").inner_text() == preferred
    p.locator(".focus", has_text="Eli Orchard").wait_for()
    click("Account settings")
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
    p.get_by_role("heading", name="Family tree", exact=True).wait_for()
    p.locator(".focus", has_text="Eli Orchard").wait_for()
    assert p.locator("#depth").input_value() == "4"
    assert p.locator("#scale").inner_text() == preferred
    print("PASS sign-in restores zoom and generation range", flush=True)
    assert p.evaluate("""() => {
      const pan=document.querySelector('.pan'), box=pan.getBoundingClientRect();
      const f=document.querySelector('.focus').getBoundingClientRect();
      return Math.abs(f.left+f.width/2-box.left-pan.clientWidth/2)<2 &&
        Math.abs(f.top+f.height/2-box.top-pan.clientHeight/2)<2;
    }""")
    p.locator(".focus .person").click()
    click("Clear home person")
    p.locator('[data-do="goHome"]').wait_for(state="detached")
    print("PASS centered home person after new sign-in and restart", flush=True)
    see("Setup 3/4")
    click("Account settings")
    click("Light")
    assert p.evaluate("document.documentElement.dataset.theme") == "light"
    click("Dark")
    p.keyboard.press("Escape")
    assert not p.locator("#settings").is_visible()
    assert not p.locator("dialog").is_visible()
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
    # Render a large synthetic sibling set in memory without touching the archive.
    p.evaluate("""() => {
      db.people=Array.from({length:12},(_,i)=>({id:i+1,name:'Person '+(i+1)}));
      db.links=[{a:1,b:2,kind:'partner'}];
      for(let b=3;b<=12;b++) for(const a of [1,2])db.links.push({a,b,kind:'parent'});
      render('tree',1);
    }""")
    p.set_viewport_size({"width": 1920, "height": 955})
    assert p.locator(".pan").bounding_box()["width"] >= 1900
    assert p.locator(".pan").bounding_box()["height"] >= 800
    assert not p.locator("#list").is_visible()
    p.keyboard.press("/")
    p.locator("#list .person").first.wait_for()
    p.keyboard.press("Escape")
    assert not p.locator("#list").is_visible()
    p.locator("#depth").select_option("2")
    for zoom_button in ["−", "+", "Center"]:
        click(zoom_button)
        assert p.locator(".chart .union").count() == 1
        branch = p.locator(".chart .branch")
        assert branch.count() == 1 and branch.locator("line").count() == 12
        assert branch.locator("path").count() == 2
        assert branch.evaluate("""g => {
          const lines = [...g.querySelectorAll('line')];
          return [...g.querySelectorAll('path')].every(arc => {
            const length = arc.getTotalLength(), r = arc.getBBox().width;
            const touches = p => lines.some(l => [1,2].some(i =>
              Math.hypot(l['x'+i].baseVal.value-p.x,l['y'+i].baseVal.value-p.y)<0.05));
            return r > 0 && r <= 16.01 && Math.abs(length - Math.PI*r/2)<0.05 &&
              touches(arc.getPointAtLength(0)) && touches(arc.getPointAtLength(length));
          });
        }""")
        assert p.evaluate("""()=>{const nodes=[...document.querySelectorAll('.node')];
          const rail=document.querySelector('.branch').getBoundingClientRect();
          return Math.abs(rail.left-nodes[2].getBoundingClientRect().left-nodes[2].getBoundingClientRect().width/2)<2 &&
          Math.abs(rail.right-nodes.at(-1).getBoundingClientRect().right+nodes.at(-1).getBoundingClientRect().width/2)<2}""")
    click("Fit tree")
    assert p.evaluate("document.querySelector('.pan').scrollWidth<=innerWidth+1")
    p.evaluate("""() => {
      db.people.push({id:13,name:"Partner Example"},{id:14,name:"Child Example"});
      db.links.push({a:3,b:13,kind:"partner"},{a:3,b:14,kind:"parent"},{a:13,b:14,kind:"parent"});
      render("tree",4);
    }""")
    assert p.locator(".node").count() == 14
    assert p.locator(".branch").count() == 2
    assert p.locator(".union").count() == 2
    print(
        "PASS extended households, compact search, full-width tree and fit", flush=True
    )
    # The focused sibling's child is centered under a couple. There must be
    # a single continuous vertical stroke, even when the chart is zoomed.
    for control in ["Center", "−", "−", "Fit tree", "+"]:
        click(control)
        assert p.evaluate("""() => {
          const lines = [...document.querySelectorAll(".chart svg line")];
          const child=document.querySelector('.node[data-id="14"]').getBoundingClientRect();
          const parent=document.querySelector('.node[data-id="3"]').getBoundingClientRect();
          const segments=[...document.querySelectorAll(".chart .branch")].at(-1).querySelectorAll('line');
          const line=segments[0].getBoundingClientRect();
          return segments[0].parentNode.childElementCount===1 && line.width===0 &&
            Math.abs(line.left-child.left-child.width/2)<2 &&
            Math.abs(line.bottom-child.top)<2 &&
            Math.abs(line.top-parent.top-parent.height/2)<2 &&
            lines.every(l=>(l.x1.baseVal.value===l.x2.baseVal.value)!==(l.y1.baseVal.value===l.y2.baseVal.value));
        }""")
    print("PASS aligned only child and axis-aligned nonempty connectors", flush=True)
    print("PASS one shared branch for ten children at multiple zoom levels", flush=True)
    # Two ancestral branches, a couple and siblings on the focus side.
    # Older layouts placed a sibling beyond the partner, crossing the other rail.
    p.evaluate("""() => {
      db.people=Array.from({length:10},(_,i)=>({id:i+1,name:'Person '+(i+1)}));
      db.links=[];
      for(const [a,b,children] of [[1,2,[5,6,7]],[3,4,[8]],[5,8,[]],[6,9,[10]]]){
        db.links.push({a,b,kind:'partner'});
        for(const child of children)for(const parent of [a,b])
          db.links.push({a:parent,b:child,kind:'parent'});
      }
      render('tree',5);
    }""")
    for option in ["Center", "−", "+", "Fit tree"]:
        click(option)
        assert p.locator(".node").count() == 10
        assert p.evaluate("""() => {
          const card=id=>document.querySelector('.node[data-id="'+id+'"]').getBoundingClientRect();
          const branches=[...document.querySelectorAll('.chart .branch')].map(g=>
            [...g.children].map(line=>line.getBoundingClientRect()));
          const between=(a,b)=>Math.max(a.left,b.left)<=Math.min(a.right,b.right)
              && Math.max(a.top,b.top)<=Math.min(a.bottom,b.bottom);
          return card(6).right<card(5).left && card(7).right<card(5).left
            && card(5).right<card(8).left && branches.length===3
            && branches.some(lines=>lines.length===1 && Math.abs(lines[0].bottom-card(8).top)<2
              && Math.abs(lines[0].left-(card(8).left+card(8).width/2))<2)
            && !branches.some((a,i)=>branches.slice(i+1).some(b=>a.some(x=>b.some(y=>between(x,y)))));
        }""")
    print("PASS partner ancestry stays separate from sibling branches", flush=True)
    # Grandparents, two sets of parents, a couple and both extended families.
    p.evaluate("""() => {
      db.people=Array.from({length:18},(_,i)=>({id:i+1,name:'Relative '+(i+1)}));
      db.links=[];
      for (const [a,b,kids] of [[1,2,[5,6]],[3,4,[7,8]],[5,9,[11,12]],
          [10,8,[13,14]],[6,15,[16]],[7,17,[18]],[12,13,[]]]) {
        db.links.push({a,b,kind:"partner"});
        for (const child of kids) for (const parent of [a,b])
          db.links.push({a:parent,b:child,kind:"parent"});
      }
      render('tree',12);
    }""")
    p.locator("#depth").select_option("1")
    assert p.locator(".node").count() == 8
    for level in ["2", "3", "4"]:
        p.locator("#depth").select_option(level)
        assert p.locator(".node").count() == 18
        assert p.locator(".node.focus").get_attribute("data-id") == "12"
        assert p.evaluate("""() => [...document.querySelectorAll('.generation')].every(row=>{
          const cards=[...row.children].map(c=>c.getBoundingClientRect());
          return cards.every((c,i)=>!i||c.left>cards[i-1].right);
        })""")
    print(
        "PASS partner siblings, aunts, uncles and cousins at wider depths", flush=True
    )
    p.evaluate("""() => {
      db.people.push({id:19,name:'Unlinked'});
      state.homePerson=12;
    }""")
    p.locator("#depth").select_option("0")
    assert p.locator(".node").count() == 19
    click("Center")
    left = p.locator('[data-do="fold:12:-1"]')
    right = p.locator('[data-do="fold:13:-1"]')
    left.click()
    assert left.get_attribute("aria-expanded") == "false"
    assert p.locator(".node").count() == 11
    right.click()
    assert p.locator(".node").count() == 3
    left.click()
    assert p.locator(".node").count() == 11
    assert right.get_attribute("aria-expanded") == "false"
    p.locator("#find").fill("Relative 18")
    p.locator("#list .person").first.click()
    assert p.locator(".node.focus").get_attribute("data-id") == "18"
    assert p.locator(".node").count() == 19
    left.click()
    click("Expand all")
    assert p.locator(".node").count() == 19
    p.evaluate("""() => {
      db.people=Array.from({length:210},(_,i)=>({id:i+1,name:'Example '+(i+1)}));
      db.links=Array.from({length:209},(_,i)=>({a:1,b:i+2,kind:'parent'}));
      state.homePerson=1;
      render('tree',1,true);
    }""")
    assert p.locator(".chart.mini .node").count() == 210
    assert p.evaluate("""() => {
      const r=document.querySelector('.pan').getBoundingClientRect();
      return [...document.querySelectorAll('.node')].every(n=>{
        const c=n.getBoundingClientRect();
        return c.left>=r.left-1&&c.right<=r.right+1&&c.top>=r.top-1&&c.bottom<=r.bottom+1;
      });
    }""")
    p.locator('.node[data-id="100"] .person').click()
    assert p.locator(".focus").get_attribute("data-id") == "100"
    assert not p.locator(".mini").count()
    p.locator("#depth").select_option("1")
    assert not p.locator(".fold").count()
    print(
        "PASS entire tree, independent folds, unlinked person, search and expand all",
        flush=True,
    )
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

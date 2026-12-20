"""One family archive, one ASGI worker. Challenges and sessions expire on restart."""

import base64
import hashlib
import io
import json
import os
import re
import secrets
import sqlite3
import time
from collections import deque
from contextlib import contextmanager
from urllib.parse import urlsplit

import pyotp
import qrcode
import webauthn as wa
from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image, ImageOps, UnidentifiedImageError
from webauthn.helpers.structs import (
    AuthenticatorSelectionCriteria,
    PublicKeyCredentialDescriptor,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)

import approval
import connections
from exchange import export, ingest
import research
import revisions

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
origin = os.environ["ORIGIN"]
host = urlsplit(origin).netloc
rp = urlsplit(origin).hostname
assert origin.startswith("https://") or rp == "localhost"
app.mount("/static", StaticFiles(directory="static"))
passwords = PasswordHasher()
sessions = {}
challenges = {}
attempts = deque()
guarded = origin.startswith("https:") or os.getenv("REQUIRE_OWNER_APPROVAL") == "1"
cookie = (
    ("__Host-" if origin.startswith("https:") else "")
    + "bm_"
    + str(urlsplit(origin).port or 443)
)


@contextmanager
def archive():
    db = sqlite3.connect("/data/archive.db")
    db.row_factory = sqlite3.Row
    try:
        with db:
            db.execute("BEGIN IMMEDIATE")
            yield db
    finally:
        db.close()


with archive() as db:
    db.executescript("""
    CREATE TABLE IF NOT EXISTS accounts(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE COLLATE NOCASE, role TEXT, password TEXT, seed TEXT, last INTEGER, handle BLOB);
    CREATE TABLE IF NOT EXISTS invites(name TEXT PRIMARY KEY COLLATE NOCASE, role TEXT, digest BLOB UNIQUE, expires INTEGER);
    CREATE TABLE IF NOT EXISTS recovery(uid INTEGER, digest BLOB PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS shared(kind TEXT,item INTEGER,primary key(kind,item));
    CREATE TABLE IF NOT EXISTS media_map(batch INTEGER,path TEXT,photo INTEGER,primary key(batch,path));
    CREATE TABLE IF NOT EXISTS owner(id INTEGER PRIMARY KEY CHECK(id=1), password TEXT, seed TEXT, last INTEGER, handle BLOB);
    CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY, pub BLOB, counter INTEGER);
    CREATE TABLE IF NOT EXISTS passkey_info(
      ref INTEGER PRIMARY KEY AUTOINCREMENT, device TEXT UNIQUE NOT NULL,
      label TEXT, created INTEGER, used INTEGER
    );
    CREATE TRIGGER IF NOT EXISTS register_key AFTER INSERT ON devices BEGIN
      INSERT INTO passkey_info(device,created) VALUES(new.id,unixepoch());
    END;
    CREATE TRIGGER IF NOT EXISTS forget_key AFTER DELETE ON devices BEGIN
      DELETE FROM passkey_info WHERE device=old.id;
    END;
    INSERT INTO passkey_info(device) SELECT id FROM devices
      WHERE NOT EXISTS (SELECT 1 FROM passkey_info WHERE device=devices.id);
    CREATE TABLE IF NOT EXISTS people(id INTEGER PRIMARY KEY,name TEXT,birth TEXT,place TEXT,death TEXT,source TEXT);
    CREATE TABLE IF NOT EXISTS tree_views(uid INTEGER PRIMARY KEY, depth INTEGER NOT NULL, zoom INTEGER);
    CREATE TRIGGER IF NOT EXISTS forget_tree_view AFTER DELETE ON accounts BEGIN
      DELETE FROM tree_views WHERE uid=old.id;
    END;
    CREATE TABLE IF NOT EXISTS home_people(uid INTEGER PRIMARY KEY, person INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS forget_account_home AFTER DELETE ON accounts BEGIN
      DELETE FROM home_people WHERE uid=old.id;
    END;
    CREATE TRIGGER IF NOT EXISTS forget_person_home AFTER DELETE ON people BEGIN
      DELETE FROM home_people WHERE person=old.id;
    END;
    CREATE TRIGGER IF NOT EXISTS forget_viewer_home AFTER DELETE ON shared WHEN old.kind='people' BEGIN
      DELETE FROM home_people WHERE person=old.item AND uid IN (SELECT id FROM accounts WHERE role='viewer');
    END;
    CREATE TABLE IF NOT EXISTS links(a INTEGER,b INTEGER,kind TEXT,PRIMARY KEY(a,b,kind));
    CREATE TABLE IF NOT EXISTS imports(id INTEGER PRIMARY KEY,raw BLOB UNIQUE,mapping TEXT);
    CREATE TABLE IF NOT EXISTS photos(id INTEGER PRIMARY KEY,title TEXT,original BLOB,preview BLOB);
    CREATE TABLE IF NOT EXISTS tags(photo INTEGER,person INTEGER,PRIMARY KEY(photo,person));
    """)

    if "uid" not in [r[1] for r in db.execute("pragma table_info(devices)")]:
        db.execute("alter table devices add column uid integer default 1")
    db.execute(
        "insert or ignore into accounts select id,'Owner','owner',password,seed,last,handle from owner"
    )
    db.execute("delete from owner")
    db.execute(research.SCHEMA)
    db.executescript(revisions.SCHEMA)
    db.executescript(connections.SCHEMA)
    db.execute("pragma user_version=4")


def require(condition, message="Sign in again", status=400):
    if not condition:
        raise HTTPException(status, message)


@app.middleware("http")
async def boundary(request, call_next):
    if request.headers.get("host") != host or (
        request.method != "GET" and request.headers.get("origin") != origin
    ):
        return Response(status_code=403)
    if request.method == "POST":
        size = request.headers.get("content-length", "")
        limit = (
            128_000_000
            if request.url.path.startswith("/api/import/")
            else (16_000_000 if request.url.path == "/api/photo" else 4_000_000)
        )
        if len(size) > 10 or not size.isdecimal() or int(size) > limit:
            return JSONResponse({"detail": "Upload exceeds the size limit."}, 413)
    try:
        response = await call_next(request)
    except (json.JSONDecodeError, UnicodeDecodeError):
        return JSONResponse({"detail": "Invalid request."}, 400)
    response.headers.update(
        {
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
            "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
        }
    )
    return response


@app.get("/")
def index():
    return FileResponse("static/index.html")


def session(request):
    return sessions.get(request.cookies.get(cookie), (0, 0))[0]


def current_user(request):
    expiry, uid = sessions.get(request.cookies.get(cookie), (0, 0))
    return uid if expiry > time.time() else 0


def auth(request, roles=("owner", "editor", "viewer"), recent=False):
    uid = current_user(request)
    require(uid, status=401)
    with archive() as db:
        user = db.execute(
            "select id,name,role from accounts where id=?", (uid,)
        ).fetchone()
    require(user, status=401)
    require(user["role"] in roles, "You do not have permission for this action.", 403)
    if recent:
        require(
            session(request) > time.time() + 28500,
            "Sign in again before managing access.",
        )
    return user


def invalidate(uid):
    for k, (_, who) in list(sessions.items()):
        if uid == who:
            sessions.pop(k, None)


def digest(value):
    require(
        isinstance(value, str) and 20 <= len(value) <= 128, "Invalid or expired code."
    )
    return hashlib.sha256(value.strip().encode()).digest()


def qr(res, kind, name, payload):
    seed = pyotp.random_base32()
    challenge(res, kind, (seed, payload))
    image = io.BytesIO()
    qrcode.make(pyotp.TOTP(seed).provisioning_uri(name, issuer_name="Boughmark")).save(
        image, format="PNG"
    )
    return {
        "manualKey": seed,
        "qr": base64.b64encode(image.getvalue()).decode(),
        "name": name,
    }


@app.post("/api/family/{action}")
async def family(action: str, request: Request):
    body = await request.json()
    auth(request, ("owner",), recent=action in {"invite", "revoke"})
    with archive() as db:
        if action == "list":
            return {
                "members": [
                    dict(r)
                    for r in db.execute("select id,name,role from accounts where id!=1")
                ],
                "pending": [
                    dict(r)
                    for r in db.execute(
                        "select name,role from invites where expires>?", (time.time(),)
                    )
                ],
            }
        if action == "share":
            kind, item = body.get("kind"), body.get("item")
            require(
                kind in ("people", "photos")
                and type(item) is int
                and db.execute(f"select 1 from {kind} where id=?", (item,)).fetchone(),
                "Unknown item.",
            )
            if body.get("on") is True:
                db.execute("insert or ignore into shared values(?,?)", (kind, item))
            else:
                db.execute("delete from shared where kind=? and item=?", (kind, item))
            return {}
        name = body.get("name", "")
        require(
            isinstance(name, str)
            and re.fullmatch(r"[a-zA-Z0-9._-]{2,40}", name)
            and name.lower() != "owner",
            "Choose a unique username of 2 to 40 letters, numbers, dots, underscores or hyphens.",
        )
        if action == "revoke":
            db.execute("delete from invites where name=?", (name,))
            member = db.execute(
                "select id from accounts where name=? and id!=1", (name,)
            ).fetchone()
            if member:
                uid = member[0]
                invalidate(uid)
                for table in ("devices", "recovery"):
                    db.execute(f"delete from {table} where uid=?", (uid,))
                db.execute("delete from accounts where id=?", (uid,))
            return {}
        require(
            action == "invite" and body.get("role") in ("viewer", "editor"),
            "Choose a role.",
        )
        require(
            not db.execute("select 1 from accounts where name=?", (name,)).fetchone(),
            "Username already registered.",
        )
        code = secrets.token_urlsafe(24)
        db.execute(
            "insert or replace into invites values(?,?,?,?)",
            (name, body["role"], digest(code), int(time.time()) + 86400),
        )
        return {"code": code}


def set_cookie(response, value, ttl, name=cookie):
    response.set_cookie(
        name,
        value,
        max_age=ttl,
        httponly=True,
        secure=origin.startswith("https:"),
        samesite="strict",
    )


def signin(req, res, uid):
    ident = secrets.token_urlsafe()
    sessions.pop(req.cookies.get(cookie), None)
    sessions[ident] = (time.time() + 28800, uid)
    set_cookie(res, ident, 28800)
    attempts.clear()
    return {"ok": True}


def rate():
    while attempts and attempts[0] < time.time() - 60:
        attempts.popleft()
    require(len(attempts) < 12, "Please wait one minute before trying again.", 429)
    attempts.append(time.time())


def challenge(res, kind, data):
    now = time.time()
    for cache in [sessions, challenges]:
        for k, v in list(cache.items()):
            if v[0] < now:
                cache.pop(k, None)
    require(len(challenges) < 80, "Too many requests.", 429)
    token = secrets.token_urlsafe()
    challenges[token] = (now + 300, kind, data)
    set_cookie(res, token, 300, cookie + "_challenge")


def consume(req, kind):
    item = challenges.pop(req.cookies.get(cookie + "_challenge"), None)
    require(
        item and item[0] > time.time() and item[1] == kind,
        "Request expired. Try again.",
    )
    return item[2]


@app.post("/api/tree-view")
async def save_tree_view(request: Request):
    uid = auth(request)["id"]
    body = await request.json()
    require(isinstance(body, dict) and "zoom" in body, "Invalid tree view.")
    depth, zoom = body.get("depth"), body["zoom"]
    require(type(depth) is int and 0 <= depth <= 4, "Invalid generation range.")
    require(zoom is None or (type(zoom) is int and 15 <= zoom <= 180), "Invalid zoom.")
    with archive() as db:
        db.execute(
            """insert into tree_views(uid,depth,zoom) select id,?,? from accounts where id=?
               on conflict(uid) do update set depth=excluded.depth,zoom=excluded.zoom""",
            (depth, zoom, uid),
        )
    return {}


@app.post("/api/home-person")
async def set_home_person(request: Request):
    uid = auth(request)["id"]
    body = await request.json()
    require(isinstance(body, dict) and "person" in body, "Choose a home person.")
    person = body["person"]
    with archive() as db:
        if person is None:
            db.execute("delete from home_people where uid=?", (uid,))
        else:
            require(
                type(person) is int
                and 0 < person < 2**63
                and db.execute(
                    """select 1 from accounts a, people p where a.id=? and p.id=?
                       and (a.role!='viewer' or exists
                       (select 1 from shared where kind='people' and item=p.id))""",
                    (uid, person),
                ).fetchone(),
                "Person unavailable.",
                404,
            )
            db.execute(
                "insert into home_people values(?,?) on conflict(uid) do update set person=excluded.person",
                (uid, person),
            )
    return {"homePerson": person}


@app.get("/api/status")
async def status(request: Request):
    with archive() as db:
        uid = current_user(request)
        user = db.execute(
            """select name,role,person,depth,zoom from accounts
               left join home_people h on h.uid=accounts.id
               left join tree_views v on v.uid=accounts.id where accounts.id=?""",
            (uid,),
        ).fetchone()
        return {
            "setup": not db.execute("select 1 from accounts").fetchone(),
            "approvalRequired": guarded,
            "signed": bool(user),
            "treeView": {
                "depth": user["depth"] if user["depth"] is not None else 3,
                "zoom": user["zoom"],
            }
            if user
            else None,
            "homePerson": user["person"] if user else None,
            "name": user["name"] if user else None,
            "role": user["role"] if user else None,
            "remaining": db.execute(
                "select count(*) from recovery where uid=?", (uid,)
            ).fetchone()[0]
            if user
            else None,
            "passkeys": [
                dict(r)
                for r in db.execute(
                    "select ref,label,created,used from passkey_info join devices on device=devices.id where uid=? order by ref desc",
                    (uid,),
                )
            ]
            if user
            else [],
            "keys": db.execute(
                "select count(*) from devices where uid=?", (uid,)
            ).fetchone()[0]
            if user
            else db.execute("select count(*) from devices").fetchone()[0],
        }


@app.post("/api/security/{action}")
async def security(action: str, request: Request, response: Response):
    body = await request.json()
    require(isinstance(body, dict))
    uid = current_user(request)
    if action in ("rename-key", "remove-key"):
        auth(request, recent=True)
        ref = body.get("ref")
        require(type(ref) is int and 0 < ref < 2**63, "Choose a passkey.")
        with archive() as db:
            key = db.execute(
                "select device from passkey_info join devices on device=devices.id where uid=? and ref=?",
                (uid, ref),
            ).fetchone()
            require(key, "Passkey no longer available.", 404)
            if action == "remove-key":
                db.execute(
                    "delete from devices where uid=? and id=?", (uid, key["device"])
                )
            else:
                label = body.get("label")
                require(
                    isinstance(label, str) and 0 < len(label.strip()) <= 48,
                    "Choose a name up to 48 characters.",
                )
                db.execute(
                    "update passkey_info set label=? where ref=?", (label.strip(), ref)
                )
        return {"ok": True}
    if action == "codes":
        auth(request, recent=True)
        codes = [secrets.token_urlsafe(24) for _ in range(6)]
        with archive() as db:
            db.execute("delete from recovery where uid=?", (uid,))
            db.executemany(
                "insert into recovery values(?,?)", [(uid, digest(c)) for c in codes]
            )
        return {"codes": codes}
    with archive() as db:
        owner = db.execute("select * from accounts where id=1").fetchone()
        if action in ("join", "recover"):
            rate()
            d = digest(body.get("ticket"))
            if action == "join":
                account = db.execute(
                    "select name from invites where digest=? and expires>?",
                    (d, time.time()),
                ).fetchone()
            else:
                account = db.execute(
                    "select name from accounts join recovery on accounts.id=recovery.uid where digest=?",
                    (d,),
                ).fetchone()
            require(account, "Invalid or expired code.")
            return qr(response, action, account["name"], d)
        if action == "logout":
            sessions.pop(request.cookies.get(cookie), None)
            response.delete_cookie(cookie)
            return {}
        if action == "request-owner":
            require(not owner and guarded)
            rate()
            ref = approval.request_id()
            challenge(response, "owner-request", ref)
            return {"request": ref}
        if action == "begin":
            require(not owner)
            rate()
            if guarded:
                token = request.cookies.get(cookie + "_challenge")
                item = challenges.get(token)
                require(
                    item
                    and item[0] > time.time()
                    and item[1] == "owner-request"
                    and approval.approved(item[2]),
                    "Approve this browser on the server first. Requests expire in five minutes.",
                    403,
                )
                consume(request, "owner-request")
            return qr(response, "setup", "Owner", None)
        if action in ("setup", "login", "join-finish", "recover-finish"):
            rate()
            pw = body.get("password", "")
            code = body.get("code", "")
            require(
                isinstance(pw, str)
                and 14 <= len(pw) <= 256
                and isinstance(code, str)
                and code.isascii()
                and len(code) == 6,
                "Use a 14–256 character password and six-digit code.",
            )
            step = int(time.time()) // 30
            if action != "login":
                kind = action.split("-")[0]
                seed, d = consume(request, kind)
                require(
                    pyotp.TOTP(seed).verify(code),
                    "Incorrect code. Restart enrollment with a fresh QR.",
                )
                fields = (passwords.hash(pw), seed, step, secrets.token_bytes(32))
                if kind == "setup":
                    require(not owner)
                    db.execute(
                        "insert into accounts values(1,'Owner','owner',?,?,?,?)", fields
                    )
                    uid = 1
                elif kind == "join":
                    invite = db.execute(
                        "select * from invites where digest=? and expires>?",
                        (d, time.time()),
                    ).fetchone()
                    require(invite, "Invalid or expired invitation.")
                    uid = db.execute(
                        "insert into accounts(name,role,password,seed,last,handle) values(?,?,?,?,?,?)",
                        (invite["name"], invite["role"], *fields),
                    ).lastrowid
                    db.execute("delete from invites where digest=?", (d,))
                else:
                    record = db.execute(
                        "select uid from recovery where digest=?", (d,)
                    ).fetchone()
                    require(record, "Invalid recovery code.")
                    uid = record[0]
                    db.execute(
                        "update accounts set password=?,seed=?,last=?,handle=? where id=?",
                        (*fields, uid),
                    )
                    db.execute("delete from devices where uid=?", (uid,))
                    db.execute("delete from recovery where uid=?", (uid,))
                    invalidate(uid)
                    if uid == 1:
                        db.execute("delete from invites")
                        db.execute("delete from comparisons where snapshot is null")
            else:
                name = body.get("name") or "Owner"
                require(isinstance(name, str))
                owner = db.execute(
                    "select * from accounts where name=?", (name,)
                ).fetchone()
                require(owner, "Invalid password or code.", 401)
                uid = owner["id"]
                try:
                    passwords.verify(owner["password"], pw)
                except VerificationError:
                    raise HTTPException(401, "Invalid password or code.")
                require(
                    pyotp.TOTP(owner["seed"]).verify(code) and step > owner["last"],
                    "Invalid or already used code. Wait for a fresh code.",
                    401,
                )
                db.execute("update accounts set last=? where id=?", (step, uid))
            return signin(request, response, uid)
        require(owner)
        enroll = action.startswith("enroll")
        if enroll:
            owner = db.execute("select * from accounts where id=?", (uid,)).fetchone()
            require(owner, status=401)
            require(
                session(request) > time.time() + 28500,
                "Sign out and back in to add a passkey.",
            )
        if action in ("enroll", "unlock"):
            rate()
            keys = [
                PublicKeyCredentialDescriptor(id=wa.base64url_to_bytes(row[0]))
                for row in db.execute("select id from devices")
            ]
            uv = UserVerificationRequirement.REQUIRED
            if enroll:
                opts = wa.generate_registration_options(
                    rp_id=rp,
                    rp_name="Boughmark",
                    user_name=owner["name"],
                    user_id=owner["handle"],
                    exclude_credentials=keys,
                    authenticator_selection=AuthenticatorSelectionCriteria(
                        user_verification=uv,
                        resident_key=ResidentKeyRequirement.REQUIRED,
                    ),
                )
            else:
                require(keys, "No registered passkeys.")
                opts = wa.generate_authentication_options(
                    rp_id=rp, allow_credentials=keys, user_verification=uv
                )
            challenge(response, action + str(uid), opts.challenge)
            return json.loads(wa.options_to_json(opts))
        require(action in ("enroll-finish", "unlock-finish"))
        args = dict(
            credential=body,
            expected_rp_id=rp,
            expected_origin=origin,
            expected_challenge=consume(request, action.split("-")[0] + str(uid)),
            require_user_verification=True,
        )
        try:
            if enroll:
                result = wa.verify_registration_response(**args)
                db.execute(
                    "insert into devices values(?,?,?,?)",
                    (
                        base64.urlsafe_b64encode(result.credential_id)
                        .rstrip(b"=")
                        .decode(),
                        result.credential_public_key,
                        result.sign_count,
                        uid,
                    ),
                )
                return {"ok": True}
            key = db.execute(
                "select * from devices where id=?", (body["id"],)
            ).fetchone()
            uid = key["uid"]
            result = wa.verify_authentication_response(
                **args,
                credential_public_key=key["pub"],
                credential_current_sign_count=key["counter"],
            )
            db.execute(
                "update devices set counter=? where id=?",
                (result.new_sign_count, key["id"]),
            )
            db.execute(
                "update passkey_info set used=unixepoch() where device=?", (key["id"],)
            )
        except Exception:
            raise HTTPException(400, "Passkey verification failed.") from None
        return signin(request, response, uid)


@app.get("/api/research/{batch}/{index}/history")
async def history(batch: int, index: int, request: Request):
    auth(request, ("owner",))
    with archive() as db:
        try:
            return revisions.history(db, batch, index)
        except (ValueError, OverflowError):
            raise HTTPException(404, "Unknown record.") from None


@app.post("/api/research")
async def edit_evidence(request: Request):
    auth(request, ("owner",))
    data = await request.json()
    with archive() as db:
        try:
            revisions.edit(db, data)
        except RuntimeError as err:
            raise HTTPException(409, str(err)) from None
        except (ValueError, OverflowError) as err:
            raise HTTPException(400, str(err)) from None
        return research.read(db)


@app.get("/api/research")
async def evidence(request: Request):
    auth(request, ("owner",))
    with archive() as db:
        return research.read(db)


@app.get("/api/archive")
async def data(request: Request):
    user = auth(request)
    with archive() as db:
        if user["role"] == "viewer":
            people = [
                dict(r)
                for r in db.execute(
                    "select id,name,birth,death,place,'' as source from people where id in (select item from shared where kind='people')"
                )
            ]
            ids = {r["id"] for r in people}
            photos = [
                dict(r)
                for r in db.execute(
                    "select id,title from photos where id in (select item from shared where kind='photos')"
                )
            ]
            pics = {p["id"] for p in photos}
            return dict(
                people=people,
                photos=photos,
                imports=[],
                shared=[],
                links=[
                    dict(r)
                    for r in db.execute("select * from links")
                    if r["a"] in ids and r["b"] in ids
                ],
                tags=[
                    dict(r)
                    for r in db.execute("select * from tags")
                    if r["person"] in ids and r["photo"] in pics
                ],
            )
        return {
            name: [dict(row) for row in db.execute(query)]
            for name, query in {
                "people": "select * from people order by name",
                "links": "select * from links",
                "photos": "select id,title from photos order by id desc",
                "tags": "select * from tags",
                "imports": "select id from imports order by id desc"
                if user["role"] == "owner"
                else "select id from imports where 0",
                "shared": "select * from shared"
                if user["role"] == "owner"
                else "select * from shared where 0",
            }.items()
        }


@app.post("/api/import/{action}")
async def import_tree(action: str, request: Request):
    auth(request, ("owner",))
    raw = await request.body()
    require(action in ("preview", "apply"))
    choices = json.loads(request.headers.get("x-decisions", "{}"))
    with archive() as db:
        return ingest(db, raw, action == "apply", choices, store_photo)


@app.get("/api/export")
async def download_tree(request: Request, version: str = "7", photos: bool = True):
    auth(request, ("owner",), recent=True)
    require(version in ("7", "5.5.1"), "Invalid GEDCOM version.")
    with archive() as db:
        raw = export(db, version, photos)
    ext = ("gdz" if version == "7" else "zip") if photos else "ged"
    return Response(
        raw,
        media_type="application/octet-stream",
        headers={
            "Content-Disposition": f'attachment; filename="boughmark-{version}.{ext}"'
        },
    )


@app.get("/api/original/{item}")
async def original(item: int, request: Request):
    auth(request, ("owner",))
    with archive() as db:
        row = db.execute("select raw from imports where id=?", (item,)).fetchone()
        require(row, "Missing file", 404)
        return Response(
            row[0],
            media_type="application/octet-stream",
            headers={
                "Content-Disposition": f'attachment; filename="import-{item}.ged"'
            },
        )


Image.MAX_IMAGE_PIXELS = 24_000_000


@app.post("/api/photo")
async def upload(request: Request):
    auth(request, ("owner", "editor"))
    raw = await request.body()
    title = request.query_params.get("title", "").strip()[:120] or "Untitled"
    with archive() as db:
        return store_photo(db, raw, title)


def store_photo(db, raw, title):
    try:
        with Image.open(
            io.BytesIO(raw), formats=["JPEG", "PNG", "WEBP", "GIF", "TIFF", "BMP"]
        ) as im:
            require(im.width * im.height <= 24_000_000, "Maximum 24 megapixels.")
            im.thumbnail((1800, 1800))
            out = io.BytesIO()
            ImageOps.exif_transpose(im).convert("RGB").save(out, "JPEG", quality=89)
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError, ValueError):
        raise HTTPException(400, "Use a valid JPEG, PNG or WebP under 24 megapixels.")
    old = db.execute("select id from photos where original=?", (raw,)).fetchone()
    if old:
        return {"id": old[0], "replay": True}
    pid = db.execute(
        "insert into photos(title,original,preview) values(?,?,?)",
        (title, raw, out.getvalue()),
    ).lastrowid
    return {"id": pid}


@app.post("/api/tags/{photo}/{person}")
async def toggle(photo: int, person: int, request: Request):
    auth(request, ("owner", "editor"))
    with archive() as db:
        require(
            db.execute("select 1 from photos where id=?", (photo,)).fetchone()
            and db.execute("select 1 from people where id=?", (person,)).fetchone()
        )
        if not db.execute(
            "delete from tags where photo=? and person=?", (photo, person)
        ).rowcount:
            db.execute("insert into tags values(?,?)", (photo, person))
    return {}


@app.get("/api/photo/{item}")
async def show(item: int, request: Request, download: bool = False):
    user = auth(request)
    if user["role"] == "viewer":
        with archive() as view:
            require(
                not download
                and view.execute(
                    "select 1 from shared where kind='photos' and item=?", (item,)
                ).fetchone(),
                "Photo unavailable.",
                403,
            )
    with archive() as db:
        row = db.execute(
            "select original,preview from photos where id=?", (item,)
        ).fetchone()
        require(row, "Missing image", 404)
        if download:
            fmt = Image.open(io.BytesIO(row[0])).format.lower()
            return Response(
                row[0],
                media_type="application/octet-stream",
                headers={
                    "Content-Disposition": f'attachment; filename="photo-{item}.{fmt}"'
                },
            )
        return Response(row[1], media_type="image/jpeg")


@app.post("/api/person")
async def save_person(request: Request):
    auth(request, ("owner", "editor"))
    data = await request.json()
    require(isinstance(data, dict), "Invalid person.")
    values = [data.get(k, "") for k in ("name", "birth", "place", "death", "source")]
    require(
        all(isinstance(x, str) and len(x) <= 2048 for x in values)
        and values[0].strip(),
        "Enter a name and use at most 2,048 characters per field.",
    )
    values = [x.strip() for x in values]
    with archive() as db:
        item = data.get("id")
        if item:
            require(
                type(item) is int
                and db.execute(
                    "update people set name=?,birth=?,place=?,death=?,source=? where id=?",
                    (*values, item),
                ).rowcount,
                "Unknown person.",
            )
        else:
            item = db.execute(
                "insert into people(name,birth,place,death,source) values(?,?,?,?,?)",
                values,
            ).lastrowid
            relative = data.get("relative")
            if relative:
                require(
                    type(relative) is int
                    and db.execute(
                        "select 1 from people where id=?", (relative,)
                    ).fetchone()
                    and item != relative,
                    "Choose a relative.",
                )
                role = data.get("role")
                require(
                    role in ("partner", "parent", "child"), "Choose a relationship."
                )
                a, b = (item, relative) if role == "parent" else (relative, item)
                db.execute(
                    "insert into links values(?,?,?)",
                    (a, b, "partner" if role == "partner" else "parent"),
                )
    return {"id": item}


@app.post("/api/connections/{action}")
async def compare(action: str, request: Request):
    if action != "submit":
        auth(request, ("owner",), recent=action == "invite")
    body = await request.json()
    require(isinstance(body, dict), "Invalid request.")
    family = body.get("family", 0)
    require(type(family) is int and 0 <= family < 2**63, "Invalid family.")
    with archive() as db:
        now = int(time.time())
        if action == "submit":
            token = digest(body.get("token"))
            require(body.get("consent") is True, "Consent required.")
            require(
                db.execute(
                    "select 1 from comparisons where digest=? and expires>?",
                    (token, now),
                ).fetchone(),
                "Invitation used, expired or revoked.",
                410,
            )
            snapshot = connections.validate(body.get("tree"))
            db.execute(
                "update comparisons set digest=null,snapshot=? where digest=?",
                (snapshot, token),
            )
            return {"ok": True}
        if action == "invite":
            label = body.get("label")
            require(
                isinstance(label, str) and 0 < len(label.strip()) <= 60,
                "Enter a family name.",
            )
            token = secrets.token_urlsafe(32)
            db.execute(
                "insert into comparisons(label,digest,expires) values(?,?,?)",
                (label.strip(), digest(token), now + 604800),
            )
            return {"token": token}
        if action == "remove":
            require(family > 0, "Choose a family.")
            db.execute("delete from comparisons where id=?", (family,))
            db.execute("delete from decisions where family=?", (family,))
            return {"ok": True}
        row = db.execute(
            "select snapshot from comparisons where id=?", (family,)
        ).fetchone()
        require(not family or row, "Comparison no longer available.", 404)
        matches = (
            connections.suggestions(db, family, row[0] if row else None)
            if not family or row[0]
            else []
        )
        if action == "review":
            pair = (body.get("local"), body.get("other"))
            status = body.get("status")
            require(
                status in ("confirmed", "dismissed", "pending")
                and all(type(v) is int for v in pair)
                and any((m["local"], m["other"]) == pair for m in matches),
                "Refresh the comparison.",
            )
            db.execute(
                "insert or replace into decisions values(?,?,?,?)",
                (family, *pair, status),
            )
            return {"ok": True}
        require(action == "list", "Unknown action.")
        return {
            "families": [
                dict(r)
                for r in db.execute(
                    "select id,label,case when snapshot is not null then 'Received' when expires<=? then 'Expired' else 'Waiting' end as state from comparisons order by id desc",
                    (now,),
                )
            ],
            "matches": matches,
        }

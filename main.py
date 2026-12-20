"""One local owner, one ASGI worker. Challenges and sessions expire on restart."""

import base64
import io
import json
import os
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

from genealogy import accept, parse, preview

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
cookie = "bm_" + str(urlsplit(origin).port or 443)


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
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS owner(id INTEGER PRIMARY KEY CHECK(id=1), password TEXT, seed TEXT, last INTEGER, handle BLOB);
    CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY, pub BLOB, counter INTEGER);
    CREATE TABLE IF NOT EXISTS people(id INTEGER PRIMARY KEY,name TEXT,birth TEXT,place TEXT,death TEXT,source TEXT);
    CREATE TABLE IF NOT EXISTS links(a INTEGER,b INTEGER,kind TEXT,PRIMARY KEY(a,b,kind));
    CREATE TABLE IF NOT EXISTS imports(id INTEGER PRIMARY KEY,raw BLOB UNIQUE,mapping TEXT);
    CREATE TABLE IF NOT EXISTS photos(id INTEGER PRIMARY KEY,title TEXT,original BLOB,preview BLOB);
    CREATE TABLE IF NOT EXISTS tags(photo INTEGER,person INTEGER,PRIMARY KEY(photo,person));
    """)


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
        limit = 16_000_000 if request.url.path == "/api/photo" else 4_000_000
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
    return sessions.get(request.cookies.get(cookie), 0)


def auth(request):
    require(session(request) > time.time(), status=401)


def set_cookie(response, value, ttl, name=cookie):
    response.set_cookie(
        name,
        value,
        max_age=ttl,
        httponly=True,
        secure=origin.startswith("https:"),
        samesite="strict",
    )


def signin(req, res):
    ident = secrets.token_urlsafe()
    sessions.pop(req.cookies.get(cookie), None)
    sessions[ident] = time.time() + 28800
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
            if (v if cache is sessions else v[0]) < now:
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


@app.get("/api/status")
async def status(request: Request):
    with archive() as db:
        return {
            "setup": not db.execute("select 1 from owner").fetchone(),
            "signed": session(request) > time.time(),
            "keys": db.execute("select count(*) from devices").fetchone()[0],
        }


@app.post("/api/security/{action}")
async def security(action: str, request: Request, response: Response):
    body = await request.json()
    require(isinstance(body, dict))
    with archive() as db:
        owner = db.execute("select * from owner").fetchone()
        if action == "logout":
            sessions.pop(request.cookies.get(cookie), None)
            response.delete_cookie(cookie)
            return {}
        if action == "begin":
            require(not owner)
            rate()
            seed = pyotp.random_base32()
            challenge(response, "setup", seed)
            image = io.BytesIO()
            qrcode.make(
                pyotp.TOTP(seed).provisioning_uri("Owner", issuer_name="Boughmark")
            ).save(image, format="PNG")
            return {"qr": base64.b64encode(image.getvalue()).decode()}
        if action in ("setup", "login"):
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
            if action == "setup":
                require(not owner)
                seed = consume(request, "setup")
                require(
                    pyotp.TOTP(seed).verify(code),
                    "Incorrect code. Scan the new QR and retry.",
                )
                db.execute(
                    "insert into owner values(1,?,?,?,?)",
                    (passwords.hash(pw), seed, step, secrets.token_bytes(32)),
                )
            else:
                require(owner)
                try:
                    passwords.verify(owner["password"], pw)
                except VerificationError:
                    raise HTTPException(401, "Invalid password or code.")
                require(
                    pyotp.TOTP(owner["seed"]).verify(code) and step > owner["last"],
                    "Invalid or already used code. Wait for a fresh code.",
                    401,
                )
                db.execute("update owner set last=?", (step,))
            return signin(request, response)
        require(owner)
        enroll = action.startswith("enroll")
        if enroll:
            auth(request)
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
                    user_name="Owner",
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
            challenge(response, action, opts.challenge)
            return json.loads(wa.options_to_json(opts))
        require(action in ("enroll-finish", "unlock-finish"))
        args = dict(
            credential=body,
            expected_rp_id=rp,
            expected_origin=origin,
            expected_challenge=consume(request, action.split("-")[0]),
            require_user_verification=True,
        )
        try:
            if enroll:
                result = wa.verify_registration_response(**args)
                db.execute(
                    "insert into devices values(?,?,?)",
                    (
                        base64.urlsafe_b64encode(result.credential_id)
                        .rstrip(b"=")
                        .decode(),
                        result.credential_public_key,
                        result.sign_count,
                    ),
                )
                return {"ok": True}
            key = db.execute(
                "select * from devices where id=?", (body["id"],)
            ).fetchone()
            result = wa.verify_authentication_response(
                **args,
                credential_public_key=key["pub"],
                credential_current_sign_count=key["counter"],
            )
            db.execute(
                "update devices set counter=? where id=?",
                (result.new_sign_count, key["id"]),
            )
        except Exception:
            raise HTTPException(400, "Passkey verification failed.") from None
        return signin(request, response)


@app.get("/api/archive")
async def data(request: Request):
    auth(request)
    with archive() as db:
        return {
            name: [dict(row) for row in db.execute(query)]
            for name, query in {
                "people": "select * from people order by name",
                "links": "select * from links",
                "photos": "select id,title from photos order by id desc",
                "tags": "select * from tags",
                "imports": "select id from imports order by id desc",
            }.items()
        }


@app.post("/api/import/{action}")
async def import_tree(action: str, request: Request):
    auth(request)
    raw = await request.body()
    require(0 < len(raw) <= 4_000_000, "Select a UTF-8 GEDCOM under 4 MB.")
    with archive() as db:
        old = db.execute("select id from imports where raw=?", (raw,)).fetchone()
        if old:
            return {"replay": True}
        tree = parse(raw)
        plan = preview(db, tree)
        if action == "preview":
            return plan
        require(action == "apply")
        decisions = json.loads(request.headers.get("x-decisions", "{}"))
        return accept(db, tree, plan, raw, decisions)


@app.get("/api/original/{item}")
async def original(item: int, request: Request):
    auth(request)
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
    auth(request)
    raw = await request.body()
    try:
        with Image.open(io.BytesIO(raw), formats=["JPEG", "PNG", "WEBP"]) as im:
            require(im.width * im.height <= 24_000_000, "Maximum 24 megapixels.")
            im.thumbnail((1800, 1800))
            out = io.BytesIO()
            ImageOps.exif_transpose(im).convert("RGB").save(out, "JPEG", quality=89)
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError, ValueError):
        raise HTTPException(400, "Use a valid JPEG, PNG or WebP under 24 megapixels.")
    title = request.query_params.get("title", "").strip()[:120] or "Untitled"
    with archive() as db:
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
    auth(request)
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
    auth(request)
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
    auth(request)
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

# Boughmark

A local, single-owner family archive. **Phase 3 preview, 20 December 2026.** This is an early application for evaluation with synthetic data. Keep your existing genealogy master and original photos. The cover illustration is AI-generated and separate from the library.

## Start

Run `docker compose up -d --build` and open [Boughmark](http://localhost:8741) in a current Chromium browser on this machine. Use localhost exactly. The default origin is enforced for requests and passkeys. The app binds to loopback and needs no external API. Use a trusted host and complete setup immediately. The first local user to complete setup becomes the owner.

1. Choose **Create my archive**. Scan the QR with an authenticator and set a unique password of at least 14 characters. The QR expires after five minutes. Use a fresh code on every sign-in.
2. In **Security**, choose **Add passkey** within five minutes of sign-in. Follow the device prompt and test sign-in before relying on it. Keep a second enrolled device and your authenticator. There is no email reset, recovery-code flow or credential revocation UI yet.
3. Try [the invented Orchard family](tests/orchard.ged) under **Import**. Review possible matches. Linking keeps the existing details and adds the incoming relationships. Exact file replay changes nothing. There is no undo after accepting a batch.
4. Use **Family tree** to search and navigate. Select the highlighted person to edit details, view birth evidence or add a parent, partner or child. Use **Photos** to upload and tag a person. Photos and original GEDCOM files can be downloaded after sign-in.

## Boundaries

- Python, FastAPI, one Uvicorn worker, browser-native JavaScript and SQLite. A standalone projection replaces the proposed Gramps adapter for this first build. No desktop software, cloud account, separate genealogy server or GPU required. No sync, multi-user sharing, background ML or remote deployment.
- UTF-8 GEDCOM 5.5.x and 7 subset, up to 4 MB, 10,000 people and 300 match decisions per file. Reads the first name field, birth date and place, first birth citation, death date and FAM parent/child and partner links. Other fields, including vendor crops, remain in the original. No automatic URL fetching, attachment resolution, GEDZIP or regenerated GEDCOM of edited data. The original download does not include subsequent edits.
- Duplicate suggestions use normalized full names, ignoring punctuation and accents. The first 20 candidates per name can include earlier rows in the same file. Review dates, place and identity manually. Name variants can be missed. Manual additions are independent of this review. A failed import rolls back the batch.
- JPEG, PNG and WebP uploads up to 16 MB and 24 megapixels. The library stores original bytes, resized previews and person tags. Exact photo reuploads reuse the existing photo. No face detection or automatic crop selection.
- Password authentication requires Argon2id verification and a current TOTP. Passkeys require WebAuthn user verification. Sessions expire after eight hours or on restart. A single process owns rate limits and challenges. Protect the host, browser and Docker daemon. The volume includes sensitive authentication material and is not encrypted by the app. No production security review. Do not expose this development configuration to a network.

## Storage and testing

The named volume `boughmark_archive` holds the entire SQLite archive under `/data`. Use `docker compose stop` and `docker compose start`. Removing the volume destroys the archive. Keep protected offline backups before upgrades. Restore procedures and ARM64 support are not qualified yet.

Run the record checks after building the app.

```sh
docker run --rm --network none -v "$PWD/tests:/tests:ro" -e PYTHONPATH=/app boughmark-app python /tests/records.py
```

With a local Chromium executable and uv, run the browser checks in a fresh randomly named project. Its temporary volume is removed on exit.

```sh
BOUGH_PORT=18741 uv run --no-project --with playwright --with pyotp --with pillow --with zxing-cpp python tests/browser.py
```

The browser checks use a synthetic authenticator, a virtual WebAuthn device and fictional records. Linux x86-64 passed enrollment, passkey login, rejected and valid authenticator codes, restart persistence, import review, exact replay, tagging, original downloads, logged-out denial, editing and responsive checks at 320, 390 and 1400 pixels. Hardware passkeys and Apple Silicon remain untested.

Private development preview. Choose a distribution license and review dependencies and assets before public release.

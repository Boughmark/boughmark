# Phase 4 evaluation, 20 December 2026

Build the image first. Use free loopback ports and Chromium. Each integration suite creates isolated Compose projects and deletes only its own disposable volumes. The browser driver and authenticator use generated test credentials. Never adapt the tests to a real archive.

```sh
docker compose build
docker run --rm --network none -v "$PWD/tests:/tests:ro" -e PYTHONPATH=/app boughmark-app python /tests/records.py
BOUGH_PORT=18741 uv run --no-project --with playwright --with pyotp --with pillow --with zxing-cpp python tests/browser.py
TEST_PORT=18743 uv run --no-project --with playwright --with pyotp --with pillow --with zxing-cpp python tests/phase4.py
```

The Phase 4 suite uses the selected port and the next two. Set CHROMIUM to the browser executable if necessary.

| Check | Result |
| --- | --- |
| Linux x86-64 | Five record tests passed. Browser checks passed virtual WebAuthn enrollment and sign-in, password and TOTP, wrong-code rejection, responsive navigation, duplicate decisions, person edits, original photos and restart persistence. |
| ARM64 with OrbStack | Native ARM64 images built and ran. Chromium and the test controller on Linux reached only the temporary loopback ports over SSH. Docker lacked free automatic subnets, so the temporary app used the existing bridge. The backup service ran with no network. No standing deployment. |
| Both architectures | Tested owner invitations from the UI, one-use registration, viewer isolation, editor writes and denied export, recovery code generation, replacement authentication, invalidated sessions, revocation, original image bytes, changed birthplace, source page, marriage and vendor crop tags. Both GEDCOM bundles reopened in a second archive. Traversal paths were rejected. |
| Restore | On both architectures a clean third application signed in from the restored database. Compared family memberships, people, links, photos, tags and import data. A write to the restored instance left the source unchanged. Verified automatic initial snapshot and scratch restore on ARM64. |
| External compatibility | Gramps Desktop 6.0.8 in a fresh offline profile read two people, a family, marriage date, changed place, citation page and media reference from each synthetic export. Its default importer warned on version 7 and ignored vendor crop fields. Prefer 5.5.1 for that importer. |

The tests exercise selected fixtures. They do not establish exhaustive dialect compliance, hardware authenticator compatibility, remote family access, 14 days of scheduler operation, production recovery or off-site redundancy.

## Phase 5

Set REQUIRE_OWNER_APPROVAL=1 when running tests/browser.py to exercise the server approval flow. The unapproved request and a second browser are denied before the authorized browser completes enrollment. The remaining browser and three-archive tests also exercise existing authentication and restore paths.

## Phase 7

Run both browser suites as above. Run the seven record checks in the image with the tests mounted read-only using `python -m unittest discover -s /tests -p '*records.py'` with PYTHONPATH=/app. Linux and ARM64 tests covered connected research entries, photo zoom, responsive navigation, rejection of research requests from viewers and editors, restored sign-in and unchanged original files. The Gramps fixture exercises matching by UID, a rejected mismatch, family events, media notes and cross-batch links.

## Phase 8

Nine record tests cover the original import cases, field validation, stale saves, history, merge, conflicts and refusal of missing records. The Studio browser suite checked owner edits, history, restricted access to reads and writes, authentication, backup and restoration. For a native drill, connect disposable copies of both archives, change a record in each category in Gramps and apply. Verify those fields in Boughmark, edit each in Boughmark, sync and verify the Gramps export. Preview again for zero pending writes. Deliberately diverge a field and verify the bridge reports a conflict. Never use live records for the drill.

The browser suite checks the manual 2FA key against a synthetic QR, the recovery-to-passkey flow, dark and light modes, private comparison consent, review and removal, and a shared connector for ten children at different zoom levels. The family suite covers invite reuse, revocation and viewer denial. Use exclusively fictional records and disposable accounts in these tests.

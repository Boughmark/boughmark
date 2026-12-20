<img src="static/mark.svg" width="72" alt="">

# Boughmark

Self-hosted genealogy for families who want to keep their records and photographs together. Explore up to nine generations, follow citations, and exchange research edits with Gramps Desktop.

**[v0.6.0-alpha](https://github.com/Boughmark/boughmark/releases/tag/v0.6.0-alpha)** · [Website](https://boughmark.github.io/docs/) · [Field guide](https://github.com/Boughmark/docs) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [AGPL-3.0-only](LICENSE) · [Notices](NOTICE.md)

Choose **Entire tree** from the generation menu for an overview of all accessible profiles. Select a marker to zoom in. Use the minus and plus controls on cards to fold and reopen branches. Search reveals a hidden person. **Expand all** clears temporary folds.

The tree includes relatives from both partners’ families. Use **Fit tree** to see the entire displayed branch, or select a relative to expand their side of the family.

Open a profile and choose **Set as home person** to start each visit there. **Home** returns to that person after you explore. Your generation range and manual zoom are saved automatically. **Fit tree** is temporary. **Center** restores your zoom around the current selection.

## Try it locally

Use a trusted computer with Git and Docker Compose v2.

```sh
git clone https://github.com/Boughmark/boughmark.git
cd boughmark
docker compose up -d --build --wait
```

Open [Boughmark](http://localhost:8741) in a current Chromium browser on this machine. The first local user to complete setup becomes the owner. Enroll promptly on a trusted host. The generated cover is independent of family data.

## Accounts and family sharing

1. Choose **Create my family tree** and set up your account with a unique password of at least 14 characters and an authenticator app. Use a fresh code on every password sign-in. Under **Security**, add a passkey with device verification and generate recovery codes. Store the codes privately outside this device. They appear once.
2. Open **Account settings → Security → Family access**. Choose a username and role. Deliver the single-use invitation code privately. The recipient selects **Join the family** at sign-in within 24 hours, then sets a password and scans their own authenticator QR. Reissuing an invitation for the same name replaces the previous one.
3. Open a person or photo and choose **Share with viewers**. All viewers share one selection. Sharing a photo exposes the whole preview and title, including anyone visible in it. Review each picture for private details. Viewer access can be removed at the item level. Revoking a family member removes their account and ends their sessions. Copies already seen or saved cannot be recalled.

| Role | Access |
| --- | --- |
| Owner | All records, original imports, bulk import and export, invitations, revocation and visibility |
| Editor | All people, primary birth evidence and photos including original images, person edits, adding relatives, uploads and tagging. Grant only to trusted relatives. |
| Viewer | Selected people with names, dates and birthplace, links between selected people and explicitly shared previews. No sources, original downloads or writes. |

**Security.** When a passkey is registered, choose **Sign in with a passkey** or use the visible **Password & 2FA** form. Ordinary sign-in opens the tree. Open the top-right avatar for theme, Security and sign-out. A setup badge counts password, authenticator, recovery codes and a passkey. Review the number of unused recovery codes here. Only the original generation screen shows the codes. Replacing them invalidates the previous set. You can name, add or remove individual passkeys within five minutes of sign-in. Removing a key revokes its use here. Manage its saved copy separately on your device. Older keys display as previously registered because their creation dates were never recorded.

**Recovery.** Choose **Recover account**, enter one unused code and set a new password and authenticator. Completion invalidates all prior recovery codes, registered passkeys and sessions for that account. Owner recovery also cancels pending invitations. Enroll new passkeys and generate fresh codes. Treat a code as full control of the account. There is no email reset. Each set contains six codes. Sign in again before sensitive actions if more than five minutes have passed.

The app binds to loopback. Family members can use separate browser sessions on the same host. For private remote access use the [HTTPS deployment guide](GATEWAY.md). Do not expose the development port. One worker manages sessions and throttling. Sessions expire after eight hours or on restart. The server verifies request origins and user-verified WebAuthn assertions. Protect host and Docker access.

## Compare families privately

Owners can open **Connections → My tree** for possible duplicates and co-parents who have a child in common without a partner link. Names are compared without case or accents. Conflicting known birth years exclude duplicate candidates. Shared relatives help rank matches. Namesakes can be different people and spelling variants may be missed. Review up to 500 suggestions per comparison. Confirm, dismiss or undo a decision without changing the source records.

Within five minutes of signing in, use **Invite another family** to create a one-use link. Send it privately to someone who can already reach your server. It expires after seven days. The link allows one submission and grants no account or browsing access. Revoke unused links in Connections.

The invited family chooses a UTF-8 plain GEDCOM file up to 16 MB. Prepare a consented subset first. The browser previews names, birth years and relationships from named individuals and family records, up to 5,000 people and 15,000 links. The owner receives only those details after consent. Photos, notes and the original file stay on the guest device. Reopen Connections and select the received family to review matches and related people. This is a one-time comparison. The owner can remove it and its decisions. Older copies may remain in backups.


## GEDCOM and photographs

**Import** accepts GEDCOM 5.5.x or 7, ZIP with one GEDCOM, or GEDZIP. Use UTF-8, BOM-marked UTF-16 or declared ANSI/Windows-1252. Keep relative paths such as `media/portrait.png` intact. Match by exact normalized path, including case. Never fetch embedded URLs. Include the same GEDCOM with its images later to fill unresolved paths. Changed bytes at an already matched path require review and a separate upload. Retain the source ZIP separately.

Try [the invented Orchard family](tests/orchard.ged). Matching normalizes full names and presents dates and places. Review suggestions before accepting. A match keeps existing profile details and adds relationships. Files with missing family members, self-links or ancestry cycles fail atomically. Exact replays add no people. Manual entries and spelling variants may still duplicate a person. There is no undo for accepted imports.

Use **Family tree** to search and navigate, then select a person for evidence, edits or new relatives. Upload images under **Photos** and tag people. The database stores originals, previews and tags. Tagged person links are distinct from face coordinates.

Owners can export the current archive from **Import**. Choose GEDCOM 7 with photos (.gdz), 5.5.1 with photos (.zip), or plain text in either version. Plain GEDCOM references files but contains no image bytes. Original GEDCOM downloads return the unchanged source file. Bundles include **every** photo, even untagged ones, and all private records.

The exporter carries imported record trees, rewrites references, overlays supported edits and adds new families and media. The editor exposes primary names, birth and death data, first birth citation, family links and photos. It does not interpret every GEDCOM construct. Alternate event types, vendor crop fields and other extensions can survive as data without editable controls. Header metadata and cross-version syntax may change. GEDCOM is not a full-fidelity database backup. ANSEL, non-image attachments, native Gramps packages and exhaustive vendor conformance remain outside this release.

Limits per transfer include 8 MB GEDCOM, 128 MB compressed and expanded bundle, 3,000 entries, 16 MB and 24 megapixels per picture, 10,000 people, 175,000 lines and 300 match decisions with up to 20 suggestions per name. JPEG, PNG, GIF, TIFF, BMP and WebP are supported in bundles. The app does not download remote media or synchronize with a desktop genealogy service.

## Operation

[Backup and recovery runbook](RECOVERY.md) · [Test evidence and reproduction](TESTING.md)

This preview uses FastAPI, SQLite and a browser client. Keep your existing genealogy master until your own migration has been checked.

## Exploring family history

The full-width family tree shows up to three, five, seven or nine generations around a person, including siblings, their households and partners. Choose **Fit tree** to see the selected branch at once. Large trees can become hard to read at this scale. Press **/** to search, then **Escape** to dismiss the results. Search by name, select a relative to follow their branch, or open the highlighted card for details. Scroll or drag the canvas to explore, then use Center to return. Gold lines indicate partnerships. In Photos, filter by tagging status and search by title or person. Use the arrow keys to browse a selection, zoom in for details and use Fit to see the whole image.

**Research** is a private workspace for the owner. Open a record, choose **Edit record** and save. **History** shows prior field values. Stale saves are rejected. Copy any unsaved text before reloading. Search each category, open an entry and follow links between people, photos, events, citations, sources and notes. Research edits are independent of primary profile fields and GEDCOM exports. Regular GEDCOM imports project common events, notes and source references. Coverage varies by dialect.

For a matching Gramps interpretation of a MyHeritage import, first verify a database backup. Use only a trusted gzip-compressed Gramps XML export of that same tree with unique matching _UID attributes on all people and families and unchanged relative media paths. Replace 1 with the import number. Check the preview totals against Gramps before applying.

```sh
docker compose exec -T app python research.py 1 < tree.gramps
docker compose exec -T app python research.py 1 --apply < tree.gramps
```

This one-time supplement stores the indexed records in the archive database. It cannot replace an existing supplement. It does not import people, change original GEDCOM files or add Gramps-only metadata to GEDCOM exports. Establish the baseline below before editing a supplemented batch. Keep the Gramps master and database backups.

## Two-way research sync

This is an operator-run bridge between the matching MyHeritage batch described above and a closed SQLite Gramps Desktop tree. It requires the Gramps Flatpak on Linux, Python 3, a trusted SSH host with Docker access, and the deployment under `~/Containers/boughmark`. No desktop database is mounted into the web service.

First confirm both backups and the matching import, then close Gramps and pause browser edits. Preview without writes, then apply. Run the same pair whenever you want to exchange edits. The initial link requires the unchanged matching Phase 7 projection. Keep the desktop tree closed until verification completes.

```sh
python3 gramps_sync.py /absolute/path/to/grampsdb/TREE user@studio --batch 1
python3 gramps_sync.py /absolute/path/to/grampsdb/TREE user@studio --batch 1 --apply
```

- Existing events support type, description, simple Gregorian dates and existing places. Sources support title, author, publication and abbreviation. Citations support page, simple date and confidence. Edit plain note text directly. For formatted notes append text here or edit the original in Gramps. Handle complex dates in Gramps.
- The bridge compares stable Gramps identifiers and the last shared values. Different fields merge. Divergent edits to the same field stop the batch and report the research category, entry number and field. Preserve both drafts, reconcile in both applications and retry. A change to record membership or identity needs separate review. Never reimport to resolve conflicts.
- Gramps writes are rehearsed on a private copy and committed with the Gramps API. Before writing, the bridge requests a Studio snapshot and saves a verified desktop copy in `~/Documents/Boughmark-recovery` when needed. Protect these files as sensitive. The two databases have separate transactions. After interruption keep both backups, run preview again, check any conflicts and repeat until no differences remain. Reload Research to refresh the browser.
- Only the four research categories participate. Creation, deletion, primary profile fields, relationships, media, unrelated imports and continuous background sync are outside this bridge. Preserve database backups for research revisions. GEDCOM bundles still carry the original imported evidence.

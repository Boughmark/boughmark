# Release notes

## v0.6.0-alpha

- Choose **Entire tree** in the generation menu to see every profile available to your account, including unlinked people. Large trees open as an overview. Hover over a marker to see the name or select it to zoom in.
- At reading zoom, use **−** and **+** on cards to fold and reopen a parent or child branch. Search reveals a hidden person. **Expand all** restores every branch and **Fit tree** fits the current selection.
- The view choice is saved per account. Folded branches are temporary and reset when you switch generation ranges or reload. Folding does not edit relationships or change sharing permissions.
- Large families can have crossing lines. A gap at a crossing distinguishes it from a junction. Trees with complex partnerships or inconsistent generation records may not display every link. Open a profile to inspect recorded relationships.
- Back up your archive, check out the tag and run `docker compose up -d --build`. No schema migration is required.

## v0.5.0-alpha

- The family tree now follows both partners’ families and expands side branches to show more siblings, aunts, uncles, cousins and descendants within your generation range.
- Wider trees switch to smaller cards. The count shows people in the current branch, including those outside the screen. Choose **Fit tree** for an overview or drag to explore at your preferred zoom.
- Some side branches stop where they would split a couple. Select a relative to follow their branch. **Home** returns to your saved starting person.
- This update preserves your archive, home person, zoom and generation range. Back up your archive, check out the tag and run `docker compose up -d --build`.

## v0.4.2-alpha

- Family branches now curve gently at the outer corners. Straight links and shared junctions stay straight so you can follow a child back to their parents.
- Finer branch lines and slightly stronger partner links improve readability in both light and dark themes.
- This visual update keeps your saved home person, zoom and generation range. No database migration is required.
- To upgrade, back up your archive, check out this tag and run `docker compose up -d --build`. Refresh the tree to load the new styling.

## v0.4.1-alpha

- Set the generation range and adjust zoom with **+** or **−**. Boughmark saves both to your account and opens on your home person at the next sign-in, even on another device.
- **Fit tree** gives a temporary overview. **Center** restores your preferred zoom around the current selection. **Home** returns to your saved person.
- Previous releases did not store view settings. Choose them once after upgrading. Until then the tree uses automatic zoom and up to seven generations.
- Back up your archive and rebuild the containers with Docker Compose. Startup adds the view preference table automatically.

## v0.4.0-alpha

- Choose **Set as home person** on a profile to center the tree there after every sign-in. Use **Home** to return after exploring, or **Center** to recenter the current selection.
- Each account has its own choice. Clearing it restores automatic selection. Viewers can choose only shared profiles and lose the preference if sharing stops.
- Back up the archive before upgrading. Rebuild the containers with Docker Compose. Startup adds the preference table automatically and existing accounts keep automatic selection until they choose a profile.

## v0.3.2-alpha

- Keep siblings on their own side of a couple when the partner’s parents are visible. This prevents a sibling line from running through the partner’s branch.
- Position each parent group above its children and reserve space for neighboring families.
- Added a browser regression test for adjacent family branches with siblings and partners at different zoom levels.

Verify a [backup](RECOVERY.md), rebuild with `docker compose up -d --build --wait` and refresh the browser. The layout change requires no data migration.

## v0.3.1-alpha

- Fixed a stray line at parent-child junctions. A child centered beneath a couple now connects with one vertical stroke.
- Draw family branches with separate horizontal and vertical lines. Omit empty segments and keep centers aligned at fractional zoom.
- Added browser regression checks for centered children and large sibling groups across zoom levels.

Verify a [backup](RECOVERY.md), rebuild with `docker compose up -d --build --wait` and refresh the browser. No database migration or changes to family records are required.

## v0.3.0-alpha

- Explore a full-window family tree with compact portraits, life years, partner branches, siblings and their descendants. Select up to three, five, seven or nine generations.
- Search from the toolbar or press `/`. Results appear on demand. Use **Fit tree** for an overview or **Center** to return to the selected person.
- Choose either sign-in method without expanding a section. Passkey and password with two-factor authentication appear side by side on desktop and stack on phones.
- Open the avatar for account status, appearance, security and sign-out controls.

Verify a [backup](RECOVERY.md), rebuild with `docker compose up -d --build --wait` and sign in again. No database migration or passkey re-enrollment is required.

## v0.2.2-alpha

- Sign in with a passkey as the primary action on archives with registered keys. Select the button to open the browser prompt. Password and authenticator sign-in remains available and opens automatically after cancellation.
- Refresh the passkey offer when returning to an older login tab.
- Open the top-right account avatar for Light, Dark, Security and Sign out. The theme is remembered on this browser.

Verify a [backup](RECOVERY.md), then rebuild with `docker compose up -d --build --wait`. Sign in again after restart. Existing passkeys need no re-enrollment.

## v0.2.1-alpha

- Open directly on the tree after ordinary sign-in. Incomplete accounts see a small setup reminder beside Security.
- Review remaining recovery codes without replacing them. Saving new codes returns to Security.
- See confirmation after passkey registration, review usage, name a passkey and remove individual keys. Existing passkeys continue working.
- Improve dialog contrast in dark mode.

Verify a [backup](RECOVERY.md), then rebuild both services with `docker compose up -d --build --wait`. Sign in again after restart.

## v0.2.0-alpha

- Sign in directly to the family tree. Dark mode is the default. Use the sun or moon to remember a different appearance on this browser.
- Follow a single branch from a couple to their children. Zoom, pan and select relatives to explore.
- Use **Connections** as the owner to review possible duplicates and co-parents or invite another family to compare a GEDCOM privately. Review decisions never merge records.
- Choose **Create my family tree** for first setup. Scan the 2FA QR code or copy the setup key into a trusted authenticator. Saving recovery codes takes you back to Security to add a passkey.

Before upgrading, verify a database backup and retain the previous release. Rebuild both services with `docker compose up -d --build --wait`. Existing owners sign in again after restart. See the [installation and comparison guide](README.md) and [recovery instructions](RECOVERY.md).

## v0.1.0-alpha

First public source preview. Run with Docker Compose on a trusted host and start with the fictional Orchard fixture. This release has no hosted family database.

- Browse up to five generations at a time, search people, tag photographs and download original image files.
- Review likely duplicates and import or export GEDCOM 5.5.1 and 7 with media bundles.
- Edit events, notes, sources and citations as the owner. Review earlier values and manually reconcile supported research fields with a matching Gramps Desktop tree.
- Enroll an authenticator and passkeys, issue scoped invitations and save recovery codes. Verify a local SQLite snapshot before upgrades.

### Before using family data

Keep your original tree and media. GEDCOM is not a full database backup. Research revisions are separate from GEDCOM export. Sync excludes record creation, deletion, people, links and photos. Viewers share one selection. Local snapshots need separate encrypted off-site storage.

Read [installation](README.md), [private HTTPS](GATEWAY.md), [recovery](RECOVERY.md) and [security reporting](SECURITY.md). For an existing installation, verify a snapshot and keep the previous source and settings before rebuilding. Test recovery on an isolated volume.

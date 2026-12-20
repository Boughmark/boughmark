# Release notes

## v0.1.0-alpha

First public source preview. Run with Docker Compose on a trusted host and start with the fictional Orchard fixture. This release has no hosted family database.

- Browse up to five generations at a time, search people, tag photographs and download original image files.
- Review likely duplicates and import or export GEDCOM 5.5.1 and 7 with media bundles.
- Edit events, notes, sources and citations as the owner. Review earlier values and manually reconcile supported research fields with a matching Gramps Desktop tree.
- Enroll an authenticator and passkeys, issue scoped invitations and save recovery codes. Verify a local SQLite snapshot before upgrades.

### Before using family data

Keep your original tree and media. GEDCOM is not a full database backup. Research revisions are separate from GEDCOM export. Sync excludes record creation, deletion, people, links and photos. Viewers share one selection. Local snapshots need separate encrypted off-site storage.

Read [installation](README.md), [private HTTPS](GATEWAY.md), [recovery](RECOVERY.md) and [security reporting](SECURITY.md). For an existing installation, verify a snapshot and keep the previous source and settings before rebuilding. Test recovery on an isolated volume.

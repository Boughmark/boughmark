# Local recovery

The Compose app stores the database, originals, credentials and account permissions in `boughmark_archive`. The network-isolated backup container mounts it read-only and writes to `boughmark_backups`. It waits for the application health check. Every minute it checks whether a successful snapshot exists within the past 24 hours. Each new copy uses SQLite's online backup API, then a scratch restore, integrity checks, expected tables and relationship validation before atomic publication. Failed attempts retain previous snapshots and retry. The newest 14 successful copies are kept, including manual copies. Allow space for the retained copies and two temporary ones.

The recovery target is up to one day of changes during healthy operation. Run a manual backup after setup or major imports. There is no external alert, off-host replication or application-level encryption. Both volumes share one host and contain authentication data. Protect storage with host encryption and restricted access. Never put copies in source control. The image and Compose definitions are separate from archive data.

```sh
docker compose ps
docker compose logs --tail 10 backup
docker compose exec -T backup python backup.py now
docker compose exec -T backup python backup.py check
```

## Restore drill

Use a fresh volume on a trusted host with the current app image. This example assumes the default project name. Restore refuses an existing database. To choose another snapshot, append its filename to the restore command. Do not start a second production identity or replace the active volume.

```sh
scratch=$(docker volume create)
docker run --rm --network none -v boughmark_backups:/backups:ro -v "$scratch:/data" boughmark-app python backup.py restore
docker run --rm --network none -v "$scratch:/data:ro" boughmark-app python -c "import sqlite3; db=sqlite3.connect('file:/data/archive.db?mode=ro',uri=True); print(db.execute('pragma integrity_check').fetchone()[0])"
```

Remove only the scratch volume after verification. For a real recovery, stop writes, preserve the current volumes, test a restored copy offline and review which users, invitations and recovery credentials existed at the recovery point. Restoring can reactivate revoked access. Revoke stale memberships and invitations, rotate recovery codes, and recheck all sharing settings before reconnecting. Use the same WebAuthn relying party and compatible image. Never use Compose down with volume deletion on the live stack.

Run the isolated application drill after schema changes and at least quarterly. The automated test signs into a separate restored synthetic instance, compares accounts, files, people, links and tags and writes a new record to confirm isolation. Keep production restores restricted to authorized recovery work.

For private HTTPS deployments, see [gateway storage and scheduling](GATEWAY.md). The named-volume examples above apply to the loopback preview.

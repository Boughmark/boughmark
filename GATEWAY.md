# Private HTTPS deployment

Keep the default Compose project for local development. For a private server, use a dedicated installation directory and an existing Docker network containing only the trusted reverse proxy. Use Docker Compose with support for the !reset tag.

1. Choose one durable HTTPS hostname with valid DNS, a trusted TLS certificate and private routing. Do not publish the origin port. Restrict connectivity to authorized networks. Keep the same hostname for passkeys.
2. Place the application release in an empty directory. Create a private snapshots directory writable by the non-root backup process. Set ARCHIVE_HOST (plain DNS name) and GATEWAY_NETWORK (existing Docker network) in the deployment environment. Copy compose.gateway.yaml to compose.override.yaml. Check the merged configuration for an empty published port list and a snapshots bind mount at /backups before starting.
3. Run `docker compose up -d --build --wait`. Route the exact HTTPS host to `boughmark-web:8000` on the gateway network. Preserve Host and Origin, disable shared caching and do not log bodies, cookies or credentials. Verify the unauthenticated archive returns 401 and the first-owner enrollment endpoint rejects unapproved requests.
4. Choose **Create my family tree** in your own browser. On the trusted server, in the installation directory, run `docker compose exec app python approval.py` and enter the number from that browser within five minutes. Return to the same browser and continue. The number identifies the browser request. Approval requires container console access. Never authorize a number sent by someone else.
5. Set up the owner authenticator, passkey and recovery codes. Use **Security → Family access** for individual invitations. Network access alone does not grant archive access.

HTTPS deployments always require console approval for first setup. Session and challenge cookies use Secure, HttpOnly, SameSite Strict and the host-only cookie prefix. Restarting the process invalidates outstanding challenges.

The gateway backup service checks for a verified snapshot at least every six hours and retains 14 copies. Include the snapshots directory and release files in a separate encrypted off-site backup job. Never back up a running database by ordinary file copy. Test the remote restore in isolation. Follow [recovery instructions](RECOVERY.md) with the snapshots bind mounted read-only at /backups instead of the local preview's named backup volume. Do not roll back a live database in place.

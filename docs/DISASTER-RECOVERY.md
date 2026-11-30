# Disaster recovery (PRD §37.4)

What we promise, what breaks the promise, and the commands that fix it. Written so the person on
call at 3am does not have to read the code.

## Targets

| Loss | Target | How it is met |
| --- | --- | --- |
| Database | RPO ≤ 24 h, RTO ≤ 1 h | nightly `pg_dump`, restore drill below |
| Media | RPO ≤ 24 h | bucket versioning (S3) or nightly `uploads-*.tar.gz` (disk) |
| Wallet and payout ledger | RPO 0 | lives in the database; every movement is a row, never a mutable balance |
| Config and secrets | RPO 0 | `.env` kept in a password manager, never only on the box |
| Code | RPO 0 | GitHub plus the tagged images in GHCR |

A tighter database RPO needs WAL archiving (managed Postgres, or `archive_command` to object
storage). Until that exists, the honest number is 24 hours.

## What is backed up, and where

| Item | Script | Output |
| --- | --- | --- |
| Postgres | `scripts/backup.sh` | `backups/db-<stamp>.dump` (custom format) |
| Local media | `scripts/backup.sh` | `backups/uploads-<stamp>.tar.gz` |
| Object storage | bucket policy | versioning plus cross-region replication |
| Redis | none, on purpose | cache and pub/sub only; a cold start costs one cache miss |

Run the script from cron on the host and copy the files off the box. A backup that only exists on
the machine that died is not a backup:

```cron
15 2 * * * cd /srv/qisso && BACKUP_DIR=/mnt/backups ./scripts/backup.sh >> /var/log/qisso-backup.log 2>&1
30 2 * * * aws s3 sync /mnt/backups s3://qisso-dr/backups --delete --storage-class STANDARD_IA
```

## Restore, step by step

```bash
# 1. Stop the writers. Nothing may write while the database is being replaced.
cd /srv/qisso
docker compose -f docker-compose.prod.yml stop api web

# 2. Put the schema and data back.
docker compose -f docker-compose.prod.yml start db
docker compose -f docker-compose.prod.yml exec -T db \
  pg_restore -U qisso -d qisso --clean --if-exists < backups/db-20261124-021500.dump

# 3. Media, only when the files live on disk.
docker compose -f docker-compose.prod.yml run --rm api \
  sh -c 'rm -rf /data/uploads/* && tar -xzf - -C /data/uploads' < backups/uploads-20261124-021500.tar.gz

# 4. Bring the API up alone first, so the queue can settle before readers arrive.
docker compose -f docker-compose.prod.yml up -d api
curl -fsS http://localhost:4000/health

# 5. Web last.
docker compose -f docker-compose.prod.yml up -d web
```

`scripts/restore.sh` wraps steps 1–3 and takes the two file paths.

### After every restore

1. `GET /v1/admin/jobs` — the queue replays anything that was `PENDING` at the time of the dump.
   Jobs that were `RUNNING` are handed back by the lease, so nothing is silently dropped.
2. `GET /v1/admin/analytics` — coins credited, coins paid out and pending payouts must match what
   finance has on paper for the last closed period.
3. `GET /metrics` — `qisso_jobs_failed` should be 0; anything else means a handler is unhappy with
   the restored data.
4. Re-run one settlement in dry form before the next payday: the handler refuses a period that is
   already paid, so a double payment cannot happen, but the numbers must still add up.

## Failure playbooks

### The database is gone

1. Provision Postgres, restore the newest dump.
2. Deploy the previous image tag (`IMAGE_TAG=<version>`) rather than `latest`, so the schema and
   the code are known to match.
3. If the dump predates a migration, run `prisma migrate deploy` before starting the API.

### Redis is gone

Nothing to restore. The API reconnects, the cache refills, sockets reconnect on the client's own
retry. Expect a burst of database reads for one cache window and dropped realtime events during
the outage.

### Object storage is unavailable

Uploads fail with a 5xx; reads of already-published media fail at the CDN. Set the bucket's
lifecycle and versioning first — a deleted object is recoverable from a version, a deleted bucket
is not.

### A bad release

```bash
cd /srv/qisso && IMAGE_TAG=<previous version> docker compose -f docker-compose.prod.yml up -d
```

Migrations are the one thing a rollback cannot undo. Write them additively (new column nullable,
new table, no renames in the same release as the code that uses it) so the previous image keeps
working against the newer schema.

### Data corruption with no clean backup

1. Take a dump of the broken database anyway — evidence, and often the only source of the rows
   that are still good.
2. Restore the last good dump into a scratch database.
3. Replay the gap from the append-only tables: `CoinTransaction`, `AuthorEarning`,
   `PayoutRequest`, `AuditLog` all record what happened, with timestamps.

## Drills

A recovery plan nobody has run is a guess. Quarterly, on a scratch host:

- [ ] Restore yesterday's dump into an empty Postgres and boot the API against it.
- [ ] Log in, open a story, buy a chapter, confirm the wallet moved by the expected amount.
- [ ] Kill the worker mid-sweep (`docker compose stop worker`), restart it, confirm the queue
      drained and no story was published twice.
- [ ] Revoke the S3 key, confirm uploads fail loudly and the rest of the API keeps serving.
- [ ] Record the time each step took; if the total exceeds the RTO above, fix the slowest step.

# Deployment

## 1. API

Environment (`apps/api/.env`, see `.env.example`):

| Variable | Purpose |
| --- | --- |
| `PORT`, `HOST` | Listen address, default `4000` / `0.0.0.0` |
| `DATABASE_URL` | `file:./dev.db` locally, a Postgres URL in production |
| `JWT_SECRET` | Signing key for access tokens, at least 32 random bytes |
| `DATA_ENCRYPTION_KEY` | AES key for PAN and bank details (32 bytes, base64 or hex) |
| `PAN_HASH_PEPPER` | Extra secret mixed into the PAN hash used for duplicate checks |
| `CORS_ORIGIN` | Comma-separated list of allowed web origins |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Payments |
| `ALLOW_DEV_PAYMENTS` | Must be `false` in production |
| `KYC_AUTO_VERIFY` | `false` in production, so KYC goes to manual review |

Build and run:

```bash
npm ci
npm run build -w @qisso/shared
npm run build -w @qisso/api
npm run db:push -w @qisso/api     # or: prisma migrate deploy
node apps/api/dist/server.js
```

### One-command self-hosting (Docker Compose)

```bash
cp apps/api/.env.example .env      # then set JWT_SECRET, DATA_ENCRYPTION_KEY, PAN_HASH_PEPPER
docker compose up -d --build       # db (Postgres 16) + api + web on :8080
```

The API image ships with the SQLite schema and flips the Prisma provider to `postgresql`
at boot when `DB_PROVIDER=postgresql`, so the same image runs locally and in production.
`/api/*` is proxied by nginx to the API container, which keeps CORS simple.

### Production stack

`docker-compose.prod.yml` is the stack that actually goes live: Postgres, the API and the web
container, plus a backup loop. Only the web port is published; the API and database stay on the
compose network and nginx proxies `/api/` to the API container, so the browser talks to one origin.

```bash
cp apps/api/.env.example .env
# fill in: POSTGRES_PASSWORD, JWT_SECRET, DATA_ENCRYPTION_KEY, PAN_HASH_PEPPER,
#          APP_URL, CORS_ORIGIN, RAZORPAY_*, MAIL_PROVIDER/RESEND_API_KEY,
#          SMS_PROVIDER/MSG91_*, SENTRY_DSN
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml ps      # api and web must report healthy
```

Differences from the development compose file:

| | dev (`docker-compose.yml`) | prod (`docker-compose.prod.yml`) |
| --- | --- | --- |
| Ports | API `4000`, web `8080` | web only (`WEB_PORT`, default `8080`) |
| Media | container filesystem | named volume `uploads-data` at `/data/uploads` (`UPLOADS_DIR`) |
| Demo shortcuts | allowed | `ALLOW_DEMO_AUTH=false`, `ALLOW_DEV_PAYMENTS=false`, `KYC_AUTO_VERIFY=false` |
| Backups | none | `backup` service, daily dump + media tarball, 14-day retention |
| Health | none | API `/health` and web `/` healthchecks gate `depends_on` |

Put TLS in front of the published port: Cloudflare (proxied, "Full (strict)") or Caddy on the host.
`APP_URL` and `CORS_ORIGIN` must be the public HTTPS origins, otherwise verification links and
OAuth redirects point at localhost.

### Backups and restore

The `backup` service writes `backups/db-<stamp>.dump` (custom format) and
`backups/uploads-<stamp>.tar.gz` every `BACKUP_INTERVAL_SECONDS` (default 24h), keeping
`BACKUP_KEEP_DAYS` (default 14). Copy `backups/` off the box — a volume on the same host is not a
backup.

```bash
./scripts/backup.sh                                     # manual dump, e.g. before a migration
./scripts/restore.sh backups/db-20260101-030000.dump backups/uploads-20260101-030000.tar.gz
```

Restore stops the API, `pg_restore --clean --if-exists`, replaces the media volume, then starts the
API again. Rehearse this once on staging before you need it.

### Moving to Postgres

1. Change `provider` in `apps/api/prisma/schema.prisma` to `postgresql`.
2. Point `DATABASE_URL` at a real Postgres database.
3. `npx prisma migrate dev --name init` **against that Postgres** (the committed
   `20261126000000_baseline` is SQLite SQL and will not run on Postgres), commit the generated
   migration, then `npm run db:migrate:deploy -w @qisso/api` in CI/CD or on the server.

Until that migration exists the container entrypoint runs `prisma db push`, which is fine for a
single-instance launch but keeps no history and can drop columns on a destructive change. Once the
Postgres migration is in place, replace the entrypoint's `db push` with `prisma migrate deploy` so
deploys are reproducible.

SQLite has no real concurrency story; treat it as the local and demo backend only.

### Go-live checklist

- [ ] Postgres migration generated and committed; entrypoint switched to `migrate deploy`
- [ ] Secrets rotated: `JWT_SECRET`, `DATA_ENCRYPTION_KEY`, `PAN_HASH_PEPPER` (32+ chars each)
- [ ] `APP_URL`, `CORS_ORIGIN` set to the public HTTPS origin; TLS active
- [ ] Razorpay live keys + webhook registered at `https://<api>/payments/webhook`, signature verified
- [ ] RazorpayX current account funded, `RAZORPAYX_ACCOUNT_NUMBER` set, one ₹1 payout rehearsed
- [ ] Resend domain verified (SPF/DKIM) and a real reset mail received
- [ ] MSG91 DLT template approved and a real OTP received
- [ ] Sentry DSN set, one deliberate error visible in the dashboard
- [ ] `ADMIN_EMAILS` holds the real admin, `SUPER_ADMIN_EMAILS` the real super admin (it only
      bootstraps on sign-up, so register that account before launch); demo/seed users and test orders
      deleted
- [ ] Backups running, restore rehearsed on staging
- [ ] `ALLOW_DEV_PAYMENTS`, `ALLOW_DEMO_AUTH`, `KYC_AUTO_VERIFY` all false
- [ ] Legal pages (terms, privacy, refunds) carry the real entity and grievance officer
- [ ] Uptime monitor on `/health` and a spend alert on the Razorpay dashboard

## 2. Web

```bash
npm run build -w @qisso/web      # emits apps/web/dist
```

Serve `apps/web/dist` as static files and point `VITE_API_URL` at the API before building. Because
the app uses client-side routing, rewrite unknown paths to `index.html`.

## 3. Mobile

```bash
cd apps/mobile
npx expo start                    # development
npx eas build -p ios --profile preview      # see apps/mobile/eas.json
npx eas build -p android --profile production
npx eas submit -p ios                       # store upload
```

Push needed `expo-notifications`; the device token is registered on sign-in and removed
on sign-out (`apps/mobile/src/push.ts`). Notifications require a development or store
build — the Expo Go client hands out no push token.

Set `expo.extra.apiUrl` in `app.json` to the public API URL before building. `expo-secure-store`
holds the JWT on device; no token is ever written to AsyncStorage.

**In-app purchases.** Google Play and the App Store both require their own billing for digital
goods consumed inside the app, which includes coin packs. Two honest options: sell coins on the web
only and keep the apps read-and-spend, or add a store billing layer (RevenueCat or native IAP) and
verify those receipts server-side. Decide this before submitting, not after review rejection.

## 4. Desktop

```bash
npm run build -w @qisso/web
npm run package -w @qisso/desktop # electron-builder → dmg / nsis / AppImage
```

The shell loads the bundled web build, so rebuild it with the production `VITE_API_URL` first.
Sign the Windows installer and notarise the macOS build, otherwise Gatekeeper and SmartScreen block
the download for ordinary users. Per-platform release steps live in [PLATFORMS.md](PLATFORMS.md).

The packaged app loads the web bundle from `resources/web`, so build the web app first. The renderer
runs with `contextIsolation`, `sandbox` and no Node integration.

## 4b. Platform services (PRD §37.3, §37.4)

Everything below is optional. With none of it set the stack runs on one box: memory cache,
in-process worker, media on disk. Each row is a setting, not a code change.

### Redis

```bash
# docker-compose.prod.yml already ships one and points the API at it.
REDIS_URL=redis://redis:6379
REDIS_KEY_PREFIX=qisso:
```

With Redis the analytics board's 60-second cache is shared between nodes, and a socket connected
to node A hears an event raised on node B. Without it, both fall back to the process. `GET
/admin/analytics?refresh=1` bypasses the cache; nothing else needs to know.

### Object storage

```bash
STORAGE_DRIVER=s3
S3_BUCKET=qisso-media
S3_REGION=auto                 # AWS: ap-south-1
S3_ENDPOINT=                   # R2/MinIO only
S3_ACCESS_KEY_ID=
S3_SECRET_ACCESS_KEY=
S3_PUBLIC_URL=https://cdn.example.com   # CDN in front of the bucket
S3_FORCE_PATH_STYLE=true       # R2 and MinIO need path style
```

Uploads go straight to the bucket and the API answers with the CDN URL. `GET /api/uploads/<file>`
redirects to the object instead of streaming it, so media traffic never touches the API. Give the
bucket public read (or put a CDN in front) and set a lifecycle rule for anything unused.

### Background worker

```bash
JOBS_INLINE=false      # API stops running sweeps in its own process
npm run worker         # or: node dist/worker.js
```

Run exactly one worker per environment; more is safe (the queue claims rows with a
compare-and-set) but buys nothing unless sweeps get slow. Watch queue depth on `/metrics`
(`qisso_jobs_pending`, `qisso_jobs_failed`) and read `GET /admin/jobs` when it climbs.

### Monitoring and logs

```bash
METRICS_TOKEN=<long random>     # /metrics then needs "Authorization: Bearer <token>"
LOG_SHIP_URL=https://collector.example.com/logs
LOG_SHIP_TOKEN=<token>
SENTRY_DSN=
ALERT_WEBHOOK_URL=
```

Prometheus scrape config:

```yaml
scrape_configs:
  - job_name: qisso-api
    metrics_path: /metrics
    authorization:
      credentials: <METRICS_TOKEN>
    static_configs:
      - targets: ['api:4000']
```

The endpoint is plain Prometheus text: `qisso_http_requests_total` and
`qisso_http_request_duration_seconds` per route pattern, plus gauges for queue depth, live
sockets, RSS and uptime.

### Release pipeline

`.github/workflows/release.yml` runs on a `v*` tag (or by hand):

1. `images` builds and pushes `ghcr.io/<owner>/<repo>/api:<version>` and `.../web:<version>`.
2. `deploy` SSHes to `DEPLOY_HOST`, runs `docker compose -f docker-compose.prod.yml pull api web`
   with `IMAGE_TAG=<version>`, then `up -d`.
3. A health check loops on `GET $HEALTH_URL/health` until it reports `{"status":"ok"}`.

Secrets: `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY`, `STAGING_DEPLOY_PATH`,
`PRODUCTION_DEPLOY_PATH`, `HEALTH_URL`. Put required reviewers on the `production` environment so
a tag cannot reach production without approval.

Rollback is a redeploy of the previous tag:

```bash
cd /srv/qisso && IMAGE_TAG=1.2.2 docker compose -f docker-compose.prod.yml up -d
```

### Scaling out

| Symptom | Change |
| --- | --- |
| CPU on the API process | second API container behind nginx, `REDIS_URL` set |
| Sweeps delaying requests | `JOBS_INLINE=false` plus one `worker` container |
| Media bandwidth on the API | move to S3 + CDN, keep the API for JSON |
| Analytics queries slow | Postgres read replica (Prisma `?pgbouncer=true`), cache stays on Redis |

## 5. Payments checklist

- Razorpay webhook URL: `POST https://api.example.com/payments/webhook` with the same
  `RAZORPAY_WEBHOOK_SECRET` used by the API.
- Webhooks are verified against the raw request body; do not put a body-parsing proxy in front that
  rewrites JSON.
- Coin credits happen only in the webhook handler, never in the browser redirect.
- Replay a real sandbox payment before launch and confirm `Wallet` and `CoinTransaction` agree.

## 6. Before launch

- [ ] `ALLOW_DEV_PAYMENTS=false`, `KYC_AUTO_VERIFY=false`
- [ ] Rotate `JWT_SECRET`, `DATA_ENCRYPTION_KEY`, `PAN_HASH_PEPPER` out of any demo values
- [ ] Rate limits enabled in front of auth and payment routes
- [ ] Admin account created and moderation queue staffed
- [ ] Privacy policy, terms and grievance officer published (IT Rules 2021)
- [ ] Ad unit IDs replaced with production AdMob units

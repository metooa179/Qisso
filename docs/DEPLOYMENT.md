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

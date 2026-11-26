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

### Moving to Postgres

1. Change `provider` in `apps/api/prisma/schema.prisma` to `postgresql`.
2. Point `DATABASE_URL` at the database.
3. `npx prisma migrate dev --name init` locally, commit the migration, then `prisma migrate deploy`
   in CI/CD.

SQLite has no real concurrency story; treat it as the local and demo backend only.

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

## 4. Desktop

```bash
npm run build -w @qisso/web
npm run package -w @qisso/desktop # electron-builder → dmg / nsis / AppImage
```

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

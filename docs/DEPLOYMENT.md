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
npm run build -w @katha/shared
npm run build -w @katha/api
npm run db:push -w @katha/api     # or: prisma migrate deploy
node apps/api/dist/server.js
```

### Moving to Postgres

1. Change `provider` in `apps/api/prisma/schema.prisma` to `postgresql`.
2. Point `DATABASE_URL` at the database.
3. `npx prisma migrate dev --name init` locally, commit the migration, then `prisma migrate deploy`
   in CI/CD.

SQLite has no real concurrency story; treat it as the local and demo backend only.

## 2. Web

```bash
npm run build -w @katha/web      # emits apps/web/dist
```

Serve `apps/web/dist` as static files and point `VITE_API_URL` at the API before building. Because
the app uses client-side routing, rewrite unknown paths to `index.html`.

## 3. Mobile

```bash
cd apps/mobile
npx expo start                    # development
eas build -p ios / -p android     # production binaries
```

Set `expo.extra.apiUrl` in `app.json` to the public API URL before building. `expo-secure-store`
holds the JWT on device; no token is ever written to AsyncStorage.

## 4. Desktop

```bash
npm run build -w @katha/web
npm run package -w @katha/desktop # electron-builder → dmg / nsis / AppImage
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

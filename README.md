# कथा · Katha

A multi-language Indian storytelling platform: writers publish stories in Indian languages, readers
read them, and coins move value from readers to writers.

Built from the product spec in
[कथा ऐप PRD (प्रोडक्ट रिक्वायरमेंट डॉक्यूमेंट).md](./कथा%20ऐप%20PRD%20(प्रोडक्ट%20रिक्वायरमेंट%20डॉक्यूमेंट).md).

| Platform | Stack | Location |
| --- | --- | --- |
| API | Fastify 5 · Prisma · SQLite · JWT | `apps/api` |
| Web | React 18 · Vite · Tailwind · react-router | `apps/web` |
| iOS / Android | Expo Router · React Native | `apps/mobile` |
| Desktop | Electron shell around the web build | `apps/desktop` |
| Shared | Types, zod schemas, constants, i18n, `KathaClient` | `packages/shared` |

Everything is TypeScript. The API owns all state; every client talks to it through the same typed
`KathaClient`, so behaviour cannot drift between platforms.

## Quick start

```bash
npm install                       # installs all workspaces
npm run build -w @katha/shared    # clients import the built types
cp apps/api/.env.example apps/api/.env
npm run db:push                   # create apps/api/prisma/dev.db
npm run db:seed                   # demo writers, stories, chapters, coins

npm run dev:api                   # http://localhost:4000
npm run dev:web                   # http://localhost:5173
```

Mobile and desktop:

```bash
npm run dev:mobile                # Expo dev server (press i / a / w)
npm run dev:desktop               # Electron against the Vite dev server
```

Demo accounts created by the seed:

| Role | Email | Password |
| --- | --- | --- |
| Writer | `lekhak@katha.app` | `katha12345` |
| Reader (120 coins) | `pathak@katha.app` | `katha12345` |

## What works

- Email/password auth with reader and writer roles, JWT bearer tokens, bcrypt hashes.
- Story drafts, chapter editor, per-chapter coin price (0 = free), publish flow, Unicode slugs.
- Reader with font size and light/sepia/dark themes, progress tracking, resume in library.
- Likes, ratings, comments, follow author, search plus language and category filters.
- Coins: packs, Razorpay order creation, HMAC-verified webhook, dev capture, ledger of every entry.
- Premium chapters: body is withheld server-side until the reader unlocks it; 70/30 author split.
- Gifts (5/10/50 coins), author earnings summary, PAN KYC with encryption and hash-pepper checks.
- Payout requests with bank details, moderation reports and admin stats.
- Ads: in-list slot every 6 stories, chapter-end banner, interstitial every 3 chapters (3 min gap).

Not built yet, per the PRD: real author payouts (bank/UPI disbursement), translation between
languages, and the full copyright takedown workflow.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run build` | Builds shared, API and web |
| `npm test` | API test suite (vitest, 44 tests) |
| `npm run typecheck` | Typecheck every workspace |
| `npm run db:push` / `db:seed` | Sync schema / load demo data |
| `npm run dev:api` / `dev:web` | Local development servers |

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — data model, request flow, money invariants.
- [docs/API.md](docs/API.md) — every endpoint, auth requirement and error code.
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — moving from SQLite to Postgres, secrets, payments.

## Coin economy

Coins are the only currency, and the server is the only writer.

| Rule | Value |
| --- | --- |
| Packs | 50 / ₹49, 120 / ₹99, 300 / ₹199, 700 / ₹399 |
| Chapter price | 0–500 coins, set by the writer |
| Author share | 70% of coins spent, 30% platform |
| Gifts | 5, 10 or 50 coins, same split |

Balances are derived from an append-only `CoinTransaction` ledger; no client can set a balance.

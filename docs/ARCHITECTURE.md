# Architecture

## Shape of the system

```
apps/web (React)      apps/mobile (Expo)      apps/desktop (Electron → web build)
        \                   |                        /
         \                  |                       /
          └──────── packages/shared: QissoClient ──┘
                              |
                        HTTP + JWT
                              |
                        apps/api (Fastify)
                              |
                     Prisma → SQLite / Postgres
```

`packages/shared` holds the contract: domain types (`StorySummary`, `ChapterContent`,
`WalletSnapshot`…), zod input schemas, the language/category/economy constants, i18n strings and a
single `QissoClient` that every platform instantiates with its own base URL and token getter. A
change to a payload shape breaks all three clients at compile time instead of at runtime.

## Request flow

1. A client calls `QissoClient.<method>()`; the client adds `Authorization: Bearer <jwt>` when a
   token is available and serialises the body with zod-validated shapes.
2. Fastify routes (`apps/api/src/routes/*.ts`) validate input, then call a service
   (`apps/api/src/services/*.ts`) that owns the business rule.
3. Services read and write through Prisma and return plain view objects that match the shared
   types. Nothing from Prisma leaks to the wire.
4. Errors are thrown as `AppError` subclasses with a stable `code` (`insufficient_coins`,
   `chapter_locked`, `kyc_required`, `forbidden`…) and mapped to HTTP statuses by a single error
   handler registered before any route plugin. The handler must stay outside child plugins or
   Fastify encapsulation swallows it and everything becomes a 500.

## Data model

| Model | Purpose |
| --- | --- |
| `User` | Account, role (`READER` / `WRITER` / `ADMIN`), locale, password hash |
| `Wallet` | Cached balances per user, always rebuilt from the ledger |
| `CoinTransaction` | Append-only ledger: purchase, spend, earn, payout, refund |
| `CoinPack`, `PaymentOrder` | Catalogue and Razorpay order state (`CREATED`/`PAID`/`FAILED`) |
| `Story`, `Chapter`, `PremiumBody` | Content; premium chapter bodies live in a separate table so they cannot be selected by accident |
| `Unlock` | Reader × chapter entitlement, one row per purchase |
| `Like`, `Rating`, `Comment`, `Follow`, `ReadProgress` | Engagement, all unique-keyed per user |
| `Gift`, `AuthorEarning` | Reader gifts and the 70/30 split booked at the moment of spend |
| `Kyc`, `PayoutRequest` | PAN verification (encrypted number + peppered hash) and withdrawals |
| `Report` | Moderation queue with status transitions |

## Money invariants

- Coins only move through `services/commerce.ts`; every movement writes a `CoinTransaction` row in
  the same transaction as the balance update.
- Spending is all-or-nothing: check balance, insert unlock/gift, debit wallet, credit author
  earnings — inside one `prisma.$transaction`.
- Payments are trusted only after signature verification (`HMAC-SHA256` of the raw body with
  `RAZORPAY_WEBHOOK_SECRET`). Amounts are re-checked against the stored order; a mismatch is a 400.
- `ALLOW_DEV_PAYMENTS` enables `POST /payments/dev-capture` so demos work without a gateway. It must
  be `false` in production; the route returns 403 otherwise.
- Author share is computed once, from `ECONOMY.authorShare` (0.7), and stored on `AuthorEarning`, so
  later economy changes never rewrite history.

## Premium content

`GET /stories/:storyId/chapters/:index` never returns a premium body to a reader without an
`Unlock`. The response carries `locked: true`, the price and the metadata needed to render the
paywall. Unlocking is idempotent: a second unlock for the same chapter returns the existing
entitlement without charging twice.

## Ads

`AdSlot` and `InterstitialAd` in `apps/web/src/components/AdSlot.tsx` are placeholders for AdMob
(or any network). Placement policy comes from `ECONOMY`: one in-list slot after every six stories,
one banner at the end of a chapter, and an interstitial every three chapters with a minimum gap of
three minutes between ads. The mobile app reserves the same slots.

## Clients

- **Web** — Vite SPA, `react-router` routes, Tailwind design tokens in `tailwind.config.js`
  (ink/saffron/leaf palette, Fraunces display + Inter body, Noto families for Indian scripts).
  Auth state lives in `src/lib/auth.tsx`; reader preferences in `src/lib/reader-settings.ts`.
- **Mobile** — Expo Router file routes under `apps/mobile/app`, token in `expo-secure-store`
  (localStorage on web), same `QissoClient`. Screens mirror the web flow: discover, story, reader,
  library, wallet, writer desk.
- **Desktop** — Electron `main.cjs` loads the built web bundle from `resources/web` (or
  `QISSO_DEV_URL` in development) with `contextIsolation`, `sandbox` and no node integration in the
  renderer.

## Tests

`apps/api/test/*.test.ts` boot the real Fastify app against a throwaway SQLite database via
`buildApp()` and exercise HTTP endpoints end to end — no mocks of the database or the payment
webhook. Coverage spans auth, discovery, reading/unlocking, engagement and earnings.

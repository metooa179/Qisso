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

### Deployment shape (PRD §37.1)

The API is a **modular monolith**: one process, one deploy, but every domain lives in its own
folder and talks to the others through service functions, never by reaching into another
module's tables. That is what makes the split later a move, not a rewrite.

```
apps/api/src
├── modules/         one folder per domain: controller, service, plus its sweeps and helpers
│   ├── registry.ts  the list app.ts mounts; a module missing here is missing from the product
│   ├── stories/     stories, categories, publishing, translation, fan-out
│   ├── chapters/    chapter list, publish/unpublish, scheduling, access rules
│   ├── writer-studio/ drafts, previews, versions, chapter order
│   └── …            auth, users, wallet, coins, payments, library, social, comments, chat,
│                    moderation, reports, notifications, admin, analytics, ads, calling
├── lib/             infrastructure: db, auth, cache, storage, jobs, metrics, realtime
└── server.ts        process wiring: worker, realtime bus, graceful shutdown
```

A module owns its controller (HTTP), its service (business rules, the only place that writes
through Prisma) and any sweeps or handlers it runs. Controllers are mounted in one place —
`modules/registry.ts` — so `app.ts` never grows a list of imports, and `test/modules.test.ts`
fails if a folder with a controller is not in the registry.

The seams that already have a second implementation, so scaling out is configuration rather than
code:

| Concern | Single node (default) | Scaled out |
| --- | --- | --- |
| Cache | in-process Map | Redis (`REDIS_URL`) |
| Realtime | socket registry in one process | Redis pub/sub fan-out to every node |
| Background work | worker loop inside the API | `npm run worker` with `JOBS_INLINE=false` |
| Media | local `UPLOADS_DIR` | S3-compatible bucket + CDN (`S3_BUCKET`) |
| Search | SQL `LIKE` / Postgres trigram | OpenSearch when `OPENSEARCH_URL` is set |
| Database | SQLite for development | Postgres for production |

Every row above is optional. With none of them set, `docker compose up` still runs the whole
product on one box, which is the intended starting point.

## Request flow

1. A client calls `QissoClient.<method>()`; the client adds `Authorization: Bearer <jwt>` when a
   token is available and serialises the body with zod-validated shapes.
2. Fastify routes (`apps/api/src/modules/<domain>/controller.ts`) validate input, then call a
   service (`apps/api/src/modules/<domain>/service.ts`) that owns the business rule.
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

## API versioning (PRD §37.2, §40)

Every endpoint answers on `/api/v1/…`, on `/v1/…` (kept as an alias for apps already shipped) and on
its bare path. `rewriteUrl` in `app.ts` strips the prefix before routing, so there is one handler per
endpoint and no duplicated plugin registration (registering the websocket plugin twice breaks it).
The unversioned path answers with `Deprecation: true`, `Link: </api/v1/…>; rel="successor-version"`
and `X-API-Version: 1`, so a client can discover the versioned surface. `/health`, `/metrics` and
`/uploads/*` are infrastructure and are left unmarked.

`QissoClient` builds every request against `/api/v1`. A future `/v2` becomes a new branch in
`lib/versioning.ts` plus a second prefix in the client, while `/v1` keeps its old behaviour.

## Self-documenting API (PRD §40)

`collectRoutes()` in `src/lib/openapi.ts` hooks Fastify's `onRoute` **before the first route is
declared**, so `app.apiRoutes` is the real table rather than a hand-kept copy. Three readers share
it: the OpenAPI 3.1 document at `/openapi.json`, the offline viewer at `/docs`, and the contract
test.

- Tag = first path segment, so the document is grouped by module and a new module documents itself.
- Security is `bearerAuth` unless the route is in `PUBLIC_ROUTES` — the single allowlist of what a
  signed-out visitor may call.
- `test/api-contract.test.ts` compares the document against `app.apiRoutes` in both directions,
  probes every route without a token (protected routes must answer `401` or `403`, public ones must
  not answer `401`), and checks `/api/v1`, `/v1` and the bare path agree.

Handlers authenticate **before** parsing a body. Validation errors used to reach anonymous callers
first, which told them the payload shape and made a `400` look like a public route; `parse()` now
runs after `authenticate()`/`requireCapability()`/ownership checks.

## Real-time system (PRD §41)

One socket per signed-in client, and it only ever pushes. Every write — sending, typing, marking
read, joining, muting — still goes through REST, so permission checks, rate limits and the audit
trail live in one place instead of two.

- **Ticket handshake.** `POST /realtime/ticket` mints a 60-second JWT with `scope: 'realtime'`.
  The browser cannot set headers on a WebSocket, so the ticket travels in the query string; the
  scope is what stops it being replayed as a bearer token. `userFromToken(token, use)` rejects a
  ticket on the REST path and a session token on the socket path — both directions are tested.
- **Unauthorized connections** get `4401` before any state is touched: no ticket, expired ticket,
  signed-out session (`sid` revoked), bumped `sessionVersion`, suspended or deleted account.
- **Fan-out** is `RealtimeHub` (`lib/realtime.ts`): `userId → sockets`, so a reader with a phone and
  a laptop gets the event on both. `isOnline` reads the same map and presence is only shown to
  people who already have a direct thread with the user.
- **Events.** `ready` (with `serverTime`), `pong`, `presence`, `message.new`, `chat.typing`,
  `chat.delivered`, `chat.read`, `notification.new`, `call.signal`, `call.ended`, the
  `group.*` membership events, and `admin.report` for the moderation queue.
- **Delivery vs read.** `chat.delivered` means a socket of theirs was open when the message went
  out; `chat.read` is a separate event, sent when they open the room. A tick that fills in keeps
  meaning what it says.
- **Typing** is a REST call throttled to one frame per four seconds with a three-second clear, so a
  fast typist costs one request per phrase rather than one per keystroke.
- **Rate limiting.** The socket is push-only, so any burst is a broken client or an abuser: 30
  frames per 10 seconds, then `4429`.
- **Reconnection.** The client reconnects with a fresh ticket and refetches the open room on
  `ready`; nothing replays from the server, so a gap in the socket never turns into a gap in the
  conversation.
- **Admin events** are addressed by capability (`broadcastToStaff(event, 'MODERATION')`), so a
  finance socket never receives a moderation payload.

## Background jobs (PRD §37.2)

Scheduled publishing and monthly settlement used to be `setInterval` calls inside the API process:
a restart mid-run forgot the work, and two API nodes would both run it. They are rows in `Job` now.

- `services/jobs.ts` owns the queue: `enqueue`, `runDueJobs`, `startWorker`, `requeueStale`.
- The claim is a compare-and-set on `status`, so two workers racing for one row produce one run.
- A failure is retried with exponential backoff (`15s × 2ⁿ`, capped at an hour) and parked in
  `FAILED` once `maxAttempts` is spent, where `/admin/jobs` shows it.
- A worker that dies mid-job leaves a `RUNNING` row; the lease (`JOBS_LEASE_MS`) hands it back.
- Periodic kinds (`content.sweep` every 5 minutes, `payouts.settle` every 6 hours) are enqueued
  with `dedupe`, so a restart does not stack a hundred copies of the same sweep.
- Handlers are idempotent: the sweeps only touch rows that are still `DRAFT` and due, and
  settlement refuses to pay a period it has already paid.

`GET /admin/jobs` reports waiting/running/failed counts, the oldest pending row and the last ten
failures. `POST /admin/jobs/:id/retry` requeues a failed row, `POST /admin/jobs/run` drains the
queue now. Both are surfaced in `/admin` → क़तार (`JobsPanel`), so answering "is the sweeper
running?" does not need a shell.

## Monitoring (PRD §37.4)

- `lib/metrics.ts` is a small Prometheus registry: counters and histograms, labelled by route
  pattern (`/stories/:slug`), never by id.
- `GET /metrics` renders it plus gauges for queue depth, live sockets, RSS and uptime. Set
  `METRICS_TOKEN` to require a bearer token.
- Errors go to Sentry when `SENTRY_DSN` is set; `ALERT_WEBHOOK_URL` receives the alert payload.
- Logs are pino JSON on stdout. Set `LOG_SHIP_URL` and the same lines are batched as NDJSON to a
  collector, so several nodes land in one place. The buffer is bounded: a dead collector costs
  lines, not memory.

## Tests

`apps/api/test/*.test.ts` boot the real Fastify app against a throwaway SQLite database via
`buildApp()` and exercise HTTP endpoints end to end — no mocks of the database or the payment
webhook. Coverage spans auth, discovery, reading/unlocking, engagement and earnings.

`modules.test.ts` walks `src/modules`, checks every folder that ships a controller is mounted
through the registry, and prints the route table so a split that drops a route fails loudly.

`architecture.test.ts` covers the version prefix and its deprecation headers, the metrics output,
and the queue's claim/retry/lease/dedupe behaviour. `platform-services.test.ts` covers the cache
drivers, the disk and S3 storage drivers (S3 against a local HTTP server that records the PUT) and
the log shipper.

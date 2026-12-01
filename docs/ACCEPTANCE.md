# Acceptance walk — is every promised user path actually wired?

`npm run acceptance` starts no servers. It talks to a running API (default
`http://localhost:4000`) and walks the paths the product promises, one request
per promise, printing `✓` or `✗` for each. It creates its own reader, writer,
story and chapters, so it can be run against a dev box as often as needed.

```bash
npm run dev:api            # terminal 1
npm run acceptance         # terminal 2
npm run acceptance -- http://localhost:4100   # another host
```

Last full run against `http://localhost:4000` (dev SQLite): **27 / 27 passed**.

## What each check proves

| # | Promise | Route exercised | Evidence collected |
| --- | --- | --- | --- |
| 1–2 | Reader and writer can register | `POST /auth/register` | user id, session token |
| 3 | Login with the password just chosen | `POST /auth/login` | access token |
| 4 | Profile create/update | `PATCH /me`, `GET /me` | display name and username read back |
| 5 | Writer creates a story | `POST /stories` | story id |
| 6 | Writer drafts and publishes chapters | `POST /stories/:id/chapters` ×12 | 12 published chapters, one pricey |
| 7 | Story goes live | `POST /stories/:id/publish` | status `ONGOING` |
| 8 | Reader reads a chapter | `GET /stories/:id/chapters/1` | body length |
| 9 | Reading progress is saved | `POST /stories/:id/progress`, `GET /me/history` | percent `62` came back |
| 10 | Search and categories | `GET /search?q=`, `GET /categories` | 46 categories, romance present |
| 11 | Library collects what was read | `GET /me/library` | story on the shelf |
| 12 | Social post, like, comment | `POST /posts`, `/like`, `/comments`, `GET /posts` | counts `1` / `1` |
| 13 | Follow system | `POST /users/:id/follow`, `GET /users/:id/following` | edge exists |
| 14 | Coin purchase and wallet | `GET /coin-packs`, `POST /payments/orders`, `POST /payments/dev-capture`, `GET /wallet`, `GET /wallet/transactions` | balance `50`, one ledger row |
| 15 | Paywall holds before payment | `GET /stories/:id/chapters/11` | `locked=true` |
| 16 | Premium unlock credits the writer | `POST /chapters/:id/unlock`, `GET /earnings` | author coins `0 → 21` (70% share of 30) |
| 17 | KYC, payout account, payout guards | `POST /kyc`, `PUT /payout-account`, `POST /payouts` | KYC `VERIFIED`, floor refused at 10 coins, 7-day hold refused at 100 |
| 18 | Subscription | `GET /membership/plans`, `POST /membership` | membership `ACTIVE` |
| 19 | Rewarded ads need the network's signature | `GET /ads/config`, `POST /ads/reward/claim`, `GET /ads/ssv` (unsigned) | claim nonce issued, unsigned callback `403` |
| 20 | Meera answers and remembers | `POST /support/chat`, `GET /support/history` | intent `coins`, turn saved |
| 21 | Private and group messaging | `POST /chat/rooms`, `POST /chat/rooms/:id/join`, `POST .../messages` | message readable by the other member |
| 22 | Voice call signalling | `GET /calls/config`, `POST /calls`, `POST /calls/:id/answer` | call `ACTIVE` |
| 23 | Push registration and inbox | `POST /notifications/push-token`, `GET /notifications` | rows returned |
| 24 | Reader dashboard and analytics | `GET /me/dashboard`, `GET /me/analytics` | 13 sections |
| 25 | Admin boards answer | `GET /admin/users`, `/admin/payouts`, `/admin/moderation/queue`, `/admin/overview`, `/admin/analytics`, `/admin/ads` | rows and totals |
| 26 | A reader cannot open an admin board | `GET /admin/users` as reader | `403 forbidden` |
| 27 | Health and metrics | `GET /health`, `GET /metrics` | 200, Prometheus text |

## Notes worth keeping

- **The first ten chapters of a story are free.** `CHAPTER_ACCESS.freeChapters`
  is 10, so the paywall only starts at chapter eleven. A test that expects a
  chapter-2 paywall is testing the wrong chapter.
- **Coin unlock pays the writer 70%** after the gateway fee; the share lands in
  `totalAuthorCoins` immediately and in `availableCoins` only after the 7-day
  hold.
- **`/auth/*` is rate limited per IP.** The script backs off and retries when it
  is told to slow down; that is the limiter doing its job, not a failure.
- **A dev box verifies a PAN instantly.** On a live box the same submission
  queues for staff at `GET /admin/kyc`, and the script approves it as an admin.

## Where the deeper proof lives

This walk is the smoke test a person can watch. The behaviours behind it are
covered by the API suite (`npm test`, 69 files) — security cases such as forged
ad callbacks, replayed refresh tokens, paywall leaks and permission denials live
in `apps/api/test/*.test.ts`.

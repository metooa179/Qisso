# API reference

Base URL: `http://localhost:4000` in development. All responses are JSON. Authenticated routes
expect `Authorization: Bearer <token>`.

Errors always look like:

```json
{ "error": { "code": "insufficient_coins", "message": "अनलॉक के लिए पर्याप्त कॉइन नहीं हैं।" } }
```

## Auth

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| POST | `/auth/register` | — | `{ email, password, displayName, role?, locale? }` → `{ token, user }` |
| POST | `/auth/login` | — | `{ email, password }` → `{ token, user }` |
| GET | `/me` | user | Current profile |
| PATCH | `/me` | user | `{ displayName?, locale?, avatarUrl? }` |

## Stories and chapters

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/stories` | optional | `q, language, category, sort=recent\|popular\|rating, cursor, limit` |
| GET | `/stories/:slug` | optional | Story detail with chapters and the caller's like/rating state |
| POST | `/stories` | writer | Create a draft |
| PATCH | `/stories/:id` | owner | Update title, description, language, category, cover |
| POST | `/stories/:id/publish` | owner | Publishes the story and its published chapters |
| GET | `/me/stories` | writer | All of the caller's stories, drafts included |
| POST | `/stories/:storyId/chapters` | owner | `{ title, body, coinPrice }` |
| PATCH | `/chapters/:id` | owner | Edit a chapter |
| POST | `/chapters/:id/publish` | owner | Make a chapter visible |
| GET | `/stories/:storyId/chapters/:index` | optional | `locked: true` when a premium chapter is not unlocked |
| POST | `/chapters/:id/unlock` | user | Spends coins, returns `{ unlocked, wallet }` |
| GET | `/writers/:id` | optional | Author profile with story count and follower count |
| POST | `/writers/:id/follow` | user | Toggles follow |

## Engagement

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| POST | `/stories/:id/like` | user | Toggles like |
| POST | `/stories/:id/rating` | user | `{ stars: 1..5 }`, one per reader |
| GET | `/stories/:id/comments` | — | Paginated comments |
| POST | `/stories/:id/comments` | user | `{ body }` |
| POST | `/stories/:id/gift` | user | `{ coins: 5\|10\|50, message? }` |
| POST | `/stories/:id/progress` | user | `{ chapterIndex, position? }` |
| GET | `/me/library` | user | Stories in progress with `lastChapter` |
| GET | `/me/unlocks` | user | Purchased chapters |

## Commerce

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/wallet` | user | Balance and lifetime totals |
| GET | `/wallet/transactions` | user | Ledger, newest first |
| GET | `/coin-packs` | — | Pack catalogue |
| POST | `/payments/orders` | user | `{ packId }` → Razorpay order |
| POST | `/payments/webhook` | signature | HMAC-verified capture; 403 on bad signature, 400 on amount mismatch |
| POST | `/payments/dev-capture` | user | Dev-only shortcut, 403 unless `ALLOW_DEV_PAYMENTS` |

## Authors

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/kyc` | writer | Status, `panLast4`, attempts remaining |
| POST | `/kyc` | writer | `{ pan }`, encrypted at rest |
| GET | `/earnings` | writer | Totals plus recent `EarningView` rows |
| GET | `/payouts` | writer | Payout history |
| POST | `/payouts` | writer | `{ coins, bankAccount, ifsc, accountHolderName }`, requires verified KYC |
| GET | `/payouts/:id` | owner | Single payout |

## Moderation

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| POST | `/reports` | user | `{ targetType, targetId, reason, details? }` |
| GET | `/admin/reports` | admin | Filter by `status` |
| PATCH | `/admin/reports/:id` | admin | `{ status, resolution? }` |
| GET | `/admin/stats` | admin | Users, stories, coins, reports |

## Status codes

| Code | Meaning |
| --- | --- |
| 400 | Validation failed or payment amount mismatch |
| 401 | Missing or invalid token |
| 403 | Wrong role, not the owner, bad webhook signature, dev payments disabled |
| 404 | Unknown story, chapter or payout |
| 402 | `insufficient_coins` |
| 409 | Duplicate email, already unlocked, KYC already verified |
| 429 | Rate limit exceeded |

`GET /health` returns `{ status: "ok", service: "katha-api", version }` for uptime checks.

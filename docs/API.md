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
| POST | `/auth/register` | — | `{ email, password, displayName, role?, locale? }` → `{ token, refreshToken, sessionId, user }` |
| POST | `/auth/login` | — | `{ email, password, code? }` → `{ token, refreshToken, sessionId, user }`; a deactivated account comes back |
| POST | `/auth/social` | — | `{ provider: google\|facebook\|apple, code, redirectUri }` → session. Demo email shortcut only when `ALLOW_DEMO_AUTH` |
| POST | `/auth/phone/request` | — | `{ phone }` → `{ sent, provider, devCode?, expiresInSeconds }` |
| POST | `/auth/phone/verify` | — | `{ phone, code, displayName? }` → session |
| POST | `/auth/refresh` | — | `{ refreshToken }` → a new pair. Each token works once; a replay kills the session (`refresh_reused`) |
| POST | `/auth/logout` | user | `{ refreshToken? }` → ends this device only |
| POST | `/auth/logout-all` | user | Bumps `sessionVersion` and revokes every device |
| GET | `/me/sessions` | user | `{ sessions: [{ id, deviceId, deviceName, ip, userAgent, createdAt, lastSeenAt, current }] }` |
| DELETE | `/me/sessions/:id` | user | Signs that device out; `404` for someone else's row |
| POST | `/auth/password/forgot/otp` | — | `{ phone }` → `{ sent, devCode?, expiresInSeconds }`; same answer for an unknown number |
| POST | `/auth/password/reset/otp` | — | `{ phone, code, password }`; revokes every device |
| POST | `/auth/email/verify/request` | user | Sends a confirmation link; `devLink` when mail is not configured |
| POST | `/auth/email/verify/confirm` | — | `{ token }` → `{ verified: true }`; single use |
| POST | `/auth/password/forgot` | — | `{ email }`; same answer for unknown addresses |
| POST | `/auth/password/reset` | — | `{ token, password }`; revokes every session |
| POST | `/auth/logout-all` | user | Bumps `sessionVersion`, invalidating old tokens |
| GET | `/me` | user | Current profile |
| PATCH | `/me` | user | `{ displayName?, locale?, avatarUrl? }` |
| POST | `/me/password` | user | `{ currentPassword, newPassword }` → `{ token, refreshToken }`; other devices die, this one keeps reading |
| POST | `/me/deactivate` | user | `{ password }` → hides the profile and signs every device out; the next sign-in restores it |
| GET | `/me/export` | user | DPDP portability: account, stories, chapters, comments, earnings as JSON |
| POST | `/me/delete` | user | `{ password, confirm: 'DELETE' }`; scrubs identifiers, keeps tax records |

## Languages

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/languages` | — | `{ system, content }` — interface pair plus the enabled writing catalogue |
| GET | `/admin/languages` | `SYSTEM` | Every row, disabled ones included |
| POST | `/admin/languages` | `SYSTEM` | `{ code, label, english, rtl?, content?, enabled? }`; `language_exists` on a duplicate |
| PATCH | `/admin/languages/:code` | `SYSTEM` | Any of `{ label, english, rtl, content, enabled }`; `language_in_use` while stories use it |

The catalogue is data: clients read `GET /languages` instead of shipping the constant list, so an
admin-added code reaches every picker on the next load. Register, `PATCH /me` and story writes
validate against it — an unknown or switched-off code is `400 unknown_language`.

## Stories and chapters

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/stories` | optional | `q, language, category, sort=recent\|popular\|rating, cursor, limit` |
| GET | `/stories/:slug` | optional | Story detail with chapters and the caller's like/rating state |
| POST | `/stories` | writer | Create a draft |
| PATCH | `/stories/:id` | owner | Update title, description, language, category, cover |
| POST | `/stories/:id/publish` | owner | Publishes the story and its published chapters |
| GET | `/me/stories` | writer | All of the caller's stories, drafts included |
| GET | `/stories/:id/preview` | owner | The story page as the writer sees it while it is a draft |
| POST | `/stories/:storyId/chapters` | owner | `{ title, body, coinPrice }` |
| GET | `/stories/:storyId/chapters` | owner | Every chapter in writer order, drafts included |
| POST | `/stories/:storyId/chapters/order` | owner | `{ ids }` sets the reading order (PRD §13.2) |
| PATCH | `/chapters/:id` | owner | Edit a chapter; accepts `doc` (blocks), `title`, `description`, `coinPrice`, `status` |
| GET | `/chapters/:id/draft` | owner | The writer's copy of a chapter, published or not |
| GET | `/chapters/:id/preview` | owner | Reader rendering with `html` for the preview pane |
| POST | `/chapters/:id/publish` | owner | Make a chapter visible |
| POST | `/chapters/:id/unpublish` | owner | Back to draft |
| POST | `/chapters/:id/schedule` | owner | `{ publishAt }`; the sweep publishes it on time |
| DELETE | `/chapters/:id` | owner | Removes a chapter and renumbers the rest |
| GET | `/chapters/:id/versions` | owner | Saved versions, newest first |
| GET | `/chapters/:id/versions/:versionId` | owner | One version's blocks |
| POST | `/chapters/:id/versions` | owner | Snapshot the current draft |
| POST | `/chapters/:id/versions/:versionId/restore` | owner | Restore a version into the draft |
| GET | `/stories/:storyId/chapters/:index` | optional | `locked: true` when a premium chapter is not unlocked |
| POST | `/chapters/:id/unlock` | user | Spends coins, returns `{ unlocked, wallet }` |
| GET | `/writers/:id` | optional | Author profile with story count and follower count |
| POST | `/writers/:id/follow` | user | Legacy alias for `/users/:id/follow` |

## Profiles and social graph

A profile carries a handle, bio, cover, country and a public/private switch. Private profiles keep
their stories, posts and follower lists for accepted followers, the owner and admins; everyone else
gets the header only (`canViewContent: false`).

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| PATCH | `/me` | user | `{ displayName, username, bio, country, coverUrl, avatarUrl, profileVisibility }`; `username` is lowercase, unique, `409 username_taken` |
| GET | `/users/:id` | optional | Counts, badges, `isFollowing`, `isRequested`, `canViewContent`; `404` across a block |
| GET | `/users/:id/stories` | optional | Published works, `cursor, limit` |
| GET | `/users/:id/followers` | optional | Follow list, `cursor, limit` |
| GET | `/users/:id/following` | optional | Follow list, `cursor, limit` |
| POST | `/users/:id/follow` | user | Toggle: `{ following, requested, followerCount }`; private targets create a request |
| POST | `/users/:id/block` | user | Cuts follow edges both ways; later reads answer `404` |
| DELETE | `/users/:id/block` | user | Unblock |
| GET | `/me/blocks` | user | Blocked accounts, newest first |
| GET | `/me/follow-requests` | user | Pending requests on a private profile |
| POST | `/me/follow-requests/:userId` | user | `{ action: ACCEPT\|DECLINE }` |
| POST | `/reports` | user | `{ targetType: 'USER', targetId, reason, details? }` for profile reports |

## Engagement

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| POST | `/stories/:id/like` | user | Toggles like |
| POST | `/stories/:id/rating` | user | `{ stars: 1..5 }`, one per reader |
| GET | `/stories/:id/comments` | — | Paginated comments |
| POST | `/stories/:id/comments` | user | `{ body }` |
| POST | `/stories/:id/gift` | user | `{ coins: 5\|10\|50, message? }` |
| POST | `/stories/:id/progress` | user | `{ chapterId, percent? }` (0–100), drives "continue reading" |
| POST | `/notifications/push-token` | user | `{ token, platform }`, upserted per device |
| DELETE | `/notifications/push-token` | user | `{ token }`, called on sign-out |
| GET | `/stories/:id/translations` | — | Story and free-chapter translations already produced |
| POST | `/stories/:id/translate` | owner/admin | `{ locale, chapterId? }`; premium bodies stay untranslated |
| GET | `/me/library` | user | Stories in progress with `lastChapter` |
| GET | `/me/unlocks` | user | Purchased chapters |

## Home dashboard

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/home` | optional | The whole dashboard in one call: featured, sponsored, continue reading, recommended, trending, new chapters, recently published, premium, popular/recommended writers, community posts, popular categories. Signed-out readers get the popular arrangement (`mode: "POPULAR"`); a session ranks by taste and history (`mode: "PERSONALISED"`) |
| GET | `/me/home` | user | Saved section choices, interests and languages |
| PATCH | `/me/home` | user | `{ hiddenSections?, interests?, languages? }`; unknown shelves and languages are rejected. `featured`, `recommended` and `sponsored` cannot be hidden |
| POST | `/admin/stories/:id/sponsor` | admin (CONTENT) | `{ sponsored, sponsorName? }`; a sponsored story carries its label into every rail |

## Commerce

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/wallet` | user | Balance and lifetime totals |
| GET | `/wallet/transactions` | user | Ledger, newest first |
| GET | `/coin-packs` | — | Pack catalogue |
| POST | `/payments/orders` | user | `{ packId }` → Razorpay order |
| POST | `/payments/webhook` | signature | HMAC-verified capture; 403 on bad signature, 400 on amount mismatch |
| POST | `/payments/dev-capture` | user | Dev-only shortcut, 403 unless `ALLOW_DEV_PAYMENTS` |
| GET | `/payments/store?platform=` | — | `{ enabled, reason?, products }`; the product id each pack must use in Play or the App Store |
| POST | `/payments/store/verify` | user | `{ packId, platform, productId, token }` → verifies the receipt with Google/Apple, then credits. Replays return `already_paid` |

## Authors

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/kyc` | writer | Status, `panLast4`, attempts remaining |
| POST | `/kyc` | writer | `{ pan }`, encrypted at rest |
| GET | `/earnings` | writer | Totals plus recent `EarningView` rows |
| GET | `/earnings/tds` | writer | Financial year, threshold, paid-so-far, PAN status |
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
| GET | `/admin/kyc` | admin | KYC queue, filtered by `status` (default `PENDING`) |
| PATCH | `/admin/kyc/:id` | admin | `{ status: VERIFIED\|REJECTED, note? }`, writes an audit entry |
| GET | `/admin/moderation/queue` | admin | Stories waiting for publication review |
| PATCH | `/admin/stories/:id/review` | admin | `{ status: APPROVED\|REJECTED, note? }`; approval publishes |
| GET | `/admin/payouts` | admin | Payout queue with gross, TDS and net amounts |
| POST | `/admin/payouts/:id/pay` | admin | `{ utr? }`; without a rail it returns `needsManualUtr: true` |
| POST | `/admin/payouts/run` | admin | Re-runs the monthly settlement by hand |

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

`GET /health` returns `{ status: "ok", service: "qisso-api", version }` for uptime checks,
and `503` with `database: "down"` when the Prisma probe fails.

## Money rules worth stating once

- Writers keep 70% of every unlock and gift; the platform keeps 30%.
- The monthly settlement runs on the 30th and pays balances above `PAYOUT.minCoins`.
- TDS under section 194J: 10% once a writer crosses ₹30,000 in a financial year,
  20% when PAN is missing or unverified. `decideTds` is the single decision point.
- A payout is only `PAID` with a bank reference (`utr`), whether the rail or a human
  moved the money.

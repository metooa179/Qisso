# API reference

Base URL: `http://localhost:4000/api/v1` in development. All responses are JSON. Authenticated
routes expect `Authorization: Bearer <token>`.

This file is the hand-written guide. The generated contract — every mounted route, with its
method, tag and whether it needs a token — is always current at two places:

| Where | What |
| --- | --- |
| `GET /docs` | Browser page, grouped by module. No CDN, so it works on a plane and inside the desktop build |
| `GET /openapi.json` | The same document as OpenAPI 3.1, for Postman, Insomnia, codegen or a gateway |

Both are generated at boot from the route table (`src/lib/openapi.ts`), so they cannot drift from
the running server. `test/api-contract.test.ts` fails if a mounted route is missing from the
document, if a documented route is not mounted, or if a route outside `PUBLIC_ROUTES` answers an
anonymous caller with anything other than `401`/`403`.

## Versioning

`/api/v1` is the canonical prefix. `/v1` is kept as an alias and the bare path still answers, with
`Deprecation: true`, `Link: </api/v1/…>; rel="successor-version"` and `X-API-Version: 1` so an old
client can discover the versioned surface. `/health`, `/metrics` and `/uploads/*` are
infrastructure and carry no deprecation marker.

## Who may call what

Two answers, and the difference matters:

- `401 unauthorized` — no usable token. Returned **before** the body is parsed, so an anonymous
  caller learns nothing about a payload's shape.
- `403 forbidden` — a valid token without the role, or a chapter the account has not unlocked.
  Paywalled reads answer `403` even to an anonymous caller: a `401` would confirm that the chapter
  exists.

Everything outside `PUBLIC_ROUTES` in `src/lib/openapi.ts` needs a token. That list is the only
place a route becomes public, and the contract test rejects entries that no longer exist.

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
| POST | `/stories/:id/gift` | user | `{ coins: 5\|10\|50, message?, idempotencyKey? }`; replaying the key sends one gift |
| POST | `/stories/:id/progress` | user | `{ chapterId, percent? }` (0–100), drives "continue reading" |
| GET | `/stories/:id/translations` | — | Story and free-chapter translations already produced |
| POST | `/stories/:id/translate` | owner/admin | `{ locale, chapterId? }`; premium bodies stay untranslated |
| GET | `/me/library` | user | Stories in progress with `lastChapter`, `percent`, `latestChapter`, `newChapters` |
| GET | `/me/unlocks` | user | Purchased chapters |

## Library, history and reading lists (§27)

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/me/library` | user | Continue reading, newest first: story summary, `lastChapter`, `percent`, `latestChapter`, `newChapters` |
| DELETE | `/me/library/:storyId` | user | Off the shelf only; history and save stay. `{ removed }` |
| GET | `/me/saved` | user | Favourite stories (`SavedStory`), the shelf the story page toggles |
| GET | `/me/history?limit=` | user | Opened chapters, newest first |
| DELETE | `/me/history/:chapterId` | user | Forgets one opened chapter, `{ removed }` |
| DELETE | `/me/history` | user | Clears the whole history, `{ removed }` |
| GET | `/me/lists` | user | Reading lists with `itemCount`, `covers`, `updatedAt` |
| POST | `/me/lists` | user | `{ name, description? }` → 201; capped at `READING_LIST_LIMITS.lists` (40) |
| PATCH | `/me/lists/:id` | owner | `{ name?, description? }`; a foreign id answers 404 |
| DELETE | `/me/lists/:id` | owner | The list goes, the stories stay |
| GET | `/me/lists/:id` | owner | `{ list, items }`; each item carries the story summary, `lastChapter`, `percent`, `newChapters` |
| POST | `/me/lists/:id/items` | owner | `{ storyId }` → `{ added, itemCount }`; adding twice is a no-op |
| DELETE | `/me/lists/:id/items/:storyId` | owner | `{ removed, itemCount }` |

`newChapters` counts published chapters after the reader's resume point, so the library card can
say "3 new chapters" without opening the story. A story the reader never opened reports
`lastChapter: null` and `newChapters: 0` — the list is a shelf, not a progress record. Draft
stories cannot be added, and a list holds up to `READING_LIST_LIMITS.items` (200) stories.

## Reader dashboard (§55)

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/me/dashboard?sections=&limit=` | user | The reader's own screen in one call: `continueReading`, `library`, `favorites`, `history`, `purchasedChapters`, `wallet`, `coins`, `subscription`, `notifications`, `followingWriters`, `recommendedStories` |

`sections` is a comma-separated subset of `READER_DASHBOARD_SECTIONS` (the ids are the response
keys); a name outside the list answers `400`. Sections that were not asked for come back empty and
are named in `omitted`, so a client can tell "no data" from "not requested" without guessing.
`limit` overrides the per-section row count, capped at 20 by `READER_DASHBOARD_LIMITS`. Every
section keeps the shape of the endpoint that owns it — `library` rows are `/me/library` rows,
`coins` rows are wallet ledger rows — so "see all" is a link and not a second mapping. `count` on a
section is the total, not the number of rows returned. `favorites` is the reader's likes (PRD §5),
and `recommendedStories` reuses the ranked rails, which already drop stories the reader has started.

## Admin analytics board (§56)

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/admin/overview?days=&refresh=` | admin (SUPPORT) | Every §56 number in one read: `users`, `content`, `revenue`, `payouts`, `moderation`, `ai`, `health`, plus the 14-day `series` and `topStories` |

Fifteen cards, one response, so two admins looking at the same board are looking at the same
instant. The counts are lifetime totals — users, published stories and chapters, reads, coin sales,
premium coins, subscription rupees, ad rupees, writer coins — and do not move when `days` changes.
Only `users.activeDay`, `users.activeMonth`, `users.newWriters`, `payouts.*`, `moderation.openReports`
and `health` describe the present. `days` (default `ADMIN_OVERVIEW_DAYS.default`, max `max`) moves the
"new"/"active" half and is echoed in `range`.

Definitions worth stating once:

- **Active users** — the same six signals `/admin/analytics` counts (read, message, post, comment,
  call, coin movement), so the two boards can never disagree about what "active" means.
- **Total reads** — `Story.readCount`, incremented when a signed-in reader opens a chapter. It is the
  same number a writer sees on their profile.
- **Premium revenue** — chapter unlocks in coins. Coins are the platform's own currency, so premium
  is never added to `revenue.totalPaise`; that total is coin sales + subscriptions + ads in paise.
- **AI usage** — machine translation rows (`StoryTranslation` + `ChapterTranslation`) with the share
  that came back `READY`.
- **Platform health** — `ok` / `degraded` / `down` from the database ping, failed or stale (>30 min)
  jobs, and `CRITICAL` security events in the last 24 hours. The card lists its reasons, so a red
  board is actionable without opening a second screen.

The board is cached for 30 seconds server-side; `?refresh=1` bypasses the cache. Tests always read
fresh.

## Notifications (§26)

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/notifications` | user | `category` (one of `NOTIFICATION_CATEGORIES`), `type`, `unreadOnly`, `cursor`, `limit` |
| GET | `/notifications/summary` | user | `{ unread, total }` for the bell badge; no rows |
| POST | `/notifications/:id/read` | user | Marks one row read, idempotent |
| POST | `/notifications/read-all` | user | Marks every unread row read |
| DELETE | `/notifications/read` | user | Removes the rows already read, `{ removed }` |
| GET | `/notifications/preferences` | user | `{ categories: { <category>: { inApp, push } }, pushEnabled, emailEnabled }` |
| PATCH | `/notifications/preferences` | user | Partial: send one category and one channel, the rest keeps its value |
| POST | `/notifications/push-token` | user | `{ token, platform }`, upserted per device. `platform: "web"` also needs `p256dh` and `auth`, otherwise `400 web_push_keys_required` |
| DELETE | `/notifications/push-token` | user | `{ token }`, called on sign-out |
| GET | `/notifications/push/config` | user | `{ providers: { FCM, APNS, WEBPUSH, EXPO }, webPushPublicKey }` — only configured rails are true |
| GET | `/notifications/devices` | user | The caller's devices as `{ id, platform, provider, suffix, lastSeenAt }`; the token itself never comes back |
| DELETE | `/notifications/devices/:id` | user | Cuts one device off; another account's id answers `{ removed: false }` |
| GET | `/admin/push/deliveries` | staff (SYSTEM) | `status`, `provider`, `userId`, `limit`; answers `{ deliveries, summary }` |
| GET | `/admin/push/overview` | staff (SYSTEM) | Device counts per platform and attempt counts per rail |
| GET | `/admin/broadcast/preview` | staff | `segment`, answers `{ segment, recipients }` before anything is sent |
| GET | `/admin/broadcasts` | staff | Campaign history with `recipients` and `pushed` |

Every row carries `type` (the event), `category` (the switch it obeys) and `titleKey`/`bodyKey` with
`params`, so the copy renders in the reader's language instead of being frozen in Hindi. The
mapping lives in `NOTIFICATION_TYPE_CATEGORY` (`packages/shared/src/constants.ts`); an admin
announcement is free text and keeps `title`/`body` instead of keys.

A row is written only when the reader's `inApp` switch for that category is on, and push goes out
only when both the category's `push` switch and `pushEnabled` are on. `announceToUsers` honours the
`announcement` category, so staff cannot override a mute.

## Ads and rewarded unlocks (§31)

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/ads/config` | — | Placements, formats, cadence and the rewarded daily cap |
| GET | `/ads/reward-eligibility/:chapterId` | optional | `{ allowed, grantedToday, inFlightClaims, limitPerDay, reason }`; `reason` is `placement_disabled`, `writer_disabled`, `ad_free`, `chapter_is_free`, `daily_limit` or `claim_in_progress` |
| POST | `/ads/reward/claim` | user | `{ chapterId }` → `{ claimId, nonce, expiresAt }`. Same reasons as eligibility: `403` for writer/ad-free/cap, `409 chapter_is_free`, `429 claim_in_progress` |
| GET | `/ads/ssv` | AdMob signature | The network's server-side verification callback. Signature-checked, claim-bound, replay-safe; a valid call is the only thing that writes the unlock |
| POST | `/chapters/:id/unlock/ad` | user | Reads the verified unlock back. With `ADMOB_SSV_REQUIRED` on and no callback yet, answers `409 ad_verification_pending` |
| GET | `/admin/ads` | staff (ADS) | Revenue, fill rate and per-placement numbers |
| GET | `/admin/ads/revenue` | staff (ADS) | Imported network revenue by day |

`grantedToday` counts unlocks the network confirmed, not claims handed out, so an ad that fails to
load never costs the reader one of the day's unlocks. At most three unclaimed-but-unconfirmed claims
may sit open at once (`claim_in_progress`), which keeps a client from piling them up.

`GET /ads/ssv` is public by design — Google cannot send a bearer token — but it is not open: the
signature covers every other parameter, the timestamp must be fresh, and a rejected call is a
`AD_SSV_REJECTED` security event. Replaying a valid call returns `{ verified: true, granted: true,
replay: true }` and grants nothing new. If the transaction id was already spent on another claim,
the answer is `granted: false` — the chapter really did stay locked.

## Support bot (§26)

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| POST | `/support/chat` | optional | `{ message, locale }` → `{ intent, reply, actions, suggestions, escalate }`. Signed-in callers get the exchange saved; anonymous ones are answered and forgotten |
| GET | `/support/faq` | — | Starter questions per topic |
| GET | `/support/history?limit=` | user | The caller's saved turns, oldest first, capped at 200 |
| DELETE | `/support/history` | user | `{ removed }`; clears only the caller's thread |

## Push infrastructure (§42)

One rail per platform, chosen from the row that registered the device:

| Device row | Rail | Credentials |
| --- | --- | --- |
| `platform: android`, FCM token | FCM HTTP v1 | `FCM_PROJECT_ID` + `FCM_SERVICE_ACCOUNT_JSON` |
| `platform: ios`, 64-hex token | APNs (token auth, ES256) | `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID`, `APNS_PRIVATE_KEY` |
| `platform: web` | Web Push, VAPID + `aes128gcm` | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` |
| any `ExponentPushToken[…]` | Expo relay | optional `EXPO_ACCESS_TOKEN` |

A rail with no credentials reports `false` from `GET /notifications/push/config` and is skipped with a
`SKIPPED / provider_not_configured` receipt rather than failing the batch. Every attempt writes one
`PushDelivery` row — `SENT`, `FAILED`, `PRUNED` or `SKIPPED` — with the provider's own status code and
message, so "the notification never arrived" has an answer that is not a guess.

Invalid tokens are deleted on the spot: FCM `404`/`UNREGISTERED`, APNs `410`/`BadDeviceToken`, Web Push
`404`/`410`, Expo `DeviceNotRegistered`. The `PRUNED` receipt survives the delete, so the pruning is
visible in the log instead of looking like a device that never existed. The device re-registers itself
the next time the app opens.

Preferences are enforced before the phone buzzes: the master `pushEnabled` switch and the category's
`push` switch are read inside `sendPush`, not only in the inbox path, so a direct caller cannot bypass
a mute. Suppressed sends are logged as `SKIPPED / preferences_off`.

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
| GET | `/wallet/transactions?type=&cursor=&limit=` | user | Ledger, newest first. Returns `{ rows, nextCursor }`; every row carries `id`, `delta`, `balanceAfter` and the review verdict |
| GET | `/coin-packs` | — | Pack catalogue |
| GET | `/payments/methods?country=&platform=` | — | `{ country, currency, provider, configured, storeRequired, fallback, methods }`. India gets UPI/cards/netbanking/wallets through Razorpay; any other country uses `PAYMENT_INTL_PROVIDER` and falls back to Razorpay when that rail has no adapter or key; a `platform` of `android`/`ios` returns `store` with `storeRequired: true` |
| GET | `/payments/orders?status=&cursor=&limit=` | user | The buyer's own payment history: status, method, failure reason, refund request state, and `refundable` |
| POST | `/payments/orders` | user | `{ packId, country?, platform? }` → order. `country` picks the rail; `platform` of `android`/`ios` is refused with `store_billing_required` (400). Card fields are never accepted |
| POST | `/payments/orders/:id/pending` | user | Checkout sheet opened; CREATED → PENDING |
| POST | `/payments/orders/:id/failed` | user | `{ code?, reason? }` records a declined/dismissed attempt. A paid order is never downgraded |
| POST | `/payments/orders/:id/refund` | user | `{ reason }` opens a refund request on a PAID order within 7 days; one open request per order |
| GET | `/payments/orders/:id` | user | `{ status, coins, amountInPaise, providerOrderId, paidAt, failureReason }` |
| POST | `/payments/webhook` | signature | HMAC-verified `payment.captured`, `order.paid` and `payment.failed`; 403 on bad signature, 400 on amount mismatch |
| GET | `/admin/payments?status=&provider=&refund=&q=&from=&to=&limit=` | admin (FINANCE) | Order list with rail, method, country, failure and refund request on each row |
| GET | `/admin/payments/report?days=&from=&to=` | admin (FINANCE) | Collected, refunded, net, failure rate, open refund requests, split by provider, method and day |
| POST | `/admin/payments/:id/refund-request/approve` | admin (FINANCE) | `{ note? }`; refunds through the rail and closes the request |
| POST | `/admin/payments/:id/refund-request/reject` | admin (FINANCE) | `{ note? }`; closes the request without moving money |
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
| POST | `/reports` | user | `{ targetType, targetId, reason, details? }`. Reasons are per surface (`REPORT_REASONS_BY_TARGET`); a mismatch is `report_reason_mismatch` |
| POST | `/copyright/notices` | public | A rights holder's notice, no account needed: `{ targetType, targetId, claimantName, claimantEmail, claimantStatement, evidenceUrl?, goodFaith: true, accuracy: true }`. A repeat notice from the same email on the same work returns the open one with `duplicate: true` |
| POST | `/reports/:id/counter-notice` | author | `{ statement, contactEmail? }`; moves the report to `IN_REVIEW`, refuses a second answer (`409`) |
| GET | `/admin/reports` | admin | Filter by `status`; rows carry `claimant` for a copyright notice and a null `reporter` |
| GET | `/admin/reports/:id` | admin | The report, its target preview, the claimant and counter-notice, and every sibling report |
| PATCH | `/admin/reports/:id` | admin | `{ action: CLAIM\|RESOLVE\|REJECT\|REINSTATE, note?, hideTarget?, banAuthor? }`. A takedown stores `restoreState`, so `REINSTATE` puts the work back exactly as it was (`nothing_to_restore` otherwise) |
| GET | `/admin/stats` | admin | Users, stories, coins, reports |
| GET | `/admin/kyc` | admin | KYC queue, filtered by `status` (default `PENDING`) |
| PATCH | `/admin/kyc/:id` | admin | `{ status: VERIFIED\|REJECTED, note? }`, writes an audit entry |
| GET | `/admin/moderation/queue` | admin | Stories waiting for publication review |
| PATCH | `/admin/stories/:id/review` | admin | `{ status: APPROVED\|REJECTED, note? }`; approval publishes |
| GET | `/admin/wallet/transactions?q=&type=&userId=&reference=&from=&to=&cursor=&limit=` | admin (SUPPORT) | Coin ledger with the account on each row, `{ rows, nextCursor, total }` |
| GET | `/admin/wallet/transactions/:id` | admin (SUPPORT) | One movement with its order, unlock or gift, the five rows either side, and related audit entries |
| POST | `/admin/wallet/transactions/:id/review` | admin (FINANCE) | `{ verdict: OK\|SUSPICIOUS, note? }`; the ledger row is never edited, the verdict sits beside it and is audited |
| POST | `/admin/users/:id/coins` | admin (FINANCE) | `{ delta, reason, idempotencyKey? }`; writes an `ADMIN_ADJUSTMENT` row plus audit, refuses to go below zero |
| POST | `/admin/users/:id/coins/bonus` | admin (SUPPORT) | `{ coins, reason, idempotencyKey? }`; writes a `PROMO_BONUS` row plus audit |
| GET | `/admin/payouts` | admin | Payout queue with gross, TDS and net amounts |
| POST | `/admin/payouts/:id/pay` | admin | `{ utr? }`; without a rail it returns `needsManualUtr: true` |
| POST | `/admin/payouts/run` | admin | Re-runs the monthly settlement by hand |

## Chat and groups (§23)

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| GET | `/chat/rooms` | user | Every room the caller can see: public, superfan and the groups and threads they belong to |
| POST | `/chat/rooms` | user | `{ name, kind?: PUBLIC\|GROUP, description?, rules?, avatarUrl? }`. A `GROUP` is open to any reader; a public community still needs `CREATOR`, `WRITER` or `ADMIN` |
| GET | `/chat/rooms/:id` | user | `canRead` is `false` for a group the caller has not joined, and the view still carries name, rules and member count for the join screen |
| PATCH | `/chat/rooms/:id` | owner/admin | `{ name?, description?, rules?, avatarUrl?, inviteEnabled? }`; `inviteEnabled` is owner-only |
| DELETE | `/chat/rooms/:id` | owner/admin | Closes a community room |
| GET | `/chat/rooms/:id/members` | member/admin | Roster with `role`, `joinedAt`, `mutedUntil`; owner first |
| POST | `/chat/rooms/:id/members` | group admin | `{ userId }`; only follows in either direction are offered as contacts |
| DELETE | `/chat/rooms/:id/members/:userId` | group admin | Removing the owner is refused; an admin cannot remove another admin |
| PATCH | `/chat/rooms/:id/members/:userId` | group owner | `{ role: ADMIN\|MEMBER }` |
| POST | `/chat/rooms/:id/members/:userId/mute` | group admin | `{ minutes, reason? }`; the owner cannot be muted, an admin cannot mute an admin |
| DELETE | `/chat/rooms/:id/members/:userId/mute` | group admin | Lifts a mute |
| POST | `/chat/rooms/:id/leave` | member | The owner must close or hand over the group instead |
| GET | `/chat/rooms/:id/invite` | member | `{ code, url, enabled }` — the door key |
| POST | `/chat/rooms/:id/invite/rotate` | group owner | New code, invites back on |
| GET | `/chat/invites/:code` | user | Join screen: name, description, rules, member count, owner name, `joined` |
| POST | `/chat/invites/:code/join` | user | `403 group_suspended` / `invites_disabled` when the door is shut |
| POST | `/chat/rooms/:id/report` | member | `{ reason, details? }`; one open report per member per group |
| GET | `/chat/contacts?q=&roomId=` | user | Follows in either direction, minus the people already in the room |
| GET | `/chat/rooms/:id/messages` | member | `403 not_a_member`, `membership_required` or a private-thread refusal |
| POST | `/chat/rooms/:id/messages` | member | `{ body, mediaUrl?, mediaType?: IMAGE\|VIDEO }`; `403 group_suspended` or `muted` |
| DELETE | `/chat/messages/:messageId` | author/admin | Leaves a tombstone; group admins moderate their own room |
| POST | `/chat/rooms/:id/typing` | member | `{ typing?: boolean }`; pushes `chat.typing` to the other members, `403` for a muted member |
| POST | `/chat/rooms/:id/read` | member | Stamps `lastReadAt` and pushes `chat.read` so the sender's tick fills in |
| POST | `/chat/direct` | user | Opens or reuses a one-to-one thread |
| GET | `/admin/groups?status=` | admin (MODERATION) | Groups with member count, message count, owner and open reports |
| POST | `/admin/groups/:id/action` | admin (MODERATION) | `{ action: SUSPEND\|REINSTATE, note? }`; suspending stops new messages and keeps the history |

## Real-time (§41)

The socket is push-only; every write still goes through REST.

| Method | Path | Who | Notes |
| --- | --- | --- | --- |
| POST | `/realtime/ticket` | user | `{ ticket, expiresAt, url }`. A 60-second JWT scoped `realtime`; it cannot be used as a bearer token |
| GET | `/realtime?ticket=…` | user | WebSocket upgrade. No ticket, expired ticket, revoked session, suspended account → close `4401`; more than 30 frames in 10s → `4429` |
| GET | `/realtime/online?ids=a,b` | user | Presence for the ids asked about, limited to people the caller already has a direct thread with |

Server → client frames: `ready` (`userId`, `serverTime`), `pong`, `presence`, `message.new`,
`chat.typing`, `chat.delivered`, `chat.read`, `notification.new`, `call.signal`, `call.ended`,
`group.added|removed|muted|unmuted|role|suspended|reinstated`, and `admin.report` for staff.

## Security (§43)

Every response carries `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
`Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy: same-origin` and a
`Content-Security-Policy` of `default-src 'none'` (uploads get `sandbox` plus
`img-src`/`media-src 'self'`, so a served file can render but never run). With
`FORCE_HTTPS` on, reads are 308-redirected to https, writes over plaintext are
refused with `403 https_required`, and `Strict-Transport-Security` is added.

A state-changing request whose `Origin` header is not in `CORS_ORIGIN` is refused
with `403 origin_rejected`. Native apps send no `Origin` and are unaffected;
`POST /payments/webhook` is exempt because its HMAC is the stronger proof.

| Row | Where it lives |
| --- | --- |
| HTTPS | `lib/security.ts` (redirect + HSTS), `apps/web/nginx.conf` |
| Password hashing | `lib/crypto.ts` — scrypt, per-password salt, parameters stored with the hash |
| JWT + refresh | `lib/crypto.ts` (HS256, `sv` session version), `modules/auth/sessions.ts` (rotation, reuse detection) |
| Role-based authorization | `lib/auth.ts` `requireRole`, `lib/admin.ts` `requireCapability` over `ADMIN_CAPABILITIES` |
| Rate limiting | `@fastify/rate-limit` global 600/min plus per-route `authLimit`; a 429 writes a `RATE_LIMITED` event |
| Input validation | `lib/http.ts` `parse` with the zod schemas in `packages/shared` |
| SQL injection | Prisma only; the two raw statements are tagged templates with no interpolation |
| XSS | escaped output (`packages/shared/src/richTextHtml.ts`), image-URL scheme allowlist (`isSafeImageUrl`), CSP, `nosniff` on uploads |
| CSRF | bearer tokens, no cookies; `Origin` allowlist on writes as defence in depth |
| File upload validation | magic-byte sniffing, per-kind size caps, extension allowlist (`modules/settings/uploadsController.ts`) |
| Malware scanning | `lib/malwareScan.ts` — `MALWARE_SCANNER=http` posts the bytes to a scanner; a flagged or unreachable scanner rejects the file |
| Sensitive data encryption | `lib/crypto.ts` AES-256-GCM `encrypt`/`decrypt` for TOTP secrets, KYC and bank details; PAN stored as a peppered hash |
| Payment webhook signature | `modules/payments/controller.ts` — HMAC over the raw body, constant-time compare |
| Admin MFA | TOTP in `lib/totp.ts`; `REQUIRE_ADMIN_MFA` makes `requireCapability` refuse staff without it (`403 mfa_enrolment_required`); enrol from web Settings |
| Security audit logs | `SecurityEvent` table, `lib/securityEvents.ts`, `GET /admin/security/events`, admin tab `security` |
| Secrets | environment variables or `<NAME>_FILE` mounts; production refuses placeholder values |

### `GET /auth/2fa`

Answers `{ enabled, setupStarted, required }` for the signed-in account. `required` is true when
`REQUIRE_ADMIN_MFA` is on and the role is staff, which is what the client shows before calling
anything privileged.

### `GET /admin/security/events`

Staff with `SYSTEM`. Query: `kind`, `severity` (`INFO`/`WARN`/`CRITICAL`), `userId`, `limit` (max 200).
Returns `{ events, lastDay, criticalOpen }`; `lastDay` counts each kind over 24 hours.

Event kinds: `LOGIN_FAILED`, `LOGIN_BLOCKED`, `TOTP_FAILED`, `TOTP_REPLAYED`, `TOTP_DISABLED`,
`REFRESH_REUSED`, `WEBHOOK_REJECTED`, `ORIGIN_REJECTED`, `HTTPS_REQUIRED`, `RATE_LIMITED`,
`PERMISSION_DENIED`, `MFA_ENROLMENT_REQUIRED`, `UPLOAD_REJECTED`, `MALWARE_DETECTED`,
`SECRET_MISSING`.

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

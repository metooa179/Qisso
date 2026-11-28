# AGENTS.md

Repository notes for future sessions on the Qisso monorepo.

## Commands

```bash
npm install
npm run build -w @qisso/shared   # required before typechecking any client
npm test                         # API suite, 199 tests, real Fastify + SQLite
npm run typecheck                # all workspaces
npm run lint                     # ESLint flat config at the repo root
npm run db:push && npm run db:seed
docker compose -f docker-compose.prod.yml up -d --build   # Postgres + API + web + backups
./scripts/backup.sh                                       # manual dump before a risky change
npm run dev:api                  # :4000
npm run dev:web                  # :5173
```

Demo logins: `lekhak@qisso.app` (writer), `pathak@qisso.app` (reader, 120 coins) and
`admin@qisso.app` (admin panel), password `qisso12345`.

## Conventions

- Views returned to clients must match `packages/shared/src/types.ts`. Add the type there first, then
  the service, then the client method in `QissoClient`.
- Money only moves through `apps/api/src/services/commerce.ts`, always inside a `prisma.$transaction`
  with a matching `CoinTransaction` row.
- Tests hit real endpoints through `buildApp()` and `test/helpers.ts`; do not introduce database
  mocks.
- Web styling uses the night theme in `apps/web/tailwind.config.js`: the `ink` scale is inverted
  (50 = page background, 950 = brightest text), `saffron` is the teal accent, `coral` the CTA and
  `gold` premium. Reuse `components/UI.tsx` primitives and the `.card` / `.btn-*` / `.chip` /
  `.field` component classes instead of new class soup. `apps/mobile/src/theme.ts` mirrors the same
  palette (`colors.solid` is the fill behind light text).

## Who can write

- `READER` is a starting role, not a hard gate: story and chapter write routes use `app.authenticate`,
  so any signed-in user can author. `POST /stories` promotes a `READER` to `WRITER`, which is what
  opens the earnings and KYC endpoints (`requireRole(...['WRITER','ADMIN'])` stays on money routes).
- The web `लिखें` tab (`/write`) is shown to every signed-in user; `WriterDashboard` hides the
  earnings/KYC cards until the role is `WRITER`, and `StoryEditor` calls `refresh()` after the first
  story so the header and dashboard pick up the new role immediately.
- `GET /stories/:slug` serves drafts to their author (and admins) and includes draft chapters in that
  owner view; everyone else still gets a 404 for unpublished stories.

## Social layer

- Feed: `apps/api/src/routes/posts.ts` (posts, likes, comments) — web `pages/Feed.tsx`, mobile
  `app/feed.tsx`. Payloads reuse `PublicUser.verifiedTier` so every surface can draw the same tick.
- Chat: `apps/api/src/routes/chat.ts` (rooms, members, messages) — DM, `SUPERFAN` and club rooms,
  `messagePrivacy` on the user gates new DMs. Web `pages/Chat.tsx` serves both the `/chat/:roomId`
  room and the messages tab.
- Membership + ticks: `apps/api/src/routes/membership.ts` sells `SILVER` / `GOLD` / `DIAMOND` (tick,
  ad-free, coins included); ad suppression reads `adFree` from the session user, premium chapters
  read `unlockedChapterIds`.
- Notifications: `apps/api/src/routes/notifications.ts` plus `services/notify.ts`; every social write
  fans out through it, so new endpoints should call `notify()` rather than writing rows by hand.
- Meera (help bot) is rule-based in `apps/api/src/services/support.ts`; each reply carries
  `actions` (deep links) and `suggestions` (next questions). The UI renders the sponsored card after
  two answers — keep the API contract stable when adding topics.

## Support gifts (प्रोत्साहन) and media posts

- Stickers live in `packages/shared/src/constants.ts` as `GIFT_STICKERS`; `art` is an **icon name**
  (`spark`, `check`, `heart`, `crown`, ...) because emoji render as tofu on Linux desktops. Web maps
  the name through `components/Icon.tsx`, mobile through `src/GiftSheet.tsx` (`STICKER_EMOJI`).
  `ECONOMY.maxGiftCoins` (₹1000) is the per-gift ceiling and is enforced server-side.
- `POST /stories/:id/gift` accepts either `giftId` (price comes from the catalogue, never the client)
  or a raw `coins` amount, and stores `giftId`, `label` and `art` on the `Gift` row. Readers get the
  supporters wall from `GET /stories/:id/gifters`.
- Post media: `POST /uploads/media` sniffs the file signature (png/jpeg/webp/gif/mp4/webm), caps
  images at 5 MB and videos at 8 MB, and returns `{ url, kind }`. `POST /posts` then takes
  `imageUrl` or `videoUrl`. Web and mobile composers both upload first, then attach the URL.

## Profile screen

- `GET /me/profile` (`apps/api/src/routes/authors.ts`) returns everything the profile page needs in
  one round trip: `MyProfileView` (counters, coins, `supportCoins`, membership, week reads).
  `GET /me/supporters` backs the प्रोत्साहकों modal and `GET /posts?authorId=` the पोस्ट tab.
- The hero in `apps/web/src/pages/Profile.tsx` paints its own dark teal (`#07191d` base + accent
  radial) instead of using ink/accent tokens: ink is inverted per theme, so a token gradient turns
  white-on-white in `light`/`sepia`.
- Compact story rows use `Cover ... thumbnail` (initial only, no title block) — the full
  `size="sm"` cover cramps its title text below ~56px.
- Tabs are local state, not routes: रचनाएँ (author works), पोस्ट, लाइब्रेरी. The रचनाएँ tab keeps a
  horizontal “श्रेष्ठ रचनाएँ” shelf above the ranked list.

## Language preference

- `apps/web/src/lib/prefs.tsx` owns both the theme and the locale. A language picked by hand sets
  `qisso.localeChosen` in localStorage, which stops the account's `user.locale` from overwriting it on
  the next sign-in. `PrefsProvider` must stay **above** `RouterProvider` so route components can read
  the locale during their first render.

## Pitfalls

- `app.setErrorHandler` must be registered at the top of `buildApp`, before route plugins. Inside a
  plugin it is encapsulated and `AppError`s surface as 500s.
- Slug generation must keep combining marks (`\p{M}`); Devanagari matras are marks, not letters, and
  dropping them mangles Hindi slugs.
- `DATABASE_URL=file:./dev.db` resolves relative to `apps/api/prisma/`, so the file is
  `apps/api/prisma/dev.db`. Delete that file (not `apps/api/dev.db`) to reset.
- The web build script is `tsc -p tsconfig.json --noEmit && vite build`; `tsc -b` does not work here
  because the project is not composite.
- Tailwind only picks up classes from files it has already scanned; after adding a new component or
  utility class to a running `vite` dev server, restart it, otherwise the class silently misses.
- Membership is sold like coins: `POST /membership/orders` opens a Razorpay order whose `packId` is
  `membership:<TIER>`; the shared `services/orderFulfillment.ts` settles it in the webhook, in
  `/payments/verify` and in `/payments/dev-capture`. The PAID → CONSUMED flip on the order is the
  claim, so a tier (and the DIAMOND 100-coin bonus) lands once per payment. `POST /membership`
  without an `orderId` is a dev-only shortcut (402 `payment_required` in production).
- Long heredocs in one shell call can be truncated, leaving a file untouched. Verify with `grep`
  after writing large files.
- `ALLOW_DEV_PAYMENTS` gates `POST /payments/dev-capture` and the order-less `POST /membership`
  shortcut; keep it off in production.
- Contention is not a server fault: the error handler maps transient Prisma errors
  (`isTransientDbError` in `lib/retry.ts`) to 503 `db_busy` with `Retry-After`, and hot write
  paths wrap their interactive transaction in `withDbRetry`, so a double tap stays a no-op.
- Badge tiers: `SILVER` is moderation work, `GOLD`/`DIAMOND` need the `SYSTEM` capability
  (`badgeCapability()` in `routes/admin.ts`, applied to both `/verify` and the user PATCH).
- Any `findMany` on a user-controlled list needs a `take` (see `/me/stories` limit+cursor,
  the admin order ledger, and the CSV exports' `EXPORT_ROW_LIMIT`).
- Payout money-out is guarded by the UPDATE, not by a prior read: markPayoutPaid claims
  `status != PAID` in one statement and 409s if it lost, so a second closer cannot replace the UTR
  the bank will honour. Same shape as claimRefund.
- Payout rail recipients are long-lived: `PayoutAccount.railContactId/railFundAccountId` hold the
  RazorpayX ids and `railBankFingerprint` (sha256 of ifsc|account) decides whether the fund account
  is still current. Never create a contact per payout — `transferToBank` takes the stored ids and
  returns the ones to save.
- Reader layout: `.reader-body` uses `white-space: pre-wrap` (author line breaks) plus
  `overflow-wrap: anywhere`, because a single long word or URL otherwise stretches the whole page
  past the phone width. Any new author-controlled text block needs the same guard, and rows of
  chips/buttons need `flex-wrap`.
- CSV exports are a code-execution surface: `cell()` in `adminFinance.ts` quotes, doubles quotes, and
  prefixes `'` on text starting with `= + - @ tab CR`, because writer display names land in a finance
  machine's spreadsheet. Numbers skip the guard so amounts stay numeric.
- 500s never carry the raw exception text: `config.exposeErrorDetails` (env `EXPOSE_ERROR_DETAILS`)
  is the only switch, and it is off by default outside production too.
- A dead token must end the UI session: `QissoClient` calls `onUnauthorized` (option) on any 401
  that carried a token, and the web app clears `qisso.token` + shows the sign-in wall with the
  `sessionExpired` notice. Credential paths (`/auth/login`, `/auth/register`, `/auth/2fa/*`, …) are
  excluded — a wrong password is not an expired session.
- Logout must revoke, not just forget: web and mobile call `logoutAll`/`logoutEverywhere`
  before clearing their stored token.
- 2FA codes are single-use: login burns the matched TOTP step through a conditional
  `updateMany` on `User.totpLastStep`, so the same six digits and anything from the drift window
  before them fail with 401 `totp_replayed`. Use `totpMatchedStep()` from `lib/totp.ts` when you
  need the step; `verifyTotp()` is only for the password-guarded disable/verify paths.
- Refunds are claim-first: `apps/api/src/routes/adminFinance.ts` flips the order PAID → REFUNDING
  with one conditional `updateMany` *before* calling the rail, and the rail call carries
  `X-Razorpay-Idempotency-Key`. A stale REFUNDING claim (10 min) may be retried; failures release
  the claim back to PAID. Never move the status write after the rail call — that is the double
  refund race the audit found.
- `@fastify/rate-limit` rewrites every 429 body into `{statusCode:429,error:'Too Many Requests'}`,
  which the global error handler turns into a 500 `internal_error`. `buildApp` therefore registers an
  `onSend` hook that restores the `{error:{code:'rate_limited'}}` envelope; keep it above the plugins.
- Bulk QA against one machine trips the 600/min per-IP budget, after which *every* endpoint answers
  429 for the rest of the window. Wait it out instead of reading those as real failures.
- Ad-free is derived, never stored: `toPublicUser` reads `user.membership` and sets
  `PublicUser.adFree`, so any query feeding a session response needs `include: { membership: true }`
  (login, register, phone/social sign-in, `GET /me`, `PATCH /me`). Without it a paying member keeps
  seeing ads.
- Theme palettes (`:root` / `html[data-theme=...]`) must live in `apps/web/public/theme.css`, not in
  `src/styles.css`. Tailwind inlines custom properties it sees while compiling a stylesheet, which
  freezes every `rgb(var(--ink-*))` utility to whichever palette was in scope at build time — theme
  switching then does nothing. `public/theme.css` is linked from `index.html` before the app CSS.

## Product rules worth remembering

- Gifting (`POST /stories/:id/gift`) is unlocked only for a reader who has already reviewed the
  story. `StoryDetail.myReviewed` is the single source of truth: it is true when the viewer has
  rated the story or left a comment on it. Story pages show a review CTA until then.
- Reader review form opens from `?review=1` (`/read/:storyId/:index?review=1`), which the story page
  CTA links to. After a successful post the reader sees the gift card in place of the CTA.
- `GET /stories/:slug/similar` powers the "you may also like" shelf (same category, then same
  language, then popularity), excluding the current story and the viewer's own drafts.
- Two language picks, kept strictly apart. `locale` = **system language** (interface), and only
  `SYSTEM_LANGUAGES` (hi, en) may be offered for it — those are the only two locales with real UI
  strings. `contentLocale` = **rachana language**, the language a writer writes in and a reader
  browses by; it accepts the 12 of `CONTENT_LANGUAGES` (hi, en + bn, gu, kn, ml, mr, or, pa, ta, te,
  ur). `LANGUAGES` keeps Assamese and Sanskrit so old stories still render, but they are no longer
  offered for new writing. Never render one picker from the other's list: a Marathi interface would
  silently fall back to English on every string.
- Both picks live in one sheet (`apps/web/src/components/LanguageSheet.tsx`): two pills for the app,
  a two-column oval grid with the native name over the English name for the writing. Header globe and
  Settings both call `openLanguageSheet()`, which fires `qisso:language-open`; `Layout` owns the only
  instance. Keep the two section styles distinct — they are different questions.
- Meera speaks every writing language. `BOT_SCRIPTS` in `apps/api/src/services/supportCopy.ts` holds
  one block per locale (greeting, fallback, question chips, replies, action labels); `/support/chat`
  takes `locale`, `/support/faq?locale=` serves localized topics. Replies carry `{packs}`,
  `{maxPrice}`, `{share}` placeholders so prices come from `ECONOMY`, and the bot test asserts the
  membership tiers still quote `MEMBERSHIP_PLANS`. Add a locale by adding a block — the request
  schema, chip matching and the chip keymap all derive from `BOT_SCRIPTS`. The reader's writing
  language is the default; `qisso.botLocale` remembers a deliberate pick.
- UI language lives in `PrefsProvider`; `t()` comes from `@qisso/shared/i18n` (hi + en complete,
  other languages fall back to English). Category names and relative dates do not go through `t()`
  — they read `setLabelLocale()` from `apps/web/src/lib/format.ts`, so keep it in sync in `prefs.tsx`.
- **English is the default** (`DEFAULT_LOCALE` in `packages/shared/src/constants.ts`, mirrored by the
  Prisma `User.locale` / `contentLocale` defaults and the mobile screens). Hindi is a saved choice,
  never a fallback: `readLocale()`/`readContentLocale()` in `prefs.tsx` fall back to `DEFAULT_LOCALE`.
- `t()` takes optional `{name}` vars: `t('unlockFor', { price: 120 })`. Keep placeholders in the
  string table, never build sentences by concatenating translated fragments.
- The hi and en tables must carry the same key set (`apps/api/test/i18n.test.ts`). A key added to one
  block only fails the suite.
- Every web page goes through `t()`: Layout chrome, SupportBot, Home (Discover), Feed, Library,
  Notifications, Profile, Wallet, Settings, Auth, Reader, StoryPage, Membership, Account,
  WriterDashboard, StoryEditor, Admin (page + `AdminPanels.tsx`), Dashboard, Chat, GiftSheet, 404.
  No JSX carries Hindi literals any more. The only Devanagari left in `apps/web/src` is the Hindi
  half of `Legal.tsx`'s two documents (a page switches whole documents on locale, it is not keyed)
  and the hi entries of `SHORT_WHEN` / `RELATIVE_DATE`.
- **Every mobile screen goes through `t()` too**: login, home, feed, library, reader, story,
  write, chat room, notifications, coins, wallet, membership, `GiftSheet` and `settings.tsx`.
  `apps/mobile/src/prefs.tsx` holds the pickers' state; the interface chooser sits on the login
  screen and the home hero, and `settings.tsx` carries both pickers plus the content language.
  Dates go through `dateLocale()` in `apps/mobile/src/format.ts` so a Hindi screen prints Hindi
  month names and digits. Copy that must be Devanagari in both languages is listed in
  `HINDI_BY_DESIGN` in `apps/api/test/i18n.test.ts`; anything else in `apps/mobile` that scans as
  Devanagari fails the suite.
- `expo start --web` / `expo export --platform web` needs `query-string@7` in the dependency tree
  (expo-router calls its `stringify`; v9 exports nothing compatible). It is declared in
  `apps/mobile/package.json`, so keep it on v7.
- Server-sent messages (notifications, `ApiError.message`, snackbars relayed from the API) are
  still Hindi only — a separate job, and the reason `errorMessage()` can echo Hindi on an English
  screen. Client-side copy that used to ride along with them is now keyed: `genericError`,
  `razorpayLoadFailed`, `paymentNotConfirmed`, `paymentFailed`.
- Admin's tab list, ad-placement names and payout states are `StringKey`s in lookup records, not
  strings: `t(item.key)`, `t(PLACEMENT_LABEL[placement])`. `PLACEMENT_LABEL` lives in
  `lib/format.ts` because the author dashboard needs the same names.
- Support stickers and categories carry a Hindi `label` next to an `english` one and are read
  through `stickerLabel()` / `categoryLabel()` — `GIFT_STICKERS` rows are never rendered raw. A
  stored gift keeps the Hindi `label` it was sent with, so the supporters list looks the sticker up
  by `giftId` and only falls back to that snapshot.
- Chat rooms carry `canRead`: false for a SUPERFAN room the viewer holds no active membership
  for. The API refuses its message list *and* its last-message preview, and the web page shows the
  membership door instead of a composer. Membership is the perk for reading, not just writing.
- Feeds and chat lists stamp time through `formatWhen()` in `apps/web/src/lib/time.ts`; it picks its
  words from `setWhenLocale()`, wired in `prefs.tsx` next to `setLabelLocale()`.
- The story editor's category and language `<option>`s read `categoryLabel()` / `languageLabel()`
  from `apps/web/src/lib/format.ts`, not `category.label`, because `CATEGORIES` carries a Hindi
  label next to its English one.
- The eleven regional tables are stubs: a few dozen keys each, everything else falls back to English.
  `appName` is `Qisso` in every one — the brand is never translated — and language names stay in
  their own script, so a Devanagari `हिन्दी` inside the English language picker is correct.
- `MEMBERSHIP_PLANS` in `packages/shared/src/constants.ts` carries Hindi-only `label`/`perks` that the
  API returns as-is, so web renders plan names and perks from the tier id (`TIER_NAME`/`TIER_PERKS`
  in `apps/web/src/pages/Membership.tsx`). The server copy is still used for Razorpay order notes and
  membership notifications, which stay Hindi on every locale.
- Header carries the wallet chip (`बटुआ` + balance, top row); the bottom nav ends with Profile.
- `Layout` owns every global action (notifications, search, wallet, theme, language, avatar menu), so
  pages must not repeat them in their own title rows. The header keeps one right-aligned control
  cluster (`ml-auto`, `gap-1.5 sm:gap-2`, `h-8 sm:h-9` controls) so it stays true from 320 px up;
  measure at 320/390/768/1280 after touching it. The ad-free pill is `hidden md:flex` and centres
  itself with `mx-auto`.
- Reader palette variables are keyed to `data-reader-theme` on `.reader-shell`, not to the app
  theme; the shell keeps an ink-token fallback so every app theme gets a paper. Surfaces inside the
  reader must tint from `currentColor` (see the ad slot) because app ink tokens are inverted there.
- `.btn-primary` uses the accent scale (`saffron-*` → `--accent-*`), so CTAs follow the theme. Coral
  is reserved for errors, likes and destructive actions.
- The "For you" feed is X's open-source home-mixer pipeline ported to stories: pure math lives in
  `packages/shared/src/ranking.ts` (light rank → heavy rank → `OON_SCALE` 0.75 → author diversity
  discount 0.5/0.25 → author cap), DB plumbing in `apps/api/src/services/ranking.ts`, route
  `GET /feed/for-you`. The heavy ranker weights and the two post-processing factors are the real
  values from `twitter/the-algorithm`; the engagement "predictions" are Bayesian-smoothed rates over
  reads because Qisso has no model service. Keep tuning knobs in the exported config objects, never
  inline, and keep the pipeline pure so `apps/api/test/ranking.test.ts` can drive it without a DB.
  A catalogue with fewer than three authors drops the two-per-author cap, otherwise a thin seed DB
  returns two stories.
- Chapter access is one rule in one place: `apps/api/src/services/chapterAccess.ts` reads
  `CHAPTER_ACCESS` from `@qisso/shared` (chapters 1-10 always free). A chapter is premium only when
  `index > freeChapters` **and** `coinPrice > 0`; every read, list, counter and badge goes through
  that service, so never compare an index to a literal. Locked reads return the paywall payload
  (`locked`, `freeAt`, `nextChapterIndex`) and the free clock lives in `ChapterUnlockWait`.
  Unlocks have three methods (`COINS`, `AD`, `WAIT`) recorded on `Unlock.method`; the rewarded-ad
  route enforces a daily cap. Seeds pad the first demo story to `freeChapters + 2` chapters, otherwise
  every seeded chapter is free and the paywall is untestable by hand.
- One coin is one rupee everywhere: `ECONOMY.coinValueInPaise` is the only rate, surfaced as
  `coinRupees()` in `apps/web/src/lib/format.ts`. Never derive a ₹ figure from a pack price — the
  wallet once multiplied the balance by 0.825 (the 120-pack rate) while the profile row used ₹1, so
  the same balance showed two values. Pack prices stay pack-local (`₹0.82/coin` on the card only).
- The लेखक batch is computed, never stored: `apps/api/src/services/writerBadge.ts` counts
  `Follow` rows and sums `Story.readCount` against `WRITER_BADGE` (250 followers, 2,000 reads).
  Every surface that hides ads — chapter paywall, chapter-end slot, story sidebar, reader
  interstitial — reads `author.writerBadge` or the derived `unlockMethods`, so a badged writer's
  chapters carry no `AD` unlock and no ad slot. To test the badged UI by hand you must move real
  counters (followers + reads) and undo them afterwards; there is no flag to flip.
- The handbook (`docs/qisso-handbook.epub`) is generated, never hand-edited: run
  `python3 scripts/build-handbook-epub.py` and it re-reads the endpoint list, model list,
  LOC counts and i18n key coverage from source. Mukta (SIL OFL) is vendored in
  `scripts/assets/` and embedded so the Devanagari text does not depend on the reader's fonts.

## Hardening pass (auth, money, delivery)

- Auth is four routes' worth of one idea: `services/tokens.ts` stores single-use hashed tokens
  (`EmailToken`, `SmsChallenge`), `services/oauth.ts` verifies Google/Facebook codes,
  `services/sms.ts` and `services/mail.ts` are providers with a `none` driver. `none` returns
  `devCode` / `devLink` outside production so flows stay testable; inside production those
  fields disappear, never merely hide in the UI.
- `User.sessionVersion` is the revocation lever: password change, password reset and
  `/auth/logout-all` bump it, and `lib/auth.ts` rejects any token whose `ver` claim is behind.
  When adding a session-scoped feature, check the claim rather than adding a second token table.
- TDS lives in `services/tds.ts` (`decideTds`): 10% after ₹30,000 in a financial year, 20% without a
  verified PAN. Payouts return `{ authorId, gross, net, tds }`; a payout becomes `PAID` only with a
  bank reference, whether `payoutTransfer.ts` moved the money or an admin typed the UTR.
- KYC stores `panHash` (HMAC with `PAN_HASH_PEPPER`) for duplicate checks and the AES-encrypted PAN
  for display; attempts are rate-limited in `services/kyc.ts`. Never log either column.
- Translation (`services/translate.ts`) refuses premium chapter bodies — only titles and free
  chapters are translated, so a paywall cannot be bypassed by switching language.
- Push: `services/push.ts` prunes tokens Expo reports as unregistered and returns early when
  `config.isTest`, because tests must never touch the network. Mobile registers in
  `apps/mobile/src/push.ts` on sign-in and removes the token on sign-out.
- Offline reading caches only unlocked chapters (`apps/web/src/lib/offline.ts`,
  `apps/mobile/src/offline.ts`); the reader shows an explicit "offline copy" banner instead of
  pretending the text is live.
## Admin panel

- Access is a capability map, not a role check: `ADMIN_CAPABILITIES` in
  `packages/shared/src/constants.ts` lists the roles allowed per capability (`MODERATION`,
  `CONTENT`, `FINANCE`, `SUPPORT`, `AUDIT`, `SYSTEM`). The API enforces it through
  `lib/admin.ts#requireCapability`; the web filters its tabs with the same map via `canAdmin`, so a
  new tab must name a capability in `TABS` or it silently appears for under-privileged staff.
- Every privileged write lands in `AuditLog` through `lib/admin.ts#audit` (suspend/restore, role
  change, wallet correction, refund, settlement run, story/chapter status, broadcast, TOTP). The
  audit tab reads `GET /admin/audit` and filters on `action`.
- Suspensions carry a reason and an optional expiry (`User.banReason`, `bannedUntil`, `bannedBy`).
  `lib/auth.ts#isSuspended` treats a past `bannedUntil` as lifted, so no job has to clear the flag;
  login shows the reason inside the 403 message.
- Money ops: `POST /admin/payments/:id/refund` calls the rail first (`services/razorpay.ts`), then
  claws coins back inside a transaction — never below zero, and the shortfall is reported. Payouts
  can be reconciled against RazorpayX with `GET /admin/payouts/:id/status`; without a configured
  rail it answers `synced: false` plus a note instead of guessing.
- `SettlementRun` logs every settlement attempt (`payouts.ts` wraps the run in try/catch), and
  `GET /admin/exports/{payouts,tds}.csv` produce filing-ready sheets (TDS CSV is scoped to the
  current financial year, section 194J).
- Staff 2FA is a dependency-free TOTP (`lib/totp.ts`, RFC 6238): the secret is stored as an
  encrypted JSON blob on `User.totpSecret`, `totpEnabledAt` gates the login, and disabling bumps
  `sessionVersion`. There are no recovery codes yet — that is a known gap.
- Scheduled publishing (`services/publishSweep.ts`) releases `DRAFT` stories that are
  `reviewStatus: APPROVED` and whose `publishAt` has passed; the server sweeps every 5 minutes.
  `GET /stories/featured` returns stories pinned by `featuredRank`; the discover page renders them
  as the editors' shelf.
- `Broadcast` stores each announcement with its segment and recipient count; the route writes
  `Notification` rows for the segment and one push per device, so a resend is a new row, not a
  duplicate push.
- The user drawer (`GET /admin/users/:id`) answers profile, wallet, counts, KYC, devices, coin
  ledger, payouts and account audit in one call — keep it one call, support uses it mid-conversation.

- Deployment has two files: `docker-compose.yml` for a local self-host run and
  `docker-compose.prod.yml` for the real stack (Postgres, API, nginx web, backup loop; only the web
  port is published). Media goes to the `uploads-data` volume via `UPLOADS_DIR`, so a redeploy never
  loses a cover; `scripts/backup.sh` / `restore.sh` wrap `pg_dump` + the media tarball.
- The committed Prisma migration is SQLite SQL. Before a Postgres deploy, generate a migration
  against a real Postgres (`prisma migrate dev`) and switch the entrypoint from `db push` to
  `migrate deploy`; until then the container pushes the schema on boot, which keeps no history.
- Deployment is `docker-compose.yml` (Postgres + API + nginx-served web). The API image flips the
  Prisma provider at boot from `DB_PROVIDER`, so `dist/server.js` must stay the build output —
  `apps/api/tsconfig.build.json` emits from `src/` only, while `tsconfig.json` stays wide for tests.

## Local dev servers (as run in this workspace)
- API: `npm run build -w @qisso/api` then `cd apps/api && node dist/server.js` (reads `apps/api/.env`, listens on :4000). Code changes need a rebuild + restart; there is no watcher.
- Web preview: `VITE_API_PROXY=http://127.0.0.1:4000 npm run preview -w @qisso/web -- --port 12002 --host 127.0.0.1`
- Move the API port and remember to repoint the preview proxy if you move the API; a stale proxy shows up as HTTP 500 on `POST /api/*`.
- Seeded logins use password `qisso12345` (`pathak@qisso.app` = READER/en, `lekhak@qisso.app` = WRITER/hi). API tests use their own `test.db` with `chatuser@example.com` / `password123`.

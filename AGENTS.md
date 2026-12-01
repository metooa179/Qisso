# AGENTS.md

Repository notes for future sessions on the Qisso monorepo.

## Commands

```bash
npm install
npm run build -w @qisso/shared   # required before typechecking any client
npm test                         # API suite, 622 tests, real Fastify + SQLite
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

## API layout

`apps/api/src/modules/<domain>/` holds one folder per domain: `controller.ts` (HTTP), `service.ts`
(business rules, the only writer through Prisma) and whatever the domain owns — sweeps, handlers,
access rules. `apps/api/src/modules/registry.ts` is the single list `app.ts` mounts; add a module
there or its routes never reach the product, and `test/modules.test.ts` fails if a folder with a
controller is missing from it. `src/routes/` and `src/services/` no longer exist.

## API contract

`/api/v1` is the canonical prefix (`/v1` and the bare path still answer, with `Deprecation` +
`Link` headers). `src/lib/openapi.ts` collects every route through Fastify's `onRoute` hook at boot;
`GET /openapi.json` and `GET /docs` are generated from that list, so a new module documents itself
the moment it is in the registry. A route is public only if it is in `PUBLIC_ROUTES` there — and
`test/api-contract.test.ts` probes every route without a token, so a handler that forgets to
authenticate fails the suite. Authenticate before `parse()`: a `400` to an anonymous caller leaks
the payload shape.

## Conventions

- Views returned to clients must match `packages/shared/src/types.ts`. Add the type there first, then
  the service, then the client method in `QissoClient`.
- Money only moves through `apps/api/src/modules/coins/service.ts` (`postCoins` and the intents built on
  it), always inside a `prisma.$transaction`, so every balance change carries its `CoinTransaction`
  row. No route writes `Wallet.coinBalance` itself. `modules/coins/controller.ts` decides prices and orders,
  the ledger moves the coins.
- Every ledger entry carries a unique `idempotencyKey`; a replay returns the original row and moves
  nothing. Callers that write a second row beside the movement (a gift, an author earning) must check
  the returned `applied` flag first, or a retried tap duplicates the side effect.
- Tests hit real endpoints through `buildApp()` and `test/helpers.ts`; do not introduce database
  mocks.
- Web styling uses the night theme in `apps/web/tailwind.config.js`: the `ink` scale is inverted
  (50 = page background, 950 = brightest text), `saffron` is the teal accent, `coral` the CTA and
  `gold` premium. Reuse `components/UI.tsx` primitives and the `.card` / `.btn-*` / `.chip` /
  `.field` component classes instead of new class soup. `apps/mobile/src/theme.ts` mirrors the same
  palette (`colors.solid` is the fill behind light text).

## Roles

- `ROLES` in `packages/shared/src/constants.ts` is the single list: `READER`, `WRITER`, `CREATOR`,
  `MODERATOR`, `FINANCE`, `SUPPORT`, `ADMIN`, `SUPER_ADMIN`.
- Never compare `role === 'ADMIN'` by hand. Use `hasRole(role, ['ADMIN'])` for a permission override,
  `canAdmin(role, capability)` for an admin tab, and `isStaff(role)` for "may open the panel".
  `SUPER_ADMIN` passes all three; `requireRole` on the server honours it too.
- Admin work is split by capability, not by role: `MODERATION`, `CONTENT`, `FINANCE`, `SUPPORT`,
  `AUDIT`, `SYSTEM`, and `ROLES`. Only `ROLES` is Super Admin only, which is why
  `PATCH /admin/users/:id` with a `role` needs it.
- The last remaining `SUPER_ADMIN` cannot be demoted (`last_super_admin`); promote a second one first.
- Bootstrap: set `SUPER_ADMIN_EMAILS` and register with that address. Nobody can grant the role over
  the API until a Super Admin exists.
- `CREATOR` owns community rooms: `POST/PATCH/DELETE /chat/rooms/:id` and
  `GET /chat/rooms/:id/members` check room ownership (`ChatMember.role === 'OWNER'`), not the global
  role, so a writer or admin who opens a room owns that room only.
- Role labels come from `roleLabel(locale, role)` in `@qisso/shared`; do not hardcode role strings in UI.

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

- Feed: `apps/api/src/modules/social/postController.ts` (posts, likes, comments) — web `pages/Feed.tsx`, mobile
  `app/feed.tsx`. Payloads reuse `PublicUser.verifiedTier` so every surface can draw the same tick.
- Chat: `apps/api/src/modules/chatrooms/controller.ts` (rooms, members, messages) — DM, `SUPERFAN`, creator-owned
  community rooms and club rooms,
  `messagePrivacy` on the user gates new DMs. Web `pages/Chat.tsx` serves both the `/chat/:roomId`
  room and the messages tab.
- Membership + ticks: `apps/api/src/modules/subscriptions/controller.ts` sells `SILVER` / `GOLD` / `DIAMOND` (tick,
  ad-free, coins included); ad suppression reads `adFree` from the session user, premium chapters
  read `unlockedChapterIds`.
- Notifications (§26): `apps/api/src/modules/notifications/controller.ts` plus `services/notify.ts`; every social
  write fans out through it, so new endpoints should call `notify()` rather than writing rows by hand.
  A notification is `{ type, category, titleKey, bodyKey, params, href }`: `NOTIFICATION_TYPE_CATEGORY`
  decides which of the thirteen reader switches gates it, and the row is dropped entirely when that
  category's `inApp` switch is off. Never store a finished Hindi sentence — add `notif*` keys to
  `packages/shared/src/i18n.ts` for both locales. `PATCH /notifications/preferences` is channel-wise
  partial (one category, one channel is enough); merging is done in the route, so keep it that way.
  `services/storyFanout.ts` rings followers on new chapters and published stories and swallows its own
  errors — a bell must never fail the publish.
- Library + reading lists (§27): `services/library.ts` is the one place that decorates a story with
  reader progress — `percent`, `latestChapter` and `newChapters` (published chapters after the
  resume point). `GET /me/library` and `GET /me/lists/:id` both use it, so a card never needs a
  second request. `ReadProgress` (continue reading) and `ReadingHistory` (opened chapters) are
  different tables on purpose: `DELETE /me/library/:storyId` drops only the progress row, and the
  history endpoints never touch it. `ReadingList`/`ReadingListItem` are the reader's own shelves,
  capped by `READING_LIST_LIMITS` (40 lists, 200 items, 60-char name). A foreign list id answers 404,
  never 403, so ids are not confirmed. Web: `pages/{Library,History,ReadingListDetail}.tsx` and the
  "add to list" sheet on `StoryPage`; mobile: `app/library.tsx` and `app/reading-list/[id].tsx`;
  desktop adds a `qisso:open-library` menu event that `Layout.tsx` turns into a route.
- Meera (help bot) is rule-based in `apps/api/src/modules/meera-ai/service.ts`; each reply carries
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

- `GET /me/profile` (`apps/api/src/modules/earnings/controller.ts`) returns everything the profile page needs in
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
- Refunds are claim-first: `apps/api/src/modules/admin/financeController.ts` flips the order PAID → REFUNDING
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
  browses by. Never render one picker from the other's list: a Marathi interface would silently
  fall back to English on every string.
- The writing catalogue is **data, not a release**. `Language` rows are seeded from
  `CONTENT_LANGUAGES` (the PRD's eighteen: hi, en, ur, bn, mr, gu, pa, ta, te, kn, ml, or, as, ne,
  es, fr, ar, pt) by `ensureLanguages()` in `apps/api/src/modules/settings/languages.ts`, and
  `GET /languages` returns `{ system, content }` with only the enabled rows. Every picker, the
  Discover/mobile language chips and the Meera bot read that endpoint through
  `apps/web/src/lib/languages.ts` / `apps/mobile/src/languages.ts`, so an admin-added language shows
  up without an app build. `LANGUAGES` still carries Sanskrit so old stories render, but it is
  `content: false` and never offered for new writing.
- Writes are validated against the table, not the constants: `assertContentLanguage()` runs on
  register, `PATCH /me`, and story create/update, so an unknown or switched-off code is a 400
  `unknown_language`. Switching a language off is refused with `language_in_use` while stories are
  still filed under it.
- Admins manage the catalogue from the Languages tab (`LanguagesPanel` in
  `apps/web/src/components/AdminPanels.tsx`, capability `SYSTEM`): add a code, rename it, mark it
  RTL, or switch it off. Codes are immutable once created.
- Direction follows the **content**, not the interface: `isRtlLanguage(chapter.language)` flips
  `dir` on the reader body (web) and `textAlign`/`writingDirection` on the paragraphs (mobile).
  Urdu and Arabic are the RTL rows.
- Both picks live in one sheet (`apps/web/src/components/LanguageSheet.tsx`): two pills for the app,
  a two-column oval grid with the native name over the English name for the writing. Header globe and
  Settings both call `openLanguageSheet()`, which fires `qisso:language-open`; `Layout` owns the only
  instance. Keep the two section styles distinct — they are different questions.
- Meera speaks every writing language (all eighteen). `BOT_SCRIPTS` in
  `apps/api/src/modules/meera-ai/supportCopy.ts` holds one block per locale (greeting, fallback, question chips, replies, action labels); `/support/chat`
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
- `apps/web/src/lib/notifications.ts` owns the bell: `useNotificationCenter()` reads
  `/notifications/summary`, listens for `notification.new` on the socket, raises a browser
  `Notification` only when the tab is hidden, and mirrors the count onto the Electron dock badge
  (`window.qissoDesktop.setBadge`). Any page that marks something read must call
  `notifyInboxChanged()` so every mounted bell catches up.
- `Layout` owns every global action (notifications, search, wallet, theme, language, avatar menu), so
  pages must not repeat them in their own title rows. The header keeps one right-aligned control
  cluster (`ml-auto`, `gap-1.5 sm:gap-2`, `h-8 sm:h-9` controls) so it stays true from 320 px up;
  measure at 320/390/768/1280 after touching it. The ad-free pill is `hidden md:flex` and centres
  itself with `mx-auto`.
- Reader palette variables are keyed to `data-reader-bg` on `.reader-shell` (five papers) and the
  light/dark axis to `data-reader-mode`, not to the app theme; night paper and dark mode are one
  choice, so `useReaderSettings` never lets them disagree. The shell keeps an ink-token fallback so
  every app theme gets a paper. Surfaces inside the
  reader must tint from `currentColor` (see the ad slot) because app ink tokens are inverted there.
- `.btn-primary` uses the accent scale (`saffron-*` → `--accent-*`), so CTAs follow the theme. Coral
  is reserved for errors, likes and destructive actions.
- The "For you" feed is X's open-source home-mixer pipeline ported to stories: pure math lives in
  `packages/shared/src/ranking.ts` (light rank → heavy rank → `OON_SCALE` 0.75 → author diversity
  discount 0.5/0.25 → author cap), DB plumbing in `apps/api/src/modules/recommendations/ranking.ts`, route
  `GET /feed/for-you`. The heavy ranker weights and the two post-processing factors are the real
  values from `twitter/the-algorithm`; the engagement "predictions" are Bayesian-smoothed rates over
  reads because Qisso has no model service. Keep tuning knobs in the exported config objects, never
  inline, and keep the pipeline pure so `apps/api/test/ranking.test.ts` can drive it without a DB.
  A catalogue with fewer than three authors drops the two-per-author cap, otherwise a thin seed DB
  returns two stories.
- Chapter access is one rule in one place: `apps/api/src/modules/chapters/chapterAccess.ts` reads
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
- The लेखक batch is computed, never stored: `apps/api/src/modules/writer-studio/writerBadge.ts` counts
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
- `User.sessionVersion` is the coarse revocation lever: password change, password reset,
  deactivation and `/auth/logout-all` bump it, and `lib/auth.ts` rejects any token whose `ver`
  claim is behind. The fine lever is `AuthSession` (`services/sessions.ts`): one row per device,
  a refresh token stored as a hash, and a `sid` claim in the JWT. Signing out one device revokes
  that row, and `userFromToken` refuses a token whose session is revoked or expired — so the
  check happens on every request, not at the next token refresh. Do not add a third mechanism.
- Never hand a sign-in its own token. `issueSession()` in `routes/auth.ts` is the single place a
  proven identity becomes `{ token, refreshToken, sessionId, user }`; password, OTP and social
  sign-in all go through it, which is what keeps the device list, rotation and the new-device
  alert identical across providers.
- TDS lives in `services/tds.ts` (`decideTds`): 10% after ₹30,000 in a financial year, 20% without a
  verified PAN. Payouts return `{ authorId, gross, net, tds }`; a payout becomes `PAID` only with a
  bank reference, whether `payoutTransfer.ts` moved the money or an admin typed the UTR.
- KYC stores `panHash` (HMAC with `PAN_HASH_PEPPER`) for duplicate checks and the AES-encrypted PAN
  for display; attempts are rate-limited in `services/kyc.ts`. Never log either column.
- Translation (`services/translate.ts`) refuses premium chapter bodies — only titles and free
  chapters are translated, so a paywall cannot be bypassed by switching language.
- Push (§42): `modules/notifications/push.ts` routes each `PushToken` row to FCM (android), APNs
  (ios), Web Push (web) or Expo (any `ExponentPushToken[…]`); the senders live in
  `pushProviders/` and each one is `configured()` only when its credentials exist. Every attempt
  writes a `PushDelivery` row, invalid tokens are deleted after a `PRUNED` receipt, and
  `sendPush` itself enforces `pushEnabled` + the category switch, so a direct caller cannot
  bypass a mute. It returns early when `config.isTest` unless a test injected senders with
  `setPushSendersForTests`. Mobile registers the **native** device token in
  `apps/mobile/src/push.ts` (Expo token only as fallback); web subscribes in
  `apps/web/src/lib/web-push.ts` against `public/push-sw.js`.
- Security (§43) is layered, not a single middleware: `lib/security.ts` sets the headers, the
  HTTPS redirect and the `Origin` allowlist on writes; `lib/securityEvents.ts` writes a
  `SecurityEvent` row for the things an operator needs to see (failed logins, TOTP replays,
  refresh reuse, forged webhooks, rate-limit bursts, denied capabilities, malware hits). Never log
  a password, token or full email in that table — the login path hashes the address.
- `requireCapability` (not `requireRole`) is what an admin route calls: it enforces the capability
  map *and*, with `REQUIRE_ADMIN_MFA`, that the staff account holds a TOTP factor. Adding an admin
  route with `requireRole` bypasses both.
- Uploads are validated in three steps and all three must stay: size cap, magic-byte sniff, then
  `scanUpload` from `lib/malwareScan.ts`. A scanner that is configured but unreachable rejects the
  file, because unchecked is not clean.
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
- Payment rails: `services/payments.ts` owns the routing (`resolveCheckout`), the state moves
  (`markOrderPending`, `markOrderFailed`) and the refund claim (`refundOrder`). India → Razorpay,
  other countries → `PAYMENT_INTL_PROVIDER` with a Razorpay fallback, native platforms → store
  billing only. A rail joins `GATEWAYS_WITH_ADAPTER` together with its order adapter; until then the
  preference falls back instead of pretending. Never accept card fields — the order schema strips
  them and `PaymentOrder` has no card column.
- Money ops: `POST /admin/payments/:id/refund` calls the rail first (`services/razorpay.ts`), then
  claws coins back inside a transaction — never below zero, and the shortfall is reported. The same
  `refundOrder` serves a buyer's approved request (`/admin/payments/:id/refund-request/approve`), so
  both paths share one claim guard and one idempotency key. Payouts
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
- `Broadcast` stores each announcement with its segment, recipient count and `pushed` count; the route
  writes `Notification` rows for the segment and one push per device, so a resend is a new row, not a
  duplicate push. `GET /admin/broadcast/preview` answers the reach first; the panel shows it before
  the send button is pressed. Announcements obey the `announcement` category switch.
- The user drawer (`GET /admin/users/:id`) answers profile, wallet, counts, KYC, devices, coin
  ledger, payouts and account audit in one call — keep it one call, support uses it mid-conversation.

- Deployment has two files: `docker-compose.yml` for a local self-host run and
  `docker-compose.prod.yml` for the real stack (Postgres, API, nginx web, backup loop; only the web
  port is published). Media goes to the `uploads-data` volume via `UPLOADS_DIR`, so a redeploy never
  loses a cover; `scripts/backup.sh` / `restore.sh` wrap `pg_dump` + the media tarball.
- The committed Prisma migration is SQLite SQL. Before a Postgres deploy, generate a migration
  against a real Postgres (`prisma migrate dev`) and switch the entrypoint from `db push` to
  `migrate deploy`; until then the container pushes the schema on boot, which keeps no history.
- The history is still incomplete: tables added by `db push` (ads, calls, translations, settlements)
  have no migration, so `migrate deploy` on an empty database stops early. Each PRD item that adds
  a table still gets its own migration folder (e.g. `20261216000000_reading_lists`), written by
  hand when `migrate dev` cannot run, and `20261215000000_notification_center` now creates the
  missing `Broadcast` table before altering it so a replay from scratch gets that far.
- Deployment is `docker-compose.yml` (Postgres + API + nginx-served web). The API image flips the
  Prisma provider at boot from `DB_PROVIDER`, so `dist/server.js` must stay the build output —
  `apps/api/tsconfig.build.json` emits from `src/` only, while `tsconfig.json` stays wide for tests.

## Local dev servers (as run in this workspace)
- API: `npm run build -w @qisso/api` then `cd apps/api && node dist/server.js` (reads `apps/api/.env`, listens on :4000). Code changes need a rebuild + restart; there is no watcher.
- Web preview: `VITE_API_PROXY=http://127.0.0.1:4000 npm run preview -w @qisso/web -- --port 12002 --host 127.0.0.1`
- Move the API port and remember to repoint the preview proxy if you move the API; a stale proxy shows up as HTTP 500 on `POST /api/*`.
- Seeded logins use password `qisso12345` (`pathak@qisso.app` = READER/en, `lekhak@qisso.app` = WRITER/hi). API tests use their own `test.db` with `chatuser@example.com` / `password123`.

## Category catalogue (§9: server-managed shelves, `MAX_CATEGORIES_PER_STORY = 5`)
- The shelf list is data, not code: the `Category` model (slug PK, label, english, group, sortOrder,
  active) is seeded once from `CATEGORY_SEED` in `packages/shared/src/constants.ts` on first boot
  (`ensureCategories()` in `apps/api/src/modules/stories/categories.ts`). Adding, renaming, regrouping or
  retiring a shelf is an admin action, not a release.
- Five groups (`romance-relationships`, `thriller-crime`, `horror-fantasy`, `action-drama`, `formats`)
  carry 46 shelves. Both clients render the catalogue grouped; nothing hardcodes a slug list, and the
  shipped list is only the offline fallback in `useCategories()`.
- `GET /categories` returns `{ groups, all }` with active shelves only. `?all=1` includes inactive ones
  **for admins only** (`CONTENT` capability), which is why an unauthenticated curl sees 45 rows after a
  shelf is switched off, not a bug.
- A story carries **one to five** distinct active slugs; `storyCategories` in `packages/shared/src/schemas.ts`
  validates count, repeats and unknown/retired slugs, and `Story.category` stays the rank-0 primary.
- Admin: `POST /admin/categories`, `PATCH /admin/categories/:slug` (label/english/group/sortOrder/active).
  The web `CategoriesPanel` (`components/AdminPanels.tsx`) lives on the admin श्रेणियाँ tab, next to
  कहानियाँ. Each row has an explicit "बंद करें / चालू करें" button rather than a bare checkbox — a
  mis-click on an unlabelled switch silently hides a shelf from every picker.
- Retiring a shelf hides it from pickers, filters and the admin add form but keeps its `StoryCategory`
  rows, so its stories stay readable and reappear if the shelf is switched back on.
- Admin-added shelves have no `t()` entry; `registerCategoryLabels()` in each client's `format.ts`
  feeds the server label into `categoryLabel(slug)` so a new slug renders instead of falling back to
  the raw slug.

## Three-shelf categories (superseded by §9, kept for history)
- `Story.category` stays the denormalised primary shelf (rank 0); `StoryCategory` holds the ordered
  picks. Every write path validates the shared `storyCategories` schema, so the array arrives as one
  to five distinct active slugs and `category` is always its first element.
- The web picker (`components/CategoryPicker.tsx`) numbers the picks as they are made; the edit form
  and create form both use it, and older stories with a single row still open fine.
- Category and sticker names do not go through `t()`. They live in a module-level locale in
  `lib/format.ts`, so anything that renders them must call `useLabelLocale()` to re-render when the
  app language changes; the provider sets the locale in an effect, after the first paint.
- `prisma/seed.ts` tops up existing demo stories on re-run (`topUpCategories`) instead of skipping
  them, so a dev database seeded before a model change catches up without a reset.

## Shelf following (For you signal)
- `CategoryFollow { userId, slug }` (`@@unique([userId, slug])`) records a reader's subscribed shelves.
  It is separate from `Follow`, which stays author-to-author.
- API: `GET /categories/following` returns `{ slugs }` in follow order; `POST /categories/:slug/follow`
  toggles exactly like `POST /writers/:id/follow` (`{ following, followedCount }`) and 404s on a slug
  missing from the live catalogue. Client methods: `api.followingCategories()` / `api.followCategory(slug)`.
- Ranking: `packages/shared/ranking.ts` treats a story as matching when **any** of its shelves is
  followed (`matchesFollowedCategory`), adding `3` in the light ranker and
  `AFFINITY_WEIGHTS.followedCategory` (0.6) in the heavy one. An explicit follow therefore outranks
  inferred reading affinity, which is capped at 0.2. Read history also credits every shelf of a story,
  not just the primary one — `RankCandidate.categories` is optional so older callers still work.
- Web (`pages/Discover.tsx`): the "Your shelves" panel on the Categories tab lists follows with a ✕ to
  unfollow; picking a shelf reveals a follow toggle beneath the chip row, and followed chips carry a ✓.
  The For-you tab shows the same shelves as filter shortcuts. Mobile has a dedicated `/shelves` screen
  (`apps/mobile/app/shelves.tsx`) and a shelf chip row on the home Discover list.

## Public profiles (`/author/:id`)
- `routes/profiles.ts` is the public face of an account and covers **readers as well as writers** —
  the older `GET /writers/:id` 404s on readers, so it is not the right endpoint for follow lists.
- Endpoints: `GET /users/:id` (counters, `isSelf`, `isFollowing`, `totalReads` over published stories),
  `GET /users/:id/followers`, `GET /users/:id/following`, `GET /users/:id/stories`. Lists page with
  the same opaque offset cursor as discover (`limit` ≤ 50, default 20). `?cursor=@@@` → 400.
- Profile views expose only `cardSelect` fields: id, name, avatar, ticks, role, contentLocale, join date.
  Email, phone, birth date and gender never leave the API; soft-deleted accounts 404 everywhere.
- Follower/following rows carry `followerCount`, `storyCount`, `isFollowing` and `isSelf` so the list can
  follow back in place. Counts are fetched with two `groupBy` queries per page, not one per row.
- Following still goes through `POST /writers/:id/follow` (toggle); it works for any user id despite the
  path name, and rejects self-follow with 409.
- Web: `pages/AuthorProfile.tsx` at `/author/:id` with tabs रचनाएँ/फ़ॉलोअर्स/फ़ॉलोइंग stored in
  `?tab=` so a list is linkable; the follower list is keyed on `followerCount` so following the person
  refetches it. Own `/profile` counters link to `?tab=followers|following`. Author names in the story
  page, feed posts and reader reviews link to the profile.
- Mobile: `app/user/[id].tsx` (tabs as chips, infinite scroll) reached from the story screen's author card.
- `api.userFollowers` / `api.userFollowing` must be called as methods — passing them around detaches
  `this` and throws inside the request helper.

## Premium gem (Qisso Premium)
- A story is premium when it has at least one **published paid chapter**. `StorySummary.isPremium`
  carries that as a derived boolean from `chapterCount > freeChapterCount` (set in
  `lib/serialize.ts`), so nothing is tagged by hand and the gem appears/disappears on its own as
  chapters are priced or drafted.
- The mark is artwork only: the red gem, no label. Source is `scripts/assets/premium-diamond.svg`.
  Web inlines it in `components/PremiumDiamond.tsx` (gradient ids are per-instance via `useId`, since
  a list renders many at once); React Native loads the bitmaps
  `apps/mobile/assets/premium-diamond{,@2x,@3x}.png` that `scripts/build-premium-diamond.py`
  rasterises from the same SVG — re-run it after editing the art.
- `Cover` reads `isPremium`, so every list built on a cover (home shelves, library, profile grids)
  inherits the gem; the story page places it in the tag row.
- The Qisso Premium shelf on Discover filters on `story.isPremium` rather than re-deriving the
  counters; keep new code on the flag so the definition stays in one place.

## Copy and plural rules (web + mobile + shared i18n)
- `t()` in `packages/shared/src/i18n.ts` treats any key listed in `COUNT_VARS` as a count string: when the
  count is exactly 1 and a `<key>One` entry exists, that entry wins. So a count string needs two entries —
  `reviews: '{count} reviews'` plus `reviewsOne: 'review'` — in **both** the `hi` and `en` blocks. Keep the
  `{count}` placeholder in the singular key when the number should still print (`'{count} review'`).
- Callers must pass the count: `t('reviews', { count })`. Passing a pre-formatted string skips the singular
  branch and is the usual way plurals regress.
- Prefer one noun key over per-screen variants (e.g. `seasonsAvailable`, `wTxCount`); duplicate keys in a
  locale block break the TS build with TS1117.
- Numeric slots that may be empty render an em dash (`—`), never `0` or `0.0` — see `StoryCard` and the
  profile grid. Ratings go through `toFixed(1)` on every surface.
- Primary page actions use `btn-accent` (theme accent, teal by default); the coral gradient is reserved for
  destructive/urgent states, not for "Get it"/"Subscribe".
- Floating bottom bars (`Discover` resume card, story page read bar) sit at `bottom-[72px]` to clear the
  mobile tab bar, drop to `md:bottom-4` on desktop, and carry `pr-32` below `md` so the Meera FAB never
  covers their CTA. Pages that host one reserve bottom space (`pb-*`) so the last card can still be read.
- Payout/KYC status enums never print raw (`REQUESTED`, `VERIFIED`); map them through `PAYOUT_STATUS` /
  `KYC_LABEL` (web `pages/Wallet.tsx`, mobile `app/wallet.tsx`). A rejected payout is `wPayoutRejected`,
  not "in progress".

## Building a test APK (Android)
- Toolchain that works here: JDK 21 (`/usr/lib/jvm/java-21-openjdk-amd64`), Android SDK at `~/android-sdk`
  (platform-tools, `platforms;android-35`, `build-tools;35.0.0`). `apps/mobile/android/` is prebuild output
  and is gitignored.
- `cd apps/mobile && npx expo prebuild --platform android --no-install`, then in `android/`:
  `./gradlew assembleRelease` (release signs with the debug keystore, so it installs without extra setup —
  fine for testing, not for Play).
- The Kotlin plugin on the build classpath is 1.9.24 while the root `kotlinVersion` default is 1.9.25, which
  breaks `expo-modules-core` Compose resolution; set `android.kotlinVersion=1.9.24` in `android/gradle.properties`.
- A bare release ships **no** embedded expo config, so `extra.apiUrl` never reaches `Constants.expoConfig`.
  Pass the backend in at bundle time: `EXPO_PUBLIC_API_URL=https://…/api ./gradlew assembleRelease`
  (`src/api.ts` reads that first). Verify with `strings <apk>/assets/index.android.bundle | grep <host>`.
- Build only `arm64-v8a` (`reactNativeArchitectures=arm64-v8a`). The new architecture needs the NDK, so
  local test builds set `"newArchEnabled": false` temporarily — revert `app.json` afterwards.
- CORS: the API reflects the caller's origin (`CORS_ORIGIN=*` default), but any Vite server in
  front of it must run with `cors: false`. Vite answers every `OPTIONS` itself when its own CORS is
  on, which swallows the API's `Access-Control-Allow-Origin` and makes cross-origin callers (Expo web,
  the APK's dev tooling) fail preflight even though the API is configured correctly.
- Mobile UI is a port of the web design, not a separate style: `apps/mobile/src/theme.ts` holds the
  same night palette tokens (`bg`/`surface`/`line`/`accent`/`gold`…), `src/ui.tsx` the shared kit
  (Cover, Field, SegTabs, SectionHeader, pill Button), and `src/shell.tsx` the chrome — sticky
  `AppHeader` with brand/bell/search/coin/locale/avatar, a desktop pill nav, a phone `TabBar`, and
  `Page` which centres content on a 1152px column. Every screen renders inside `Page`; new screens
  must too, otherwise the layout drifts. Breakpoints live in `useBreakpoint()` (phone < 640, wide ≥ 900).
- `apps/mobile/app/_layout.tsx` hides the native Stack headers and injects the web chrome
  (dark canvas, hidden scrollbars) so the app looks the same in the browser as on device.
- Cover art is `expo-linear-gradient` duotones keyed off the story id — the same palette as the web
  `coverGradient()`, so a story has one identity on both clients.
- The browser build of the mobile app loads no Indic face on its own, so Devanagari rendered as tofu
  boxes in Expo web. `app/_layout.tsx` injects the same Google Fonts link the web app uses and forces
  `'Noto Sans Devanagari'` on text nodes (react-native-web writes a system-only stack inline, hence
  `!important`); `serif` on web already names `'Noto Serif Devanagari'`. Native builds use the OS font
  and need none of this. No emoji as UI: they render as boxes on systems without an emoji font —
  `MeeraFace` is drawn from views for that reason.
- "For you" never includes the reader's own stories, including the thin-catalogue fallback: the feed
  answers "what next", so `forYouFeed` passes `ownAuthorId` to both the ranked and fallback pools.

## Ad Manager (placements, units, writer switches)
- One taxonomy for every client: `AD_PLACEMENTS` in `packages/shared/src/constants.ts`
  (`home-feed`, `explore`, `category`, `story-details`, `chapter-end`, `rewarded`, `app-open`) and
  `AD_FORMATS` (`banner`, `native`, `interstitial`, `rewarded`, `app-open`). Adding a placement means
  touching that array, `AD_PLACEMENT_META` in `apps/api/src/modules/ads/service.ts` (formats + default
  cadence), and the i18n `placement*` keys; nothing else enumerates placements by hand.
- `GET /ads/config` is public and returns settings, networks, placements and enabled units. Clients
  read it through `useAdConfig()` (`apps/web/src/lib/adConfig.ts`, `apps/mobile/src/adConfig.ts`) and
  decide cadence with `everyN`. A placement with no live unit falls back to the house creative.
- `/ads/event` is the only beacon; it drops events for a disabled placement, a disallowed format, an
  ad-free viewer or a writer who switched ads off, and answers `{ status: 'skipped', reason }`. Map
  that reason to copy with `adReason()` rather than inventing strings at the call site.
- Writer controls: `PATCH /stories/:id/ads` (`adsEnabled`, `rewardedAdsEnabled`) and
  `PATCH /chapters/:id/ads` (`adEligible`). Chapter eligibility rides on `ChapterSummary`, so list
  endpoints already carry it.
- Money: `/admin/ads/revenue` imports provider-reported revenue per network/day/country — the platform
  never estimates earnings. `/me/ad-earnings` pro-rates that total by the writer's share of
  impressions, because the provider cannot attribute revenue per story.
- `apps/api/test/ad-manager.test.ts` covers config, admin writes, impression gating, units, revenue
  split and reward eligibility. `resetDb()` also clears the `Ad*` tables, otherwise one test's admin
  write leaks into the next.

## Writer studio (PRD §13)
- A chapter body is a **block document** (`RichDoc` in `packages/shared/src/richText.ts`), never
  HTML. `richTextHtml.ts` renders it to reader HTML and converts pasted/edited DOM back to blocks.
  Anything that needs HTML (`/chapters/:id/preview`, the reader) derives it on the server, so the
  stored copy and the rendered copy can never disagree.
- `RichTextEditor` keeps the DOM as the live copy and writes back on every input; the parent's
  `value` only rewrites the DOM when it differs from what was just read (`renderedRef`), otherwise
  the caret jumps mid-typing. Bump `resetKey` after a load or a version restore.
- `ChapterEditor` autosaves on a fingerprint of title, description and doc, so a no-op edit never
  hits the API. Editing a live chapter keeps it live — publishing is a separate button.
- Publishing a chapter does **not** publish the story. `ChapterEditor` reads
  `GET /stories/:id/preview` after publishing and says so when the story is still a draft.
- Writer tags (`StoryTag`) are searchable: `discoverStories` matches them alongside title,
  description and writer name, and the story page renders them as chips that open `/?q=<tag>`.
- Versions and the coin price only exist off the free tier (`isFreeTier`); the editor skips the
  version list for free writers instead of showing an empty panel.

## Platform builds (web, Android, iOS, desktop)
- `docs/PLATFORMS.md` is the release guide; `docs/PRD-STATUS.md` maps the PRD to code.
- `npm run build:all` = shared + API + web + `expo export -p web`. CI runs the same three builds plus
  the API suite; native builds need EAS credentials and never run on a fork PR.
- The icon is generated, not drawn: `npm run icon` writes `apps/mobile/assets/{icon,adaptive-icon,splash-icon}.png`,
  `apps/desktop/assets/icon.png` and `apps/web/public/icon.png` from `scripts/build-app-icon.mjs`
  (pngjs, no fonts). Change the geometry there and rerun instead of editing PNGs.
- `apps/mobile/app.json` is the only source of truth for native config; `apps/mobile/android/` and
  `ios/` are prebuild output and gitignored. The AdMob `iosAppId` is still Google's sample id.
- `expo-splash-screen` is a real dependency because the splash lives in its plugin config; the
  top-level `splash` key is deprecated and ignored.

## Store billing (Play Billing, App Store IAP)
- Both stores forbid Razorpay for digital goods sold inside the app, so the native builds sell coin
  packs and membership months through `react-native-iap` and the server verifies the receipt.
- `GET /payments/store?platform=` is the single source of product ids (`storeProductId()` in
  `packages/shared/src/constants.ts`); the app never invents an id.
- `POST /payments/store/verify` (`apps/api/src/modules/payments/storeBillingController.ts`) verifies against
  `apps/api/src/modules/payments/storeBilling.ts` — Play's `androidpublisher` purchase lookup with a service
  account, or the App Store Server API with an ES256 JWT. Then it creates a `PaymentOrder` whose
  `providerOrderId` is the store transaction id and credits through `fulfillPaymentOrder`, the same
  path Razorpay uses. The unique `providerOrderId` is what makes a replay a no-op.
- Android purchases are consumed after crediting (`consumePlay`); without that, Play refuses to sell
  the same pack twice.
- The verifier is swappable (`setStoreVerifier`) so tests run the real route against a stand-in;
  `store-billing.test.ts` also drives `createStoreVerifier` with a fake `fetch` and real keys.
- `apps/mobile/src/iap/index.ts` loads `react-native-iap` lazily: the native module does not exist in
  Expo Go or on the web, so `index.web.ts` is a stub and the screens fall back to Razorpay.

## Realtime (WebSocket) and calls (WebRTC)
- Two layers, one rule: **the server never carries audio or video.** `apps/api/src/modules/calling/controller.ts`
  only introduces the two browsers, relays SDP/ICE (`POST /calls/:id/signal`) and stores a
  `CallSession` row (who rang whom, kind, status, duration, `endReason`, `adminNote`).
- `apps/api/src/lib/realtime.ts` is the hub: online presence, `message.new`, `call.ring`,
  `call.answered`, `call.signal`, `call.declined`, `call.ended`. `GET /realtime/ticket` mints a
  60-second JWT with `scope: 'realtime'`; the socket is `/realtime?ticket=…`. Both the HTTP bearer
  path and the ticket path resolve users through `userFromToken()`, so revocation cannot drift.
- Clients: `apps/web/src/lib/realtime.tsx` + `call.tsx`, `apps/mobile/src/realtime.tsx` +
  `call.tsx`. Both expose the same shape (`status`, `on(type, handler)`, `presence`,
  `refreshPresence`, plus `useCall()`), so a screen looks the same on web and native.
- Mobile calls are the only place with a platform split: `src/call/engine.ts` (react-native-webrtc),
  `engine.web.ts` (browser), `CallMedia.tsx` (`RTCView`) and `CallMedia.web.tsx`
  (`createElement('video')`). Metro picks the platform file; TypeScript checks both, so a change to
  `src/call/types.ts` must keep both engines compiling. The web export must never import
  `react-native-webrtc` — that is what the split is for.
- `react-native-webrtc` is a native module: calls work in a dev build or a store build, **not in
  Expo Go**. `engine.isSupported` is false there and the UI hides the buttons instead of crashing.
- Permissions: `apps/mobile/app.json` declares `RECORD_AUDIO`/`CAMERA`/`MODIFY_AUDIO_SETTINGS` and
  the two iOS usage strings; `apps/desktop/src/main.cjs` answers Electron's permission prompt
  (`setPermissionRequestHandler`), because Electron denies `media` by default.
- Config: `config.calls` (`CALLS_ENABLED`, `CALLS_MAX_MINUTES`, `CALL_RING_SECONDS`,
  `CALLS_ICE_SERVERS`). The kill switch is checked server-side in `/calls/config`, `start` and the
  socket; clients read it and hide the buttons. Default ICE is Google's STUN — **production needs a
  TURN server** or calls fail on symmetric NATs.
- Abuse: one live call per user, direct-room calls only, 3 calls per 10 minutes per pair (see
  `callLimit`), and every call is logged for `/admin` → कॉल, where a moderator can force-end it with
  a note. Tests live in `apps/api/test/calls.test.ts`; `resetDb()` must keep clearing `callSession`.

## Home dashboard (§8)

- One endpoint feeds the whole dashboard: `GET /home` in `apps/api/src/modules/recommendations/homeController.ts` →
  `buildHomeFeed()` in `apps/api/src/modules/recommendations/home.ts`. Every rail is built there, so a new rail
  means: add the id to `HOME_SECTIONS` (`packages/shared/src/constants.ts`), add the field to
  `HomeFeedView`, fill it in `buildHomeFeed`, then render it on web (`HomeDashboard.tsx`) and mobile
  (`src/HomeSections.tsx`).
- Rails obey the same rules as the rest of the reader surfaces: blocked writers are hidden on both
  sides (`authorFilter` in `home.ts`, `blockedAuthorIds` in `ranking.ts`), a private writer's story
  only appears once the follow is accepted, and a reader never sees their own story.
- Personalisation: `GET /home` reads `HomePreference` (hidden sections, interest shelves,
  languages). Sections in `HOME_SECTIONS_ALWAYS_ON` (`featured`, `recommended`) cannot be hidden.
  An explicit language pick is the only thing that filters rails — the account's `contentLocale` is
  a ranking signal, never a filter, or a Hindi reader with `contentLocale: en` sees an empty home.
- Sponsored placements: `Story.sponsored` + `Story.sponsorName`, set through
  `POST /admin/stories/:id/sponsor`. `toStorySummary` carries both fields, so the label follows the
  story into every rail; the UI must render it wherever a sponsored story appears.
- Chapters are numbered from 1, so "finished" in continue-reading is
  `chapter.index === story.chapterCount && percent === 100`.
- Tests: `apps/api/test/home.test.ts`; `resetDb()` clears `homePreference` too.

## Reader dashboard (§55)

- `GET /me/dashboard` (`apps/api/src/modules/dashboard/`) returns eleven sections in one call. The
  section ids in `READER_DASHBOARD_SECTIONS` are also the response keys and the `?sections=` values,
  so a new section means: id in the constant, field on `ReaderDashboard`, a builder in `service.ts`,
  then the card on web (`pages/ReaderDashboard.tsx`, route `/me`) and mobile (`app/dashboard.tsx`).
- Each section keeps the row shape of the endpoint that owns it (`library` rows are `/me/library`
  rows, `coins` rows are ledger rows), so "see all" is a link and never a second mapping. Row counts
  come from `READER_DASHBOARD_LIMITS`; `?limit=` overrides them up to 20.
- Only readable stories appear anywhere in the payload — `STORY_READABLE_STATUS`, never
  `status: 'PUBLISHED'`, or a story on hold vanishes from a reader's own library.
- Favourites are the reader's likes (there is no separate favourites table), and the recommendation
  section reuses `recommendations()`, which already drops stories the reader has started.
- Tests: `apps/api/test/reader-dashboard.test.ts`.

## Admin analytics board (§56)

- `GET /admin/overview` (`apps/api/src/modules/admin/overview.ts`) is one `Promise.all` that returns
  the fifteen §56 numbers plus the 14-day revenue series and the top five stories. The route in
  `admin/controller.ts` gates it on `SUPPORT` and caches the answer for 30 seconds
  (`?refresh=1` bypasses; tests always read fresh).
- The board mixes two kinds of number and says so. Lifetime totals (users, published stories and
  chapters, reads, coin sales, premium coins, subscription rupees, ad rupees, writer coins) ignore
  `?days=`; `range.days` only moves `users.activeDay`, `users.activeMonth`, `users.newWriters`, and
  the always-current `payouts.*`, `moderation.openReports`, `health`. Do not add a windowed number
  without putting it in `range`, or two admins will read the same card differently.
- Three definitions are shared, never re-implemented: "active" comes from `activeUserIds()` in
  `analytics/service.ts` (read, message, post, comment, call, coin movement); "total reads" is
  `Story.readCount`, which only the chapter-open endpoint increments; "integration configured" is
  `integrationStatus()` in `overview.ts`, which `/health` also answers with.
- Premium revenue is coins, not cash, so it is not part of `revenue.totalPaise` (coin sales +
  subscriptions + ads in paise). Showing premium rupees would double-count money that already
  arrived as a coin sale.
- Platform health is a verdict plus its reasons: `down` when the database ping fails, `degraded` on
  a failed job, a pending job older than 30 minutes, or a `CRITICAL` security event in the last day,
  otherwise `ok`. The web card prints those reasons and links to the Jobs tab, so nobody has to
  guess why the dot is amber.
- Web: `pages/Admin.tsx`, Overview tab — health card, then Reach / Content / Money / Operations.
  Payouts and reports tiles open the tabs that can act on them. i18n keys are `ov*` in
  `packages/shared/src/i18n.ts`.
- Tests: `apps/api/test/admin-overview.test.ts` (every number, the window, validation, capability,
  and the three health verdicts).

## Story details page and status lifecycle (§11)

- A story has one status, and the three lists in `packages/shared/src/constants.ts` decide who may
  set it: `STORY_STATUS` (all seven), `STORY_WRITER_STATUS` (draft, ongoing, completed, on hold,
  discontinued) and `STORY_READABLE_STATUS` (the last four of those). `UNDER_REVIEW` and `REMOVED`
  belong to staff; `updateStorySchema` only accepts the writer list, so a writer sending either is a
  400 rather than a silent no-op.
- Never compare against a status literal in a query. Every story read filters with
  `STORY_READABLE_STATUS` and every UI check goes through `isStoryReadable()`, or the next state
  added to the enum leaks into a catalogue nobody remembered to update.
- Labels come from `storyStatusLabel(locale, status)` (next to `roleLabel`); the chip colours are
  per-screen maps (`STATUS_TONE` in `StoryPage.tsx`, `ADMIN_STATUS_TONE` in `Admin.tsx`).
- `publishedAt` is stamped once, on the first move out of `DRAFT`. Publishing a chapter also stamps
  it (`chapters.ts`), so a story can carry a release date while still being a draft — that is why the
  details page shows "last updated" from `updatedAt` and not the release date.
- Going live needs a readable chapter: both `POST /stories/:id/publish` and a `status` change out of
  `DRAFT` answer 409 `no_chapters` without one.
- The reader shelf is the `SavedStory` join table (`userId` + `storyId`, composite PK) behind
  `POST /stories/:idOrSlug/save` (toggle, returns `{ saved }`) and `GET /me/saved`. `StoryDetail`
  carries `isSaved` so the details page renders the toggle without a second call. `resetDb()` clears
  `savedStory`.
- Tests: `apps/api/test/story-details.test.ts`.

## User-run groups (§23)

- A group is a `ChatRoom` with `kind: 'GROUP'`. Any signed-in reader may open one; the creator's
  `ChatMember.role` is `OWNER`. The community path (`kind: 'PUBLIC'`) still needs `CREATOR`,
  `WRITER` or `ADMIN`, so the two live in the same route with different gates.
- The invite link is the only door: `ChatRoom.inviteCode` + `inviteEnabled`, `/chat/invites/:code`
  for the join screen and `/chat/invites/:code/join` for the join. `POST /chat/rooms/:id/join`
  answers `403 invite_required` for a group, so the old open-join button can never sneak someone in.
- `roomView()` returns `canRead: false` for a group the caller has not joined but still fills name,
  rules and member count — the join screen needs those, and the thread route is what refuses
  (`403 not_a_member`). Do not turn the whole view into a 403 or the invite page goes blank.
- Role ladder is `MEMBER < ADMIN < OWNER` (`ChatMemberRole`). Only the owner promotes; an admin
  cannot remove or mute another admin, and nobody can remove or mute the owner
  (`owner_protected`, `owner_only`). The owner also cannot leave (`owner_cannot_leave`); they close
  the group instead.
- Mutes are `ChatMember.mutedUntil` + `mutedBy` + `mutedReason`. A muted member still reads; only
  `assertCanPost` refuses (`403 muted`). `ChatRoom.status = SUSPENDED` refuses with
  `group_suspended` and keeps the history readable.
- Media messages are `ChatMessage.mediaUrl` + `mediaType`, and `sendMessageSchema` only accepts a
  path on `UPLOAD_PATH`, so a message can never point at another host.
- Staff moderation: `GET /admin/groups`, `POST /admin/groups/:id/action` (`SUSPEND` / `REINSTATE`,
  note shown to members), plus `hideTarget()` in `moderation.ts` suspending the group when a GROUP
  report is resolved — the moderator's note becomes `suspendedReason`.
- Client surfaces: web `pages/Chat.tsx` (thread, members drawer, invite drawer, report), web
  `pages/GroupJoin.tsx` at `/chat/join/:code`, `GroupsPanel` in `components/AdminPanels.tsx`, mobile
  `app/chat/[roomId].tsx`, `app/group/[roomId].tsx` (roster, invites, rules, report) and
  `app/chat/join/[code].tsx`. Group creation lives in the messages tab of both feeds.
- Tests: `apps/api/test/group-chat.test.ts` (18). `resetDb()` already clears `chatRoom`,
  `chatMember`, `chatMessage` and `report`.

## Global search (§28)

- One call, five collections: `GET /search` returns stories, writers, users, categories and tags
  (`searchAll` in `services/search/index.ts`). Narrowed variants are `/search/stories` (cursor
  paged), `/search/people?kind=writer|user`, `/search/categories`, `/search/tags`.
- Ranking lives in `services/search/rank.ts` and reads `SearchRanking` (one row, `id = 'default'`)
  for the signal weights; `DEFAULT_SEARCH_RANKING` in `@qisso/shared` is the fallback and the
  admin "reset" target. Scores are normalised to 0–100 per hit.
- Matching is `services/search/text.ts`: `normalizeQuery` lowercases and trims, and every regex
  there must keep `\p{M}` — Devanagari vowel signs are combining marks, so dropping them turns
  "भी" into "भ" and matches half the catalogue. `stemVariants()` trims a trailing matra so
  "दीया" finds "दीये की रात"; stems shorter than three characters are skipped on purpose.
- Synonyms are comma separated expansions per term (`SearchSynonym`), capped by
  `SEARCH_LIMITS.expansionTerms`; `matchedVia` on a hit tells the reader which term matched.
- Every signed-in search writes `SearchQueryLog`; anonymous searches are counted but never stored,
  and only logged queries with at least one hit feed `/search/trending`.
- `SearchHistory` is per reader: `GET/DELETE /me/search-history`, newest first, de-duplicated by
  query. The web and mobile screens also merge nothing else — the server row is the record.
- `OPENSEARCH_URL` switches the engine (`config.search.opensearch`); without it the SQL ranker in
  `services/search/rank.ts` answers. `SearchInsights.engine` reports which one ran.
- Client surfaces: web `pages/Search.tsx` at `/search` (debounced query in the URL, type and
  language chips, suggestions, trending, history), mobile `app/search.tsx`, the header search
  button on both, and the desktop menu item `CmdOrCtrl+F` that dispatches `qisso:open-search`.
- Admin: `SearchPanel` in `components/AdminPanels.tsx` (tab `search`, `CONTENT` capability) edits
  the weights, manages synonyms and reads the insights; every write is audited as
  `search.*`.
- Tests: `apps/api/test/search.test.ts` (19). `resetDb()` clears `searchHistory`,
  `searchQueryLog`, `searchRanking` and `searchSynonym`.

## Recommendations (§29)

- One call, every rail: `GET /recommendations?limit=&rails=` returns
  `{ personalised, rails, disabledRails, generatedAt }` (`recommendations()` in
  `services/recommendations.ts`). Rails are `forYou`, `fromHistory`, `favoriteCategories`,
  `preferredLanguages`, `trending`, `newWriters` (`RECOMMENDATION_RAILS`).
- The taste bundle is `loadSignals()`: reading history (`ReadProgress`, newest
  `RECOMMENDATION_LIMITS.historyWindow` rows), followed shelves (`CategoryFollow`), accepted
  follows, and languages from `HomePreference.languages` falling back to `User.contentLocale`.
  `categoryAffinity` is a share of reads per shelf, so one shelf cannot outvote the rest by volume.
- Scoring (`scoreStory`) is the weighted sum of the admin weights in `RecommendationRule` plus a
  small popularity and recency tie-break. Each item carries the reason the reader sees
  (`HISTORY`, `CATEGORY`, `LANGUAGE`, `TRENDING`, `NEW_WRITER`, `POPULAR`) and a 0–100 score
  relative to the rail's best item.
- Candidates come from two pools, half most-read and half newest. A single popularity pool would
  keep new writers out of every shelf for months, which is the discovery §29 asks for.
- Trending counts `ReadingHistory` rows inside `trendingWindowDays` over the *whole* candidate pool,
  not just what the viewer has left: otherwise the story everyone is reading drops out of
  "trending" for the one reader who already read it. With no reads recorded at all the rail falls
  back to popularity order instead of going blank.
- A writer is "new" while their *first* publication is inside `newWriterDays`
  (`groupBy` + `_min(publishedAt)`), so a second story does not reset the clock.
- Fairness in `composeRail`, in this order: `maxPerAuthor` cap (relaxed when the catalogue has
  only one or two writers), shelf diversity cap derived from `diversityPercent`, and an
  exploration quota that reserves evenly spaced slots for low-exposure work so new writers are
  mixed through the rail instead of parked at the bottom.
- Readers never see their own stories, blocked writers, or stories already in their history
  ("what to read next"; re-reading lives in continue-reading).
- `RecommendationImpression` logs what each signed-in reader was shown, per rail. It feeds
  `GET /admin/recommendations/insights?days=` (impressions, readers, authors, new-writer share,
  diversity = distinct authors / distinct stories, plus per-rail rows). Anonymous readers get no
  rows written.
- Admin: `GET/PATCH /admin/recommendations/rules` (`CONTENT` capability) edits weights, the
  new-writer window and boost, exploration, author cap, diversity and trending window, and toggles
  rails; every write is audited as `recommendation.rules.update`. An empty `enabledRails` is
  rejected by `recommendationRulesSchema` and reads back as "all on" if a row ever holds an empty
  CSV. `DEFAULT_RECOMMENDATION_RULES` in `@qisso/shared` is the fallback and the reset target.
- Client surfaces: web `pages/ForYou.tsx` at `/for-you` plus a nav entry, mobile `app/for-you.tsx`
  reached from a card at the top of the home "for you" segment, and the desktop wrapper picks the
  web route up with no change.
- Admin UI: `RecommendationsPanel` in `components/AdminPanels.tsx` (tab `recommendations`,
  `CONTENT` capability) edits the rules and reads the fairness report.
- Tests: `apps/api/test/recommendations.test.ts` (10). `resetDb()` clears
  `recommendationImpression` and `recommendationRule`.

## Reports and the moderation queue (§34)

- One write path: `POST /reports` (`reportSchema`) lands in `services/reports.ts` → `createReport`.
  Every surface funnels through it: `ReportTarget` is `STORY | CHAPTER | COMMENT | POST | USER |
  GROUP | MESSAGE`, and `resolveTarget` loads the row, its author and a `title`/`excerpt` preview.
- Allowed categories live in `REPORT_REASONS_BY_TARGET` (`@qisso/shared`), so a client never offers
  "plagiarism" on a chat message. `reportSchema` rejects a reason outside the target's set, and
  `REPORT_LIMITS` caps open reports per reader (20) and bursts per hour (30).
- Reporting your own content, a duplicate open report on the same target, and a group/message
  outside your membership fail with `cannot_report_own` / `already_reported` / `not_a_member`
  rather than a 500. Reports are never deleted: `RESOLVED` and `REJECTED` are records too.
- Statuses are `OPEN → IN_REVIEW → RESOLVED | REJECTED`. `reviewedBy`/`reviewedAt` are written on
  every decision, and each action is audited (`report.resolve`, `report.reject`, takedowns).
- `PATCH /admin/reports/:id` (`adminReportActionSchema`) resolves or rejects. A takedown is a
  separate decision: `POST`/`MESSAGE`/`GROUP` hide or delete through the same route, and the
  reporter gets a notification whose copy comes from keys, never a finished sentence.
- Clients: web `components/ReportDialog.tsx` (`ReportDialog` for a form, `ReportButton` for a row
  action) is used by Reader (story/chapter/comment), Feed (post), Chat (group + message) and
  AuthorProfile (user); the outcome is visible in Settings → "My reports". Mobile uses
  `src/report.ts` (`askReportReason`) because a native alert is the whole form there.
- Admin UI: `ReportsPanel` in `components/AdminPanels.tsx` (tab `reports`, `MODERATION`) with
  status tabs, target preview, claim, resolve and reject.
- Tests: `apps/api/test/reports.test.ts` (14).

## Platform analytics (§36)

- One endpoint: `GET /admin/analytics` → `services/analytics.ts` → `platformAnalytics()`. It answers
  the whole board in one response because every card must be counted over the same window; a set of
  per-card endpoints would drift apart within a day.
- Window: `?days=7|30|90|365` (default 30) or `?from=YYYY-MM-DD&to=YYYY-MM-DD`. Both ends are
  inclusive UTC days, so `to` is pushed to the next midnight internally. `ANALYTICS_LIMITS.maxDays`
  (730) caps a range; a backwards or too-long range is a `400`, not an empty board.
- Capability `ANALYTICS` (`FINANCE`, `MODERATOR`, `ADMIN`, `SUPER_ADMIN`). The board carries revenue,
  so finance needs it; reader and content counts are harmless for a moderator. Support and readers
  get `403`.
- "Active" means the account did something: read a chapter, sent a message, posted, commented, paid
  or called (`activeUserIds`). Sign-ins alone would miss a reader who stays logged in for weeks.
  `dau` is the last day of the window, `mau` the last 30 days of it, `stickiness` is `mau / total`.
- Reading time is measured, not estimated. `POST /stories/:id/progress` takes an optional `seconds`
  (the time since that reader's previous beat) which accumulates into `ReadingHistory.seconds`,
  capped at `ANALYTICS_LIMITS.maxSecondsPerBeat` (600) per beat so a hidden tab cannot claim a night.
  Web `Reader.tsx` and mobile `read/[storyId]/[index].tsx` both send it.
- `reading.reads` is one row per reader per chapter: `ReadingHistory` is unique on
  `(userId, chapterId)`, so a re-open counts once. All-time opens are `reading.lifetimeReads`
  (the `Story.readCount` counters), which is what "Total Reads" means in the PRD.
- Completion is per reader, not per chapter: `completionRate` is the share of in-range
  `ReadProgress` rows at or above 90%.
- Revenue is three streams plus their sum: coin packs (`PaymentOrder` `PAID` by `paidAt`),
  subscriptions (`Membership` started in range, split by tier), advertising (`AdRevenueDay`
  provider totals, falling back to `AdImpression` rows when no statement is imported). Premium
  chapter money is reported in coins (`Unlock.coinsSpent`), because that is how it is charged.
- AI usage is machine translation only — `StoryTranslation` + `ChapterTranslation` are the only
  external AI calls in the product. The card reports volume, success rate, provider and locale mix.
- Payouts read `PayoutRequest` in range (gross, TDS, net, by status) plus everything still owed
  (`REQUESTED` + `PROCESSING`). Calls and messages read `CallSession` and `ChatMessage`; `DIRECT`
  rooms are counted as DMs and every other room as a group.
- Web UI: `components/AnalyticsPanel.tsx` (tab `analytics`, capability `ANALYTICS`) with preset
  range chips, a custom date picker, KPI tiles, a daily chart that switches between reads, actives,
  coin sales and messages, and the popular/revenue/payout/AI/call/message cards.
- Tests: `apps/api/test/analytics-admin.test.ts` (15).

## Platform architecture (§37: versioning, queue, cache, storage, observability)

§37 asked for a hybrid backend that can be split later, without splitting it now. The result is
still one Fastify process, but every seam has a second implementation behind an env var.

- **Versioning** — `lib/versioning.ts` + `rewriteUrl` in `app.ts`. Every route answers on `/v1/…`
  and on its bare path; the bare path adds `Deprecation: true`,
  `Link: </v1/…>; rel="successor-version"` and `X-API-Version: 1`. Do not register a plugin twice
  to get both prefixes: `@fastify/websocket` throws `FST_ERR_DUPLICATED_PLUGIN_NAME` and the
  server dies at boot. `markVersion` writes on `req.raw` because `rewriteUrl` runs before the
  request wrapper exists. `QissoClient` (shared) already prefixes `/v1`.
- **Queue** — `Job` rows (`PENDING → RUNNING → DONE/FAILED`, `runAt`, `attempts`, `maxAttempts`,
  `dedupeKey`). `services/jobs.ts` claims with a compare-and-set, so two workers never run one row;
  failures back off `15s × 2ⁿ` (cap 1h); a dead worker's `RUNNING` row is reclaimed after
  `JOBS_LEASE_MS`. Kinds live in `services/jobHandlers.ts` (`content.sweep`, `payouts.settle`).
  `JOBS_INLINE=true` (default) runs the worker inside the API; `npm run worker` runs it alone.
  `GET/POST /admin/jobs*` (capability `SYSTEM`) plus the web `JobsPanel` (tab `jobs`).
- **Cache** — `lib/cache.ts`. `REDIS_URL` set → Redis; unset → process Map. `cacheRemember(key,
  ttl, load)`. Admin analytics caches for 60s with `?refresh=1` as the bypass.
- **Storage** — `lib/storage.ts`. `STORAGE_DRIVER=disk` (default) writes to `UPLOADS_DIR`;
  `s3` uses `@aws-sdk/client-s3` with path style for MinIO/R2 and answers with `S3_PUBLIC_URL`.
  `GET /uploads/:file` redirects to the object when the driver has a public URL.
- **Realtime fan-out** — `lib/realtimeBus.ts` publishes socket events over Redis so a reader on
  node A hears a message sent to node B. `realtime.send` goes through the bus; local delivery
  still happens directly. The socket is **push-only**: writes (send, typing, read, join, mute)
  stay on REST so permissions, rate limits and audit live in one place. A socket ticket is a
  60-second `realtime`-scoped JWT from `POST /realtime/ticket`, never interchangeable with a
  bearer token — `userFromToken(token, use)` enforces both directions, and `realtime.test.ts`
  covers it. Unauthorized upgrade → close `4401`; frame flood (30/10s) → `4429`. New client-facing
  events go through `realtime.broadcast`/`send` and must also be added to `docs/API.md`; staff
  events use `broadcastToStaff(event, capability)` from `lib/admin.ts`.
- **Observability** — `lib/metrics.ts` (Prometheus text on `/metrics`, `METRICS_TOKEN` optional),
  `lib/logger.ts` (pino to stdout, optional NDJSON shipping to `LOG_SHIP_URL`). Counters and
  histograms are labelled by route **pattern** (`/stories/:slug`), never by id.
- **Release** — `.github/workflows/release.yml` on `v*` tags: build/push GHCR images, SSH deploy,
  health check. Rollback is `IMAGE_TAG=<previous>` with `docker compose up -d`.
- **DR** — `scripts/backup.sh` / `restore.sh`, `docs/DISASTER-RECOVERY.md` (RPO 24h, RTO 1h,
  playbooks, quarterly drill checklist).
- Tests: `apps/api/test/architecture.test.ts` (versioning, metrics, queue claim/retry/lease/dedupe)
  and `platform-services.test.ts` (cache drivers, disk + S3 storage against a local HTTP server,
  log shipper, upload route writing to the bucket).

## §45–§50: policy, performance, flags, errors

- **Report reasons are per surface.** `REPORT_REASONS_BY_TARGET` in shared decides what a reader
  can pick; the API rejects a mismatch with `report_reason_mismatch`. Adding a reason means
  touching `constants.ts`, then every `REASON_KEYS` map — web `ReportDialog`/`Settings`/
  `AdminPanels` and mobile `src/report.ts`. Those maps are `Record<ReportReason, StringKey>`, so
  the typechecker names the files you missed.
- **Copyright notices have no reporter.** `POST /copyright/notices` is public and stores
  `reporterId: null` plus `claimantName/Email/Statement`. Anything that renders a report must
  accept a null reporter (`reportRightsHolder` is the fallback copy) and must not filter those
  rows out — they are the ones that need a lawyer's answer fastest.
- **Takedown stores what it replaced.** `applyReportAction` writes the target's previous status to
  `Report.restoreState`, so `REINSTATE` restores the real value instead of guessing `PUBLISHED`.
  A story's published status is `ONGOING`, not `PUBLISHED`.
- **Reference data is cached, writes drop the key.** `lib/cache.ts` exports `referenceKeys`,
  `REFERENCE_TTL_SECONDS` (300), `cacheForget` and `cacheRemember`. The reader-facing shelf
  catalogue, coin packs, `/languages` and the signed-out `/home` feed (45s) are read-through
  cached; the admin category write calls `cacheForget(referenceKeys.categories)`. A signed-in
  `/home` is never served the shared copy.
- **Do not `vi.spyOn` a Prisma model method in a test.** The delegate is a proxy; restoring the
  spy leaves later queries in that file broken (500s). Assert caching through behaviour — publish
  something after warming the cache and check it is still absent.
- **Cover art is an `<img>`, not a CSS background.** `loading="lazy"` + `decoding="async"` in
  `Cover.tsx`; a background image is fetched with the document and blocks a long feed.
- **Every error payload carries `requestId`.** `app.ts` sets it, `x-request-id` echoes it, and
  `hardening.test.ts` pins the exact key set of an error body. A suspended account gets
  `403 account_suspended`, not a bare 401.
- Tests: `content-policy.test.ts` (§45), `performance.test.ts` (§46), `flags-settings.test.ts`
  (§48/§49), `errors.test.ts` (§50).

## §52: deployment

- **One schema, many databases.** `apps/api/prisma/schema.prisma` stays SQLite. Everything else
  goes through `scripts/db/migrate.mjs`, which rewrites the provider into a temp copy and asks
  Prisma for the SQL. Do not add a second `schema.postgres.prisma`: two files drift, and the drift
  shows up as a production outage.
- **`db push` is a dev toy.** `apps/api/docker-entrypoint.sh` refuses it when `NODE_ENV=production`
  on SQLite and always runs `check` before `apply` on Postgres. `MIGRATION_MODE=off` exists for
  replicas and for a separate migration job.
- **A destructive plan is a stop, not a warning.** `migrate.mjs check` exits 1 on `DROP TABLE`,
  `DROP COLUMN` or `TRUNCATE`; `--allow-destructive` (or `ALLOW_DESTRUCTIVE=true`) is the only way
  past it, and the release workflow takes a dump before every deploy so that override is survivable.
- **Staging is an overlay**, `docker-compose.staging.yml`, not a copy of the production file. It
  sets its own project name and port `8081`, so both stacks fit on one box and a staging shortcut
  cannot leak into production.
- **Alert rules name real series.** `deployment.test.ts` greps the expressions in
  `deploy/monitoring/alerts.yml` and fails if a `qisso_*` metric is not emitted in
  `app.ts`/`lib/metrics.ts`/`admin/jobs.ts`. When you add a metric, add the alert in the same PR.
- **Alertmanager cannot read env vars.** `deploy/monitoring/alertmanager.yml.tmpl` is rendered with
  `sed` at container start; the committed file never holds the webhook URL.
- **Version bumps are one command.** `node scripts/version.mjs bump X.Y.Z` writes every
  `package.json`, `apps/mobile/app.json` and a `CHANGELOG.md` entry; `release.yml` refuses a tag
  that disagrees. Never edit one manifest by hand.
- **Rollback is a workflow**, not an SSH session: `rollback.yml` → `scripts/rollback.sh` → health
  check → the tag is written into `.env` so the next deploy does not drift back to `:latest`.
- Tests: `apps/api/test/deployment.test.ts` (24 cases: migration guard, entrypoint behaviour with
  stubbed binaries, workflow contents, compose separation, alert/metric agreement, version script).

## §31: rewarded ads are proved by the network, not the client

- **The client cannot grant an unlock.** `POST /ads/reward/claim` mints a nonce; AdMob echoes it
  back inside its signed `GET /ads/ssv` callback; only that callback writes the `Unlock` row.
  `POST /chapters/:id/unlock/ad` merely reads it back. With `ADMOB_SSV_REQUIRED` (default in
  production) a claim without a callback answers `409 ad_verification_pending`.
- **The signature covers the raw query.** `lib/admobSsv.ts` parses the query string itself and
  verifies the ECDSA signature over the exact bytes Google signed, then pins the `key_id` it used.
  Never rebuild the string from parsed params — re-encoding changes the bytes and every callback
  fails verification.
- **A rejection is an event.** `AD_SSV_REJECTED` goes to `SecurityEvent` with the reason, so a burst
  of forged callbacks is visible in `/admin/security/events`.
- **No network, no button.** Web and desktop have no rewarded SDK, so `useRewardedAd().available` is
  false there and the paywall hides the option instead of pretending. `apps/mobile/src/ads.tsx`
  returning `true` after a fake five-second wait was the bug that made this whole path dishonest.
- Tests: `apps/api/test/admob-ssv.test.ts` (forged signature, wrong user, stale timestamp, unknown
  claim, replay, strict mode, claim requires a premium chapter).

## §26: Meera remembers

- `MeeraTurn` stores one saved exchange per signed-in chat: locale, question, answer, intent and the
  escalation flag. `GET /support/history` replays oldest-first (cap 200), `DELETE /support/history`
  clears only the caller's thread.
- Anonymous chat is answered and not stored — never invent a user id to make history work.
- Both clients open the panel with the saved thread first (`apps/web/src/components/SupportBot.tsx`,
  `apps/mobile/src/SupportBot.tsx`) and offer a clear action when a thread exists.
- Tests: `apps/api/test/meera-history.test.ts` (save, anonymous no-op, cross-user isolation, limit
  and order, clear, 401 without a session).

## Acceptance walk

- `npm run acceptance` runs `scripts/acceptance.mjs` against a live API and walks every path the
  product promises — registration through payouts, ads, chat, calls, admin boards. `docs/ACCEPTANCE.md`
  maps each check to the route and the evidence it collects. It creates its own users, story and
  chapters, so it can be rerun; `/auth/*` rate limits it, and the script waits them out.
- Two facts that trip up new checks: the first **ten** chapters of a story are free
  (`CHAPTER_ACCESS.freeChapters`), and a coin unlock pays the writer **70%** into
  `totalAuthorCoins` immediately but into `availableCoins` only after the 7-day hold.

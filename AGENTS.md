# AGENTS.md

Repository notes for future sessions on the Qisso monorepo.

## Commands

```bash
npm install
npm run build -w @qisso/shared   # required before typechecking any client
npm test                         # API suite, 87 tests, real Fastify + SQLite
npm run typecheck                # all workspaces
npm run db:push && npm run db:seed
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
- Long heredocs in one shell call can be truncated, leaving a file untouched. Verify with `grep`
  after writing large files.
- `ALLOW_DEV_PAYMENTS` gates `POST /payments/dev-capture`; keep it off in production.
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
- UI language lives in `PrefsProvider`; `t()` comes from `@qisso/shared/i18n` (hi + en complete,
  other languages fall back to English). Category names and relative dates do not go through `t()`
  — they read `setLabelLocale()` from `apps/web/src/lib/format.ts`, so keep it in sync in `prefs.tsx`.
- Header carries the wallet chip (`बटुआ` + balance, top row); the bottom nav ends with Profile.
- Reader palette variables are keyed to `data-reader-theme` on `.reader-shell`, not to the app
  theme; the shell keeps an ink-token fallback so every app theme gets a paper. Surfaces inside the
  reader must tint from `currentColor` (see the ad slot) because app ink tokens are inverted there.
- `.btn-primary` uses the accent scale (`saffron-*` → `--accent-*`), so CTAs follow the theme. Coral
  is reserved for errors, likes and destructive actions.

# AGENTS.md

Repository notes for future sessions on the Katha monorepo.

## Commands

```bash
npm install
npm run build -w @katha/shared   # required before typechecking any client
npm test                         # API suite, 44 tests, real Fastify + SQLite
npm run typecheck                # all workspaces
npm run db:push && npm run db:seed
npm run dev:api                  # :4000
npm run dev:web                  # :5173
```

Demo logins: `lekhak@katha.app` (writer), `pathak@katha.app` (reader, 120 coins) and
`admin@katha.app` (admin panel), password `katha12345`.

## Conventions

- Views returned to clients must match `packages/shared/src/types.ts`. Add the type there first, then
  the service, then the client method in `KathaClient`.
- Money only moves through `apps/api/src/services/commerce.ts`, always inside a `prisma.$transaction`
  with a matching `CoinTransaction` row.
- Tests hit real endpoints through `buildApp()` and `test/helpers.ts`; do not introduce database
  mocks.
- Web styling uses the night theme in `apps/web/tailwind.config.js`: the `ink` scale is inverted
  (50 = page background, 950 = brightest text), `saffron` is the teal accent, `coral` the CTA and
  `gold` premium. Reuse `components/UI.tsx` primitives and the `.card` / `.btn-*` / `.chip` /
  `.field` component classes instead of new class soup. `apps/mobile/src/theme.ts` mirrors the same
  palette (`colors.solid` is the fill behind light text).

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

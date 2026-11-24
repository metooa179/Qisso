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

Demo logins: `lekhak@katha.app` (writer) and `pathak@katha.app` (reader, 120 coins), password
`katha12345`.

## Conventions

- Views returned to clients must match `packages/shared/src/types.ts`. Add the type there first, then
  the service, then the client method in `KathaClient`.
- Money only moves through `apps/api/src/services/commerce.ts`, always inside a `prisma.$transaction`
  with a matching `CoinTransaction` row.
- Tests hit real endpoints through `buildApp()` and `test/helpers.ts`; do not introduce database
  mocks.
- Web styling uses the Tailwind tokens in `apps/web/tailwind.config.js` (ink/saffron/leaf, Fraunces +
  Inter + Noto script families). Reuse `components/UI.tsx` primitives instead of new class soup.

## Pitfalls

- `app.setErrorHandler` must be registered at the top of `buildApp`, before route plugins. Inside a
  plugin it is encapsulated and `AppError`s surface as 500s.
- Slug generation must keep combining marks (`\p{M}`); Devanagari matras are marks, not letters, and
  dropping them mangles Hindi slugs.
- `DATABASE_URL=file:./dev.db` resolves relative to `apps/api/prisma/`, so the file is
  `apps/api/prisma/dev.db`. Delete that file (not `apps/api/dev.db`) to reset.
- The web build script is `tsc -p tsconfig.json --noEmit && vite build`; `tsc -b` does not work here
  because the project is not composite.
- `ALLOW_DEV_PAYMENTS` gates `POST /payments/dev-capture`; keep it off in production.

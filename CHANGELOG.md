# Changelog

Every released version, newest first. Tags are `v<version>`, and a tag must match the
version in every `package.json` — `node scripts/version.mjs bump <version>` writes them
all at once (PRD §52).

## 0.1.0 — 2026-11-24

The first end-to-end build of the PRD: reader, writer, coins and moderation on one
API, with web, mobile and desktop clients.

- Accounts, sessions, TOTP, roles and capabilities; suspension answers `403 account_suspended`.
- Stories, chapters, premium unlocks, reading progress, bookmarks, reading lists.
- Writer studio: drafts, scheduled publishing, earnings, KYC and payouts.
- Coin economy: packs, wallet ledger, Razorpay orders, webhook-verified credits.
- Home dashboard, recommendations, search, categories and follows.
- Notification centre, push, messaging, chat rooms, groups and calls.
- Reports and moderation: per-surface reasons, copyright notices with counter-notices,
  takedown that can be reinstated, and the published content policy.
- Admin: analytics, feature flags, platform settings, job queue, ad revenue, settlements.
- Deployment: Docker Compose for development, staging and production, a release
  workflow with an approval gate, a rollback workflow, guarded migrations, Prometheus
  alerts and a backup/restore pair.

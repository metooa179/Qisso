#!/bin/sh
# PRD §52: the same image runs on SQLite for a demo and on Postgres for a real
# deployment. The Prisma schema ships as SQLite, so the provider is flipped here.
#
# MIGRATION_MODE controls the schema step:
#   auto   (default) Postgres: check, then apply. SQLite: db push, dev only.
#   check  report what this database still needs and stop.
#   apply  check, then apply. Refuses a destructive change without ALLOW_DESTRUCTIVE.
#   off    the schema is somebody else's job (a separate migration job or a replica).
set -e

if [ "$DB_PROVIDER" = "postgresql" ]; then
  sed -i 's/provider = "sqlite"/provider = "postgresql"/' prisma/schema.prisma
  npx prisma generate
fi

MODE="${MIGRATION_MODE:-auto}"
MIGRATE=/app/scripts/db/migrate.mjs
EXTRA=""
if [ "$ALLOW_DESTRUCTIVE" = "true" ]; then EXTRA="--allow-destructive"; fi

run_migrations() {
  case "$MODE" in
    off)
      echo "migrations: skipped (MIGRATION_MODE=off)"
      ;;
    check)
      node "$MIGRATE" check $EXTRA
      ;;
    apply|auto)
      if [ "$DB_PROVIDER" = "postgresql" ]; then
        node "$MIGRATE" check $EXTRA
        node "$MIGRATE" apply $EXTRA
      elif [ "$NODE_ENV" = "production" ]; then
        # db push keeps no history and can drop a column on a rename. Fine for a
        # demo on SQLite, not for a database someone cares about.
        echo "migrations: refusing db push on SQLite with NODE_ENV=production" >&2
        echo "migrations: point DATABASE_URL at Postgres, or set MIGRATION_MODE=off" >&2
        exit 1
      else
        echo "migrations: dev SQLite, pushing the schema"
        npx prisma db push --skip-generate
      fi
      ;;
    *)
      echo "migrations: unknown MIGRATION_MODE=$MODE (auto|check|apply|off)" >&2
      exit 1
      ;;
  esac
}

run_migrations
exec node dist/server.js

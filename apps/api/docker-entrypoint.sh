#!/bin/sh
# The Prisma schema ships with SQLite for local use; a Postgres deployment flips the
# provider here, so one image serves both.
set -e

if [ "$DB_PROVIDER" = "postgresql" ]; then
  sed -i 's/provider = "sqlite"/provider = "postgresql"/' prisma/schema.prisma
  npx prisma generate
fi

npx prisma db push --skip-generate
exec node dist/server.js

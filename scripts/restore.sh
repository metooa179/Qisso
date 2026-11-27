#!/usr/bin/env bash
# Restore a dump produced by scripts/backup.sh or the backup container.
#
#   ./scripts/restore.sh backups/db-20260101-030000.dump [backups/uploads-....tar.gz]
#
# Stops the API first so nothing writes while the schema is replaced.
set -euo pipefail

cd "$(dirname "$0")/.."
DUMP="${1:?usage: restore.sh <db dump> [uploads tarball]}"
MEDIA="${2:-}"

docker compose -f docker-compose.prod.yml stop api
docker compose -f docker-compose.prod.yml exec -T db \
  pg_restore -U "${POSTGRES_USER:-qisso}" -d "${POSTGRES_DB:-qisso}" --clean --if-exists < "$DUMP"
echo "database restored from $DUMP"

if [ -n "$MEDIA" ]; then
  docker compose -f docker-compose.prod.yml run --rm -T -v "$PWD/$MEDIA:/restore.tar.gz:ro" api \
    sh -c 'rm -rf /data/uploads/* && tar -xzf /restore.tar.gz -C /data/uploads'
  echo "media restored from $MEDIA"
fi

docker compose -f docker-compose.prod.yml start api
echo "api started"

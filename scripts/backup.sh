#!/usr/bin/env bash
# One-off dump of the production database and media, for use before a risky
# change or to pull a copy down locally.
#
#   ./scripts/backup.sh                 # writes to ./backups
#   BACKUP_DIR=/mnt/cold ./scripts/backup.sh
set -euo pipefail

cd "$(dirname "$0")/.."
BACKUP_DIR="${BACKUP_DIR:-./backups}"
STAMP="$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP_DIR"

docker compose -f docker-compose.prod.yml exec -T db \
  pg_dump -U "${POSTGRES_USER:-qisso}" -d "${POSTGRES_DB:-qisso}" -Fc > "$BACKUP_DIR/db-$STAMP.dump"
echo "wrote $BACKUP_DIR/db-$STAMP.dump"

docker compose -f docker-compose.prod.yml exec -T api \
  tar -czf - -C /data/uploads . > "$BACKUP_DIR/uploads-$STAMP.tar.gz"
echo "wrote $BACKUP_DIR/uploads-$STAMP.tar.gz"

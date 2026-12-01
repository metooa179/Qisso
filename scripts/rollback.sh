#!/bin/sh
# PRD §52 "Rollback Strategy". Roll the stack back to an image tag that already ran.
#
#   ./scripts/rollback.sh 1.2.2                 # production compose file
#   COMPOSE_FILES="docker-compose.prod.yml -f docker-compose.staging.yml" ./scripts/rollback.sh 1.2.1
#
# The database is not rolled back. Migrations are additive by policy (see
# docs/DEPLOYMENT.md), so an older image keeps working on a newer schema; if a
# release did drop something, restore the pre-release dump first.
set -eu

TAG="${1:-}"
COMPOSE_FILES="${COMPOSE_FILES:-${COMPOSE_FILE:-docker-compose.prod.yml}}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:${WEB_PORT:-8080}/api/health}"
# One file for production, two for staging (docker-compose.staging.yml is an overlay).
COMPOSE="docker compose -f $COMPOSE_FILES"

if [ -z "$TAG" ]; then
  echo "usage: $0 <image-tag>   (see: docker images | grep qisso)" >&2
  exit 2
fi

if ! $COMPOSE ps --services >/dev/null 2>&1; then
  echo "rollback: $COMPOSE_FILES is not a compose project here" >&2
  exit 2
fi

CURRENT="$(sed -n 's/^IMAGE_TAG=//p' .env 2>/dev/null | tail -1)"
echo "rollback: ${CURRENT:-unknown} -> $TAG"

# Fail before touching the running stack if the tag was never pulled.
if ! docker image inspect "$(sed -n 's/^API_IMAGE=//p' .env 2>/dev/null | tail -1 || echo ghcr.io/qisso/api):$TAG" >/dev/null 2>&1; then
  echo "rollback: image $TAG is not on this host, pulling it"
  IMAGE_TAG="$TAG" $COMPOSE pull api web
fi

IMAGE_TAG="$TAG" $COMPOSE up -d --remove-orphans

for attempt in 1 2 3 4 5 6 7 8 9 10 11 12; do
  if curl -fsS "$HEALTH_URL" | grep -q '"status":"ok"'; then
    echo "rollback: healthy on $TAG after ${attempt} attempt(s)"
    # Remember the tag so the next deploy does not silently go back to :latest.
    if [ -f .env ] && grep -q '^IMAGE_TAG=' .env; then
      sed -i "s/^IMAGE_TAG=.*/IMAGE_TAG=$TAG/" .env
    else
      printf '\nIMAGE_TAG=%s\n' "$TAG" >> .env
    fi
    exit 0
  fi
  sleep 5
done

echo "rollback: $TAG never became healthy. Logs:" >&2
$COMPOSE logs --tail 40 api web >&2
exit 1

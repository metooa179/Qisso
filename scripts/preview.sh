#!/usr/bin/env bash
# Starts the API and the web app on the two public ports of this workspace.
#   API: $API_PORT (default 12001)   Web: $WEB_PORT (default 12000)
# Processes are detached with setsid so they survive the shell that started them.
set -u

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
API_PORT="${API_PORT:-12001}"
WEB_PORT="${WEB_PORT:-12000}"
WEB_HOST="${WEB_HOST:-work-1-gndspjwyiagtbzxz.prod-runtime.all-hands.dev}"
API_URL="${API_URL:-https://work-2-gndspjwyiagtbzxz.prod-runtime.all-hands.dev}"

[ -f "$ROOT/packages/shared/dist/index.js" ] || npm run build -w @katha/shared --prefix "$ROOT"
if [ ! -f "$ROOT/apps/api/prisma/dev.db" ]; then
  npm run db:push --prefix "$ROOT" && npm run db:seed --prefix "$ROOT"
fi

(cd "$ROOT/apps/api" && setsid nohup env PORT="$API_PORT" HOST=0.0.0.0 CORS_ORIGIN='*' \
  npx tsx src/server.ts > /tmp/katha-api.log 2>&1 < /dev/null &)

(cd "$ROOT/apps/web" && setsid nohup env VITE_API_URL="$API_URL" \
  __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS="$WEB_HOST" \
  npx vite --host 0.0.0.0 --port "$WEB_PORT" --strictPort > /tmp/katha-web.log 2>&1 < /dev/null &)

for _ in $(seq 1 25); do
  api=$(curl -s -m 2 -o /dev/null -w '%{http_code}' "http://localhost:$API_PORT/health")
  web=$(curl -s -m 2 -o /dev/null -w '%{http_code}' "http://localhost:$WEB_PORT/")
  [ "$api" = "200" ] && [ "$web" = "200" ] && break
  sleep 1
done

echo "api  :$API_PORT -> ${api:-down}   ($API_URL)"
echo "web  :$WEB_PORT -> ${web:-down}   (https://$WEB_HOST/)"
echo "logs : /tmp/katha-api.log /tmp/katha-web.log"

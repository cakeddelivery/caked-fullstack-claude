#!/bin/sh
# Replace the running app without refusing a single request. Run on the server from the project folder:
#   sudo sh deploy/rolling/deploy.sh <image>
# Also the rollback: run it again with the previous image (printed at the end of every run).
#
# Steps: migrate -> start app-green (new image) -> wait until healthy -> stop app (drains) -> start app (new image) ->
# wait until healthy -> stop app-green (drains). `app` is the running service again at the end, so every other script
# (docker compose exec app ...) keeps working. Migrations must work with the old version too (docs/DEPLOY_TANPA_JEDA.md).
# If the new image does not become healthy, the old one keeps serving and this script exits 1.
set -eu

IMAGE="${1:?usage: deploy.sh <image>}"
ENV_FILE="${ENV_FILE:-.env.production}"
WAIT_SECONDS="${WAIT_SECONDS:-120}"

compose() { APP_IMAGE="$IMAGE" ENV_FILE="$ENV_FILE" docker compose -f docker-compose.prod.yml -f docker-compose.rolling.yml ${EXTRA_COMPOSE_FILE:+-f "$EXTRA_COMPOSE_FILE"} --env-file "$ENV_FILE" --profile rolling "$@"; }

# /health/route too: Caddy sends nothing to an image without it (older than this deploy method).
wait_ready() {
  i=0
  while [ "$i" -lt "$WAIT_SECONDS" ]; do
    id=$(compose ps -q "$1")
    if [ -n "$id" ] && docker exec "$id" node -e "Promise.all(['ready','route'].map(p=>fetch('http://127.0.0.1:3000/health/'+p))).then(r=>process.exit(r.every(x=>x.ok)?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1; then
      return 0
    fi
    i=$((i + 2)); sleep 2
  done
  return 1
}

# Caddy must already know both upstreams, otherwise stopping `app` would take the site down.
caddy_id=$(compose ps -q caddy)
[ -n "$caddy_id" ] || { echo "Caddy is not running." >&2; exit 1; }
docker exec "$caddy_id" grep -q 'app-green:3000' /etc/caddy/Caddyfile || { echo "Caddyfile is not set up for rolling deploy (docs/DEPLOY_TANPA_JEDA.md)." >&2; exit 1; }

old_id=$(compose ps -q app)
previous=""
[ -z "$old_id" ] || previous=$(docker inspect -f '{{.Config.Image}}' "$old_id")

echo "1/5 migrate"
compose run --rm --no-deps migrate

echo "2/5 start the new version next to the running one"
compose up -d --no-deps --force-recreate app-green
if ! wait_ready app-green; then
  echo "The new version did not become healthy. The old version is still serving; nothing was switched." >&2
  compose logs --tail 40 app-green >&2 || true
  compose stop app-green
  exit 1
fi
sleep 3

echo "3/5 stop the old version (it finishes its requests first)"
compose stop app

echo "4/5 start the new version as app"
compose up -d --no-deps --force-recreate app
if ! wait_ready app; then
  echo "app did not become healthy; app-green (new version) keeps serving. Check: docker compose logs app" >&2
  exit 1
fi
sleep 3

echo "5/5 stop the temporary copy"
compose stop app-green

echo "Done. Running: $IMAGE"
[ -z "$previous" ] || echo "Rollback: sudo sh deploy/rolling/deploy.sh $previous"

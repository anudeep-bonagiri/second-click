#!/usr/bin/env bash
# Bring up a local Lemmy for Second Click to test, from a clean database.
#
#   LEMMY_VERSION=0.19.3 bash examples/lemmy-up.sh
#
# Removes any earlier second-click-lemmy containers and volume first, so the
# database is clean, then starts postgres, Mailpit and Lemmy. A fresh Lemmy
# defaults to application-only registration with a register rate limit of three,
# so this opens registration and lifts that limit in the database, then restarts
# Lemmy to read the new values. Only second-click-lemmy resources are touched.
set -euo pipefail
cd "$(dirname "$0")"
: "${LEMMY_VERSION:?set LEMMY_VERSION, e.g. LEMMY_VERSION=0.19.3}"
export LEMMY_VERSION
COMPOSE=(docker compose -p second-click-lemmy -f lemmy-compose.yml)

wait_for_site() {
  for _ in $(seq 1 90); do
    if curl -sf "http://127.0.0.1:48621/api/v3/site" >/dev/null 2>&1; then return 0; fi
    sleep 2
  done
  return 1
}

echo "[up] clean start for Lemmy $LEMMY_VERSION"
"${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
"${COMPOSE[@]}" up -d

echo "[up] waiting for Lemmy to answer..."
wait_for_site || { echo "[up] Lemmy did not come up"; "${COMPOSE[@]}" logs lemmy | tail -40; exit 1; }

echo "[up] opening registration and lifting the register rate limit"
"${COMPOSE[@]}" exec -T db psql -U lemmy -d lemmy -v ON_ERROR_STOP=1 <<'SQL'
UPDATE local_site SET registration_mode = 'Open', require_email_verification = false, captcha_enabled = false, application_question = NULL;
UPDATE local_site_rate_limit SET register = 100000, register_per_second = 60, message = 100000, post = 100000, comment = 100000, search = 100000, image = 100000;
SQL

echo "[up] restarting Lemmy to pick up the new limits"
"${COMPOSE[@]}" restart lemmy >/dev/null
wait_for_site || { echo "[up] Lemmy did not come back after restart"; exit 1; }
echo "[up] ready: Lemmy $LEMMY_VERSION on 127.0.0.1:48621, Mailpit on 127.0.0.1:48625"

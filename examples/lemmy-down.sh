#!/usr/bin/env bash
# Remove every second-click-lemmy container, volume and network. Nothing else on
# this machine's Docker is touched.
set -euo pipefail
cd "$(dirname "$0")"
# The image tag is interpolated even for `down`; any value satisfies it.
export LEMMY_VERSION="${LEMMY_VERSION:-0.19.3}"
docker compose -p second-click-lemmy -f lemmy-compose.yml down -v --remove-orphans

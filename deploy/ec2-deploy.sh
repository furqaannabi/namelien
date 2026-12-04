#!/usr/bin/env bash
# Deploys the backend on the EC2 host after `git merge --ff-only origin/main`.
# Called by the host's deploy entry script (see deploy/ec2-entry.sh) with the
# commits before and after the merge. Pass "all" as a third argument to
# reinstall and restart everything.
#
# Services: MinIO and the facilitator in Docker (deploy/compose.yml); the ENS
# adapter, ENS keeper, underwriting API and sweeper under pm2. Secrets stay in
# the host's untracked .env files: .env, agents/.env, ens/.env, and
# ens/.env.keeper, which holds the namelien.eth key and only the keeper loads.
set -euo pipefail
before=$1 after=$2 mode=${3:-changed}
cd "$(dirname "$0")/.."

changed() {
  [ "$mode" = all ] || ! git diff --quiet "$before" "$after" -- "$@"
}
compose() { sudo docker compose --env-file .env -f deploy/compose.yml "$@"; }

for pkg in ens agents; do
  if changed "$pkg/package-lock.json"; then
    echo "[deploy] npm ci in $pkg"
    (cd "$pkg" && npm ci --no-audit --no-fund --loglevel=error)
  fi
done
if changed facilitator deploy/compose.yml; then
  echo "[deploy] rebuilding the facilitator"
  compose up -d --build
fi
if changed ens; then pm2 restart namelien-adapter namelien-keeper --update-env; fi
if changed agents; then pm2 restart namelien-underwriting namelien-sweeper --update-env; fi
pm2 save >/dev/null

# Each service answers on its port (401 or 404 without a token is fine). Retry
# every error: while a container starts, Docker's proxy accepts then drops.
for port in 4020 4031 4032 4030; do
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 --retry 30 --retry-delay 2 --retry-all-errors "http://127.0.0.1:$port/" || true)
  if [ "$code" = 000 ]; then echo "[deploy] nothing answering on $port" >&2; exit 1; fi
done
pm2 jlist | python3 -c '
import json, sys
down = [p["name"] for p in json.load(sys.stdin) if p["name"].startswith("namelien-") and p["pm2_env"]["status"] != "online"]
sys.exit(f"[deploy] not online: {down}" if down else 0)'
echo "[deploy] $before -> $after ($mode): healthy"

#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [[ ! -f .env ]]; then
  echo "Creating .env from .env.example..."
  cp .env.example .env
fi

set -a
# shellcheck disable=SC1091
source .env
set +a

command -v pnpm >/dev/null || { echo "pnpm is required" >&2; exit 1; }

mkdir -p "$ROOT_DIR/data/repositories"

export NODE_ENV="${NODE_ENV:-development}"
export DATABASE_URL="${DATABASE_URL:-postgresql://vora:vora-development-only@127.0.0.1:5432/vora}"
export REDIS_URL="${REDIS_URL:-redis://127.0.0.1:6379}"
export DATA_DIR="${DATA_DIR:-$ROOT_DIR/data}"
export VORA_ALLOWED_LOCAL_ROOTS="${VORA_ALLOWED_LOCAL_ROOTS:-$ROOT_DIR}"
export VORA_INTERNAL_SERVICE_SECRET="${VORA_INTERNAL_SERVICE_SECRET:-development-internal-secret}"
export VORA_MASTER_KEY="${VORA_MASTER_KEY:-0000000000000000000000000000000000000000000000000000000000000000}"
export VORA_RUNNER_URL="${VORA_RUNNER_URL:-http://127.0.0.1:4310}"
export VORA_USE_FAKE_MODEL="${VORA_USE_FAKE_MODEL:-false}"
export VORA_ALLOW_PRIVATE_PROVIDER_URLS="${VORA_ALLOW_PRIVATE_PROVIDER_URLS:-true}"
export POSTGRES_USER="${POSTGRES_USER:-vora}"
export POSTGRES_PASSWORD="${POSTGRES_PASSWORD:-vora-development-only}"
export POSTGRES_DB="${POSTGRES_DB:-vora}"
export POSTGRES_PUBLISHED_PORT="${POSTGRES_PUBLISHED_PORT:-5432}"
export REDIS_PUBLISHED_PORT="${REDIS_PUBLISHED_PORT:-6379}"

MODE="${1:-}"

port_listening() {
  local port="$1"
  if command -v lsof >/dev/null 2>&1; then
    lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1
    return $?
  fi
  (echo >/dev/tcp/127.0.0.1/"$port") >/dev/null 2>&1
}

choose_free_port() {
  local preferred="$1"
  shift
  if ! port_listening "$preferred"; then
    echo "$preferred"
    return 0
  fi
  local candidate
  for candidate in "$@"; do
    if ! port_listening "$candidate"; then
      echo "$candidate"
      return 0
    fi
  done
  echo "No free host port available (preferred $preferred; also tried: $*)" >&2
  exit 1
}

is_vora_owner() {
  local name="$1"
  [[ "$name" == vora-postgres-1 || "$name" == vora-redis-1 || "$name" == *vora-postgres* || "$name" == *vora-redis* ]]
}

rewrite_url_port() {
  local url="$1"
  local port="$2"
  echo "$url" | sed -E "s#(:[0-9]+)(/|\?|$)#:${port}\\2#"
}

ensure_docker() {
  if ! command -v docker >/dev/null; then
    echo "Docker CLI is required." >&2
    echo "Install Docker Desktop or Colima (brew install colima docker), then re-run." >&2
    exit 1
  fi

  if docker info >/dev/null 2>&1; then
    return 0
  fi

  if command -v colima >/dev/null; then
    echo "Docker daemon is not running. Starting Colima (this can take a minute)..."
    if ! colima start; then
      echo "Failed to start Colima." >&2
      echo "Try manually: colima start && pnpm dev" >&2
      exit 1
    fi
    for _ in $(seq 1 60); do
      if docker info >/dev/null 2>&1; then
        echo "Colima / Docker is ready."
        return 0
      fi
      sleep 2
    done
    echo "Colima started but Docker is still unavailable." >&2
    exit 1
  fi

  echo "Docker daemon is not running." >&2
  echo "Start Docker Desktop, or install/start Colima:" >&2
  echo "  brew install colima docker" >&2
  echo "  colima start" >&2
  echo "Then re-run: pnpm dev" >&2
  exit 1
}

resolve_published_ports() {
  local preferred_pg="$POSTGRES_PUBLISHED_PORT"
  local preferred_redis="$REDIS_PUBLISHED_PORT"
  local pg_owner redis_owner

  pg_owner="$(docker ps --filter "publish=${preferred_pg}" --format '{{.Names}}' 2>/dev/null | head -1 || true)"
  redis_owner="$(docker ps --filter "publish=${preferred_redis}" --format '{{.Names}}' 2>/dev/null | head -1 || true)"

  if port_listening "$preferred_pg" && ! is_vora_owner "$pg_owner"; then
    POSTGRES_PUBLISHED_PORT="$(choose_free_port 5433 55432 54329)"
    echo "Host port ${preferred_pg} is busy${pg_owner:+ (by ${pg_owner})}. Using PostgreSQL host port ${POSTGRES_PUBLISHED_PORT}."
  fi

  if port_listening "$preferred_redis" && ! is_vora_owner "$redis_owner"; then
    REDIS_PUBLISHED_PORT="$(choose_free_port 6380 56379 63790)"
    echo "Host port ${preferred_redis} is busy${redis_owner:+ (by ${redis_owner})}. Using Redis host port ${REDIS_PUBLISHED_PORT}."
  fi

  export POSTGRES_PUBLISHED_PORT REDIS_PUBLISHED_PORT
  DATABASE_URL="$(rewrite_url_port "$DATABASE_URL" "$POSTGRES_PUBLISHED_PORT")"
  REDIS_URL="$(rewrite_url_port "$REDIS_URL" "$REDIS_PUBLISHED_PORT")"
  export DATABASE_URL REDIS_URL
}

wait_for_postgres() {
  local compose=("$@")
  echo "Waiting for PostgreSQL..."
  for _ in $(seq 1 60); do
    if "${compose[@]}" exec -T postgres pg_isready -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" >/dev/null 2>&1; then
      echo "PostgreSQL is ready."
      return 0
    fi
    sleep 1
  done
  echo "PostgreSQL did not become ready in time." >&2
  "${compose[@]}" ps || true
  "${compose[@]}" logs --tail=80 postgres || true
  exit 1
}

wait_for_redis() {
  local compose=("$@")
  echo "Waiting for Redis..."
  for _ in $(seq 1 30); do
    if "${compose[@]}" exec -T redis redis-cli ping 2>/dev/null | grep -q PONG; then
      echo "Redis is ready."
      return 0
    fi
    sleep 1
  done
  echo "Redis did not become ready in time." >&2
  exit 1
}

verify_host_ports() {
  local compose=("$@")
  local pg_ports redis_ports
  pg_ports="$(docker inspect "$("${compose[@]}" ps -q postgres)" --format '{{json .NetworkSettings.Ports}}' 2>/dev/null || echo null)"
  redis_ports="$(docker inspect "$("${compose[@]}" ps -q redis)" --format '{{json .NetworkSettings.Ports}}' 2>/dev/null || echo null)"

  if [[ "$pg_ports" == "null" || "$pg_ports" == *'"5432/tcp":null'* || "$pg_ports" != *HostPort* ]]; then
    echo "PostgreSQL host port ${POSTGRES_PUBLISHED_PORT} was not published." >&2
    echo "Check docker/compose.postgres.yaml (backend network must not be internal for host-dev)." >&2
    "${compose[@]}" ps || true
    exit 1
  fi
  if [[ "$redis_ports" == "null" || "$redis_ports" == *'"6379/tcp":null'* || "$redis_ports" != *HostPort* ]]; then
    echo "Redis host port ${REDIS_PUBLISHED_PORT} was not published." >&2
    "${compose[@]}" ps || true
    exit 1
  fi

  echo "Published ports verified (postgres ${POSTGRES_PUBLISHED_PORT}, redis ${REDIS_PUBLISHED_PORT})."
}

persist_dev_ports() {
  if [[ ! -f .env ]]; then
    return 0
  fi
  local tmp
  tmp="$(mktemp)"
  awk -v pg="$POSTGRES_PUBLISHED_PORT" -v redis="$REDIS_PUBLISHED_PORT" -v dburl="$DATABASE_URL" -v redisurl="$REDIS_URL" '
    BEGIN { updated_db=0; updated_redis=0; updated_pg_port=0; updated_redis_port=0 }
    /^DATABASE_URL=/ { print "DATABASE_URL=" dburl; updated_db=1; next }
    /^REDIS_URL=/ { print "REDIS_URL=" redisurl; updated_redis=1; next }
    /^POSTGRES_PUBLISHED_PORT=/ { print "POSTGRES_PUBLISHED_PORT=" pg; updated_pg_port=1; next }
    /^REDIS_PUBLISHED_PORT=/ { print "REDIS_PUBLISHED_PORT=" redis; updated_redis_port=1; next }
    { print }
    END {
      if (!updated_db) print "DATABASE_URL=" dburl
      if (!updated_redis) print "REDIS_URL=" redisurl
      if (!updated_pg_port) print "POSTGRES_PUBLISHED_PORT=" pg
      if (!updated_redis_port) print "REDIS_PUBLISHED_PORT=" redis
    }
  ' .env >"$tmp"
  mv "$tmp" .env
}

mask_db_url() {
  echo "$1" | sed -E 's#://([^:/]+):[^@]+@#://\1:***@#'
}

start_deps() {
  ensure_docker
  resolve_published_ports

  local compose=(docker compose -f docker/compose.yaml -f docker/compose.postgres.yaml)
  echo "Starting PostgreSQL and Redis..."
  echo "  POSTGRES_PUBLISHED_PORT=${POSTGRES_PUBLISHED_PORT}"
  echo "  REDIS_PUBLISHED_PORT=${REDIS_PUBLISHED_PORT}"
  # Recreate so network/port overlay changes apply.
  "${compose[@]}" up -d --force-recreate postgres redis
  wait_for_postgres "${compose[@]}"
  wait_for_redis "${compose[@]}"
  verify_host_ports "${compose[@]}"
  persist_dev_ports

  echo "Running database migrations..."
  echo "  DATABASE_URL=$(mask_db_url "$DATABASE_URL")"
  pnpm --filter @vora/database migrate
  echo "Dependencies are ready."
  echo "  DATABASE_URL=$(mask_db_url "$DATABASE_URL")"
  echo "  REDIS_URL=$REDIS_URL"
}

case "$MODE" in
  --deps-only)
    start_deps
    exit 0
    ;;
  --no-deps)
    echo "Skipping dependency bootstrap (--no-deps)."
    echo "Using DATABASE_URL=$(mask_db_url "$DATABASE_URL")"
    ;;
  *)
    start_deps
    ;;
esac

echo "Starting apps (web/api/worker/runner)..."
echo "  Web  http://127.0.0.1:${WEB_PORT:-3000}"
echo "  API  http://127.0.0.1:${API_PORT:-4000}"
exec pnpm exec turbo dev --filter=@vora/web --filter=@vora/api --filter=@vora/worker --filter=@vora/runner

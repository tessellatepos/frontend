#!/usr/bin/env bash
# Runs the whole Playwright e2e suite the way CI does. The suite has three phases that need three
# different database states, so it cannot be one `playwright test`:
#
#   wizard    empty DB, SETUP_TOKEN set, no seed       e2e/setup.playwright.config.ts
#   journeys  empty DB, no seed, loyalty-sidebar       e2e/journeys.playwright.config.ts
#   main      seeded (DEV_SEED), all other specs       e2e/playwright.config.ts
#
# Each phase drops and re-migrates its database, starts the backend (its own working folder, so each phase
# loads only its plugins) and the Vite dev server, then runs Playwright.
#
#   e2e-ci.sh                          all phases, then stop everything (exit code non-zero if any phase failed)
#   e2e-ci.sh wizard|journeys|main [playwright args]     one phase, left running afterwards
#   e2e-ci.sh restart-backend          restart the current phase's backend on the same DB (journeys J-3 uses this)
#   e2e-ci.sh install-plugin           copy the built loyalty-sidebar into the current phase's plugins folder
#   e2e-ci.sh hardened                 hardened backend :3112 + Vite :5212 (main phase starts it; auth-hardened.spec)
#   e2e-ci.sh scratch-start|scratch-restart [VAR=val|UNSET:VAR]...   scratch backend :3113 (dev-seed.spec; also E2E_STACK_SCRIPT)
#   e2e-ci.sh nginx                    build the SPA and start the nginx container in front of the current backend
#   e2e-ci.sh scratch-stop | down | dropdb
#
# Needs (see TESTING.md in the notes, and e2e/README of the repo): Node, pnpm, dependencies installed for the
# frontend, backend, sdk and plugin-sdk, sdk and plugin-sdk built (lib/), Playwright's Chromium, and a Postgres
# and a Redis server. Local all|wizard|journeys|main runs build the example plugins (dist/) with
# NODE_ENV=production; under CI=true (or E2E_SKIP_PLUGIN_BUILD=1) they must already be built from current source.
#
# Environment (all optional; defaults assume the monorepo layout, this repo next to ../backend, ../sdk ...):
#   E2E_BACKEND_DIR          backend checkout            (default <frontend>/../backend)
#   E2E_SDK_DIR              sdk checkout                (default <frontend>/../sdk; only checked, built by the caller)
#   E2E_PLUGIN_SDK_DIR       plugin-sdk checkout         (default <frontend>/../plugin-sdk; only checked)
#   E2E_PLUGIN_EXAMPLE_DIR   example plugin checkout     (default <frontend>/../plugin; holds loyalty-sidebar and signin-example/)
#   E2E_SKIP_PLUGIN_BUILD=1  skip rebuilding the example plugins locally (copy_plugin still rejects missing/stale dist/)
#   E2E_PG_URL               Postgres server, no database part, e.g. postgresql://user:pass@localhost:5432
#   E2E_REDIS_URL            Redis server, no db number, e.g. redis://localhost:6379
#                            If either is unset the script starts throwaway docker containers for them
#                            (tessellate-e2e-pg, tessellate-e2e-redis on 55442 / 56390). With both set docker is not used.
#   E2E_DB, E2E_HARDENED_DB, E2E_SCRATCH_DB            database names (tessellate_e2e_ci, ..._hardened, ..._scratch)
#   E2E_REDIS_DB, E2E_HARDENED_REDIS_DB, E2E_SCRATCH_REDIS_DB   redis db numbers (2, 5, 6)
#   E2E_NGINX=1              also build the SPA and serve it through the production nginx.conf in a docker container
#                            (nginx:stable-alpine on :8201, E2E_NGINX_PORT); enables e2e/system-nginx.spec.ts [SYS-11]
#   E2E_DOCKER               docker command prefix (default docker)
#   E2E_BACKEND_PORT E2E_FRONTEND_PORT (3101, 5201); E2E_RUN_DIR (logs, pids, plugin folders; default <frontend>/e2e/.run)
# The databases are DROPPED and recreated: never point this at data you want to keep.
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FE="$(cd "$SCRIPT_DIR/../.." && pwd)"
BACKEND="$(cd "${E2E_BACKEND_DIR:-$FE/../backend}" 2>/dev/null && pwd)" || { echo "backend not found: set E2E_BACKEND_DIR" >&2; exit 2; }
PLUGIN_EXAMPLE="$(cd "${E2E_PLUGIN_EXAMPLE_DIR:-$FE/../plugin}" 2>/dev/null && pwd)" || PLUGIN_EXAMPLE=""
SELF="$SCRIPT_DIR/e2e-ci.sh"

DB=${E2E_DB:-tessellate_e2e_ci};              RDB=${E2E_REDIS_DB:-2}
HDB=${E2E_HARDENED_DB:-tessellate_e2e_ci_hardened}; HRDB=${E2E_HARDENED_REDIS_DB:-5}
SDB=${E2E_SCRATCH_DB:-tessellate_e2e_ci_scratch};   SRDB=${E2E_SCRATCH_REDIS_DB:-6}
BPORT=${E2E_BACKEND_PORT:-3101}; FPORT=${E2E_FRONTEND_PORT:-5201}
NPORT=${E2E_NGINX_PORT:-8201}; NGINX_NAME=tessellate-e2e-nginx
HBPORT=${E2E_HARDENED_BACKEND_PORT:-3112}; HFPORT=${E2E_HARDENED_FRONTEND_PORT:-5212}; SPORT=${E2E_SCRATCH_PORT:-3113}; IDP_PORT=${E2E_IDP_PORT:-4412}   # the specs' defaults (E2E_HARDENED_URL etc.)
RUN="${E2E_RUN_DIR:-$FE/e2e/.run}"; mkdir -p "$RUN"

# Dev-only secrets and switches the backend needs. Nothing here is a real credential; the local provider
# never talks to Square.
export NODE_ENV=development PROVIDER=local DEV_SEED=true AUTH_RATE_LIMIT=off
export TOKEN_ENCRYPTION_KEY="${TOKEN_ENCRYPTION_KEY:-ZGRkZGRkZGRkZGRkZGRkZGRkZGRkZGRkZGRkZGRkZGQ=}"  # 32 bytes of "d"
export BETTER_AUTH_SECRET="${BETTER_AUTH_SECRET:-e2e-only-better-auth-secret-0123456789}"
unset SQUARE_TOKEN SQUARE_APPLICATION_ID SQUARE_APPLICATION_SECRET SETUP_TOKEN PUBLIC_URL

# ---------------------------------------------------------------- Postgres and Redis
DOCKER=${E2E_DOCKER:-docker}   # a command prefix, e.g. a wrapper script, for machines where plain docker is not allowed
DOCKER_PG=tessellate-e2e-pg; DOCKER_REDIS=tessellate-e2e-redis
DOCKER_PG_NEEDED=0; DOCKER_REDIS_NEEDED=0
if [ -z "${E2E_PG_URL:-}" ]; then E2E_PG_URL="postgresql://tessellate_user:tessellate_pass@localhost:${E2E_DOCKER_PG_PORT:-55442}"; DOCKER_PG_NEEDED=1; fi
if [ -z "${E2E_REDIS_URL:-}" ]; then E2E_REDIS_URL="redis://localhost:${E2E_DOCKER_REDIS_PORT:-56390}"; DOCKER_REDIS_NEEDED=1; fi
PG_URL="${E2E_PG_URL%/}"; REDIS_URL_BASE="${E2E_REDIS_URL%/}"

ensure_services() {
  [ "$DOCKER_PG_NEEDED$DOCKER_REDIS_NEEDED" = 00 ] && return 0
  command -v "$DOCKER" >/dev/null || { echo "docker is needed when E2E_PG_URL / E2E_REDIS_URL are not set" >&2; return 1; }
  if [ "$DOCKER_PG_NEEDED" = 1 ]; then
    $DOCKER inspect "$DOCKER_PG" >/dev/null 2>&1 || $DOCKER run -d --name "$DOCKER_PG" -e POSTGRES_USER=tessellate_user \
      -e POSTGRES_PASSWORD=tessellate_pass -e POSTGRES_DB=postgres -p "${E2E_DOCKER_PG_PORT:-55442}:5432" postgres:16 >/dev/null || return 1
    $DOCKER start "$DOCKER_PG" >/dev/null
    for _ in $(seq 1 60); do $DOCKER exec "$DOCKER_PG" pg_isready -U tessellate_user >/dev/null 2>&1 && break; sleep 1; done
  fi
  if [ "$DOCKER_REDIS_NEEDED" = 1 ]; then
    $DOCKER inspect "$DOCKER_REDIS" >/dev/null 2>&1 || $DOCKER run -d --name "$DOCKER_REDIS" \
      -p "${E2E_DOCKER_REDIS_PORT:-56390}:6379" redis:7 --save "" --appendonly no >/dev/null || return 1
    $DOCKER start "$DOCKER_REDIS" >/dev/null
    for _ in $(seq 1 30); do $DOCKER exec "$DOCKER_REDIS" redis-cli ping >/dev/null 2>&1 && break; sleep 1; done
  fi
}
dbreset() { node "$SCRIPT_DIR/db-admin.mjs" reset "$BACKEND" "$PG_URL" "$1" "$REDIS_URL_BASE" "$2"; }

# ---------------------------------------------------------------- process helpers
port_busy() { command -v ss >/dev/null && ss -ltn "sport = :$1" 2>/dev/null | grep -q LISTEN; }
stop_one() { # <name> <port>
  if [ -f "$RUN/$1.pid" ]; then
    local pid; pid=$(cat "$RUN/$1.pid"); kill -- -"$pid" 2>/dev/null || kill "$pid" 2>/dev/null || true
    rm -f "$RUN/$1.pid"
  fi
  for _ in $(seq 1 30); do port_busy "$2" || break; sleep 0.5; done
}
wait_http() { # <url> <what>
  for _ in $(seq 1 90); do curl -fs "$1" >/dev/null 2>&1 && { echo "$2 up"; return 0; }; sleep 1; done
  echo "$2 did not come up ($1); see $RUN/*.log" >&2; return 1
}
refuse_if_busy() { # <name> <port>: a port held by something we did not start
  if [ ! -f "$RUN/$1.pid" ] && port_busy "$2"; then
    echo "port $2 is already in use by another process; refusing to start $1 (set E2E_BACKEND_PORT / E2E_FRONTEND_PORT)" >&2; return 1
  fi
}

# ---------------------------------------------------------------- plugins
# The backend loads plugins from <its cwd>/plugins, so every backend gets its own cwd folder.
plugin_rebuild_cmd() { # <source dir>
  echo "NODE_ENV=production pnpm --dir \"$1\" run build"
}
# Returns 0 (stale) when dist/client.js or dist/index.js is missing, or any source/config file
# outside node_modules, dist, .git and signin-example is newer than either built artifact.
plugin_is_stale() { # <source dir>
  local src=$1 f
  [ -f "$src/dist/client.js" ] && [ -f "$src/dist/index.js" ] || return 0
  for f in "$src/dist/client.js" "$src/dist/index.js"; do
    if find "$src" \
      \( -path "$src/node_modules" -o -path "$src/dist" -o -path "$src/.git" -o -path "$src/signin-example" \) -prune -o \
      -type f \( -path "$src/src/*" -o -name "index.ts" -o -name "package.json" -o -name "vite.config.*" -o -name "tsconfig*.json" \) \
      -newer "$f" -print -quit | grep -q .; then
      return 0
    fi
  done
  return 1
}
build_plugin() { # <name> <source dir>
  local name=$1 src=$2
  [ -d "$src" ] || { echo "E2E_PLUGIN_EXAMPLE_DIR is not set or $src does not exist" >&2; return 1; }
  echo "building plugin $name ($src)"
  NODE_ENV=production pnpm --dir "$src" run build >"$RUN/build-plugin-$name.log" 2>&1 || {
    echo "plugin $name build failed, see $RUN/build-plugin-$name.log" >&2
    echo "rebuild manually with: $(plugin_rebuild_cmd "$src")" >&2
    return 1
  }
}
build_plugins() {
  # CI builds both example plugins before invoking e2e-ci.sh; don't build twice there.
  [ "${CI:-}" = "true" ] && return 0
  [ "${E2E_SKIP_PLUGIN_BUILD:-0}" = "1" ] && return 0
  [ -n "$PLUGIN_EXAMPLE" ] || { echo "E2E_PLUGIN_EXAMPLE_DIR is not set or does not exist" >&2; return 1; }
  build_plugin loyalty-sidebar "$PLUGIN_EXAMPLE" || return 1
  build_plugin signin-example "$PLUGIN_EXAMPLE/signin-example" || return 1
}
copy_plugin() { # <cwd> <name> <source dir>
  local cwd=$1 name=$2 src=$3
  [ -n "${src%/signin-example}" ] || { echo "E2E_PLUGIN_EXAMPLE_DIR is not set or does not exist" >&2; return 1; }
  if plugin_is_stale "$src"; then
    echo "plugin $name is missing or stale ($src/dist older than source): rebuild with: $(plugin_rebuild_cmd "$src")" >&2
    return 1
  fi
  mkdir -p "$cwd/plugins/$name"; cp "$src/package.json" "$cwd/plugins/$name/"; rm -rf "$cwd/plugins/$name/dist"; cp -r "$src/dist" "$cwd/plugins/$name/"
}
prepare_cwd() { # <name> <plugin names...>
  local name=$1; shift; local cwd="$RUN/cwd-$name"
  mkdir -p "$cwd"; rm -rf "$cwd/plugins"; mkdir -p "$cwd/plugins"
  for d in node_modules drizzle redis; do [ -e "$BACKEND/$d" ] && ln -sfn "$BACKEND/$d" "$cwd/$d"; done
  for p in "$@"; do
    case "$p" in
      loyalty-sidebar) copy_plugin "$cwd" "$p" "$PLUGIN_EXAMPLE" || return 1 ;;
      signin-example) copy_plugin "$cwd" "$p" "$PLUGIN_EXAMPLE/signin-example" || return 1 ;;
      e2e-members) mkdir -p "$cwd/plugins/e2e-members"; cp "$FE/e2e/stubs/e2e-members/"* "$cwd/plugins/e2e-members/" ;;
      e2e-tall-settings) mkdir -p "$cwd/plugins/e2e-tall-settings"; cp -r "$FE/e2e/stubs/e2e-tall-settings/"* "$cwd/plugins/e2e-tall-settings/" ;;
      e2e-tab) mkdir -p "$cwd/plugins/e2e-tab/dist"; cp "$FE/e2e/stubs/e2e-tab/package.json" "$FE/e2e/stubs/e2e-tab/index.js" "$cwd/plugins/e2e-tab/"; cp "$FE/e2e/stubs/e2e-tab/client.js" "$cwd/plugins/e2e-tab/dist/client.js" ;;
    esac
  done
}

# start_backend <name> <port> <db> <redis db> <frontend url> [VAR=value | UNSET:VAR]...
start_backend() {
  local name=$1 port=$2 db=$3 rdb=$4 furl=$5; shift 5
  stop_one "$name" "$port"
  refuse_if_busy "$name" "$port" || return 1
  (
    cd "$RUN/cwd-$name" || exit 1
    export PORT=$port DATABASE_URL="$PG_URL/$db" REDIS_URL="$REDIS_URL_BASE/$rdb"
    export FRONTEND_URL="$furl" E2E_IDP_URL="http://localhost:$IDP_PORT" PAIRING_RATE_LIMIT=off
    for kv in "$@"; do
      case "$kv" in UNSET:*) unset "${kv#UNSET:}" ;; *) export "${kv?}" ;; esac
    done
    setsid nohup "$BACKEND/node_modules/.bin/tsx" --tsconfig "$BACKEND/tsconfig.json" \
      "$BACKEND/src/server.ts" >>"$RUN/$name.log" 2>&1 &
    echo $! >"$RUN/$name.pid"
  )
  wait_http "http://localhost:$port/health" "$name backend :$port"
}
start_frontend() { # <name> <port> <backend port>
  if [ -f "$RUN/$1.pid" ] && kill -0 "$(cat "$RUN/$1.pid")" 2>/dev/null; then return 0; fi
  refuse_if_busy "$1" "$2" || return 1
  (
    cd "$FE" || exit 1
    export VITE_BACKEND_PROXY="http://localhost:$3"
    setsid nohup pnpm exec react-router dev --host --port "$2" --strictPort >"$RUN/$1.log" 2>&1 &
    echo $! >"$RUN/$1.pid"
  )
  wait_http "http://localhost:$2/" "$1 frontend :$2" || return 1
  # First start: let Vite optimise its dependencies now, not during the first test.
  (cd "$FE" && node e2e/scripts/warm-up.mjs "http://localhost:$2")
}
start_idp() {
  stop_one idp "$IDP_PORT"
  (
    cd "$FE" || exit 1
    export E2E_IDP_PORT=$IDP_PORT
    setsid nohup node e2e/stubs/idp-stub.ts >"$RUN/idp.log" 2>&1 &
    echo $! >"$RUN/idp.pid"
  )
  wait_http "http://localhost:$IDP_PORT/.well-known/openid-configuration" "stub IdP :$IDP_PORT"
}

# ---------------------------------------------------------------- phases
# The mode file lets restart-backend come back the same way.
backend_args() { # <phase>
  case "$1" in
    wizard) echo "SETUP_TOKEN=e2e-setup-token UNSET:DEV_SEED" ;;
    journeys) echo "UNSET:DEV_SEED UNSET:SETUP_TOKEN" ;;
    main) echo "BETTER_AUTH_URL=http://localhost:$FPORT UNSET:SETUP_TOKEN" ;;
  esac
}
plugins_for() {
  case "$1" in
    wizard) echo "signin-example e2e-members" ;;
    journeys) echo "loyalty-sidebar" ;;
    main) echo "loyalty-sidebar signin-example e2e-members e2e-tall-settings e2e-tab" ;;
  esac
}
# The production image serves build/client behind nginx.conf and proxies the API and plugin routes to the
# backend. The container reaches the backend on the docker bridge gateway, so the backend must listen on all
# interfaces (it does by default).
build_spa() { pnpm --dir "$FE" run build >"$RUN/build.log" 2>&1 || { echo "SPA build failed, see $RUN/build.log" >&2; return 1; }; }
start_nginx() {
  command -v "$DOCKER" >/dev/null || { echo "docker is needed for E2E_NGINX=1" >&2; return 1; }
  [ -f "$FE/build/client/index.html" ] || build_spa || return 1
  local gw; gw=$($DOCKER network inspect bridge -f '{{(index .IPAM.Config 0).Gateway}}') || return 1
  $DOCKER rm -f "$NGINX_NAME" >/dev/null 2>&1
  $DOCKER run -d --name "$NGINX_NAME" -p "$NPORT:80" \
    -v "$FE/nginx.conf:/etc/nginx/templates/default.conf.template:ro" -v "$FE/build/client:/usr/share/nginx/html:ro" \
    -e "BACKEND_URL=http://$gw:$BPORT" -e DNS_RESOLVER=127.0.0.11 -e "NGINX_ENVSUBST_FILTER=BACKEND_URL|DNS_RESOLVER" \
    nginx:stable-alpine >/dev/null || return 1
  wait_http "http://localhost:$NPORT/" "nginx :$NPORT"
}
stop_nginx() { command -v "$DOCKER" >/dev/null && $DOCKER rm -f "$NGINX_NAME" >/dev/null 2>&1; return 0; }
start_hardened() {
  dbreset "$HDB" "$HRDB" || return 1
  prepare_cwd hardened || return 1
  start_backend hardened "$HBPORT" "$HDB" "$HRDB" "http://localhost:$HFPORT" ALLOWED_HOSTS=localhost \
    UNSET:AUTH_RATE_LIMIT UNSET:PAIRING_RATE_LIMIT UNSET:SETUP_TOKEN || return 1
  start_frontend hardened-ui "$HFPORT" "$HBPORT"
}
# The scratch backend's Origin is fixed by dev-seed.spec.ts (http://localhost:5202).
scratch() { # start|restart [VAR=val...]
  local mode=$1; shift
  if [ "$mode" = start ]; then dbreset "$SDB" "$SRDB" || return 1; fi
  prepare_cwd scratch || return 1
  start_backend scratch "$SPORT" "$SDB" "$SRDB" "http://localhost:5202" "$@"
}

pw() { # <config> args...
  local cfg=$1 ph=$2; shift 2
  (
    cd "$FE" || exit 1
    export E2E_BASE_URL="http://localhost:$FPORT" E2E_API_URL="http://localhost:$BPORT" E2E_WORKER="ci-$ph"
    export E2E_HARDENED_URL="http://localhost:$HBPORT" E2E_HARDENED_UI="http://localhost:$HFPORT" E2E_IDP_URL="http://localhost:$IDP_PORT"
    export E2E_BACKEND_LOG="$RUN/backend.log" E2E_STACK_SCRIPT="$SELF"
    [ "${E2E_NGINX:-0}" = 1 ] && export E2E_NGINX_URL="http://localhost:$NPORT"
    export E2E_SCRATCH_URL="http://localhost:$SPORT" E2E_SCRATCH_LOG="$RUN/scratch.log"
    export J1_RESTART_BACKEND_CMD="bash $SELF restart-backend" J1_INSTALL_PLUGIN_CMD="bash $SELF install-plugin"
    export PLAYWRIGHT_HTML_OUTPUT_DIR="$FE/e2e/.report-ci-$ph" PLAYWRIGHT_HTML_OPEN=never
    pnpm exec playwright test -c "$cfg" --reporter=list,html "$@"
  )
}

phase() { # <wizard|journeys|main> [playwright args]
  local ph=$1; shift
  [ "${1:-}" = -- ] && shift   # `main -- e2e/orders.spec.ts` and `main e2e/orders.spec.ts` both work
  echo "=== phase $ph: reset DB, start stack ($(date +%H:%M:%S))"
  ensure_services || return 1
  stop_one backend "$BPORT"
  dbreset "$DB" "$RDB" || return 1
  # shellcheck disable=SC2046
  prepare_cwd backend $(plugins_for "$ph") || return 1
  echo "$ph" >"$RUN/mode"
  # The phases share one process name, so the log keeps all of them.
  # shellcheck disable=SC2046
  start_backend backend "$BPORT" "$DB" "$RDB" "http://localhost:$FPORT" $(backend_args "$ph") || return 1
  start_frontend frontend "$FPORT" "$BPORT" || return 1
  case "$ph" in
    wizard) pw e2e/setup.playwright.config.ts "$ph" "$@" ;;
    journeys) pw e2e/journeys.playwright.config.ts "$ph" "$@" ;;
    main)
      start_idp || return 1
      start_hardened || return 1
      if [ "${E2E_NGINX:-0}" = 1 ]; then start_nginx || return 1; fi
      pw e2e/playwright.config.ts "$ph" "$@" ;;
  esac
  local code=$?
  echo "=== phase $ph exit code $code ($(date +%H:%M:%S))"
  return $code
}

down() {
  stop_one frontend "$FPORT"; stop_one backend "$BPORT"; stop_one idp "$IDP_PORT"
  stop_one hardened-ui "$HFPORT"; stop_one hardened "$HBPORT"; stop_one scratch "$SPORT"; stop_nginx
}

case "${1:-all}" in
  all)
    shift 2>/dev/null || true
    : >"$RUN/backend.log"
    rc=0
    build_plugins || exit 1
    # Build the SPA before the dev server starts, so the build output does not trigger a page reload.
    if [ "${E2E_NGINX:-0}" = 1 ]; then build_spa || exit 1; fi
    for ph in wizard journeys main; do phase "$ph" "$@" || rc=1; done
    echo "=== e2e-ci: overall exit code $rc"
    down >/dev/null 2>&1
    exit $rc ;;
  wizard|journeys|main) ph=$1; shift; build_plugins || exit 1; phase "$ph" "$@"; exit $? ;;
  restart-backend)
    ph=$(cat "$RUN/mode") || exit 1
    # shellcheck disable=SC2046
    start_backend backend "$BPORT" "$DB" "$RDB" "http://localhost:$FPORT" $(backend_args "$ph") ;;
  install-plugin)
    ph=$(cat "$RUN/mode") || exit 1
    copy_plugin "$RUN/cwd-backend" loyalty-sidebar "$PLUGIN_EXAMPLE" ;;
  nginx) start_nginx ;;
  hardened) ensure_services && start_hardened ;;
  scratch-start) shift; ensure_services && scratch start "$@" ;;
  scratch-restart) shift; scratch restart "$@" ;;
  scratch-stop) stop_one scratch "$SPORT" ;;
  down) down ;;
  dropdb)
    down
    for d in "$DB" "$HDB" "$SDB"; do node "$SCRIPT_DIR/db-admin.mjs" drop "$BACKEND" "$PG_URL" "$d"; done ;;
  *) echo "unknown command: $1 (see the header of this file)" >&2; exit 2 ;;
esac

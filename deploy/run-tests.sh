#!/usr/bin/env bash
# Runs every service's checks on THIS machine for one commit — the same ones CI runs
# (.github/workflows/*-tests.yml) and CLAUDE.md lists:
#
#   ai-service  ruff check + ruff format --check + mypy + pytest   (needs uv)
#   api         prisma generate + tsc + lint + tests                (needs Node 22)
#   browser     tsc + lint + tests
#   frontend    lint + tests + build
#
#   deploy/run-tests.sh            test HEAD
#   deploy/run-tests.sh <commit>   test that commit (a tag, branch or sha)
#   deploy/run-tests.sh --force    test again even if the commit already passed
#
# The code comes from the COMMIT (git archive), never the working tree: what is tested is exactly
# what release.sh builds into the images. Dependencies are kept between runs and reinstalled only
# when a lockfile changes. A commit that passes is remembered, so release.sh doesn't test it twice.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CACHE="${PORTFOLIO_TEST_CACHE:-/var/tmp/portfolio-tests-$(id -un)}"
REPO="$CACHE/repo"
DEPS="$CACHE/deps"
LOGS="$CACHE/logs"
PASSED="$CACHE/passed-commits"
NODE_APPS=(api browser frontend)

FORCE=0
REF=HEAD
for arg in "$@"; do
  case "$arg" in
    --force) FORCE=1 ;;
    -h|--help) sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) REF="$arg" ;;
  esac
done

cd "$ROOT"
SHA="$(git rev-parse --verify --quiet "$REF^{commit}" || true)"
[[ -n "$SHA" ]] || { echo "❌ '$REF' is not a commit in this repository." >&2; exit 1; }
SHORT="${SHA:0:12}"

mkdir -p "$DEPS" "$LOGS"
touch "$PASSED"
if [[ $FORCE == 0 ]] && grep -qx "$SHA" "$PASSED"; then
  echo "✅ Tests already passed on this machine for $SHORT."
  exit 0
fi

need() { command -v "$1" >/dev/null 2>&1 || { echo "❌ '$1' is not installed — $2" >&2; exit 1; }; }
need node "install Node.js 22."
need npm "it comes with Node.js."
need uv "install it: curl -LsSf https://astral.sh/uv/install.sh | sh"

# --- The commit's code, with the dependencies of earlier runs kept ---------------------
echo "📦 Preparing commit $SHORT..."
for app in "${NODE_APPS[@]}"; do
  [[ -d "$REPO/$app/node_modules" ]] && { rm -rf "$DEPS/$app-node_modules"; mv "$REPO/$app/node_modules" "$DEPS/$app-node_modules"; }
done
rm -rf "$REPO"
mkdir -p "$REPO"
git archive "$SHA" | tar -x -C "$REPO"
for app in "${NODE_APPS[@]}"; do
  [[ -d "$DEPS/$app-node_modules" ]] && mv "$DEPS/$app-node_modules" "$REPO/$app/node_modules"
done

FAILED=()
step() { # name dir command...
  local name="$1" dir="$2"; shift 2
  local log="$LOGS/${name//[: ]/-}.log" start=$SECONDS
  printf '   %-30s' "$name..."
  if (cd "$dir" && "$@") >"$log" 2>&1; then
    printf '✅ %ss\n' "$((SECONDS - start))"
  else
    printf '❌ %ss\n' "$((SECONDS - start))"
    echo "------ last lines of $log ------"
    tail -n 40 "$log"
    echo "--------------------------------"
    FAILED+=("$name")
    return 1
  fi
}

install_node_deps() { # app
  local app="$1" stamp="$DEPS/$1.lock-sha"
  local want; want="$(sha256sum "$REPO/$app/package-lock.json" | cut -d' ' -f1)"
  if [[ -d "$REPO/$app/node_modules" && -f "$stamp" && "$(cat "$stamp")" == "$want" ]]; then
    return 0
  fi
  rm -f "$stamp"
  npm ci --no-audit --no-fund && echo "$want" >"$stamp"
}

echo "🧪 Running the tests for $SHORT (logs: $LOGS)"

echo " api"
step "api: install" "$REPO/api" install_node_deps api \
  && step "api: prisma generate" "$REPO/api" npx prisma generate \
  && step "api: types" "$REPO/api" npx tsc --noEmit \
  && step "api: lint" "$REPO/api" npm run lint \
  && step "api: tests" "$REPO/api" npm test || true

echo " browser"
export PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 # the unit tests don't launch Chromium
step "browser: install" "$REPO/browser" install_node_deps browser \
  && step "browser: types" "$REPO/browser" npx tsc --noEmit \
  && step "browser: lint" "$REPO/browser" npm run lint \
  && step "browser: tests" "$REPO/browser" npm test || true

echo " frontend"
step "frontend: install" "$REPO/frontend" install_node_deps frontend \
  && step "frontend: lint" "$REPO/frontend" npm run lint \
  && step "frontend: tests" "$REPO/frontend" npm test \
  && step "frontend: build" "$REPO/frontend" npm run build || true

echo " ai-service"
# The venv lives outside the checkout so it survives between runs. env -u: nothing this shell
# exported (a real key, an activated venv) reaches the offline tests.
export UV_PROJECT_ENVIRONMENT="$DEPS/ai-service-venv"
AI_ENV=(env -u VIRTUAL_ENV -u GROQ_API_KEY -u NVIDIA_API_KEY -u INTERNAL_SERVICE_KEY)
step "ai-service: install" "$REPO/ai-service" "${AI_ENV[@]}" uv sync --frozen --extra dev \
  && step "ai-service: lint" "$REPO/ai-service" "${AI_ENV[@]}" uv run --frozen --no-sync ruff check app tests \
  && step "ai-service: format" "$REPO/ai-service" "${AI_ENV[@]}" uv run --frozen --no-sync ruff format --check app tests \
  && step "ai-service: types" "$REPO/ai-service" "${AI_ENV[@]}" uv run --frozen --no-sync mypy app \
  && step "ai-service: tests" "$REPO/ai-service" "${AI_ENV[@]}" uv run --frozen --no-sync pytest -q || true

if (( ${#FAILED[@]} )); then
  echo "❌ Tests FAILED for $SHORT: ${FAILED[*]}"
  exit 1
fi
echo "$SHA" >>"$PASSED"
echo "✅ All tests passed for $SHORT."

#!/usr/bin/env bash
# Release: build the images HERE (developer machine), push them to Amazon ECR, then tell the
# server to pull that tag and restart. Nothing is built on the server.
#
#   deploy/release.sh                 test + build + push + deploy the current commit (HEAD)
#   deploy/release.sh build           test + build + push only
#   deploy/release.sh deploy [TAG]    deploy a tag already in ECR (default: HEAD) — also how you roll back
#   deploy/release.sh tags            list the tags in ECR (newest first)
#
# Every build/deploy first runs all the test suites on this machine for that commit
# (deploy/run-tests.sh). Settings: deploy/aws.env (copy deploy/aws.env.example). See DEPLOY.md.
#
# A tag is the commit's short sha, plus "-live" when LIVE_BROWSER=on: those images include the live
# browser (and a frontend built to use it), the others leave it out.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"

CONFIG="$ROOT/deploy/aws.env"
if [[ ! -f "$CONFIG" ]]; then
  echo "❌ $CONFIG missing — copy deploy/aws.env.example to deploy/aws.env and fill it in." >&2
  exit 1
fi
# shellcheck disable=SC1090
source "$CONFIG"
: "${AWS_REGION:?set AWS_REGION in deploy/aws.env}"
: "${AWS_ACCOUNT_ID:?set AWS_ACCOUNT_ID in deploy/aws.env}"
: "${SERVER_HOST:?set SERVER_HOST in deploy/aws.env}"
: "${DOMAIN:?set DOMAIN in deploy/aws.env}"
SERVER_USER="${SERVER_USER:-ubuntu}"
SERVER_DIR="${SERVER_DIR:-/var/www/code/portfolio}"
SSH_KEY="${SSH_KEY:-}"
LIVE_BROWSER="${LIVE_BROWSER:-off}"
REPO_PREFIX=portfolio
COMPOSE_FILE=docker-compose.production.yml
REGISTRY="${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com"
[[ -n "${AWS_PROFILE:-}" ]] && export AWS_PROFILE

for tool in aws docker git ssh; do
  command -v "$tool" >/dev/null 2>&1 || { echo "❌ '$tool' is not installed (see DEPLOY.md)." >&2; exit 1; }
done

SSH_OPTS=(-o StrictHostKeyChecking=accept-new)
[[ -n "$SSH_KEY" ]] && SSH_OPTS+=(-i "${SSH_KEY/#\~/$HOME}")
TARGET="${SERVER_USER}@${SERVER_HOST}"

TMP_DIRS=()
cleanup() { for d in "${TMP_DIRS[@]}"; do rm -rf "$d"; done; }
trap cleanup EXIT

cd "$ROOT"
HEAD_TAG="$(git rev-parse --short=12 HEAD)"
[[ "$LIVE_BROWSER" == "on" ]] && HEAD_TAG="$HEAD_TAG-live"

services_for() { # tag
  if [[ "$1" == *-live ]]; then echo api ai-service frontend browser; else echo api ai-service frontend; fi
}
commit_of() { echo "${1%-live}"; }

image_exists() { # repo tag
  aws ecr describe-images --region "$AWS_REGION" --repository-name "$1" \
    --image-ids imageTag="$2" >/dev/null 2>&1
}

# Deploys are gated on tests, run here against the exact commit being released. Failed tests — or a
# tag this repository doesn't have — need an explicit "y".
check_tests() { # tag
  local tag="$1" sha
  sha="$(git rev-parse --verify --quiet "$(commit_of "$tag")^{commit}" || true)"
  if [[ -z "$sha" ]]; then
    echo "⚠️  $tag isn't a commit in this repository, so its tests can't be run here."
  elif "$ROOT/deploy/run-tests.sh" "$sha"; then
    return
  fi
  read -r -p "Continue with $tag anyway? [y/N] " ok
  [[ "$ok" == "y" || "$ok" == "Y" ]] || exit 1
}

build_and_push() {
  local tag="$HEAD_TAG" commit
  commit="$(commit_of "$tag")"
  local branch; branch="$(git rev-parse --abbrev-ref HEAD)"

  if [[ "$branch" != "main" ]]; then
    read -r -p "⚠️  You are on '$branch', not 'main'. Build production images from it anyway? [y/N] " ok
    [[ "$ok" == "y" || "$ok" == "Y" ]] || exit 1
  fi
  if [[ -n "$(git status --porcelain --untracked-files=no)" ]]; then
    echo "⚠️  You have uncommitted changes — they are NOT included. Images are built from commit $commit only."
  fi

  check_tests "$tag"

  echo "🔐 Logging in to ECR ($REGISTRY)..."
  aws ecr get-login-password --region "$AWS_REGION" \
    | docker login --username AWS --password-stdin "$REGISTRY"

  # Build from the committed code only (git archive), never the working tree: no local .env,
  # node_modules or half-finished edits can end up in an image.
  local ctx; ctx="$(mktemp -d)"
  TMP_DIRS+=("$ctx")
  git archive "$commit" | tar -x -C "$ctx"

  local svc
  for svc in $(services_for "$tag"); do
    local repo="$REPO_PREFIX/$svc"
    local image="$REGISTRY/$repo:$tag"

    if ! aws ecr describe-repositories --region "$AWS_REGION" --repository-names "$repo" >/dev/null 2>&1; then
      echo "📦 Creating ECR repository $repo..."
      aws ecr create-repository --region "$AWS_REGION" --repository-name "$repo" \
        --image-tag-mutability IMMUTABLE \
        --image-scanning-configuration scanOnPush=true \
        --encryption-configuration encryptionType=AES256 >/dev/null
      # Keep the newest 10 images per repository (ECR deletes older ones itself).
      aws ecr put-lifecycle-policy --region "$AWS_REGION" --repository-name "$repo" \
        --lifecycle-policy-text '{"rules":[{"rulePriority":1,"description":"keep last 10","selection":{"tagStatus":"any","countType":"imageCountMoreThan","countNumber":10},"action":{"type":"expire"}}]}' >/dev/null
    fi

    if image_exists "$repo" "$tag"; then
      echo "✅ $svc:$tag already in ECR — skipping build."
      continue
    fi

    local args=(--platform linux/amd64 -t "$image")
    # ai-service's Dockerfile has no named production stage; the others do.
    [[ "$svc" != "ai-service" ]] && args+=(--target production)
    if [[ "$svc" == "frontend" ]]; then
      if [[ "$tag" == *-live ]]; then args+=(--build-arg VITE_LIVE_BROWSER=on); else args+=(--build-arg VITE_LIVE_BROWSER=off); fi
    fi

    echo "🐳 Building $svc ($tag)..."
    DOCKER_BUILDKIT=1 docker build "${args[@]}" "$ctx/$svc"
    echo "⬆️  Pushing $svc..."
    docker push "$image"
  done

  echo "✅ Images for $tag are in ECR ($REPO_PREFIX/*)."
}

deploy_tag() {
  local tag="${1:-$HEAD_TAG}" commit svc
  commit="$(commit_of "$tag")"
  check_tests "$tag"

  for svc in $(services_for "$tag"); do
    image_exists "$REPO_PREFIX/$svc" "$tag" \
      || { echo "❌ $REPO_PREFIX/$svc:$tag is not in ECR — run 'deploy/release.sh build' first." >&2; exit 1; }
  done
  git rev-parse --verify --quiet "$commit^{commit}" >/dev/null \
    || { echo "❌ $commit isn't a commit here — its compose file, nginx config and content can't be copied." >&2; exit 1; }

  # The server gets the compose file, nginx config and content/ of the SAME commit as the images,
  # with the domain filled into the nginx config.
  local files; files="$(mktemp -d)"
  TMP_DIRS+=("$files")
  git archive "$commit" "$COMPOSE_FILE" nginx/production.conf content | tar -x -C "$files"
  sed -i "s/__DOMAIN__/$DOMAIN/g" "$files/nginx/production.conf"

  echo "📤 Copying compose file, nginx config and content/ to $TARGET..."
  ssh "${SSH_OPTS[@]}" "$TARGET" "rm -rf '$SERVER_DIR/.incoming' && mkdir -p '$SERVER_DIR/.incoming'"
  tar -C "$files" -cz . | ssh "${SSH_OPTS[@]}" "$TARGET" "tar -xz -C '$SERVER_DIR/.incoming'"

  # The server holds no AWS credentials: log its Docker in to ECR with a short-lived (12h) token
  # made here. The token goes over SSH on stdin, never on a command line.
  echo "🔐 Logging the server in to ECR..."
  aws ecr get-login-password --region "$AWS_REGION" \
    | ssh "${SSH_OPTS[@]}" "$TARGET" "docker login --username AWS --password-stdin '$REGISTRY' >/dev/null"

  echo "🚀 Deploying $tag..."
  ssh "${SSH_OPTS[@]}" "$TARGET" \
    "REGISTRY='$REGISTRY' TAG='$tag' SERVER_DIR='$SERVER_DIR' COMPOSE_FILE='$COMPOSE_FILE' DOMAIN='$DOMAIN' bash -s" <<'REMOTE'
set -euo pipefail
# This script reaches bash on its stdin: any command here that reads stdin (`docker compose exec`)
# must get </dev/null, or it swallows the rest of the script and the deploy silently stops there.
cd "$SERVER_DIR"
LIVE=""
[[ "$TAG" == *-live ]] && LIVE=on

need=(api/.env ai-service/.env)
[[ -n "$LIVE" ]] && need+=(browser/.env)
for f in "${need[@]}"; do
  [[ -f "$f" ]] || { echo "❌ $SERVER_DIR/$f missing on the server (DEPLOY.md, secrets)." >&2; exit 1; }
done
grep -q '^POSTGRES_PASSWORD=.' .env 2>/dev/null \
  || { echo "❌ POSTGRES_PASSWORD missing in $SERVER_DIR/.env (DEPLOY.md, secrets)." >&2; exit 1; }
sudo -n test -s /etc/ssl/portfolio/cert.pem && sudo -n test -s /etc/ssl/portfolio/key.pem \
  || { echo "❌ No certificate in /etc/ssl/portfolio on the server yet (DEPLOY.md, HTTPS)." >&2; exit 1; }

C="docker compose -f $COMPOSE_FILE"

# Back up the database before the api migrates it (keep the newest 10).
mkdir -p backups
if [[ -f "$COMPOSE_FILE" ]] && [[ -n "$($C ps -q postgres 2>/dev/null)" ]]; then
  echo "💾 Backing up the database..."
  $C exec -T postgres pg_dump -U portfolio -Fc portfolio </dev/null > "backups/pre-deploy-$(date +%Y%m%d-%H%M%S)-$TAG.dump"
  { ls -1t backups/pre-deploy-*.dump 2>/dev/null || true; } | tail -n +11 | xargs -r rm -f
else
  echo "ℹ️  No database running yet — no pre-deploy backup this time."
fi

# Files are rewritten IN PLACE: nginx's config and content/ are bind mounts, and a moved-in file or
# folder would be a new inode the running containers never see.
cp .incoming/"$COMPOSE_FILE" "$COMPOSE_FILE"
mkdir -p nginx content
cat .incoming/nginx/production.conf > nginx/production.conf
find content -mindepth 1 -delete
cp -a .incoming/content/. content/
rm -rf .incoming

# Rewrite only the release keys in .env; keep POSTGRES_PASSWORD and anything else.
PREVIOUS=$(grep '^IMAGE_TAG=' .env 2>/dev/null | cut -d= -f2- || true)
{ grep -vE '^(ECR_REGISTRY|IMAGE_TAG|LIVE_BROWSER|COMPOSE_PROFILES)=' .env 2>/dev/null || true
  printf 'ECR_REGISTRY=%s\nIMAGE_TAG=%s\n' "$REGISTRY" "$TAG"
  if [[ -n "$LIVE" ]]; then printf 'LIVE_BROWSER=on\nCOMPOSE_PROFILES=live-browser\n'; fi
} > .env.new
cat .env.new > .env && rm .env.new
echo "$(date -Is) $TAG (previous: ${PREVIOUS:-none})" >> releases.log

echo "⬇️  Pulling images..."
$C pull --quiet
# A tag without the live browser stops a browser container an earlier "-live" tag started.
if [[ -z "$LIVE" ]]; then $C --profile live-browser rm -sf browser >/dev/null 2>&1 || true; fi
echo "🔄 Starting containers (the api runs database migrations on start)..."
$C up -d --remove-orphans

echo "⏳ Waiting for the api..."
for i in $(seq 1 60); do
  if [[ "$(docker inspect -f '{{.State.Health.Status}}' "$($C ps -q api)" 2>/dev/null)" == healthy ]]; then
    echo "✅ api is up."
    break
  fi
  if [[ $i == 60 ]]; then
    echo "❌ The api did not come up in 3 minutes. Last logs:" >&2
    $C logs --tail=80 api >&2
    echo "Roll back with: deploy/release.sh deploy ${PREVIOUS:-<previous tag>}" >&2
    exit 1
  fi
  sleep 3
done

$C exec -T nginx nginx -t </dev/null && $C exec -T nginx nginx -s reload </dev/null
docker image prune -f >/dev/null
$C ps
echo "✅ Production is on $TAG (previous: ${PREVIOUS:-none})."
REMOTE
  echo "🌐 https://$DOMAIN"
}

list_tags() {
  aws ecr describe-images --region "$AWS_REGION" --repository-name "$REPO_PREFIX/api" \
    --query 'reverse(sort_by(imageDetails,&imagePushedAt))[].[imageTags[0],imagePushedAt]' --output table
}

case "${1:-all}" in
  all)    build_and_push; deploy_tag "$HEAD_TAG" ;;
  build)  build_and_push ;;
  deploy) deploy_tag "${2:-}" ;;
  tags)   list_tags ;;
  *) echo "Usage: deploy/release.sh [all|build|deploy [TAG]|tags]" >&2; exit 1 ;;
esac

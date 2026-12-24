#!/bin/sh
# Brings the game on this server up to date, once nobody is in a fight.
# Run it by hand, or every few minutes with cron. DEPLOY.md explains how.
set -eu
PATH="$PATH:/usr/local/bin:/usr/bin:/bin:/snap/bin"
cd "$(dirname "$0")"

IMAGE=ghcr.io/orderyn/sky-heist:latest
REPOSITORY=orderyn/Sky-Heist
VERSION=org.opencontainers.image.revision

say() { echo "$(date '+%F %T') $*"; }
ask_github() { curl -fsS --max-time 30 "https://api.github.com/repos/$REPOSITORY$1"; }
version_of() { docker image inspect -f "{{index .Config.Labels \"$VERSION\"}}" "$1" 2>/dev/null || true; }

# One update at a time.
exec 9> .update.lock
flock -n 9 || exit 0

# Whoever stopped the game wants it to stay that way.
container=$(docker compose ps -q game)
[ -n "$container" ] || exit 0

if ! docker compose pull -q game 2> /dev/null; then
  # Without access to the image, this server builds the newest version that passed its tests.
  branch=$(ask_github "" | grep -o '"default_branch": *"[^"]*"' | head -n 1 | cut -d '"' -f 4)
  runs="/actions/workflows/image.yml/runs?status=success&event=push&per_page=1&branch=$branch"
  newest=$(ask_github "$runs" | grep -o '"head_sha": *"[^"]*"' | head -n 1 | cut -d '"' -f 4)
  if [ -z "$newest" ]; then
    say "GitHub does not say which version is the newest."
    exit 1
  fi
  if [ "$newest" != "$(version_of "$IMAGE")" ]; then
    say "Building $newest"
    docker build -q -t "$IMAGE" --label "$VERSION=$newest" "https://github.com/$REPOSITORY.git#$newest" > /dev/null
  fi
fi

old=$(docker inspect -f '{{.Image}}' "$container")
[ "$old" != "$(docker image inspect -f '{{.Id}}' "$IMAGE")" ] || exit 0

# A version that cannot say how many fights are on does not hold anything up.
fights() {
  docker compose exec -T game node -e '
    fetch(`http://127.0.0.1:${process.env.PORT}/status`)
      .then((answer) => answer.json())
      .then(({ fights }) => console.log(fights), () => console.log(0));
  ' < /dev/null 2> /dev/null || echo 0
}
tries=0
while [ "$(fights)" != 0 ]; do
  tries=$((tries + 1))
  if [ "$tries" -gt 48 ]; then
    say "A new version is ready, but people are still playing. The next run tries again."
    exit 0
  fi
  sleep 5
done

docker compose up -d --wait game 2> /dev/null || { say "The new version does not start. See: docker compose logs game"; exit 1; }
say "Now running $(version_of "$IMAGE")"
docker image rm "$old" > /dev/null 2>&1 || true

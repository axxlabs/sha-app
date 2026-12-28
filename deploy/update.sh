#!/usr/bin/env bash
# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Copyright (C) 2026 Axxlabs Limited
# Build and publish the app for one channel, from the public repo:
#   sha-app-update release                   the newest signed release-N tag above the published one → /srv/sha-app,
#                                            once the gateway (SHA_GATEWAY) runs it; no signed tag, nothing built
#   sha-app-update stable                    the newest signed stable-N tag above the published one (release N,
#                                            promoted each week) → /srv/sha-app-stable
#                                            (stable.app.sha.axxlabs.ai), once the stable gateway runs it
#   sha-app-update main <commit> [--force]   that commit of main → /srv/sha-app-staging (staging.app.sha.axxlabs.ai)
# release and stable run from sha-app-update@<channel>.timer every 30 seconds and do nothing when their tag hasn't
# moved; main runs only when the developer asks, never on a timer. `--force` rebuilds.
# The build runs in a throwaway container as this user; it only goes live if it builds.
set -euo pipefail
channel="${1:?usage: sha-app-update release|stable [--force] | sha-app-update main <commit> [--force]}"
shift
commit_arg=""
force=""
for a in "$@"; do
  case "$a" in
    --force) force=--force ;;
    *) commit_arg="$a" ;;
  esac
done
SRC="${SHA_APP_SRC:-/opt/sha-app/src}"
BUILD_SECONDS="${SHA_APP_BUILD_SECONDS:-900}"
case "$channel" in
  main) SITE="${SHA_APP_SITE:-/srv/sha-app-staging}" ;;
  release) SITE="${SHA_APP_SITE:-/srv/sha-app}" GATEWAY="${SHA_GATEWAY:-https://gateway.sha.axxlabs.ai}" ;;
  stable) SITE="${SHA_APP_SITE:-/srv/sha-app-stable}" GATEWAY="${SHA_GATEWAY:-https://stable.gateway.sha.axxlabs.ai}" ;;
  *) echo "update.sh: the channel is main, release or stable" >&2; exit 2 ;;
esac
NODE_IMAGE="docker.io/library/node@sha256:e9f565d32859f0cbfb52125eafe8be39390f24dac302dc3cdf566e8ba3ab21ee"  # node:22-slim, pinned
# The timer's runs (release, stable) leave a busy lock; one asked for by hand (main, scripts/staging.sh) waits its turn
# (seen 2026-12-03: a staging deploy during a timer run did nothing and said nothing).
mkdir -p "$SITE"
if [[ $EUID -eq 0 ]]; then locks=/run/lock; else locks="$SITE"; fi
exec 9>"$locks/sha-app-update-$channel.lock"
if [[ $channel == main ]]; then flock 9; else flock -n 9 || exit 0; fi

cd "$SRC"
if [[ $EUID -eq 0 ]]; then exec 8>/run/lock/sha-app-update-checkout.lock; else exec 8>"$(git rev-parse --absolute-git-dir)/sha-app-update.lock"; fi
flock -w 300 8
git fetch -q --tags --prune --prune-tags origin main
flock -u 8
number=""
ref="origin/main"
if [[ $channel == main ]]; then
  # Staging builds only the commit the developer names (scripts/staging.sh), and only one already on main.
  [[ $commit_arg =~ ^[0-9a-f]{7,40}$ ]] || { echo "update.sh: main needs the commit to build" >&2; exit 2; }
  git cat-file -e "$commit_arg^{commit}" 2>/dev/null || { echo "update.sh: no commit $commit_arg here" >&2; exit 1; }
  git merge-base --is-ancestor "$commit_arg" origin/main || { echo "update.sh: $commit_arg isn't on main" >&2; exit 1; }
  ref="$commit_arg"
fi
if [[ $channel != main ]]; then
  # The newest release-N (stable: stable-N) tag above the published release, signed by a release key as this repo's release N,
  # checked against the keys this server was given, never against anything from the repo, by the
  # operator's copy of deploy/pick-release.sh. Nothing newer verifies: nothing built, never main. The published
  # release's number is the -rN at the end of the name `current` points at. A stable-N tag may be signed by the
  # promotion key instead; its release-N is still checked against the release keys alone.
  SIGNERS="${SHA_RELEASE_SIGNERS:-/etc/sha/release-signers}"
  PROMOTION_SIGNERS="${SHA_PROMOTION_SIGNERS:-/etc/sha/promotion-signers}"
  PICK="${SHA_PICK_RELEASE:-/usr/local/bin/sha-pick-release}"
  [[ -s $SIGNERS ]] || { echo "update.sh: no release keys at $SIGNERS; nothing built" >&2; exit 1; }
  [[ -x $PICK ]] || { echo "update.sh: no $PICK; nothing built" >&2; exit 1; }
  published="$(readlink "$SITE/current" 2>/dev/null | sed -n 's/.*-r\([0-9]\{1,9\}\)$/\1/p' || true)"
  read -r number commit_picked < <("$PICK" "$SIGNERS" sha-app "${published:-0}" "$channel" "$PROMOTION_SIGNERS" || true) || true
  [[ -n ${number:-} ]] || exit 0
  ref="$commit_picked"
fi
# Deploy order: a release's app goes live only once its channel's gateway runs that release or a newer one.
if [[ -n $number ]]; then
  gateway="$(curl -fsS --max-time 10 "$GATEWAY/.well-known/sha-gateway.json" || true)"
  running="$(sed -n 's/.*"version": *"release \([0-9]*\).*/\1/p' <<< "$gateway")"
  if [[ -z $running || $running -lt $number ]]; then exit 0; fi  # not yet: the timer tries again
fi
commit="$(git rev-parse "$ref^{commit}")"
# A release's build is named with its number too: a tag on a commit already built from main is still built as that
# release (seen 2026-12-01: release-1 was skipped and served as hot-staging).
short="${commit:0:12}${number:+-r$number}"
mkdir -p "$SITE/releases"
current="$(basename "$(readlink "$SITE/current" 2>/dev/null || echo none)")"
if [[ $short == "$current" && $force != --force ]]; then exit 0; fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
git archive "$commit" | tar -x -C "$work"
docker run --rm --user "$(id -u):$(id -g)" --memory 2g --pids-limit 1024 -e HOME=/tmp -e SHA_BUILD="${commit:0:7}" -e SHA_RELEASE="$number" \
  -v "$work:/app" -w /app "$NODE_IMAGE" timeout -k 10 "$BUILD_SECONDS" sh -c "npm ci --no-audit --no-fund && npm run build"
[[ -d $work/dist && ! -L $work/dist ]] || { echo "update.sh: the build made no dist folder; nothing published" >&2; exit 1; }
if [[ -n $(find "$work/dist" ! -type f ! -type d -print -quit) ]]; then
  echo "update.sh: the build output holds a link or a special file; nothing published" >&2
  exit 1
fi

release="$SITE/releases/$short"
rm -rf "$release.tmp"
cp -r "$work/dist" "$release.tmp"
{
  echo "sha-app $commit${number:+ release $number}"
  echo "built $(date -u +%Y-%m-%dT%H:%M:%SZ) from https://github.com/axxlabs/sha-app"
  (cd "$release.tmp" && find . -type f -print0 | sort -z | xargs -0 sha256sum)
} > "$release.tmp/release.txt"
rm -rf "$release"
mv "$release.tmp" "$release"
ln -sfn "releases/$short" "$SITE/current.tmp"
mv -T "$SITE/current.tmp" "$SITE/current"
echo "published $short to $channel${number:+ (release $number)}"
# keep the last five builds
ls -1t "$SITE/releases" | tail -n +6 | while read -r old; do rm -rf "${SITE:?}/releases/$old"; done

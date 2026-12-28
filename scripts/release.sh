#!/usr/bin/env bash
#
# Cut a Marco release from CHANGELOG.md and publish it to Gitea and Nostr.
#
# Usage:
#   scripts/release.sh prepare <version>   bump, build, changelog, commit, tag
#   scripts/release.sh publish <version>   push, Gitea release, Nostr release
#   scripts/release.sh retry-nostr <version>
#
# Options: --draft, --no-push, --no-nostr, --no-nostr-git, --no-nostr-release,
# --edit-nostr, --dry-run.
#
# The generic flow lives in the shared release toolkit (tools/release, a pinned
# submodule); this file only holds what is Marco-specific.
set -euo pipefail

RELEASE_TOOLS_DIR="$(cd "$(dirname "$0")/../tools/release" 2>/dev/null && pwd || true)"
if [ -z "$RELEASE_TOOLS_DIR" ] || [ ! -f "$RELEASE_TOOLS_DIR/lib/release.sh" ]; then
  echo "error: release toolkit submodule missing." >&2
  echo "  run: git submodule update --init tools/release" >&2
  exit 1
fi

# The submodule must be at the revision this commit records, or a release would
# run with a toolkit the project does not pin.
pinned=$(git ls-files -s tools/release | awk '{print $2}')
if [ -n "$pinned" ] && [ "$pinned" != "$(git -C "$RELEASE_TOOLS_DIR" rev-parse HEAD)" ]; then
  echo "error: tools/release is not at the pinned revision." >&2
  echo "  run: git submodule update --init tools/release" >&2
  exit 1
fi

# --- configuration -----------------------------------------------------------
RELEASE_CHANGELOG=CHANGELOG.md
RELEASE_MAIN_BRANCH=master
RELEASE_TAG_STAGE=prepare
RELEASE_STAGE_FILES="package.json pnpm-lock.yaml CHANGELOG.md release"
RELEASE_COMMIT_MESSAGE="Release %s"
RELEASE_NOSTR_SIGNER=npub1raustrrh5gjwt03zdj8syn9vmt2dwsv9t467m8c3gua636uxu89svgdees

# shellcheck source=/dev/null
source "$RELEASE_TOOLS_DIR/lib/release.sh"

# --- hooks -------------------------------------------------------------------

hook_validate_version() {
  local current
  current=$(python3 -c 'import json; print(json.load(open("package.json"))["version"])')
  version_gt "$version" "$current" \
    || die "$version is not newer than the current $current"
}

hook_bump() {
  # npm/pnpm's own lifecycle runs preversion (lint + test) and version
  # (build + `git add release/`). --no-git-tag-version stops pnpm from making
  # its own commit and tag: the toolkit makes the release commit, and the tag
  # after it, so the changelog is part of the tagged tree.
  pnpm version --no-git-tag-version "$version"
}

hook_after_commit() {
  # Archive the deployable site from the tagged tree, deterministically: the
  # tree object has no timestamps of its own, so pin them to the release
  # commit's. The checksum travels beside the archive.
  mkdir -p dist
  git archive --format=tar.gz \
    --mtime="$(git log -1 --format=%cI "$tag")" \
    --prefix="marco-$version/" \
    "$tag:release" > "dist/marco-$version.tar.gz"
  ( cd dist && sha256sum "marco-$version.tar.gz" > "marco-$version.tar.gz.sha256" )
}

hook_release_assets() {
  echo "dist/marco-$version.tar.gz"
  echo "dist/marco-$version.tar.gz.sha256"
}

release_main "$@"

#!/usr/bin/env bash
set -euo pipefail

# An optional local copy of the release archive is verified against the same digest.
supplied_archive=${1:-}
if [[ -n "$supplied_archive" && "$supplied_archive" != /* ]]; then
  supplied_archive="$PWD/$supplied_archive"
fi
cd "$(dirname "$0")/.."

version=3.14
archive="pandoc-${version}-linux-amd64.tar.gz"
release="https://github.com/jgm/pandoc/releases/download/${version}/${archive}"
sha256=c5f4720cdefb3f7bdc5d07202ef579feef0d1370773c873804dd8fdaa8c4f1b8
vendor=src/vendor/pandoc
if [[ -e "$vendor" || -L "$vendor" ]]; then
  printf 'Remove the previously staged binary at %s before building.\n' "$vendor" >&2
  exit 1
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
if [[ -n "$supplied_archive" ]]; then
  cp "$supplied_archive" "$work/$archive"
else
  curl --fail --silent --show-error --location --connect-timeout 15 --max-time 180 --retry 2 "$release" -o "$work/$archive"
fi
printf '%s  %s\n' "$sha256" "$work/$archive" | shasum -a 256 -c -
tar -xzf "$work/$archive" -C "$work" "pandoc-${version}/bin/pandoc"

install -m 755 "$work/pandoc-${version}/bin/pandoc" "$vendor"
trap 'rm -rf "$work"; rm -f "$vendor"' EXIT
acdev build
test -x .acde/backend/src/vendor/pandoc

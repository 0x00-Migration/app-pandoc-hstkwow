#!/usr/bin/env bash
set -euo pipefail

# An optional local copy of the Pandoc release archive is checked against the same digest.
supplied_archive=${1:-}
if [[ -n "$supplied_archive" && "$supplied_archive" != /* ]]; then
  supplied_archive="$PWD/$supplied_archive"
fi
cd "$(dirname "$0")/.."

pandoc_version=3.14
pandoc_archive="pandoc-${pandoc_version}-linux-amd64.tar.gz"
typst_version=0.15.1
typst_platform="typst-x86_64-unknown-linux-musl"
typst_archive="$typst_platform.tar.xz"
font="NotoSansCJKsc-Regular.otf"
vendor=src/vendor
if [[ -e "$vendor/pandoc" || -L "$vendor/pandoc" ||
      -e "$vendor/pdf/typst" || -L "$vendor/pdf/typst" ||
      -e "$vendor/pdf/fonts" || -L "$vendor/pdf/fonts" ]]; then
  printf 'Remove previously staged release binaries before building.\n' >&2
  exit 1
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

download() {
  curl --fail --silent --show-error --location --connect-timeout 15 --max-time 240 --retry 2 "$1" -o "$2"
}

if [[ -n "$supplied_archive" ]]; then
  cp "$supplied_archive" "$work/$pandoc_archive"
else
  download "https://github.com/jgm/pandoc/releases/download/${pandoc_version}/${pandoc_archive}" "$work/$pandoc_archive"
fi
download "https://github.com/typst/typst/releases/download/v${typst_version}/${typst_archive}" "$work/$typst_archive"
download "https://raw.githubusercontent.com/notofonts/noto-cjk/Sans2.004/Sans/OTF/SimplifiedChinese/$font" "$work/$font"

shasum -a 256 -c <<SUMS
c5f4720cdefb3f7bdc5d07202ef579feef0d1370773c873804dd8fdaa8c4f1b8  $work/$pandoc_archive
a6d077d0a95eed5a2eba715b2dae06be954f624ccbf85758a03f389ded33118c  $work/$typst_archive
2c76254f6fc379fddfce0a7e84fb5385bb135d3e399294f6eeb6680d0365b74b  $work/$font
SUMS
tar -xzf "$work/$pandoc_archive" -C "$work" "pandoc-${pandoc_version}/bin/pandoc"
tar -xJf "$work/$typst_archive" -C "$work" "$typst_platform/typst"

trap 'rm -rf "$work" "$vendor/pdf/fonts"; rm -f "$vendor/pandoc" "$vendor/pdf/typst"' EXIT
install -m 755 "$work/pandoc-${pandoc_version}/bin/pandoc" "$vendor/pandoc"
install -m 755 "$work/$typst_platform/typst" "$vendor/pdf/typst"
install -d "$vendor/pdf/fonts"
install -m 644 "$work/$font" "$vendor/pdf/fonts/$font"

acdev build
test -x .acde/backend/src/vendor/pandoc
test -x .acde/backend/src/vendor/pdf/typst
test -f ".acde/backend/src/vendor/pdf/fonts/$font"

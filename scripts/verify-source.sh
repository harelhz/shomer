#!/usr/bin/env bash
# Rebuilds the extension from the packaged source, as a store reviewer would,
# and checks that the result is identical to the package being released.
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(node -p "require('./package.json').version")
artifacts=$PWD/artifacts
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
unzip -q "$artifacts/shomer-source-$version.zip" -d "$work"
cd "$work"
npm ci --silent
npm run --silent build:reproducible > /dev/null
for browser in chrome firefox; do
  cmp "artifacts/shomer-$browser-$version.zip" "$artifacts/shomer-$browser-$version.zip"
done
echo "The source package reproduces both extensions."

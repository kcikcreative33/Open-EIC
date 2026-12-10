#!/bin/bash
# Builds a sanitized public release of Open EIC into dist/:
#   dist/open-eic-v<version>/      the clean source tree
#   dist/open-eic-v<version>.zip   the same, zipped
# Only files tracked by git go in (no show data, no library, no history),
# house gear names become generic ones, and the tests must pass on the
# result before it is zipped.
set -euo pipefail
cd "$(dirname "$0")/.."
VER=$(node -p "require('./package.json').version")
OUT="dist/open-eic-v$VER"
rm -rf "$OUT" "$OUT.zip"
mkdir -p "$OUT"
# Tracked files only, less this script and the house-device tests.
git ls-files -z | grep -zvE '^(tools/release\.sh|tests/house\.test\.js)$' | xargs -0 -I{} cp --parents {} "$OUT/"
rmdir "$OUT/tools" 2>/dev/null || true

# House devices out (between the house:begin / house:end markers), house
# names to generic ones.
sed -i '/house:begin/,/house:end/d' "$OUT/public/devices.js"
sed -i -e "s/'Control Video'/'Generic'/g" -e 's/CV Shed/Camera Shed/g' "$OUT/public/devices.js" "$OUT/public/app.js" "$OUT/README.md"

# Nothing private may be left.
if grep -rniIE 'control video|cv shed|cv-shed|jared|bileski|@gmail|kcikcreative\.com|192\.168\.|DWD|UPW|edge effect|/Users/' "$OUT" --exclude-dir=vendor; then
  echo "Release still holds a private name (above)." >&2; exit 1
fi
(cd "$OUT" && node --test tests/*.test.js >/dev/null) || { echo "Tests failed on the release tree." >&2; exit 1; }
(cd dist && zip -qr "open-eic-v$VER.zip" "open-eic-v$VER")
echo "Built $OUT and $OUT.zip"

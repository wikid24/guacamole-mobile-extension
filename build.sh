#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
EXT_DIR="$SCRIPT_DIR/ext"
OUT_JAR="${1:-$SCRIPT_DIR/guac-mobile-ui.jar}"

python3 -m json.tool "$EXT_DIR/guac-manifest.json" >/dev/null
if command -v node >/dev/null 2>&1; then
  node --check "$EXT_DIR/mobile-ui.js"
fi

rm -f "$OUT_JAR"
python3 -c "
import zipfile, os
with zipfile.ZipFile('$OUT_JAR', 'w', zipfile.ZIP_DEFLATED) as z:
    for f in ('guac-manifest.json', 'mobile-ui.css', 'mobile-ui.js'):
        z.write(os.path.join('$EXT_DIR', f), f)
"

chmod 644 "$OUT_JAR"
echo "Built: $OUT_JAR"

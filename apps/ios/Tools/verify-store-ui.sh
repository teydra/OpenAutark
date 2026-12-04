#!/bin/bash
# Validate the assets we actually ship, not the build command line or Info.plist.
set -euo pipefail
python3 - "$1" <<'PY'
from pathlib import Path
import sys

root = Path(sys.argv[1])
if not (root / 'index.html').is_file():
    sys.exit('Store UI check: index.html missing')
if not (root / 'store-ui-profile').is_file() or (root / 'store-ui-profile').read_text().strip() != 'ios-store-no-feedback':
    sys.exit('Store UI check: explicit no-feedback profile missing')
scripts = sorted(root.rglob('*.js'))
if not scripts:
    sys.exit('Store UI check: no JavaScript bundle found')
# The feedback receiver, and every Firebase host the page could reach without the SDK (database, sign-in, tokens, installations).
markers = (b'autark-feedback-7', b'firestore.googleapis.com', b'firebaseio.com', b'identitytoolkit.googleapis.com',
           b'securetoken.googleapis.com', b'firebaseinstallations.googleapis.com')
for path in sorted(root.rglob('*')):
    if path.is_file() and path.suffix in {'.js', '.mjs', '.html', '.json', '.map', '.css'}:
        data = path.read_bytes().lower()
        hit = next((m for m in markers if m in data), None)
        if hit:
            sys.exit(f'Store UI check: Firebase host or receiver still present ({hit.decode()} in {path.relative_to(root)})')
print('Store UI check: no Firebase endpoint or bundled feedback project')
PY

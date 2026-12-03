#!/usr/bin/env bash
# Read-only release gate. Never fall back to the server-wide debug key.
set -euo pipefail
ROOT=$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
source "$ROOT/server-env.sh"
printf 'Project directory: %s\n' "$ROOT"
if [[ ! -f "$ROOT/package.json" || ! -d "$ROOT/app/src/js" ]]; then
  printf '%s\n' 'NOT READY: v3.15.0 source has not been transferred.' >&2
  exit 2
fi
node -e 'const p=require(process.argv[1]); if(p.version!=="3.15.0") {console.error("Unexpected version:",p.version);process.exit(1)}' "$ROOT/package.json"
KEY="$ROOT/.signing/debug.keystore"
if [[ ! -f "$KEY" ]]; then
  printf '%s\n' 'NOT READY: project-local handoff signing key is missing; do not use global debug key.' >&2
  exit 3
fi
expected='AE:77:47:76:86:53:05:85:5A:E8:3E:C1:F7:AB:24:12:A5:E9:EF:CA:6F:AC:88:86:25:6F:00:5A:AD:BD:6B:49'
actual=$(keytool -J-Duser.language=en -list -v -keystore "$KEY" -storepass android -alias androiddebugkey | awk '/SHA256:/ {print $2; exit}')
if [[ "$actual" != "$expected" ]]; then
  printf '%s\n' 'NOT READY: signing certificate does not match the handoff.' >&2
  exit 4
fi
printf '%s\n' 'Source version and project-local signing certificate passed. Release signing configuration and Gradle build still require verification.'

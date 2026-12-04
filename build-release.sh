#!/usr/bin/env bash
# Run from any directory. Do not install or deploy the APK.
set -euo pipefail
ROOT=$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
source "$ROOT/server-env.sh"
cd "$ROOT"
bash ./preflight.sh
npm run check
npm test
gradle "$@" :app:assembleRelease --console=plain --no-daemon --max-workers=1 -Dorg.gradle.parallel=false
"$ANDROID_HOME/build-tools/35.0.0/apksigner" verify --verbose --print-certs app/build/outputs/apk/release/app-release.apk
python3 verify-release.py

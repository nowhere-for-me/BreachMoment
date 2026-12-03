# BreachMoment v3.15.0 server development

Updated 2026-12-03. Active development directory: `/root/BreachMoment-v3.15.0-dev`.
Previous `/root/BreachMoment/repo` is an unrelated older worktree with uncommitted edits; left unchanged.

## Environment

- Node 22.20.0 / npm 10.9.3; Linux x86_64.
- JDK 17.0.20; Gradle 9.5.0 at `/opt/gradle-9.5.0/bin/gradle`.
- Android SDK `/opt/shared/android-sdk`, platform 35, build-tools 35.0.0.
- Source `server-env.sh` to set paths for the current shell (no global configuration change).
- AGP 8.13.2 dependency cache is available.

## Source transfer

Transferred archive verified SHA256 `6390988cca1e480e2dec552bde24dc79f432e95eaede9b8a274ba01ac480ff00` before extraction.
Includes baseline commit `9f588fa` and local preparation commit `d91eb60`.
Original archive is kept as `import.tar.gz` and ignored by Git.
The x64 esbuild binary lost executable mode on Android shared storage; restored mode on the server, version unchanged at 0.28.2.

## Signing

Release explicitly uses the project-local `.signing/debug.keystore`, ignored by Git with mode 600 (directory 700).
Certificate SHA256: `AE:77:47:76:86:53:05:85:5A:E8:3E:C1:F7:AB:24:12:A5:E9:EF:CA:6F:AC:88:86:25:6F:00:5A:AD:BD:6B:49`.
`preflight.sh` checks the project version and certificate, and refuses missing/mismatched inputs. Never fall back to the global key.
The server-wide `~/.android/debug.keystore` is different and was not modified.

## Commands

```bash
cd /root/BreachMoment-v3.15.0-dev
source ./server-env.sh
npm test
npm run check
npm run build
bash build-release.sh
```

`build-release.sh` runs the signing preflight, check, all tests, Gradle serially, then verifies the APK certificate. It does not install, deploy or push.
APK output: `app/build/outputs/apk/release/app-release.apk`.

## Verification notes

- Server Web check passed for all 14 files; Web build passed and matches original bundle SHA256 `8291929a78971d28a39f0a31a8bbebfdb45b4afe7a1ccd93625fdc6e8bf9aa51`.
- First server test run failed in tac-behavior-test: numeric seed passed to createRun still uses Date.now/Math.random. Fixed only this test's seed to `det:tac-behavior-...`, preserving thresholds and game logic. Focused rerun passed.
- Full 23-script test suite passed. Gradle assembleRelease passed (46 tasks). APK verified: version 3.15.0/52, no requested Android permissions, handoff certificate matched, HTML/JS matched the source build.
- APK SHA256: `7ec0229bb93eb91d3b1b43ebfc43776f816cc2ff31a815dd59f186111c49ffe0`; size 2957750 bytes.
- Build warning: deprecated Android/Gradle APIs; current build succeeds, Gradle 10 compatibility not guaranteed.
- Verification script uses universal_newlines for the server Python 3.6 runtime.
- Browser visual and device acceptance have NOT been performed.

No source game logic, original server worktree, global signing key, network service, or production deployment has been changed.

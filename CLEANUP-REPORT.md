# v3.15.0 conservative cleanup

Baseline: `6e35cc8` (2026-12-03). Goal: remove only demonstrably redundant private implementation, not features.

## Changes

- app.js: remove private unused missionById.
- engine.js: remove private unused pick (QUIPS.pick is kept).
- run.js: remove private unused pad2 and pick; keep all exported legacy APIs.
- aar.js: remove unused SVG namespace constant.
- generator.js: remove unused MIN_GAP constant; actual geometry/spacing rules unchanged.
- tacview.js: remove unused outer BASE (inner camera BASE kept), unused STEP_MS and lastHitStopAt, and overwritten first explored initializer. Keep actual fog memory, camera logic and animations.
- tools/build.mjs: remove never-registered stripCjs plugin definition; keep all active CommonJS rewriting and module order.

Seven files; 30 lines and 1304 UTF-8 bytes removed. No features, assets, styles, text, exported API, save keys, gameplay constants, Android code, signing settings or version changed.

## Deliberately retained

No cross-module deduplication, no-op API deletion, deprecated API replacement, grid-construction removal, or changes to random-number call order. Potentially unused calls can still throw or have side effects. log.js is used by tests. Empty elite/content pools and older public APIs remain compatible.

## Verification

- Reviewed references and lexical scopes before changes; exact source hashes matched the baseline.
- Pre-cleanup JavaScript and APK saved in private .cleanup-baseline (excluded from Git).
- Minified JS 479141 -> 478544 bytes (-597, 0.125%). Byte equality was tested and correctly FAILED: the original build kept some dead code, and changed local-name allocation after deletion.
- AST check passed across all 13 compiled modules: after exactly the four private function removals, five unused variable removals, one overwritten initializer removal, and two compiler-generated collision-name normalizations, the trees are structurally identical. Normalized AST SHA256: 2918356cb1ef65bb1ba6321378b8367eb137564feff18afe67a9ac915ffcbe10.
- Acorn 8.15.0 was installed under private .cleanup-baseline/tools only for verification; runtime dependencies and package lock unchanged.
- Full 23-script tests, 14-file source check, Gradle release build and signing/metadata verification passed.
- 40 paired deterministic simulations matched completely (API keys, run/map data, loadout, plan, entire event stream and final state). Paired SHA256: 2a68cfb434147d1b32664008968129b67da7e1174c2bc357c6ac5bc8cadcad12.
- Final APK entries differ only in cleaned JS and Git commit metadata; all other entries are byte-identical. APK size 2957494 bytes (-256). SHA256: 92c3ca0127362726041132574ee53a7986d282590d8646f2a80ab27a88553a3a.
- Cleanup commit: 9a33452b81f984341861dda851f7273b65b7761e. Version remains 3.15.0/52 and certificate unchanged; no Android permissions.
- No browser/device visual test has been performed. No browser was available on this server; none is claimed.

The runtime savings are intentionally small. Aggressive removal would contradict the requirement to preserve all current functionality. No APK installation, deployment or Git push is performed.

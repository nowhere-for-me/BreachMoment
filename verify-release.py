#!/usr/bin/env python3
"""Verify output package without installation."""
from pathlib import Path
from zipfile import ZipFile
import hashlib
import subprocess
import re

root = Path(__file__).resolve().parent
apk = root / 'app/build/outputs/apk/release/app-release.apk'
tools = Path('/opt/shared/android-sdk/build-tools/35.0.0')
expected_cert = 'ae774776865305855ae83ec1f7ab2412a5e9efca6fac8886256f005aadbd6b49'
cert = subprocess.check_output([str(tools/'apksigner'), 'verify', '--verbose', '--print-certs', str(apk)], universal_newlines=True)
assert expected_cert in cert.lower(), cert
manifest = subprocess.check_output([str(tools/'aapt2'), 'dump', 'badging', str(apk)], universal_newlines=True)
assert "name='com.breachmoment.game'" in manifest
assert "versionCode='63'" in manifest and "versionName='4.0.6'" in manifest
assert "application-label:'战术事态'" in manifest, manifest
permissions = subprocess.check_output([str(tools/'aapt2'), 'dump', 'permissions', str(apk)], universal_newlines=True)
requested = [line.strip() for line in permissions.splitlines() if line.strip().startswith('uses-permission')]
assert requested == ["uses-permission: name='android.permission.INTERNET'"], permissions
manifest_tree = subprocess.check_output([str(tools/'aapt2'), 'dump', 'xmltree', str(apk), '--file', 'AndroidManifest.xml'], universal_newlines=True)
assert re.search(r'screenOrientation[^\n]*=(?:6|0x0*6|"sensorLandscape")(?:\s|$)', manifest_tree), manifest_tree
with ZipFile(apk) as z:
    assert z.testzip() is None
    for name in ['index.html', 'js/app.min.js', 'style.css', 'pixel.css', 'title.css', 'theme-light.css', 'battle-polish.css',
                 'img/portrait_white_knight_px.png']:
        assert z.read('assets/'+name) == (root/'app/src/main/assets'/name).read_bytes(), name
    audio_dir = root / 'app/src/main/assets/audio'
    audio = {path.name: path for path in audio_dir.iterdir() if path.is_file()}
    assert sum(path.suffix == '.mp3' for path in audio.values()) == 2
    assert sum(path.suffix == '.ogg' for path in audio.values()) == 18
    assert 'CREDITS.txt' in audio
    for name, path in audio.items():
        assert z.read('assets/audio/' + name) == path.read_bytes(), name
print('PASS: APK integrity, version 4.0.6/63, INTERNET permission only')
print('PASS: two BGM tracks, 18 effects and audio credits match the bundled source assets')
print('PASS: APK certificate matches handoff; embedded HTML/JS/CSS match source build; native landscape orientation verified')
print('APK_SHA256='+hashlib.sha256(apk.read_bytes()).hexdigest())
print('APK_BYTES='+str(apk.stat().st_size))
print(cert)
print(permissions)

#!/usr/bin/env bash
# @file make-deb.sh — Wrap the packaged Linux app (from `npm run build:linux`)
# into a Debian/Ubuntu .deb installer using only dpkg-deb (no extra npm deps).
#
# Usage:  npm run build:linux && npm run package:deb
# Output: dist/linux/your-own-personal-dj_<version>_amd64.deb
#
# @license AGPL-3.0-or-later
# @copyright 2026 Shane W Watson
set -euo pipefail

cd "$(dirname "$0")/.."
VERSION="$(node -p "require('./package.json').version")"
APP_DIR="dist/linux/Your Own Personal DJ-linux-x64"
PKG="your-own-personal-dj"
STAGE="dist/linux/deb-root"
OUT="dist/linux/${PKG}_${VERSION}_amd64.deb"

if [ ! -x "$APP_DIR/$PKG" ]; then
  echo "Packaged app not found at '$APP_DIR'. Run 'npm run build:linux' first." >&2
  exit 1
fi

rm -rf "$STAGE"
mkdir -p "$STAGE/DEBIAN" "$STAGE/opt/$PKG" "$STAGE/usr/bin" \
         "$STAGE/usr/share/applications" "$STAGE/usr/share/icons/hicolor/256x256/apps"

cp -a "$APP_DIR/." "$STAGE/opt/$PKG/"
ln -s "/opt/$PKG/$PKG" "$STAGE/usr/bin/$PKG"
cp icon.png "$STAGE/usr/share/icons/hicolor/256x256/apps/$PKG.png"

cat > "$STAGE/usr/share/applications/$PKG.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Your Own Personal DJ
Comment=A local DJ app that plays your music to match your mood
Exec=/opt/$PKG/$PKG %U
Icon=$PKG
Terminal=false
Categories=AudioVideo;Audio;Player;
StartupWMClass=Your Own Personal DJ
DESKTOP

INSTALLED_KB="$(du -sk "$STAGE" | cut -f1)"
cat > "$STAGE/DEBIAN/control" <<CONTROL
Package: $PKG
Version: $VERSION
Section: sound
Priority: optional
Architecture: amd64
Maintainer: Shane W Watson <shadowhawkxtech@gmail.com>
Installed-Size: $INSTALLED_KB
Depends: libgtk-3-0 | libgtk-3-0t64, libnss3, libasound2 | libasound2t64, libxss1, libxtst6, libgbm1, libsecret-1-0
Homepage: https://github.com/ShaneWWatson/Your-Own-Personal-DJ
Description: Local DJ app with BPM, key and mood analysis
 Scans your music folders, analyzes each track with Essentia.js, and plays
 beatmatched transitions that follow the mood you pick.
CONTROL

# Chromium's sandbox helper must be setuid root, or Electron refuses to start.
cat > "$STAGE/DEBIAN/postinst" <<'POSTINST'
#!/bin/sh
set -e
chown root:root /opt/your-own-personal-dj/chrome-sandbox
chmod 4755 /opt/your-own-personal-dj/chrome-sandbox
POSTINST
chmod 755 "$STAGE/DEBIAN/postinst"

dpkg-deb --root-owner-group --build "$STAGE" "$OUT"
rm -rf "$STAGE"
echo "Built $OUT"

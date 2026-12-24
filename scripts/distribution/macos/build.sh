#!/bin/sh
set -eu
umask 077
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
unset NODE_OPTIONS NODE_PATH NODE_USE_ENV_PROXY NODE_EXTRA_CA_CERTS DYLD_LIBRARY_PATH DYLD_INSERT_LIBRARIES

fail() { printf '%s\n' "$1" >&2; exit 1; }
[ "$#" -eq 3 ] || fail 'Usage: sh build.sh /payload X.Y.Z /output.pkg'
payload=$1 version=$2 output=$3
case "$payload" in /*) ;; *) fail 'Expected absolute payload path' ;; esac
case "$output" in /*.pkg) ;; *) fail 'Expected absolute .pkg destination' ;; esac
case "$version" in
    ''|*[!0-9.]*|.*|*.|*..*|*.*.*.*) fail 'Expected X.Y.Z' ;;
    *.*.*) ;;
    *) fail 'Expected X.Y.Z' ;;
esac
[ ! -e "$output" ] && [ ! -L "$output" ] || fail 'Output already exists'
[ "$(uname -s)/$(uname -m)" = Darwin/arm64 ] || fail 'Build on Apple Silicon'
[ "$(id -u)" != 0 ] || fail 'Build as a regular user'
src=$(cd -P "$(dirname "$0")" && pwd)
parent=$(cd -P "$(dirname "$output")" && pwd)
payload=$(cd -P "$payload" && pwd)
case "$parent/" in "$payload/"*) fail 'Build outside the payload' ;; esac
node="$payload/runtime/node"
helper=dist/installer/official/mac-listener-arm64
[ -x "$node" ] && [ -x "$payload/$helper" ] || fail 'Missing executable runtime or listener'
[ -d "$payload/licenses" ] && [ -f "$payload/dist/bin/codex-enhancer.js" ] || fail 'Incomplete payload'
invalid=$(find "$payload" ! -type d ! \( -type f -links 1 \) -print)
[ -z "$invalid" ] || fail 'Payload contains links or special files'
[ "$(plutil -extract version raw -o - "$payload/release.json")" = "$version" ] || fail 'Version mismatch'
[ "$(plutil -extract platform raw -o - "$payload/release.json")" = macos-arm64 ] || fail 'Platform mismatch'
pin=$(sed -n 's/^exports\.listenerDigest = "\([a-f0-9]\{64\}\)";$/\1/p' "$payload/dist/installer/official/mac-listener.js")
actual=$(shasum -a 256 <"$payload/$helper")
[ "$pin" = "${actual%% *}" ] || fail 'Unrecognized macOS listener'
for file in "$node" "$payload/$helper"; do
    lipo -verify_arch arm64 "$file"
    codesign --verify --strict "$file"
done

work=$(mktemp -d "$parent/.codex-enhancer.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM
id=com.hongyong.codex-enhancer.internal
app="$work/root/Codex 增强版.app"
contents="$app/Contents"
bin="$contents/MacOS"
assets="$contents/Resources/payload"
mkdir -p "$bin" "$assets" "$work/scripts"
cp -R "$payload/dist" "$payload/licenses" "$payload/release.json" "$assets/"
cp "$node" "$bin/node"
clang -arch arm64 -mmacosx-version-min=13.5 -O2 -Wall -Wextra -Werror \
    -framework CoreGraphics -framework CoreFoundation "$src/launcher.c" -o "$bin/launcher"
clang -arch arm64 -mmacosx-version-min=13.5 -O2 -Wall -Wextra -Werror \
    -DPREFLIGHT "$src/launcher.c" -o "$work/scripts/preinstall"
chmod 755 "$work/scripts/preinstall"
cat >"$contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
    <key>CFBundleIdentifier</key><string>$id</string>
    <key>CFBundleName</key><string>Codex 增强版</string>
    <key>CFBundleDisplayName</key><string>Codex 增强版</string>
    <key>CFBundleExecutable</key><string>launcher</string>
    <key>CFBundlePackageType</key><string>APPL</string>
    <key>CFBundleShortVersionString</key><string>$version</string>
    <key>CFBundleVersion</key><string>$version</string>
    <key>LSMinimumSystemVersion</key><string>13.5</string>
    <key>LSUIElement</key><true/>
</dict></plist>
PLIST
plutil -lint "$contents/Info.plist"
chmod -R u+rwX,go+rX,go-w "$work/root"
codesign --force --sign - --timestamp=none "$app"
codesign --verify --deep --strict "$app"
cmp "$node" "$bin/node"
cmp "$payload/$helper" "$assets/$helper"
cat >"$work/components.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><array><dict>
    <key>RootRelativeBundlePath</key><string>Codex 增强版.app</string>
    <key>BundleHasStrictIdentifier</key><true/>
    <key>BundleIsRelocatable</key><false/>
    <key>BundleIsVersionChecked</key><true/>
    <key>BundleOverwriteAction</key><string>upgrade</string>
</dict></array></plist>
PLIST
pkgbuild --root "$work/root" --component-plist "$work/components.plist" \
    --scripts "$work/scripts" --install-location /Applications --identifier "$id.pkg" \
    --version "$version" "$work/internal.pkg"
cat >"$work/Distribution" <<XML
<?xml version="1.0" encoding="UTF-8"?>
<installer-gui-script minSpecVersion="2">
    <title>Codex 增强版 $version（内部试装）</title>
    <domains enable_anywhere="false" enable_currentUserHome="true" enable_localSystem="false"/>
    <options customize="never" hostArchitectures="arm64" />
    <volume-check><allowed-os-versions><os-version min="13.5"/></allowed-os-versions></volume-check>
    <choices-outline><line choice="app"/></choices-outline>
    <choice id="app" visible="false" start_selected="true"><pkg-ref id="$id.pkg"/></choice>
    <pkg-ref id="$id.pkg" version="$version">#internal.pkg</pkg-ref>
</installer-gui-script>
XML
productbuild --distribution "$work/Distribution" --package-path "$work" "$work/internal-trial.pkg"
pkgutil --expand-full "$work/internal-trial.pkg" "$work/expanded"
installed=$(find "$work/expanded" -type d -name 'Codex 增强版.app' -print)
guard=$(find "$work/expanded" -type f -name preinstall -print)
[ -d "$installed" ] && [ -x "$guard" ] || fail 'Cannot verify package contents'
cmp "$work/scripts/preinstall" "$guard"
codesign --verify --deep --strict "$installed"
diff -qr "$app" "$installed"
"$installed/Contents/MacOS/node" --no-global-search-paths "$installed/Contents/Resources/payload/dist/bin/codex-enhancer.js" desktop verify
ln "$work/internal-trial.pkg" "$output"

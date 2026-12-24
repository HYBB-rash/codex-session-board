#!/bin/sh
set -eu
umask 077
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
unset NODE_OPTIONS NODE_PATH NODE_USE_ENV_PROXY NODE_EXTRA_CA_CERTS DYLD_LIBRARY_PATH DYLD_INSERT_LIBRARIES

src=$(cd -P "$(dirname "$0")" && pwd)
. "$src/language.sh"
fail() { package_message "$1" "$2" >&2; exit 1; }
[ "$#" -eq 3 ] || fail 'Usage: sh build.sh /payload X.Y.Z /output.pkg' '用法：sh build.sh /payload X.Y.Z /output.pkg'
payload=$1 version=$2 output=$3
case "$payload" in /*) ;; *) fail 'Expected absolute payload path' '请提供安装文件目录的绝对路径' ;; esac
case "$output" in /*.pkg) ;; *) fail 'Expected absolute .pkg destination' '请提供 .pkg 输出文件的绝对路径' ;; esac
case "$version" in
    ''|*[!0-9.]*|.*|*.|*..*|*.*.*.*) fail 'Expected X.Y.Z' '请输入 X.Y.Z 格式的版本号' ;;
    *.*.*) ;;
    *) fail 'Expected X.Y.Z' '请输入 X.Y.Z 格式的版本号' ;;
esac
[ ! -e "$output" ] && [ ! -L "$output" ] || fail 'Output already exists' '输出文件已存在'
[ "$(uname -s)/$(uname -m)" = Darwin/arm64 ] || fail 'Build on Apple Silicon' '请在 Apple Silicon Mac 上制包'
[ "$(id -u)" != 0 ] || fail 'Build as a regular user' '请使用普通用户制包'
parent=$(cd -P "$(dirname "$output")" && pwd)
payload=$(cd -P "$payload" && pwd)
case "$parent/" in "$payload/"*) fail 'Build outside the payload' '请将输出文件放在安装文件目录以外' ;; esac
node="$payload/runtime/node"
helper=dist/installer/official/mac-listener-arm64
[ -x "$node" ] && [ -x "$payload/$helper" ] || fail 'Missing executable runtime or listener' '运行时或监听器缺失，或没有执行权限'
[ -d "$payload/licenses" ] && [ -f "$payload/dist/bin/codex-enhancer.js" ] || fail 'Incomplete payload' '安装文件不完整'
invalid=$(find "$payload" ! -type d ! \( -type f -links 1 \) -print)
[ -z "$invalid" ] || fail 'Payload contains links or special files' '安装目录含链接或特殊文件'
[ "$(plutil -extract version raw -o - "$payload/release.json")" = "$version" ] || fail 'Version mismatch' '版本不一致'
[ "$(plutil -extract platform raw -o - "$payload/release.json")" = macos-arm64 ] || fail 'Platform mismatch' '平台不一致'
pin=$(sed -n 's/^exports\.listenerDigest = "\([a-f0-9]\{64\}\)";$/\1/p' "$payload/dist/installer/official/mac-listener.js")
actual=$(shasum -a 256 <"$payload/$helper")
[ "$pin" = "${actual%% *}" ] || fail 'Unrecognized macOS listener' '无法验证 macOS 监听器'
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
    -DPREFLIGHT -framework CoreFoundation "$src/launcher.c" -o "$work/scripts/preinstall"
chmod 755 "$work/scripts/preinstall"
cat >"$contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
    <key>CFBundleDevelopmentRegion</key><string>en</string>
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
localize() {
    language="$1.lproj"
    app_strings="$contents/Resources/$language/InfoPlist.strings"
    pkg_strings="$work/resources/$language/Localizable.strings"
    mkdir -p "$contents/Resources/$language" "$work/resources/$language"
    printf 'CFBundleName = "%s";\nCFBundleDisplayName = "%s";\n' "$2" "$2" >"$app_strings"
    printf '"Codex Enhancer %s (internal trial)" = "%s";\n' "$version" "$3" >"$pkg_strings"
    plutil -lint "$app_strings" "$pkg_strings"
}
localize en 'Codex Enhancer' "Codex Enhancer $version (internal trial)"
localize zh-Hans 'Codex 增强版' "Codex 增强版 $version（内部试装）"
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
    <title>Codex Enhancer $version (internal trial)</title>
    <domains enable_anywhere="false" enable_currentUserHome="true" enable_localSystem="false"/>
    <options customize="never" hostArchitectures="arm64" />
    <volume-check><allowed-os-versions><os-version min="13.5"/></allowed-os-versions></volume-check>
    <choices-outline><line choice="app"/></choices-outline>
    <choice id="app" visible="false" start_selected="true"><pkg-ref id="$id.pkg"/></choice>
    <pkg-ref id="$id.pkg" version="$version">#internal.pkg</pkg-ref>
</installer-gui-script>
XML
productbuild --distribution "$work/Distribution" --package-path "$work" --resources "$work/resources" "$work/internal-trial.pkg"
pkgutil --expand-full "$work/internal-trial.pkg" "$work/expanded"
installed=$(find "$work/expanded" -type d -name 'Codex 增强版.app' -print)
guard=$(find "$work/expanded" -type f -name preinstall -print)
[ -d "$installed" ] && [ -x "$guard" ] || fail 'Cannot verify package contents' '无法验证安装包内容'
cmp "$work/scripts/preinstall" "$guard"
codesign --verify --deep --strict "$installed"
diff -qr "$app" "$installed"
"$installed/Contents/MacOS/node" --no-global-search-paths "$installed/Contents/Resources/payload/dist/bin/codex-enhancer.js" desktop verify
ln "$work/internal-trial.pkg" "$output"

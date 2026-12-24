#!/bin/sh
set -eu
umask 077
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
unset NODE_OPTIONS NODE_PATH NODE_CHANNEL_FD NODE_USE_ENV_PROXY NODE_EXTRA_CA_CERTS DYLD_LIBRARY_PATH DYLD_INSERT_LIBRARIES
cd -P "$(dirname "$0")"
/usr/bin/shasum -a 256 -c --quiet CONTENTS.sha256
. ./scripts/distribution/macos/language.sh
[ "$(uname -s)/$(uname -m)" = Darwin/arm64 ] && [ "$(id -u)" != 0 ] || {
    package_message 'Build the package as a standard user on a Mac with Apple silicon.' '请在 Apple Silicon Mac 上用普通用户制包。' >&2
    exit 1
}
package_message 'Checking the trial files. This step only creates a package.' '正在检查内测安装文件。此操作只生成安装包。'
version=$(plutil -extract version raw -o - "$PWD/payload/release.json")
case "$version" in ''|*[!0-9.]*) exit 1 ;; esac
out="$PWD/codex-enhancer-$version-macos-arm64-trial.pkg"
work=$(/usr/bin/mktemp -d /private/tmp/codex-package.XXXXXXXX)
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM
/bin/sh scripts/build-mac-listener.sh "$work"
cmp "$work/mac-listener-arm64" payload/dist/installer/official/mac-listener-arm64
/bin/sh scripts/distribution/macos/build.sh "$PWD/payload" "$version" "$out"
/usr/bin/shasum -a 256 "$(basename "$out")" >"$out.sha256"
package_message 'The internal trial package is ready. It has not been notarized.' '已生成内部试装包，尚未公证。'
printf '%s\n' "$out"

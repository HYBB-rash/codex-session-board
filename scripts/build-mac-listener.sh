#!/bin/sh
set -eu
umask 077
test "$(uname -s)/$(uname -m)" = Darwin/arm64
. "$(dirname "$0")/distribution/macos/language.sh"
dest=${1:?$(package_message 'Expected a private build directory' '请提供私有构建目录')}
mkdir -p "$dest"
dest=$(cd -P "$dest" && pwd)
test ! -e "$dest/mac-listener-arm64" && test ! -L "$dest/mac-listener-arm64" || exit 1
cd "$(dirname "$0")/.."
test ! -e "$dest/mac-listener-test" && test ! -L "$dest/mac-listener-test" || exit 1
/usr/bin/clang -O2 -Wall -Wextra -Werror -framework Security -framework CoreFoundation \
    src/installer/official/mac-listener.test.c -o "$dest/mac-listener-test"
"$dest/mac-listener-test"
/usr/bin/clang -arch arm64 -mmacosx-version-min=13.0 -O2 -Wall -Wextra -Werror \
    -framework Security -framework CoreFoundation src/installer/official/mac-listener.c \
    -o "$dest/mac-listener-arm64"
/usr/bin/codesign --verify --strict "$dest/mac-listener-arm64"
(cd "$dest"; /usr/bin/shasum -a 256 mac-listener-arm64)

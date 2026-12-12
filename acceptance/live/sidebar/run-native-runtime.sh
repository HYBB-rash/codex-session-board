#!/usr/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
case "$#:${1-}" in
    0:) scenario=RUNTIME_LIVE ;;
    1:--restart) scenario=COLD_RESTART_LIVE ;;
    *) echo 'Usage: run-native-runtime.sh [--restart]' >&2; exit 2 ;;
esac
app=${CODEX_ENHANCER_SOURCE:-/usr/lib/chatgpt}
build=$(node -p 'require(process.argv[1]).version' "$(realpath "$app/resources/linux-package-metadata.json")")
exec timeout 180s bwrap --unshare-all --die-with-parent --new-session --clearenv \
    --ro-bind /usr /usr --ro-bind /etc /etc --symlink usr/bin /bin --symlink usr/lib64 /lib64 \
    --symlink usr/lib /lib --proc /proc --dev /dev --tmpfs /tmp --tmpfs /run --tmpfs /home \
    --dir /tmp/test-home --dir /var/tmp --dir /var/cache --setenv PATH /tmp/test-node:/usr/bin:/bin \
    --ro-bind "$(realpath "$(command -v node)")" /tmp/test-node/node --setenv LANG C.UTF-8 \
    --ro-bind "$app" /tmp/codex-original --ro-bind "$PWD/dist" /tmp/sidebar-runtime \
    --ro-bind "$PWD/acceptance/live" /tmp/sidebar-suite --setenv "$scenario" 1 --setenv VERIFY_AUTOMATIC_READBACK 1 \
    --chdir /tmp/test-home /usr/bin/bash /tmp/sidebar-suite/sidebar/run-native-sidebar.sh "$build" 1 1

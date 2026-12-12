#!/usr/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
app=${CODEX_ENHANCER_SOURCE:-/usr/lib/chatgpt}
build=$(node -p 'require(process.argv[1]).version' "$(realpath "$app/resources/linux-package-metadata.json")")
exec timeout 160s bwrap --unshare-all --die-with-parent --new-session --clearenv \
    --ro-bind /usr /usr --ro-bind /etc /etc --symlink usr/bin /bin --symlink usr/lib64 /lib64 \
    --symlink usr/lib /lib --proc /proc --dev /dev --tmpfs /tmp --tmpfs /run --tmpfs /home \
    --dir /tmp/test-home --dir /var/tmp --dir /var/cache --setenv PATH /tmp/test-node:/usr/bin:/bin \
    --ro-bind "$(realpath "$(command -v node)")" /tmp/test-node/node --setenv LANG C.UTF-8 \
    --ro-bind "$app" /tmp/codex-original --ro-bind "$PWD/dist" /tmp/sidebar-runtime \
    --ro-bind "$PWD/acceptance/live" /tmp/sidebar-suite --setenv MODE_SELECTION_LIVE enhanced \
    --chdir /tmp/test-home /usr/bin/bash /tmp/sidebar-suite/sidebar/run-native-sidebar.sh "$build" 0 1

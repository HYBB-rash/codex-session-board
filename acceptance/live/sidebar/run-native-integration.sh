#!/usr/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
case "${1:?Select archive, modes, drawer, contract, keyboard, overlay, edit, navigation, lifecycle, stop, approval, input, failure or shortcut}" in
    archive) scenario=ARCHIVE_LIVE value=1 ;;
    modes) scenario=MODE_SELECTION_LIVE value=enhanced ;;
    drawer) scenario=DRAWER_LIVE value=pointer ;;
    keyboard) scenario=DRAWER_LIVE value=keyboard ;;
    contract) scenario=DRAWER_LIVE value=contract ;;
    overlay) scenario=UI3_LIVE value=1 ;;
    edit) scenario=UI3_LIVE value=edit ;;
    navigation) scenario=UI3_LIVE value=0 ;;
    lifecycle|stop|approval|input|failure) scenario=LIFECYCLE_LIVE value=$1 ;;
    shortcut) scenario=MODE_SHORTCUT_LIVE value=1 ;;
    *) exit 2 ;;
esac
navigation=0
lifecycle=0
if [[ $scenario == LIFECYCLE_LIVE ]]; then lifecycle=$value; fi
case "$scenario" in UI3_LIVE|MODE_SHORTCUT_LIVE) navigation=1 ;; esac
capture=()
if [[ -n ${NATIVE_SCREENSHOTS:-} ]]; then
    mkdir -p "$NATIVE_SCREENSHOTS"
    capture=(--bind "$(realpath "$NATIVE_SCREENSHOTS")" /tmp/screenshots --setenv CAPTURE_WINDOW 1)
fi
app=${CODEX_ENHANCER_SOURCE:-/usr/lib/chatgpt}
build=$(node -p 'require(process.argv[1]).version' "$(realpath "$app/resources/linux-package-metadata.json")")
exec timeout 160s bwrap --unshare-all --die-with-parent --new-session --clearenv \
    --ro-bind /usr /usr --ro-bind /etc /etc --symlink usr/bin /bin --symlink usr/lib64 /lib64 \
    --symlink usr/lib /lib --proc /proc --dev /dev --tmpfs /tmp --tmpfs /run --tmpfs /home \
    --dir /tmp/test-home --dir /var/tmp --dir /var/cache --setenv PATH /tmp/test-node:/usr/bin:/bin \
    --ro-bind "$(realpath "$(command -v node)")" /tmp/test-node/node --setenv LANG C.UTF-8 \
    --ro-bind "$app" /tmp/codex-original --ro-bind "$PWD/dist" /tmp/sidebar-runtime \
    --ro-bind "$PWD/acceptance/live" /tmp/sidebar-suite --setenv "$scenario" "$value" "${capture[@]}" \
    --chdir /tmp/test-home /usr/bin/bash /tmp/sidebar-suite/sidebar/run-native-sidebar.sh "$build" "$navigation" 1 "$lifecycle"

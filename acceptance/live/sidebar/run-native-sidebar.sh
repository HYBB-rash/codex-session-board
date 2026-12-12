#!/usr/bin/bash
set -euo pipefail
if [[ ! -d /tmp/test-home || $(ip -o link show | cut -d: -f2 | xargs) != lo ]]; then
    printf '%s\n' 'Start this script in a namespace with only loopback and a fresh /tmp/test-home.' >&2
    exit 2
fi
export HOME=/tmp/test-home USER=tester PATH=/tmp/test-node:/usr/bin:/bin
export XDG_RUNTIME_DIR="$HOME/run" XDG_SESSION_TYPE=x11 CODEX_ENHANCER_SOURCE=/tmp/codex-original
export CODEX_ENHANCER_LOG_STDOUT=1 CODEX_LINUX_DISABLE_USAGE_REPORTING=1 APP_CDP_PORT=19848
export APP_BUILD="${1:?Supply the expected Desktop version}"
export NAVIGATION_LIVE="${2:-0}" HOST_TASKS_LIVE="${3:-0}" LIFECYCLE_LIVE="${4:-0}"
unset DBUS_SESSION_BUS_ADDRESS WAYLAND_DISPLAY XAUTHORITY XDG_CONFIG_HOME XDG_DATA_HOME XDG_CACHE_HOME XDG_STATE_HOME
install -d -m 700 "$XDG_RUNTIME_DIR" "$HOME/runtime"
cd "$HOME/runtime"
cp -a /tmp/sidebar-runtime dist
if [[ -f /tmp/sidebar-release.json ]]; then install -m 644 /tmp/sidebar-release.json release.json; fi
install -m 644 /tmp/sidebar-suite/sidebar/*.mjs /tmp/sidebar-suite/composer/native-composer-cdp.mjs .
node dist/bin/codex-enhancer.js install --copy
mkdir -p state/codex-home
if [[ $HOST_TASKS_LIVE == fresh ]]; then
    [[ ! -e state/session-board ]]
    HOST_TASKS_LIVE=1
else
    mkdir -p state/session-board
    if [[ $HOST_TASKS_LIVE == 1 ]]; then
        printf '%s\n' '{"port":18767,"taskSidebar":true,"taskState":"host","syncTitles":true}' > state/session-board/config.json
    else
        printf '%s\n' '{"port":18767,"taskSidebar":true}' > state/session-board/config.json
    fi
fi
printf '{"auth_mode":"apikey","OPENAI_API_KEY":"offline-test-key-not-secret"}\n' > state/codex-home/auth.json
cat > state/codex-home/config.toml <<'CONFIG'
model_provider = "fixture"
[model_providers.fixture]
name = "Isolated test provider"
base_url = "http://127.0.0.1:19741/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
CONFIG
if [[ $LIFECYCLE_LIVE != 0 ]]; then
    mkdir -p state/codex-home/rules
    printf '%s\n' 'prefix_rule(pattern=["echo"], decision="prompt", justification="Isolated lifecycle test")' > state/codex-home/rules/default.rules
fi
Xvfb :78 -nolisten tcp -screen 0 1600x1000x24 > "$HOME/xvfb.log" 2>&1 &
xvfb=$!
trap 'kill "$xvfb" 2>/dev/null || :' EXIT
export DISPLAY=:78
for _ in {1..50}; do [[ -S /tmp/.X11-unix/X78 ]] && break; sleep .1; done
if ! dbus-run-session -- bash -c '
    openbox --sm-disable > "$HOME/openbox.log" 2>&1 &
    set -e
    launch=$(node dist/bin/codex-enhancer.js launch --ozone-platform=x11 \
        --remote-debugging-port="$APP_CDP_PORT" --remote-debugging-address=127.0.0.1)
    printf "%s\n" "$launch"
    if [[ ${RUNTIME_LIVE:-0} == 1 ]]; then
        node native-runtime.mjs
    elif [[ ${COLD_RESTART_LIVE:-0} == 1 ]]; then
        node native-cold-restart.mjs
    else
        node native-sidebar.mjs
    fi
    if [[ $NAVIGATION_LIVE == 1 ]]; then
        node native-navigation-stop.mjs
        node dist/bin/codex-enhancer.js uninstall
        cmp /tmp/codex-original/resources/app.asar state/test-app/resources/app.asar
        [[ ! -e state/test-app/.codex-enhancer-link.json ]]
        printf "%s\n" "Native copy archive restored and runtime link removed."
    fi
'; then
    tail -n 35 logs/runtime.jsonl logs/desktop.log >&2 || true
    exit 1
fi

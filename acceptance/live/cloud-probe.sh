#!/usr/bin/bash
set -euo pipefail
if [[ ${1:-} != --isolated ]]; then
    test_file=cloud-probe
    if [[ ${1:-} == --history ]]; then test_file=history; shift; fi
    if [[ ${1:-} == --native-archive ]]; then test_file=native-archive; shift; fi
    if [[ ${1:-} == --project-draft ]]; then test_file=native-project-draft; shift; fi
    if [[ ${1:-} == --completion ]]; then test_file=cloud-completion; shift; fi
    if [[ ${1:-} == --obligations ]]; then test_file=cloud-obligations; shift; fi
    if [[ ${1:-} == --continuous ]]; then test_file=cloud-continuous; shift; fi
    app=$(realpath "${1:-/usr/lib/chatgpt}")
    profile=$(mktemp -d)
    trap 'rm -rf -- "$profile"' EXIT
    env -i PATH="$PATH" LANG=C.UTF-8 HOME="$profile" PROJECT="$PWD" TEST_FILE="$test_file" \
        unshare --map-current-user --keep-caps --net --pid --fork --mount-proc \
        bash "$0" --isolated "$app" > "$profile/log" 2>&1 || { tail -n 30 "$profile/log" >&2; exit 1; }
    grep '^{"local":' "$profile/log"
    exit
fi
[[ $$ == 1 && $(ip -o link show | wc -l) == 1 ]]
if [[ $2 != /usr/lib/chatgpt ]]; then
    mount --bind "$2" /usr/lib/chatgpt
fi
ip link set lo up
export CODEX_HOME="$HOME/codex" CODEX_ELECTRON_USER_DATA_PATH="$HOME/profile"
export XDG_RUNTIME_DIR="$HOME/run" XDG_DATA_HOME="$HOME/data" XDG_CONFIG_HOME="$HOME/config"
mkdir -m 700 "$XDG_RUNTIME_DIR" "$CODEX_HOME"
printf '{"auth_mode":"apikey","OPENAI_API_KEY":"offline-test-key-not-secret"}\n' > "$CODEX_HOME/auth.json"
if [[ $TEST_FILE == native-archive || $TEST_FILE == native-project-draft || $TEST_FILE == history ]]; then
    cat > "$CODEX_HOME/config.toml" <<'CONFIG'
model_provider = "fixture"
[model_providers.fixture]
name = "Isolated test provider"
base_url = "http://127.0.0.1:19741/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
CONFIG
fi
cd "$HOME"
if [[ $TEST_FILE == history ]]; then
    APP_CDP_PORT=1 node "$PROJECT/acceptance/live/history-seed.mjs"
fi
exec setpriv --inh-caps=-all --ambient-caps=-all xvfb-run -a dbus-run-session -- bash -eu -c '
    setsid /usr/lib/chatgpt/ChatGPT --ozone-platform=x11 --disable-gpu --disable-dev-shm-usage \
        --remote-debugging-port=0 --remote-debugging-address=127.0.0.1 \
        --user-data-dir="$HOME/profile" >app.log 2>&1 &
    export APP_PID=$!
    for i in {1..120}; do
        [[ -s profile/DevToolsActivePort ]] && break
        kill -0 "$APP_PID"
        sleep 0.25
    done
    APP_CDP_PORT=$(head -1 profile/DevToolsActivePort)
    export APP_CDP_PORT
    cd "$PROJECT"
    node "acceptance/live/$TEST_FILE.mjs"
'

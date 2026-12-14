#!/usr/bin/bash
set -euo pipefail
if [[ ${1:-} != --inside ]];then
    test "$(sha256sum /usr/lib/chatgpt/resources/webview.asar | cut -d' ' -f1)" = 5bd861060bc9b6e195b392b5d400358c588e16884948af171eb443cbd5b9f323
    scratch=$(mktemp -d); trap 'rm -rf -- "$scratch"' EXIT
    env -i PATH="$PATH" LANG=C.UTF-8 HOME="$scratch" PROJECT="$PWD" LAB="$(dirname "$(realpath "$0")")" \
        timeout 95 unshare --map-current-user --keep-caps --net --pid --fork --mount-proc \
        bash "$0" --inside
    exit
fi
[[ $$ == 1 && $(ip -o link show | wc -l) == 1 && $HOME == /tmp/tmp.* ]]
ip link set lo up
export CODEX_HOME="$HOME/codex" CODEX_ELECTRON_USER_DATA_PATH="$HOME/profile"
export XDG_RUNTIME_DIR="$HOME/run" XDG_DATA_HOME="$HOME/data" XDG_CONFIG_HOME="$HOME/config"
mkdir -m700 "$XDG_RUNTIME_DIR" "$CODEX_HOME"
printf '{"auth_mode":"apikey","OPENAI_API_KEY":"isolated-noncredential"}\n' > "$CODEX_HOME/auth.json"
cd "$HOME"
exec xvfb-run -a dbus-run-session -- bash -eu -c '
    setsid /usr/lib/chatgpt/ChatGPT --ozone-platform=x11 --disable-gpu --disable-dev-shm-usage \
        --remote-debugging-port=0 --remote-debugging-address=127.0.0.1 \
        --user-data-dir="$HOME/profile" >app.log 2>&1 &
    export APP_PID=$!
    for i in {1..120};do [[ -s profile/DevToolsActivePort ]] && break;kill -0 "$APP_PID";sleep .25;done
    APP_CDP_PORT=$(head -1 profile/DevToolsActivePort);export APP_CDP_PORT
    cd "$PROJECT"; node "$LAB/native.mjs"
'

#!/usr/bin/bash
set -euo pipefail
app=$(realpath "$1")
db=$(realpath "$app/../sysimage/rpm")
[[ -f $db/rpmdb.sqlite && $db == "${app%/*}/sysimage/rpm" ]]
runtime=$(realpath "$2")
live=$(realpath "$(dirname "$0")/..")
probe=()
if [[ $# != 4 ]]; then
    [[ $# == 5 ]] || exit 2
    probe=(--setenv PROJECT_DRAFT 1)
    case "$5" in
        --project-draft) ;;
        --language-manual) probe=(--setenv LANGUAGE_PROBE manual) ;;
        --language-restart) probe=(--setenv LANGUAGE_PROBE restart) ;;
        --language-native) probe=(--setenv LANGUAGE_PROBE native) ;;
        --sticky) probe+=(--setenv BOARD_STICKY 1) ;;
        *) exit 2 ;;
    esac
fi
[[ $EUID != 0 && -x $app/ChatGPT && -f $runtime/dist/official/inject.js ]]
mkdir -m700 "$4"
exec bwrap --unshare-all --die-with-parent --new-session --clearenv \
    --setenv PATH /node:/usr/bin:/bin --setenv LANG C.UTF-8 "${probe[@]}" \
    --ro-bind /usr /usr --ro-bind /etc /etc --ro-bind /sys /sys --dev /dev --proc /proc \
    --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 \
    --tmpfs /run --tmpfs /dev/shm --tmpfs /var --dir /var/tmp --dir /var/cache --tmpfs /tmp \
    --tmpfs /home --dir /home/tester --setenv HOME /home/tester --setenv USER tester \
    --ro-bind "$(realpath "$(command -v node)")" /node/node --ro-bind "$app" /usr/lib/chatgpt \
    --ro-bind "$db" /usr/lib/sysimage/rpm \
    --ro-bind "$runtime/dist" /project/dist --ro-bind "$live" /project/acceptance/live \
    --ro-bind "$3" /case.json --bind "$4" /evidence --chdir /home/tester bash -seu <<'ISOLATED'
    [[ $(ip -o link show | cut -d: -f2 | xargs) == lo ]]
    node /project/acceptance/live/compatibility/owner.mjs
    export CODEX_HOME=$HOME/codex CODEX_ELECTRON_USER_DATA_PATH=$HOME/profile
    export XDG_RUNTIME_DIR=$HOME/run XDG_SESSION_TYPE=x11 CODEX_LINUX_DISABLE_USAGE_REPORTING=1
    export XDG_DATA_HOME=$HOME/data XDG_CONFIG_HOME=$HOME/config
    mkdir -m700 "$CODEX_HOME" "$XDG_RUNTIME_DIR"
    echo "{\"auth_mode\":\"apikey\",\"OPENAI_API_KEY\":\"offline-test-key-not-secret\"}" > "$CODEX_HOME/auth.json"
    cat > "$CODEX_HOME/config.toml" <<CONFIG
model_provider = "fixture"
[model_providers.fixture]
name = "Isolated test provider"
base_url = "http://127.0.0.1:19741/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
CONFIG
    APP_LOCALE=$(node -p 'require("/case.json").locale ?? "en-US"')
    SYSTEM_LOCALE=$APP_LOCALE
    if [[ -n ${LANGUAGE_PROBE:-} ]]; then
        SYSTEM_LOCALE=$(node -p 'require("/case.json").systemLocale')
        export LANG=en_US.UTF-8 LANGUAGE=en_US
    fi
    case "$SYSTEM_LOCALE" in
        en-US) ;;
        zh-CN) export LANG=zh_CN.UTF-8 LANGUAGE=zh_CN ;;
        *) exit 1 ;;
    esac
    [[ $APP_LOCALE == en-US || $APP_LOCALE == zh-CN ]]
    if [[ $APP_LOCALE == zh-CN || -n ${LANGUAGE_PROBE:-} ]]; then
        printf '\n[desktop]\nlocaleOverride = "%s"\n' "$APP_LOCALE" >> "$CODEX_HOME/config.toml"
    fi
    export APP_LOCALE SYSTEM_LOCALE
    exec xvfb-run -a -s "-screen 0 1600x1000x24 -nolisten tcp" dbus-run-session -- bash -seu <<'START'
        phase=startup
        retain_failure() {
            local status=$?
            trap - EXIT
            set +e
            if [[ $phase == startup && $status != 0 ]]; then
                printf '{"phase":"failure","time":%s,"value":{"order":1,"name":"official-startup","message":"Official client did not provide a debugging endpoint","exitCode":%s}}\n' "$(date +%s%3N)" "$status"
            fi
            if [[ $status != 0 && ( $phase == startup || $status != 3 ) ]]; then
                for name in app openbox; do
                    [[ -f $HOME/$name.log ]] && tail -c 131072 "$HOME/$name.log" >"/evidence/$name.failure.log"
                done
            fi
            exit "$status"
        }
        trap retain_failure EXIT
        openbox --sm-disable >openbox.log 2>&1 &
        launch() {
            phase=startup
            cd "$HOME"
            setsid /usr/lib/chatgpt/ChatGPT --lang="$SYSTEM_LOCALE" --ozone-platform=x11 --disable-gpu --disable-dev-shm-usage \
                --remote-debugging-port=0 --remote-debugging-address=127.0.0.1 \
                --user-data-dir="$HOME/profile" >app.log 2>&1 &
            export APP_PID=$!
            for i in {1..120}; do
                [[ -s profile/DevToolsActivePort ]] && break
                kill -0 "$APP_PID"
                sleep 0.25
            done
            APP_CDP_PORT=$(head -1 profile/DevToolsActivePort)
            [[ $APP_CDP_PORT =~ ^[1-9][0-9]{0,4}$ && $APP_CDP_PORT -le 65535 ]]
            export APP_CDP_PORT
            cd /project
            phase=window
            if [[ ${PROJECT_DRAFT:-} == 1 ]]; then
                node acceptance/live/board-project-draft.mjs
            else
                node acceptance/live/compatibility/window.mjs
            fi
        }
        if [[ ${LANGUAGE_PROBE:-} == restart ]]; then
            [[ $HOME == /home/tester && $XDG_DATA_HOME == "$HOME/data" && ! -e $XDG_DATA_HOME/keyrings ]]
            head -c 32 /dev/urandom | base64 | gnome-keyring-daemon --unlock --components=secrets >/dev/null
            export LANGUAGE_BOOT
            for LANGUAGE_BOOT in 1 2 3; do
                launch
                if [[ $LANGUAGE_BOOT != 3 ]]; then
                    win=$(xdotool search --onlyvisible --all --pid "$APP_PID" --name 'ChatGPT|Codex')
                    [[ $win =~ ^[1-9][0-9]*$ ]]
                    xdotool windowactivate --sync "$win"
                    [[ $(xdotool getactivewindow) == "$win" ]]
                    xdotool key --clearmodifiers ctrl+q
                    wait "$APP_PID"
                    rm -f "$HOME/profile/DevToolsActivePort"
                fi
            done
        else
            launch
        fi
START
ISOLATED

#!/usr/bin/bash
set -euo pipefail
scenario=${1:?Use ordinary, enter, attachments, worktree or windows}
case "$scenario" in ordinary|enter|attachments|worktree|windows) ;; *) exit 2 ;; esac
if [[ ${2-} != --inside ]]; then
    if [[ $EUID == 0 ]]; then
        [[ -f /run/.containerenv && $(ls /sys/class/net) == lo && ! -e /home/tester/runtime ]]
        exec runuser -u tester -- env -i HOME=/home/tester USER=tester PATH=/usr/bin:/bin \
            /usr/bin/bash /suite/run-native-composer.sh "$scenario" --inside
    fi
    suite=$(realpath "$(dirname "$0")")
    candidate=$(realpath "${2:-$suite/../../..}")
    app=$(realpath "${CODEX_ENHANCER_SOURCE:-/usr/lib/chatgpt}")
    release=()
    if [[ -f $candidate/release.json ]]; then release=(--ro-bind "$candidate/release.json" /candidate-release.json); fi
    exec timeout 160s bwrap --unshare-all --die-with-parent --new-session --clearenv \
        --ro-bind /usr /usr --ro-bind /etc /etc --symlink usr/bin /bin --symlink usr/lib64 /lib64 \
        --symlink usr/lib /lib --proc /proc --dev /dev --tmpfs /tmp --tmpfs /run --tmpfs /home \
        --dir /home/tester --dir /var/tmp --dir /var/cache --setenv PATH /node:/usr/bin:/bin \
        --ro-bind "$(realpath "$(command -v node)")" /node/node --setenv LANG C.UTF-8 \
        --ro-bind "$app" /codex-original --ro-bind "$candidate/dist" /runtime "${release[@]}" \
        --ro-bind "$suite" /suite --setenv HOME /home/tester --setenv USER tester \
        --chdir /home/tester /usr/bin/bash /suite/run-native-composer.sh "$scenario" --inside
fi
[[ $EUID != 0 && $HOME == /home/tester && ! -e $HOME/runtime && ! -e $HOME/.config/Codex ]]
[[ $(ip -o link show | cut -d: -f2 | xargs) == lo ]]
export XDG_RUNTIME_DIR="$HOME/run" XDG_SESSION_TYPE=x11 CODEX_ENHANCER_SOURCE=/codex-original
export CODEX_ENHANCER_LOG_STDOUT=1 CODEX_LINUX_DISABLE_USAGE_REPORTING=1 APP_CDP_PORT=19848
export COMPOSER_LIVE_SCENARIO="$scenario"
install -d -m 700 "$XDG_RUNTIME_DIR" "$HOME/runtime"
cd "$HOME/runtime"
cp -a /runtime dist
if [[ -f /candidate-release.json ]]; then install -m 644 /candidate-release.json release.json; fi
install -m 644 /suite/native-composer-*.mjs /suite/native-composer-callback-fixture.cjs .
export APP_BUILD=$(jq -r .version "$CODEX_ENHANCER_SOURCE/resources/linux-package-metadata.json")
node dist/bin/codex-enhancer.js install --copy
mkdir -p state/codex-home state/session-board
printf '{"port":18767,"taskState":"host"}\n' > state/session-board/config.json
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
Xvfb :78 -nolisten tcp -screen 0 1600x1000x24 > "$HOME/xvfb.log" 2>&1 &
trap 'kill "$!" 2>/dev/null || :' EXIT
export DISPLAY=:78
for _ in {1..50}; do [[ -S /tmp/.X11-unix/X78 ]] && break; sleep .1; done
if ! dbus-run-session -- bash -c '
    set -e
    openbox --sm-disable > "$HOME/openbox.log" 2>&1 &
    node dist/bin/codex-enhancer.js launch --ozone-platform=x11 \
        --remote-debugging-port="$APP_CDP_PORT" --remote-debugging-address=127.0.0.1
    node native-composer-fidelity.mjs
'; then
    tail -n 25 logs/runtime.jsonl logs/desktop.log >&2 || true
    exit 1
fi

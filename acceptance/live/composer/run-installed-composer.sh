#!/usr/bin/bash
set -euo pipefail
if [[ $EUID == 0 || $HOME != /home/tester || -e $HOME/.config/Codex || -e $HOME/.local/share/codex-enhancer || -e $HOME/.codex || -e $HOME/.codex-enhancer || -e $HOME/runtime || $(ip -o link show | cut -d: -f2 | xargs) != lo ]]; then
    echo 'Use a fresh offline Fedora guest as tester with a verified official RPM.' >&2
    exit 2
fi
[[ $(getent passwd "$EUID" | cut -d: -f6) == "$HOME" ]]
candidate=$(realpath "${1:?extracted Linux candidate}")
export COMPOSER_LIVE_SCENARIO=${2:?scenario} APP_BUILD=${3:?expected RPM build}
case $COMPOSER_LIVE_SCENARIO in
    ordinary|enter|attachments|worktree|windows|stop|lifecycle|reconnect) ;;
    *) exit 2 ;;
esac
[[ $(rpm -q chatgpt) == "chatgpt-$APP_BUILD-1.x86_64" ]]
export DISPLAY=:78 XDG_SESSION_TYPE=x11 CODEX_LINUX_DISABLE_USAGE_REPORTING=1
export CODEX_HOME="$HOME/.codex"
unset WAYLAND_DISPLAY XAUTHORITY XDG_CONFIG_HOME XDG_DATA_HOME XDG_STATE_HOME XDG_CACHE_HOME
root="$HOME/.local/share/codex-enhancer/official"
state="$root/state/window-v2"
cli="$candidate/dist/bin/codex-enhancer.js"
mkdir -p "$CODEX_HOME" "$state/session-board" "$HOME/runtime/logs"
suite=$(realpath "$(dirname "$0")")
cp "$suite"/native-composer-{*.mjs,callback-fixture.cjs} "$HOME/runtime/"
if [[ $COMPOSER_LIVE_SCENARIO == stop || $COMPOSER_LIVE_SCENARIO == lifecycle ]]; then
    cp "$suite"/../sidebar/*.mjs "$HOME/runtime/"
    mkdir -p "$HOME/runtime/state"
    ln -s "$CODEX_HOME" "$HOME/runtime/state/codex-home"
    ln -s "$state/session-board" "$HOME/runtime/state/session-board"
    mkdir -p "$CODEX_HOME/rules"
    printf '%s\n' 'prefix_rule(pattern=["echo"], decision="prompt", justification="Isolated lifecycle test")' > "$CODEX_HOME/rules/default.rules"
fi
cd "$HOME/runtime"
ln -s "$candidate/dist" dist
printf '{"port":18767,"taskState":"host"}\n' > "$state/session-board/config.json"
printf '{"auth_mode":"apikey","OPENAI_API_KEY":"offline-test-key-not-secret"}\n' > "$CODEX_HOME/auth.json"
cat > "$CODEX_HOME/config.toml" <<'CONFIG'
model_provider = "fixture"
[model_providers.fixture]
name = "Isolated test provider"
base_url = "http://127.0.0.1:19741/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
CONFIG
Xvfb :78 -nolisten tcp -screen 0 1600x1000x24 > logs/xvfb.log 2>&1 &
xvfb=$!
trap 'kill "$xvfb" 2>/dev/null || :' EXIT
for _ in {1..70}; do [[ -S /tmp/.X11-unix/X78 ]] && break; sleep .15; done
openbox --sm-disable > logs/openbox.log 2>&1 &
node "$cli" official install-launcher
node "$cli" official trust-local

desktop_entry() {
    local directory=$HOME/.local/share/applications
    if [[ $1 == chatgpt ]]; then directory=/usr/share/applications; fi
    python3 - "$directory/$1.desktop" <<'PY'
import shlex, sys, subprocess
with open(sys.argv[1]) as entry:
    args = shlex.split(next(row[5:] for row in entry if row.startswith('Exec=')))
if args[-1] == '%U':
    args.pop()
print('desktop-exec', args, flush=True)
if sys.argv[1] == '/usr/share/applications/chatgpt.desktop':
    assert args == ['chatgpt']
    with open("logs/stock.log","w") as log:
        subprocess.Popen(args, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
else:
    subprocess.run(args, check=True)
PY
}

desktop_entry chatgpt
for _ in {1..80}; do
    if xdotool search --onlyvisible --name 'ChatGPT|Codex' getwindowname '%@'; then break; fi
    sleep .2
done
xdotool search --onlyvisible --name 'ChatGPT|Codex' getwindowname '%@'
main=$(pgrep -u "$EUID" -x -o ChatGPT)
[[ $(readlink "/proc/$main/exe") == /usr/lib/chatgpt/ChatGPT ]]
[[ ! -f $HOME/.config/Codex/DevToolsActivePort && ! -e $state/official/board.json ]]
if grep -aqE 'debugging|enhancer' "/proc/$main/cmdline"; then exit 1; fi
printf 'STOCK-PASS %s\n' "$APP_BUILD"
kill -TERM "$main"
for _ in {1..100}; do [[ -L $HOME/.config/Codex/SingletonLock ]] || break; sleep .1; done
sleep 1
node native-composer-start.mjs &
onboarding=$!
desktop_entry codex-enhancer
wait "$onboarding"
test -s "$state/official/board.json"
APP_CDP_PORT=$(head -1 "$HOME/.config/Codex/DevToolsActivePort")
APP_PID=$(jq -er .pid "$state/official/launch.json")
export APP_CDP_PORT APP_PID
ln -s "$root/logs/official.log" logs/desktop.log
if [[ $COMPOSER_LIVE_SCENARIO == stop || $COMPOSER_LIVE_SCENARIO == lifecycle ]]; then
    LIFECYCLE_LIVE=$COMPOSER_LIVE_SCENARIO node native-sidebar.mjs
elif [[ $COMPOSER_LIVE_SCENARIO == reconnect ]]; then
    node native-composer-reconnect.mjs "$cli"
else
    node native-composer-fidelity.mjs
fi
node "$cli" official status | tee logs/status.json
jq -e '.app.running and .board.running and .board.injected' logs/status.json
node "$cli" official stop | tee logs/stopped.json
jq -e '(.stopped.app == false) and .stopped.board' logs/stopped.json
node "$cli" official status | jq -e '.app.running and (.board.running == false)'

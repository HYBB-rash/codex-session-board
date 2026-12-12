#!/usr/bin/bash
set -euo pipefail
if [[ ! -f /run/.containerenv || $EUID != 0 || $(ls /sys/class/net) != lo ]]; then
    printf '%s\n' 'Use an empty Fedora acceptance container with --network=none.' >&2
    exit 2
fi
scenario=${1:?Use clean, callbacks, late, replace, settings, worktree, ordinary, return, run, run-worktree or run-recovery}
case "$scenario" in clean|callbacks|late|replace|settings|worktree|ordinary|return|run|run-worktree|run-recovery) ;; *) exit 2 ;; esac
if [[ $scenario == worktree || $scenario == run || $scenario == run-worktree ]]; then command -v git >/dev/null; fi
profile=/home/tester
runtime="$profile/runtime"
install -d "$runtime"
install -d -m 700 "$profile/run"
cp -a /runtime "$runtime/dist"
install -m 644 /suite/native-composer*.mjs /suite/native-composer*.cjs "$runtime"
chown -R tester:tester "$profile"
runuser -u tester -- env -i HOME="$profile" USER=tester PATH=/usr/bin:/bin \
    XDG_RUNTIME_DIR="$profile/run" XDG_SESSION_TYPE=x11 CODEX_ENHANCER_SOURCE=/codex-original \
    CODEX_ENHANCER_LOG_STDOUT=1 CODEX_LINUX_DISABLE_USAGE_REPORTING=1 APP_CDP_PORT=19848 \
    COMPOSER_LIVE_SCENARIO="$scenario" /usr/bin/bash -s <<'USER_SCRIPT'
set -euo pipefail
cd "$HOME/runtime"
export APP_BUILD=$(jq -r .version "$CODEX_ENHANCER_SOURCE/resources/linux-package-metadata.json")
node dist/bin/codex-enhancer.js install --copy
case "$COMPOSER_LIVE_SCENARIO" in
    callbacks) node native-composer-callback-fixture.cjs ;;
    late)
        if [[ $APP_BUILD != 26.1209.* ]]; then
            link=state/test-app/.codex-enhancer-link.json
            jq --arg runtime "$PWD/native-composer-storage-fixture.cjs" '.runtime=$runtime' "$link" > "$link.next"
            mv "$link.next" "$link"
        fi
        ;;
esac
mkdir -p state/codex-home state/session-board
printf '{"port":18767}\n' > state/session-board/config.json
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
    node dist/bin/codex-enhancer.js launch --ozone-platform=x11 \
        --remote-debugging-port="$APP_CDP_PORT" --remote-debugging-address=127.0.0.1
    node native-composer-fidelity.mjs
'; then
    tail -n 25 logs/runtime.jsonl logs/desktop.log >&2 || true
    exit 1
fi
USER_SCRIPT

#!/usr/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
app=$(realpath "${1:-/usr/lib/chatgpt}")
build=${2:-$(rpm -q --qf '%{VERSION}' chatgpt)}
node - "$app" "$build" <<'JS'
const { requireCompatibleBuild } = require('./dist/installer/official-rpm.js');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const [, , root, version] = process.argv;
const build = requireCompatibleBuild(version);
for (const [path, digest] of Object.entries({
    ChatGPT: build.binarySha256, 'codex-launcher': build.launcherSha256,
    'resources/app.asar': build.archiveSha256, 'resources/webview.asar': build.rendererSha256,
    'resources/codex': build.backendSha256,
})) {
    const hash = createHash('sha256').update(readFileSync(`${root}/${path}`)).digest('hex');
    require('node:assert/strict').equal(hash, digest, path);
}
JS
exec bwrap --unshare-all --die-with-parent --new-session --clearenv \
    --setenv PATH /node:/usr/bin:/bin --setenv LANG en_US.UTF-8 --setenv APP_BUILD "$build" \
    --ro-bind /usr /usr --ro-bind /etc /etc --ro-bind /sys /sys --dev /dev --proc /proc \
    --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 \
    --tmpfs /run --tmpfs /dev/shm --tmpfs /var --dir /var/tmp --dir /var/cache \
    --tmpfs /tmp --dir /home/tester --setenv HOME /home/tester --setenv USER tester \
    --ro-bind "$(readlink -f "$(command -v node)")" /node/node --ro-bind "$app" /usr/lib/chatgpt \
    --ro-bind "$PWD/acceptance/live" /suite --chdir /home/tester bash -euc '
    [[ $(ip -o link show | cut -d: -f2 | xargs) == lo ]]
    [[ $(readlink -f "$(command -v chatgpt)") == /usr/lib/chatgpt/codex-launcher ]]
    export CODEX_HOME=$HOME/codex CODEX_CLI_PATH=/usr/lib/chatgpt/resources/codex
    export XDG_RUNTIME_DIR=$HOME/run XDG_SESSION_TYPE=x11 CODEX_LINUX_DISABLE_USAGE_REPORTING=1
    export APP_CDP_PORT=19848 MODE_SELECTION_LIVE=stock
    mkdir -m700 "$CODEX_HOME" "$XDG_RUNTIME_DIR" logs
    cp /suite/sidebar/*.mjs /suite/composer/native-composer-cdp.mjs .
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
    exec xvfb-run -s "-screen 0 1600x1000x24 -nolisten tcp" dbus-run-session -- bash -euc "
        openbox --sm-disable >logs/openbox.log 2>&1 &
        chatgpt --ozone-platform=x11 --remote-debugging-address=127.0.0.1 \\
            --remote-debugging-port=$APP_CDP_PORT >logs/desktop.log 2>&1 &
        node native-sidebar.mjs || { tail -n 20 logs/desktop.log >&2; exit 1; }
    "
'

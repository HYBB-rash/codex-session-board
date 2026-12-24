#!/usr/bin/env bash
set -euo pipefail
umask 077
case ${2:-mixed} in mixed|disconnect|pair|writers) scenario=${2:-mixed};; *) exit 2;; esac
case ${1:-} in input|approval) kind=$1;; *) echo "Supply input or approval" >&2; exit 2;; esac
lab=$(cd "$(dirname "$0")" && pwd)
root=$(realpath "${BUILD_ROOT:?path to isolated build:core}")
base=$lab/../codex-events-20261214
pkg=${CLI_PACKAGE:-$(dirname "$(dirname "$(readlink -f "$(command -v codex)")")")}
home=$(getent passwd "$(id -u)" | cut -d: -f6)
[[ $(id -u) != 0 && $home == /home/* && ( $pkg == desktop || -f $pkg/codex-package.json ) ]]
(cd "$base" && sha256sum --check --quiet ../codex-events-20261215/base.sha256)
temp=$(mktemp -d /tmp/codex-events.XXXXXXXX)
trap 'rm -rf -- "$temp"' EXIT
cp -a "$root/dist" "$root/package.json" "$temp/"
cp "$base"/{client,service}.mjs "$lab"/{lab,"$scenario"}.mjs "$temp/"
if [[ $scenario == pair ]]; then
    sed -i '/const service = createBoardService(desktop, {/a\        controlObservation: options.controlObservation,' "$temp/service.mjs"
fi
cp -L "$(command -v node)" "$temp/node"
mkdir "$temp/standalone"
if [[ $pkg == desktop ]]; then
    test -x /usr/lib/chatgpt/resources/codex
    mkdir "$temp/standalone/bin"
    ln -s /usr/lib/chatgpt/resources/codex "$temp/standalone/bin/codex"
else
    cp -a "$pkg"/{bin,codex-package.json,codex-resources,codex-path} "$temp/standalone/"
fi
sed -e 's/const steps = \[...scripts\]/const steps = body.tools?.length \&\& [...scripts]/' \
    -e 's/\[prompt\]) => input.includes(prompt)/[prompt, queue]) => queue.length \&\& input.includes(prompt)/' \
    -e 's/const step = steps?.shift()/const step = steps \&\& steps.shift()/' \
    "$root/acceptance/live/composer/native-composer-cdp.mjs" >"$temp/native-composer-cdp.mjs"
cd "$temp"
timeout 120 env -i HOME="$home" PATH="$temp:/usr/bin:/bin" LANG=C.UTF-8 KIND="$kind" SCENARIO="$scenario" \
    EXTRA_UNLOAD_SAMPLE="${EXTRA_UNLOAD_SAMPLE:-0}" WITHHOLD_HANDOFF="${WITHHOLD_HANDOFF:-0}" \
    unshare -cmnfp --mount-proc --keep-caps /bin/bash -seu <<'ISOLATED'
ip link set lo up
mount -t tmpfs -o mode=0700 tmpfs "$HOME"
lab=$PWD
mkdir "$HOME/lab"
mount --bind "$lab" "$HOME/lab"
mount -t tmpfs -o mode=1777 tmpfs /tmp
mkdir "$lab"
mount --bind "$HOME/lab" "$lab"
export APP_CDP_PORT=19099 CODEX_HOME="$HOME/.codex" XDG_RUNTIME_DIR="$HOME/run" TMPDIR="$HOME/tmp"
mkdir -m700 "$CODEX_HOME" "$HOME/.ssh" "$HOME/run" "$HOME/tmp" "$HOME/work"
cd "$HOME/.ssh"
ssh-keygen -q -t ed25519 -f host -N ''
ssh-keygen -q -t ed25519 -f client -N ''
cp client.pub authorized_keys
printf '[127.0.0.1]:2222 %s\n' "$(cat host.pub)" >known_hosts
cat >sshd.conf <<CONFIG
Port 2222
ListenAddress 127.0.0.1
HostKey $PWD/host
PidFile $PWD/sshd.pid
AuthenticationMethods publickey
DisableForwarding yes
AllowUsers $(id -un)
CONFIG
cat >"$lab/ssh.conf" <<CONFIG
Host route-test
  HostName 127.0.0.1
  Port 2222
  IdentityAgent none
  IdentitiesOnly yes
  IdentityFile $PWD/client
  StrictHostKeyChecking yes
  BatchMode yes
CONFIG
cat >"$CODEX_HOME/config.toml" <<'CONFIG'
model = "gpt-5.4"
model_provider = "fixture"
thread_unload_delay_secs = 2
[model_providers.fixture]
name = "Isolated"
base_url = "http://127.0.0.1:19741/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
CONFIG
printf '{"auth_mode":"apikey","OPENAI_API_KEY":"fixture-not-a-key"}\n' >"$CODEX_HOME/auth.json"
priv=(setpriv --inh-caps=-all --ambient-caps=-all)
"${priv[@]}" /usr/sbin/sshd -D -e -f "$PWD/sshd.conf" 2>sshd.log &
for _ in {1..100}; do [[ -s sshd.pid ]] && break; sleep 0.02; done
[[ -s sshd.pid ]] || { cat sshd.log >&2; exit 1; }
cd "$lab"
"${priv[@]}" ./node "$SCENARIO.mjs"
ISOLATED

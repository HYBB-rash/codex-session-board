#!/usr/bin/env bash
set -euo pipefail
lab=$(cd "$(dirname "$0")" && pwd)
root=$(realpath "${BUILD_ROOT:?Set BUILD_ROOT to the isolated build}")
base=$lab/../codex-events-20261214
case ${1:-} in echo-tail|race-tail|race|race-ledger|race-head|primed|watch|passive|echo|decode|wire|board|coverage|desktop|compare|compare-ssh|daemon) mode=$1;; *) exit 2;; esac
home=$(getent passwd "$(id -u)" | cut -d: -f6)
[[ $(id -u) != 0 && $home == /home/* && -x /usr/lib/chatgpt/resources/codex ]]
temp=$(mktemp -d /tmp/codex-events.XXXXXXXX)
trap 'rm -rf -- "$temp"' EXIT
cp -a "$root/dist" "$root/package.json" "$temp/"
(cd "$base" && sha256sum --check --quiet "$lab/base.sha256")
cp "$base"/{board,client,compare,coverage,daemon,desktop,existing-daemon,service,wire}.mjs "$temp/"
patch --batch --fuzz=0 --silent -d "$temp" -p1 < "$lab/fixtures.patch"
if [[ $mode == primed ]]; then mv "$temp/board.mjs" "$temp/primed.mjs"; fi
if [[ $mode == passive ]]; then
    patch --batch --fuzz=0 --silent -d "$temp" -p1 < "$lab/passive.patch"
    mode=desktop
fi
cp "$lab"/*.mjs "$root/acceptance/live/composer/native-composer-cdp.mjs" "$temp/"
if [[ $mode == race-* || $mode == echo-tail ]]; then cp "$temp/${mode%%-*}.mjs" "$temp/$mode.mjs"; fi
cp -L "$(command -v node)" "$temp/node"
if [[ $mode == compare* ]]; then
    cp -a "$LAB_PREVIOUS/dist" "$temp/old"
    sed 's|\./dist/|./old/|g' "$temp/service.mjs" > "$temp/poll.mjs"
fi
if [[ $mode == decode ]]; then
    (cd "$LAB_WEIGHTS" && sha256sum --check --quiet "$lab/model.sha256")
    cp "$lab/infer.py" "$LAB_WEIGHTS"/{model.safetensors,tokenizer.json} "$temp/"
fi
if [[ $mode == desktop || $mode == daemon ]]; then
    cp -L "$(command -v codex)" "$temp/codex"
    pkg=$(dirname "$(dirname "$(readlink -f "$(command -v codex)")")")
    test -f "$pkg/codex-package.json"
    mkdir "$temp/standalone"
    cp -a "$pkg"/{bin,codex-package.json,codex-resources,codex-path} "$temp/standalone/"
fi
if [[ $mode == daemon ]]; then
    mkdir "$temp/node_modules" "$temp/receipts"
    cp -aL "$root/node_modules/undici" "$temp/node_modules/"
    cp "$lab/receipts/inventory.json" "$temp/receipts/"
fi
if [[ $mode == desktop ]]; then
    LAB_RPM=$(realpath "${LAB_RPM:?Set LAB_RPM to the signed package}")
    [[ ${LAB_RPM##*/} == chatgpt-26.1209.21633-1.x86_64.rpm ]]
    (cd "$(dirname "$LAB_RPM")" && sha256sum --check --quiet "$lab/rpm.sha256")
    deps=("$(dirname "$LAB_RPM")"/deps/*.rpm)
    [[ ${#deps[@]} == 4 ]]
    rpmkeys --checksig "$LAB_RPM" "${deps[@]}" >&2
    node "$root/dist/bin/codex-enhancer.js" package 1.1.21 "$temp" linux-x86_64 >&2
    tar -xzf "$temp/session-board-1.1.21-linux-x86_64.tar.gz" -C "$temp" --strip-components=1
fi
cd "$temp"
cat > config.toml <<'CONFIG'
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
if [[ $mode == desktop ]]; then
    mkdir support
    cp -L /usr/bin/ss /lib64/{libbpf.so.1,libmnl.so.0,libelf.so.1} support/
    timeout 230 podman run --rm --pull=never --network=none --user 0:0 --security-opt label=disable --security-opt seccomp=unconfined \
      -v "$temp:/lab:ro" -v "$LAB_RPM:/chatgpt.rpm:ro" -v "$(dirname "$LAB_RPM")/deps:/deps:ro" \
      -v /etc/pki/rpm-gpg/RPM-GPG-KEY-chatgpt-3BFA0E4AE8B8CC16A2D9BA684A3B4A566C4660E4.asc:/key.asc:ro \
      --entrypoint /bin/bash -i "${LAB_IMAGE:-localhost/enhancer-smoke-fedora45:41126}" -seu <<'GUEST'
test -f /run/.containerenv && [[ $(ls /sys/class/net) == lo ]] || exit 1
cp /lab/support/ss /usr/bin/
cp /lab/support/*.so.* /usr/lib64/
ss -Hnltp >/dev/null
rpmkeys --import /key.asc
rpmkeys --checksig --verbose /chatgpt.rpm >&2
rpm -U /deps/*.rpm /chatgpt.rpm >&2
rpm -V --noscripts chatgpt >&2
rpm -q chatgpt >&2
cp -r /lab /tmp/codex-events.window
chown -R tester:tester /tmp/codex-events.window
cd /tmp/codex-events.window
exec runuser -u tester -- env HOME=/home/tester PATH="$PWD:/usr/bin:/bin" LANG=C.UTF-8 bash -seu <<'TESTER'
export XDG_RUNTIME_DIR=$HOME/run CODEX_HOME=$HOME/.codex
mkdir -m700 "$CODEX_HOME" "$HOME/run" "$HOME/work"
cp config.toml "$CODEX_HOME/"
printf '{"auth_mode":"apikey","OPENAI_API_KEY":"fixture-not-a-key"}\n' > "$CODEX_HOME/auth.json"
export XDG_SESSION_TYPE=x11 CODEX_LINUX_DISABLE_USAGE_REPORTING=1
dbus-run-session -- xvfb-run -a -s '-screen 0 1600x1000x24 -nolisten tcp' bash -eu -c '
    umask 077
    mkdir -p "$HOME/.local/share/codex-enhancer/official/state/window-v2/session-board"
    printf "{\"port\":18767,\"taskState\":\"host\"}\n" > "$HOME/.local/share/codex-enhancer/official/state/window-v2/session-board/config.json"
    node dist/bin/codex-enhancer.js official install-launcher >install.log
    node dist/bin/codex-enhancer.js official trust-local >trust.log
    node dist/bin/codex-enhancer.js official start > launch.log 2>&1 &
    launcher=$!
    logs() { tail -20 launch.log "$HOME/.local/share/codex-enhancer/official/logs/official-board.log" >&2; }
    for n in {1..150}; do [[ -s $HOME/.config/Codex/DevToolsActivePort ]] && break; sleep 0.2; done
    export APP_CDP_PORT=$(head -1 "$HOME/.config/Codex/DevToolsActivePort")
    [[ $APP_CDP_PORT =~ ^[0-9]+$ ]] || { logs; exit 1; }
    node desktop.mjs || { logs; exit 1; }
    wait "$launcher" || { logs; exit 1; }
'
TESTER
GUEST
    exit
fi
timeout 240 env -i HOME="$home" PATH="$temp:/usr/bin:/bin" LANG=C.UTF-8 MODE="$mode" \
    unshare -cmnfp --mount-proc --keep-caps /bin/bash -seu <<'ISOLATED'
ip link set lo up
mount -t tmpfs -o mode=0700 tmpfs "$HOME"
if [[ $MODE == daemon ]]; then
    lab=$PWD
    mkdir "$HOME/lab"
    mount --bind "$lab" "$HOME/lab"
    mount -t tmpfs -o mode=1777 tmpfs /tmp
    mkdir "$lab"
    mount --bind "$HOME/lab" "$lab"
    cd "$lab"
fi
export APP_CDP_PORT=19099 CODEX_HOME="$HOME/.codex" XDG_RUNTIME_DIR="$HOME/run" TMPDIR="$HOME/tmp"
mkdir -m700 "$CODEX_HOME" "$HOME/.ssh" "$HOME/run" "$HOME/tmp" "$HOME/work"
ssh-keygen -q -t ed25519 -f host -N ''
ssh-keygen -q -t ed25519 -f client -N ''
cp client.pub "$HOME/.ssh/authorized_keys"
printf '[127.0.0.1]:2222 %s\n' "$(cat host.pub)" > "$HOME/.ssh/known_hosts"
cat > sshd.conf <<CONFIG
Port 2222
ListenAddress 127.0.0.1
HostKey $PWD/host
PidFile $PWD/sshd.pid
AuthenticationMethods publickey
DisableForwarding yes
AllowUsers $(id -un)
CONFIG
cat > ssh.conf <<CONFIG
Host route-test
  HostName 127.0.0.1
  Port 2222
  IdentityAgent none
  IdentitiesOnly yes
  IdentityFile $PWD/client
  StrictHostKeyChecking yes
  BatchMode yes
CONFIG
cp config.toml "$CODEX_HOME/"
printf '{"auth_mode":"apikey","OPENAI_API_KEY":"fixture-not-a-key"}\n' > "$CODEX_HOME/auth.json"
priv=(setpriv --inh-caps=-all --ambient-caps=-all)
"${priv[@]}" /usr/sbin/sshd -D -e -f "$PWD/sshd.conf" 2>sshd.log &
for _ in {1..100}; do [[ -s sshd.pid ]] && break; sleep 0.02; done
[[ -s sshd.pid ]] || { cat sshd.log >&2; exit 1; }
"${priv[@]}" ./node "${MODE%-ssh}.mjs"
ISOLATED

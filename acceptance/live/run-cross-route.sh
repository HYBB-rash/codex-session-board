#!/usr/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
home=$(getent passwd "$(id -u)" | cut -d: -f6)
[[ $(id -u) != 0 && $home == /home/* && -x /usr/lib/chatgpt/resources/codex ]]
work=$(mktemp -d /tmp/enhancer-route.XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
mkdir -p "$work/acceptance/live"
cp -a dist "$work/"
cp acceptance/live/cross-route.mjs "$work/acceptance/live/"
cp -L "$(command -v node)" "$work/node"
cd "$work"
timeout 60 env -i HOME="$home" PATH=/usr/bin:/bin LANG=C.UTF-8 \
    unshare -cmnfp --mount-proc --keep-caps /bin/bash -seu <<'ISOLATED'
ip link set lo up
mount -t tmpfs -o mode=0700 tmpfs "$HOME"
export CODEX_HOME="$HOME/.codex"
mkdir -m700 "$CODEX_HOME" "$HOME/.ssh"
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
cat > clone.sh <<'CLONE'
set -eu
cd "$HOME/.codex"
mount -t tmpfs -o mode=0700 tmpfs "$HOME/.codex"
cp -a sessions enhancer-tasks-v2-* "$HOME/.codex/"
cd "$HOME"
exec setpriv --inh-caps=-all --ambient-caps=-all /usr/lib/chatgpt/resources/codex app-server --listen stdio://
CLONE
priv=(setpriv --inh-caps=-all --ambient-caps=-all)
"${priv[@]}" "$(command -v sshd)" -D -e -f "$PWD/sshd.conf" 2>sshd.log &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
for _ in {1..100}; do [[ -f sshd.pid ]] && break; sleep 0.02; done
[[ -s sshd.pid ]] || { cat sshd.log >&2; exit 1; }
"${priv[@]}" ./node acceptance/live/cross-route.mjs
ISOLATED

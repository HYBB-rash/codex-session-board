#!/usr/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
home=$(getent passwd "$(id -u)" | cut -d: -f6)
[[ $(id -u) != 0 && $home == /home/* && -x /usr/lib/chatgpt/resources/codex ]]
work=$(mktemp -d /tmp/enhancer-local.XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
mkdir -p "$work/acceptance/live"
cp -a dist "$work/"
cp acceptance/live/local-host-commits.mjs "$work/acceptance/live/"
cp -L "$(command -v node)" "$work/node"
cd "$work"
timeout 75 env -i HOME="$home" PATH=/usr/bin:/bin LANG=C.UTF-8 \
    unshare -cmnfp --mount-proc --keep-caps /bin/bash -seu -- "$@" <<'ISOLATED'
ip link set lo up
mount -t tmpfs -o mode=0700 tmpfs "$HOME"
CODEX_HOME=$(mktemp -d "$HOME/enhancer-local.XXXXXXXX")
export CODEX_HOME
setpriv --inh-caps=-all --ambient-caps=-all ./node acceptance/live/local-host-commits.mjs "$@"
ISOLATED

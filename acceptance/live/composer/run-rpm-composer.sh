#!/usr/bin/bash
set -euo pipefail
candidate=$(realpath "${1:?extracted Linux candidate}")
scenario=${2:?ordinary, enter, worktree, attachments, windows, stop, lifecycle or reconnect}
case "$scenario" in ordinary|enter|worktree|attachments|windows|stop|lifecycle|reconnect) ;; *) exit 2 ;; esac
suite=$(realpath "$(dirname "$0")")
build=$(rpm -q --qf '%{VERSION}' chatgpt)
[[ $EUID != 0 && $(uname -m) == x86_64 && -f $candidate/release.json && -d $candidate/dist ]]
fixtures=$(mktemp -d "${TMPDIR:-/tmp}/enhancer-composer.XXXXXXXX")
trap 'rm -rf -- "$fixtures"' EXIT
cp -a --reflink=auto --no-preserve=ownership /usr/lib/chatgpt "$fixtures/chatgpt"
printf 'root:x:0:0:root:/root:/bin/bash\ntester:x:1000:1000:Test:/home/tester:/bin/bash\n' > "$fixtures/passwd"
chmod 644 "$fixtures/passwd"
mounts=(--dir /usr --dir /usr/lib)
for item in /usr/* /usr/lib/*; do
    case $item in /usr/lib|/usr/lib/chatgpt) continue ;; esac
    if [[ -L $item ]]; then
        mounts+=(--symlink "$(readlink "$item")" "$item")
    else
        mounts+=(--ro-bind "$item" "$item")
    fi
done
timeout 180s podman unshare bwrap --unshare-net --unshare-pid --unshare-uts --unshare-ipc \
    --die-with-parent --new-session --clearenv "${mounts[@]}" --ro-bind /etc /etc --ro-bind "$fixtures/passwd" /etc/passwd \
    --ro-bind "$fixtures/chatgpt" /usr/lib/chatgpt --symlink usr/bin /bin \
    --symlink usr/lib64 /lib64 --symlink usr/lib /lib --proc /proc --dev /dev \
    --perms 1777 --tmpfs /tmp --tmpfs /run --tmpfs /home --dir /home/tester \
    --dir /var/tmp --dir /var/cache --setenv PATH /tmp/test-node:/usr/bin:/bin \
    --ro-bind "$(realpath "$(command -v node)")" /tmp/test-node/node --setenv LANG C.UTF-8 \
    --dir /tmp/candidate --ro-bind "$candidate/dist" /tmp/candidate/dist \
    --ro-bind "$candidate/release.json" /tmp/candidate/release.json --ro-bind "$suite/.." /tmp/live \
    --setenv HOME /home/tester --setenv USER tester --setenv XDG_RUNTIME_DIR /home/tester/run \
    --remount-ro / --chdir /home/tester /usr/bin/bash -ec '
        install -d -m 700 -o 1000 -g 1000 /home/tester /home/tester/run
        exec setpriv --reuid 1000 --regid 1000 --clear-groups -- dbus-run-session -- \
            bash /tmp/live/composer/run-installed-composer.sh /tmp/candidate "$1" "$2"
    ' -- "$scenario" "$build"

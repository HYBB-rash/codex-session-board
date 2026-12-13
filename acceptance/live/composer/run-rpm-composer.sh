#!/usr/bin/bash
set -euo pipefail
candidate=$(realpath "${1:?extracted Linux candidate}")
scenario=${2:?ordinary, enter, worktree, attachments or windows}
case "$scenario" in ordinary|enter|worktree|attachments|windows) ;; *) exit 2 ;; esac
suite=$(realpath "$(dirname "$0")")
build=$(rpm -q --qf '%{VERSION}' chatgpt)
[[ $EUID != 0 && $(uname -m) == x86_64 && -f $candidate/release.json && -d $candidate/dist ]]
fixtures=$(mktemp -d "${TMPDIR:-/tmp}/enhancer-composer.XXXXXXXX")
trap 'rm -rf -- "$fixtures"' EXIT
mkdir "$fixtures"/{bin,lib,candidate,suite}
for tool in openbox xdotool ip ss git; do
    cp -L "/usr/bin/$tool" "$fixtures/bin/"
    while read -r file; do
        if [[ ! -f $fixtures/lib/${file##*/} ]]; then cp -L "$file" "$fixtures/lib/"; fi
    done < <(ldd "/usr/bin/$tool" | awk '$2=="=>" && $3 ~ /^\// {print $3}')
done
cp -L "$(command -v node)" "$fixtures/bin/node"
cp -a "$candidate/dist" "$candidate/release.json" "$fixtures/candidate/"
cp "$suite"/{run-installed-composer.sh,native-composer-*.mjs,native-composer-callback-fixture.cjs} "$fixtures/suite/"
tar -cf - -C "$fixtures" . | timeout 160s podman run --rm --pull=never --network=none --user 0:0 \
    -v /usr/lib/chatgpt:/stock:ro -v /usr/lib/sysimage/rpm:/rpm:ro \
    -v /usr/share/applications/chatgpt.desktop:/usr/share/applications/chatgpt.desktop:ro \
    --entrypoint /bin/bash -i localhost/enhancer-smoke-fedora45:41126 -euc '
        mkdir /support
        tar -xf - -C /support --no-same-owner
        chmod -R a+rX /support
        cp -a --no-preserve=ownership /stock /usr/lib/chatgpt
        cp -f /rpm/rpmdb.sqlite /usr/lib/sysimage/rpm/
        rm -f /usr/lib/sysimage/rpm/rpmdb.sqlite-{wal,shm}
        for file in /support/lib/*; do
            dest=/usr/lib64/${file##*/}
            if [[ ! -e $dest ]]; then cp -L "$file" "$dest"; fi
        done
        cp -L /support/bin/* /usr/bin/
        [[ $(rpm -q chatgpt) == "chatgpt-$2-1.x86_64" ]]
        install -d -m 700 -o tester -g tester /home/tester/run
        exec runuser -u tester -- env -i HOME=/home/tester USER=tester PATH=/usr/bin:/bin \
            LANG=C.UTF-8 XDG_RUNTIME_DIR=/home/tester/run dbus-run-session -- \
            bash /support/suite/run-installed-composer.sh /support/candidate "$1" "$2"
    ' -- "$scenario" "$build"

#!/usr/bin/bash
set -euo pipefail
[[ $EUID != 0 && $(readlink -f /usr/bin/chatgpt) == /usr/lib/chatgpt/codex-launcher ]]
rpm -V --noscripts chatgpt
grep -Fxq 'Exec=chatgpt %U' /usr/share/applications/chatgpt.desktop
exec bwrap --unshare-all --die-with-parent --new-session --clearenv \
    --setenv PATH /usr/bin:/bin --setenv LANG C.UTF-8 \
    --ro-bind /usr /usr --ro-bind /etc /etc --ro-bind /sys /sys --dev /dev --proc /proc \
    --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 \
    --tmpfs /run --tmpfs /dev/shm --tmpfs /var --dir /var/tmp --dir /var/cache --tmpfs /tmp \
    --tmpfs /home --dir /home/tester --setenv HOME /home/tester --setenv USER tester \
    --chdir /home/tester bash -seu <<'ISOLATED'
    [[ $(ip -o link show | cut -d: -f2 | xargs) == lo ]]
    export XDG_RUNTIME_DIR=$HOME/run XDG_SESSION_TYPE=x11 CODEX_LINUX_DISABLE_USAGE_REPORTING=1
    mkdir -m700 "$XDG_RUNTIME_DIR"
    exec xvfb-run -a -s "-screen 0 1600x1000x24 -nolisten tcp" dbus-run-session -- bash -seu <<'START'
        openbox --sm-disable >openbox.log 2>&1 &
        chatgpt >app.log 2>&1 &
        pid=$!
        for i in {1..120}; do
            kill -0 "$pid"
            if xdotool search --onlyvisible --all --pid "$pid" --name 'ChatGPT|Codex' >/dev/null 2>&1; then break; fi
            sleep 0.25
        done
        [[ $(readlink "/proc/$pid/exe") == /usr/lib/chatgpt/ChatGPT ]]
        args=$(tr '\0' '\n' <"/proc/$pid/cmdline")
        [[ -n $args && $args != *remote-debugging* && $args != *codex-enhancer* ]]
        [[ ! -e "$HOME/.local/share/codex-enhancer" && -z "$(find "$HOME" -name DevToolsActivePort -print -quit)" ]]
        xdotool search --onlyvisible --all --pid "$pid" --name 'ChatGPT|Codex' getwindowname '%@'
        printf 'official-only: visible; no debug flags or debugging port file\n'
START
ISOLATED

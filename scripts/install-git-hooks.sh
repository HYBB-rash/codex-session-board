#!/usr/bin/bash
set -euo pipefail
root="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
cd "$root"
hook_dir="$(git rev-parse --git-path hooks)"
case "$hook_dir" in
    /*) ;;
    *) hook_dir="$root/$hook_dir" ;;
esac
mkdir -p "$hook_dir"
post_commit="$hook_dir/post-commit"
version_hook="$root/scripts/hooks/version.sh"
if { [ -e "$post_commit" ] || [ -L "$post_commit" ]; } &&
    [ "$(readlink "$post_commit" || true)" != "$version_hook" ]; then
    printf '已有 post-commit hook：%s\n' "$post_commit" >&2
    exit 1
fi
ln -sfn "$root/scripts/hooks/pre-commit" "$hook_dir/pre-commit"
ln -sfn "$version_hook" "$post_commit"
chmod +x "$root/scripts/hooks/pre-commit" "$version_hook"

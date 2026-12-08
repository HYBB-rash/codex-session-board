#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

if (( $# > 1 )) || [[ $# -eq 1 && "$1" != --copy && "$1" != --in-place ]]; then
    printf '%s\n' '用法：npm run install [-- --copy | -- --in-place]' >&2
    exit 2
fi

if [[ -f release.json ]]; then
    exec node dist/bin/codex-enhancer.js install "$@"
fi

case "${1:-}" in
    --copy) exec bash scripts/install-copy.sh ;;
    --in-place) exec bash scripts/install-in-place.sh ;;
esac

case "$(uname -sm)" in
    Darwin\ *) npm run build --silent && exec node dist/bin/codex-enhancer.js install ;;
    Linux\ x86_64) ;;
    *) printf '%s\n' 'npm run install 支持 macOS 和 Fedora x86_64。' >&2; exit 1 ;;
esac
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
version="$(node -p 'require("./package.json").version')-local.$(date -u +%Y%m%d%H%M%S%N)"
package="session-board-$version-linux-x86_64"
bash scripts/package.sh "$version" "$work" linux-x86_64
cd -- "$work"
sha256sum -c -- "$package.tar.gz.sha256"
tar -xzf "$package.tar.gz"
node "$package/dist/bin/codex-enhancer.js" install

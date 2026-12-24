#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

if (( $# )); then
    node scripts/install-message.mjs official
    exit 2
fi

if [[ -f release.json ]]; then
    exec node dist/bin/codex-enhancer.js install "$@"
fi

case "$(uname -sm)" in
    Darwin\ *) npm run build:core --silent && exec node dist/bin/codex-enhancer.js install ;;
    Linux\ x86_64) ;;
    *) node scripts/install-message.mjs unsupported; exit 1 ;;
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

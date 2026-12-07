#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
case "$(uname -sm)" in
    Darwin\ *) npm run build --silent && exec node dist/bin/codex-enhancer.js official install-launcher ;;
    Linux\ x86_64) ;;
    *) printf '%s\n' 'install:enhancer 支持 macOS 和 Fedora x86_64。' >&2; exit 1 ;;
esac
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
version="$(node -p 'require("./package.json").version')-local.$(date -u +%Y%m%d%H%M%S%N)"
package="session-board-$version-linux-x86_64"
bash scripts/package.sh "$version" "$work" linux-x86_64
cd -- "$work"
sha256sum -c -- "$package.tar.gz.sha256"
tar -xzf "$package.tar.gz"
node "$package/dist/bin/codex-enhancer.js" official install-launcher

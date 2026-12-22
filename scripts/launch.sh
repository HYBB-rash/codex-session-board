#!/usr/bin/bash
set -euo pipefail
root="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
npm --prefix "$root" run build:core --silent
exec node "$root/dist/bin/codex-enhancer.js" start "$@"

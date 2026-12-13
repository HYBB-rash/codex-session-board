#!/usr/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
case "$#:${1-}" in
    0:) scenario=drawer ;;
    1:--contract) scenario=contract ;;
    *) echo 'Usage: run-native-drawer.sh [--contract]' >&2; exit 2 ;;
esac
exec bash acceptance/live/sidebar/run-native-integration.sh "$scenario"

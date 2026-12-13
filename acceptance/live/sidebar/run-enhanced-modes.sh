#!/usr/bin/bash
set -euo pipefail
exec bash "$(dirname "$0")/run-native-integration.sh" modes

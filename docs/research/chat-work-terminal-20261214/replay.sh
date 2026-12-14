#!/usr/bin/bash
# Rebuild a pinned revision outside the checkout. Does not access any installed profile.
set -euo pipefail
lab=$(dirname "$(realpath "$0")")
root=$(git -C "$lab" rev-parse --show-toplevel)
ref=${1:-539e7e66}
case $ref in
    5bc08591|60c1a17f|1270c45a|57034ab7|458968dd|d941cc5c|d756ee69|539e7e66) ;;
    *) echo 'Unknown experiment revision' >&2; exit 2 ;;
esac
[[ -d $root/node_modules ]]
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
git -C "$root" archive "$ref" | tar -xf - -C "$scratch"
ln -s "$root/node_modules" "$scratch/node_modules"
cd "$scratch"
npm run build >&2
case ${2:-matrix} in
    matrix)
        node "$lab/run.mjs" > results.json
        cmp results.json "$lab/receipts/log-$ref.json"
        if [[ -f $lab/receipts/order-$ref.json ]]; then
            node "$lab/order.mjs" "$ref" > order.json
            cmp order.json "$lab/receipts/order-$ref.json"
        fi
        printf '%s matched\n' "$ref" ;;
    native) bash "$lab/native.sh" ;;
    events) bash "$lab/events.sh" ;;
    edges) bash "$lab/events.sh" --edges ;;
    *) echo 'Choose matrix, native, events or edges' >&2; exit 2 ;;
esac

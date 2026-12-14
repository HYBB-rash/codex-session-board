#!/usr/bin/bash
set -eu -o pipefail
lab=$(dirname "$(realpath "$0")")
base=13e9b63410f9717a274effa71e32c2c7bf19dd63
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
[[ -d dist && $(sha256sum /usr/lib/chatgpt/resources/webview.asar|cut -d' ' -f1) = 5bd861060bc9b6e195b392b5d400358c588e16884948af171eb443cbd5b9f323 ]]
ln -s "$PWD/dist" "$scratch/dist"
# Only the harness is pinned. The test build is the dist directory of the current checkout.
git -C "$(git -C "$lab" rev-parse --show-toplevel)" archive "$base" acceptance/live/cloud-probe.sh acceptance/live/cloud-completion.mjs acceptance/live/composer/native-composer-cdp.mjs |tar -xf - -C "$scratch"
cd "$scratch"
cd acceptance/live
printf '%s\n' '84c03b2002ea999e43631770fdaca90b9e012678a18d2bc7392ac50a5682d8db  cloud-completion.mjs' '406c3e607ced90a663247140ddfca7cd4209f01c4cf4978e3fb590ebd8f58ee2  cloud-probe.sh' | sha256sum --quiet --check
sed -i '/^function expectedState/,$d' cloud-completion.mjs
if [[ ${1:-} == --edges ]]; then
    sed '/^const app = connect(/,$d' "$lab/events.inc.mjs" >> cloud-completion.mjs
    cat "$lab/edges.inc.mjs" >> cloud-completion.mjs
else
    cat "$lab/events.inc.mjs" >> cloud-completion.mjs
fi
cp "$lab/cases.mjs" .
cd ../..
bash acceptance/live/cloud-probe.sh --completion

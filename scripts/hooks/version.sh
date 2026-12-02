#!/usr/bin/env bash
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
manifests=(package.json package-lock.json)
pending="$(git rev-parse --git-path enhancer-version.pending)"

if [ "${1:-}" = reset ]; then
    if [ ! -f "$pending" ]; then exit 0; fi
    {
        read -r base tree
        if [ "$base" != "$(git rev-parse --verify HEAD 2>/dev/null || printf unborn)" ]; then exit 0; fi
        while IFS=$'\t' read -r mode before after file; do
            if [ "$before" != "$after" ] && [ "$(git rev-parse ":$file" 2>/dev/null || true)" = "$after" ]; then
                printf '%s %s\t%s\n' "$mode" "$before" "$file"
            fi
        done
    } < "$pending" | git update-index --index-info
    rm -f -- "$pending"
    exit 0
fi

if [ "${1:-}" != prepare ]; then
    if [ ! -f "$pending" ]; then exit 0; fi
    {
        read -r base tree
        if [ "$tree" != "$(git rev-parse 'HEAD^{tree}')" ]; then exit 0; fi
        while IFS=$'\t' read -r mode before after file; do
            staged="$(git rev-parse ":$file")"
            if [ "$staged" = "$before" ]; then
                printf '%s %s\t%s\n' "$mode" "$after" "$file"
            elif [ "$staged" != "$after" ]; then
                printf '保留 %s 的其他暂存改动，请核对版本号。\n' "$file" >&2
            fi
            if [ -f "$file" ] && [ "$(git hash-object -- "$file")" = "$before" ]; then
                git cat-file blob "$after" > "$file"
            elif [ ! -f "$file" ] || [ "$(git hash-object -- "$file")" != "$after" ]; then
                printf '保留 %s 的未暂存改动，请核对版本号。\n' "$file" >&2
            fi
        done
    } < "$pending" | git update-index --index-info
    rm -f -- "$pending"
    exit 0
fi

if git diff --cached --quiet; then exit 0; fi

temp="$(mktemp -d)"
trap 'rm -rf -- "$temp"' EXIT
for file in "${manifests[@]}"; do
    git show ":$file" > "$temp/$file"
done

base="$(git rev-parse --verify HEAD 2>/dev/null || printf unborn)"
manifest="$(git show "$base:package.json" 2>/dev/null || git show :package.json)"
next="$(node -e '
    const { version } = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    const parts = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
    if (!parts) throw new Error(`Expected a stable package version, got ${version}`);
    const [major, minor, patch] = parts.slice(1).map(BigInt);
    if (patch < 99n) {
        console.log(`${major}.${minor}.${patch + 1n}`);
    } else if (minor < 9n) {
        console.log(`${major}.${minor + 1n}.0`);
    } else {
        console.log(`${major + 1n}.0.0`);
    }
' <<< "$manifest")"
npm --prefix "$temp" version "$next" --allow-same-version --no-git-tag-version --ignore-scripts

for file in "${manifests[@]}"; do
    IFS=$' \t' read -r mode before _ < <(git ls-files --stage -- "$file")
    after="$(git hash-object -w -- "$temp/$file")"
    printf '%s\t%s\t%s\t%s\n' "$mode" "$before" "$after" "$file"
done > "$temp/versions"

awk -F '\t' '{ printf "%s %s\t%s\n", $1, $3, $4 }' "$temp/versions" | git update-index --index-info
{
    printf '%s %s\n' "$base" "$(git write-tree)"
    cat "$temp/versions"
} > "$pending"

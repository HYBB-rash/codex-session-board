#!/bin/sh
package_language() {
    requested=${CODEX_ENHANCER_LANGUAGE:-}
    preferred=${CODEX_ENHANCER_UI_LANGUAGES:-}
    if [ -z "$preferred" ] && [ "$(uname -s)" = Darwin ]; then
        preferred=$(/usr/bin/defaults read -g AppleLanguages 2>/dev/null | tr -d '()" ,\t' | tr '\n' ':')
    fi
    system=${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}
    choices=$(printf '%s\n' "$requested:$preferred:$system" | tr '[:upper:]_' '[:lower:]-' | tr ':' '\n')
    while IFS= read -r candidate; do
        case "${candidate%%[.@]*}" in
            zh|zh-cn|zh-sg|zh-hans|zh-hans-*) printf '%s\n' 'zh-CN'; return ;;
            en|en-*) printf '%s\n' 'en-US'; return ;;
        esac
    done <<EOF
$choices
EOF
    printf '%s\n' 'en-US'
}
package_locale=$(package_language)

package_message() {
    case "$package_locale" in
        zh-CN) printf '%s\n' "$2" ;;
        *) printf '%s\n' "$1" ;;
    esac
}

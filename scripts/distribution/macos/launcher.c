#include <errno.h>
#include <limits.h>
#include <pwd.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

#ifdef __APPLE__
#include <CoreFoundation/CoreFoundation.h>
#endif
#ifndef PREFLIGHT
#include <CoreGraphics/CoreGraphics.h>
#include <mach-o/dyld.h>
#endif

#define NAME "Codex 增强版.app"
#define PAYLOAD "/Contents/Resources/payload"

static int path(char *out, const char *directory, const char *name) {
    int length = snprintf(out, PATH_MAX, "%s%s", directory, name);
    return length > 0 && length < PATH_MAX;
}

static int protected_path(const char *file) {
    char resolved[PATH_MAX];
    struct stat info;
    if (!realpath(file, resolved) || strcmp(resolved, file)) return 0;
    while (1) {
        if (lstat(resolved, &info) || (info.st_uid != 0 && info.st_uid != getuid()) ||
            (info.st_mode & 0022) || S_ISLNK(info.st_mode)) return 0;
        char *sep = strrchr(resolved, '/');
        if (!sep) return 0;
        if (sep == resolved) return 1;
        *sep = 0;
    }
}

#ifdef PREFLIGHT
static const char *preinstall_error(void) {
#ifdef __APPLE__
    const void *locales[] = {CFSTR("en"), CFSTR("zh-Hans")};
    CFArrayRef available = CFArrayCreate(NULL, locales, 2, &kCFTypeArrayCallBacks);
    if (available) {
        CFArrayRef preferred = CFBundleCopyPreferredLocalizationsFromArray(available);
        CFRelease(available);
        if (preferred) {
            int chinese = CFArrayGetCount(preferred) > 0 &&
                CFEqual(CFArrayGetValueAtIndex(preferred, 0), CFSTR("zh-Hans"));
            CFRelease(preferred);
            if (chinese) return "请核对用户 Applications 目录及已有的 Codex 增强版，已保留原文件。\n";
        }
    }
#endif
    return "Check your Applications folder and any existing Codex Enhancer installation. The original files were kept.\n";
}

static int installable(const char *directory, const char *app) {
    struct stat info;
    if (lstat(directory, &info)) return errno == ENOENT;
    if (!S_ISDIR(info.st_mode) || info.st_uid != getuid() || !protected_path(directory)) return 0;
    return lstat(app, &info) != 0 && errno == ENOENT;
}
#else
#define LANGUAGE_ENV "CODEX_ENHANCER_UI_LANGUAGES="

static void ui_languages(char *out) {
    CFArrayRef preferred = CFLocaleCopyPreferredLanguages();
    if (!preferred) return;
    CFStringRef names = CFStringCreateByCombiningStrings(NULL, preferred, CFSTR(":"));
    CFRelease(preferred);
    if (!names) return;
    char tags[PATH_MAX - sizeof(LANGUAGE_ENV) + 1];
    if (CFStringGetCString(names, tags, sizeof(tags), kCFStringEncodingUTF8))
        path(out, LANGUAGE_ENV, tags);
    CFRelease(names);
}

static int start(const struct passwd *user, const char *app) {
    char current[PATH_MAX], expected[PATH_MAX], node[PATH_MAX], cli[PATH_MAX];
    char home[PATH_MAX], login[PATH_MAX], name[PATH_MAX];
    uint32_t size = sizeof(current);
    if (_NSGetExecutablePath(current, &size) ||
        !path(expected, app, "/Contents/MacOS/launcher") || strcmp(current, expected) ||
        !path(node, app, "/Contents/MacOS/node") ||
        !path(cli, app, PAYLOAD "/dist/bin/codex-enhancer.js") ||
        !protected_path(expected) || !protected_path(node) || !protected_path(cli) ||
        !path(home, "HOME=", user->pw_dir) || !path(login, "LOGNAME=", user->pw_name) ||
        !path(name, "USER=", user->pw_name) || chdir(user->pw_dir)) return 1;
    unsigned long long flags = CGEventSourceFlagsState(kCGEventSourceStateCombinedSessionState);
    char *action = flags & kCGEventFlagMaskAlternate ? "disable" : "start";
    char *args[] = {node, cli, "desktop", action, NULL};
    char languages[PATH_MAX] = LANGUAGE_ENV;
    ui_languages(languages);
    char *env[] = {home, login, name, "PATH=/usr/bin:/bin:/usr/sbin:/sbin", "LANG=en_US.UTF-8", languages, NULL};
    execve(node, args, env);
    perror("Codex Enhancer");
    return 1;
}
#endif

int main(void) {
    if (!getuid() || getuid() != geteuid()) return 1;
    const struct passwd *user = getpwuid(getuid());
    char directory[PATH_MAX], app[PATH_MAX];
    if (!user || !user->pw_name || !user->pw_dir || !protected_path(user->pw_dir) ||
        !path(directory, user->pw_dir, "/Applications") || !path(app, directory, "/" NAME))
        return 1;
#ifdef PREFLIGHT
    if (installable(directory, app)) return 0;
    fputs(preinstall_error(), stderr);
    return 1;
#else
    return start(user, app);
#endif
}

#include <Security/Security.h>
#include <arpa/inet.h>
#include <errno.h>
#include <libproc.h>
#include <limits.h>
#include <pwd.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/proc_info.h>
#include <sys/socket.h>
#include <unistd.h>

typedef struct {
    uint64_t socket, pcb, tcp, generation;
} Listener;

typedef struct {
    uint64_t seconds, micros;
} Birth;

static bool read_listener(pid_t pid, int fd, int port, Listener *out) {
    struct socket_fdinfo f = {0};
    if (proc_pidfdinfo(pid, fd, PROC_PIDFDSOCKETINFO, &f, sizeof f) != sizeof f) return false;
    const struct socket_info *s = &f.psi;
    if (s->soi_family != AF_INET || s->soi_type != SOCK_STREAM ||
        s->soi_protocol != IPPROTO_TCP || s->soi_kind != SOCKINFO_TCP ||
        !(f.pfi.fi_status & PROC_FP_SHARED)) return false;
    const struct tcp_sockinfo *tcp = &s->soi_proto.pri_tcp;
    const struct in_sockinfo *ip = &tcp->tcpsi_ini;
    if (tcp->tcpsi_state != TSI_S_LISTEN || ntohs(ip->insi_lport) != port ||
        ntohl(ip->insi_laddr.ina_46.i46a_addr4.s_addr) != INADDR_LOOPBACK) return false;
    *out = (Listener){s->soi_so, s->soi_pcb, tcp->tcpsi_tp, ip->insi_gencnt};
    return out->socket && out->pcb && out->tcp && out->generation;
}

static bool identical(Listener a, Listener b) {
    return a.socket == b.socket && a.pcb == b.pcb && a.tcp == b.tcp && a.generation == b.generation;
}

static bool pair(pid_t main, pid_t child, int fd, int port, Listener *out) {
    Listener left, right, again;
    if (!read_listener(main, fd, port, &left) || !read_listener(child, fd, port, &right) ||
        !read_listener(main, fd, port, &again) || !identical(left, right) || !identical(left, again))
        return false;
    *out = left;
    return true;
}

static bool signed_process(pid_t pid, CFStringRef rule) {
    CFNumberRef number = CFNumberCreate(NULL, kCFNumberIntType, &pid);
    if (!number) return false;
    const void *keys[] = {kSecGuestAttributePid}, *values[] = {number};
    CFDictionaryRef attributes = CFDictionaryCreate(NULL, keys, values, 1,
        &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
    SecCodeRef code = NULL;
    SecRequirementRef requirement = NULL;
    bool valid = attributes &&
        SecCodeCopyGuestWithAttributes(NULL, attributes, kSecCSDefaultFlags, &code) == errSecSuccess &&
        SecRequirementCreateWithString(rule, kSecCSDefaultFlags, &requirement) == errSecSuccess &&
        SecCodeCheckValidity(code, kSecCSDefaultFlags, requirement) == errSecSuccess;
    if (requirement) CFRelease(requirement);
    if (code) CFRelease(code);
    if (attributes) CFRelease(attributes);
    CFRelease(number);
    return valid;
}

static bool signed_images(pid_t main, pid_t child) {
    return signed_process(main, CFSTR("anchor apple generic and identifier \"com.openai.codex\" "
        "and certificate leaf[subject.OU] = \"2DC432GLL2\" "
        "and cdhash H\"78591d3955d9d131ca26909fa5d01d141abe3fc4\"")) &&
        signed_process(child, CFSTR("anchor apple generic and identifier \"com.openai.sky.CUAService\" "
        "and certificate leaf[subject.OU] = \"2DC432GLL2\" "
        "and cdhash H\"8f3fd59e0a4240579ef3b0a8d222d99ad55bfe1e\""));
}

static bool process(pid_t pid, pid_t group, const char *image, Birth *birth) {
    struct proc_bsdinfo b = {0};
    char path[PROC_PIDPATHINFO_MAXSIZE], resolved[PATH_MAX];
    if (proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &b, sizeof b) != sizeof b ||
        b.pbi_pid != (uint32_t)pid || b.pbi_pgid != (uint32_t)group ||
        (pid != group && b.pbi_ppid != (uint32_t)group) ||
        b.pbi_uid != getuid() || b.pbi_ruid != getuid() || !b.pbi_start_tvsec ||
        proc_pidpath(pid, path, sizeof path) <= 0 || strcmp(path, image) ||
        !realpath(image, resolved) || strcmp(image, resolved)) return false;
    *birth = (Birth){b.pbi_start_tvsec, b.pbi_start_tvusec};
    return true;
}

static bool owners(pid_t main, pid_t child, Birth *a, Birth *b) {
    struct passwd *user = getpwuid(getuid());
    char service[PATH_MAX];
    if (!user || !user->pw_dir) return false;
    int length = snprintf(service, sizeof service,
        "%s/.codex/computer-use/Codex Computer Use.app/Contents/MacOS/SkyComputerUseService",
        user->pw_dir);
    return length > 0 && (size_t)length < sizeof service && main != child &&
        process(main, main, "/Applications/ChatGPT.app/Contents/MacOS/ChatGPT", a) &&
        process(child, main, service, b) &&
        (a->seconds < b->seconds || (a->seconds == b->seconds && a->micros < b->micros));
}

static bool same_birth(Birth a, Birth b) {
    return a.seconds == b.seconds && a.micros == b.micros;
}

static int positive(const char *s, int max) {
    char *end;
    errno = 0;
    long result = strtol(s, &end, 10);
    return errno || *end || result < 1 || result > max ? 0 : (int)result;
}

int main(int argc, char **argv) {
    if (argc != 5 || !getuid() || getuid() != geteuid()) return 1;
    pid_t host = positive(argv[1], INT_MAX), service = positive(argv[2], INT_MAX);
    int fd = positive(argv[3], INT_MAX), port = positive(argv[4], 65535);
    if (!host || !service || fd < 3 || !port) return 1;
    Birth a, b, c, d;
    Listener first, last;
    if (!owners(host, service, &a, &b)) return 2;
    if (!pair(host, service, fd, port, &first)) return 3;
    if (!signed_images(host, service)) return 4;
    if (!pair(host, service, fd, port, &last) || !identical(first, last)) return 5;
    if (!owners(host, service, &c, &d) || !same_birth(a, c) || !same_birth(b, d)) return 6;
    puts("shared-loopback-v1");
    return 0;
}

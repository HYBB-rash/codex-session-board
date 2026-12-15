#define main check_mac_listener
#include "mac-listener.c"
#undef main
#include <assert.h>
#include <sys/wait.h>

static int listen_on(int port) {
    int fd = socket(AF_INET, SOCK_STREAM, 0), yes = 1;
    assert(fd >= 3);
    assert(setsockopt(fd, SOL_SOCKET, SO_REUSEPORT, &yes, sizeof yes) == 0);
    struct sockaddr_in addr = {.sin_len = sizeof addr, .sin_family = AF_INET,
        .sin_addr = {htonl(INADDR_LOOPBACK)}, .sin_port = htons(port)};
    assert(bind(fd, (struct sockaddr *)&addr, sizeof addr) == 0);
    assert(listen(fd, 1) == 0);
    return fd;
}

static void test_pair(bool replace) {
    int fd = listen_on(0);
    struct sockaddr_in addr;
    socklen_t size = sizeof addr;
    assert(getsockname(fd, (struct sockaddr *)&addr, &size) == 0);
    int port = ntohs(addr.sin_port);
    int other = listen_on(port);
    int dupfd = dup(fd);
    assert(dupfd >= 3);
    int ready[2], done[2];
    assert(pipe(ready) == 0 && pipe(done) == 0);
    pid_t child = fork();
    assert(child >= 0);
    if (!child) {
        close(ready[0]);
        close(done[1]);
        if (replace) assert(dup2(other, fd) == fd);
        char c;
        assert(write(ready[1], "!", 1) == 1);
        assert(read(done[0], &c, 1) == 1);
        _exit(0);
    }
    close(ready[1]);
    close(done[0]);
    char c;
    assert(read(ready[0], &c, 1) == 1);
    Listener a, b, proof;
    assert(read_listener(getpid(), fd, port, &a));
    assert(read_listener(child, fd, port, &b));
    assert(identical(a, b) == !replace && pair(getpid(), child, fd, port, &proof) == !replace);
    assert(!pair(getpid(), child, fd, 0, &proof));
    assert(!signed_images(getpid(), child));
    Birth parent, sub;
    assert(!owners(getpid(), child, &parent, &sub));
    assert(write(done[1], "!", 1) == 1);
    int status;
    assert(waitpid(child, &status, 0) == child && WIFEXITED(status) && WEXITSTATUS(status) == 0);
    assert(!pair(getpid(), child, fd, port, &proof));
    close(ready[0]);
    close(done[1]);
    close(dupfd);
    close(other);
    close(fd);
}

int main(void) {
    assert(!same_birth((Birth){1, 2}, (Birth){1, 3}));
    test_pair(false);
    test_pair(true);
    puts("same socket, independent bind, wrong port, impostor, birth and exited child checked");
    return 0;
}

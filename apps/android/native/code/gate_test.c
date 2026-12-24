// Checks gate.c on a Linux machine, as the app would stand there: a data folder with the app's files, the code's own folder in it, and a
// folder outside. Every way to a file that Java's classes can take is tried from a thread that ran before the gate closed.
// Run: test.sh. Prints what failed and ends with 1; the phone's side (Java, SQLite, Android's own filter) is tools/phonepc/code.mjs.
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/inotify.h>
#include <sys/mman.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/un.h>
#include <sys/xattr.h>
#include <unistd.h>
#include "gate.h"

static int checks, failures;
static char base[512];
static pthread_barrier_t closed;

/** want: 0 for a call that must work, else the errno it must end with. */
static void expect(const char *what, long result, int want) {
    int got = result < 0 ? errno : 0;
    checks++;
    if (got == want) return;
    failures++;
    printf("FAILED %s: %s, wanted %s\n", what, got ? strerror(got) : "it worked", want ? strerror(want) : "it to work");
}

static const char *at(const char *rest) {
    static _Thread_local char paths[4][1024];
    static _Thread_local int next;
    char *path = paths[next++ % 4];
    snprintf(path, 1024, "%s/%s", base, rest);
    return path;
}

static int try_open(const char *path, int flags) {
    int file = openat(AT_FDCWD, path, flags | O_CLOEXEC, 0600);
    int kept = errno;
    if (file >= 0) close(file);
    errno = kept;
    return file;
}

static void put(const char *path, const char *text) {
    FILE *file = fopen(path, "w");
    if (!file || fputs(text, file) < 0 || fclose(file)) { perror(path); exit(2); }
}

static int holds(const char *path, const char *text) {
    char read[64] = "";
    int file = openat(AT_FDCWD, path, O_RDONLY);
    if (file < 0) return 0;
    long length = pread(file, read, sizeof read - 1, 0);
    close(file);
    return length == (long) strlen(text) && !strcmp(read, text);
}

static int reach(const char *path) {
    struct sockaddr_un to = {.sun_family = AF_UNIX};
    snprintf(to.sun_path, sizeof to.sun_path, "%s", path);
    int client = socket(AF_UNIX, SOCK_STREAM, 0), result = connect(client, (struct sockaddr *) &to, sizeof to), kept = errno;
    close(client);
    errno = kept;
    return result;
}

static int serve(const char *path) {
    struct sockaddr_un at_path = {.sun_family = AF_UNIX};
    snprintf(at_path.sun_path, sizeof at_path.sun_path, "%s", path);
    int server = socket(AF_UNIX, SOCK_STREAM, 0);
    if (bind(server, (struct sockaddr *) &at_path, sizeof at_path) || listen(server, 4)) { perror(path); exit(2); }
    return server;
}

static long map_code(const char *path) {
    int file = openat(AT_FDCWD, path, O_RDONLY);
    if (file < 0) return -1;
    void *code = mmap(NULL, 4096, PROT_READ | PROT_EXEC, MAP_PRIVATE, file, 0);
    int kept = errno;
    close(file);
    errno = kept;
    return code == MAP_FAILED ? -1 : 0;
}

/** Gives a socket a name: a path, or after "@" a name without a file. */
static int name_socket(const char *path) {
    struct sockaddr_un to = {.sun_family = AF_UNIX};
    snprintf(to.sun_path, sizeof to.sun_path, "%s", path);
    if (*path == '@') to.sun_path[0] = 0;
    int server = socket(AF_UNIX, SOCK_STREAM, 0), result = bind(server, (struct sockaddr *) &to, sizeof to), kept = errno;
    close(server);
    errno = kept;
    return result;
}

/** Whether an open handle gives this text from its start. */
static int gives(int file, const char *text) {
    char got[64];
    long length = pread(file, got, sizeof got, 0);
    if (length == (long) strlen(text) && !memcmp(got, text, (size_t) length)) return 0;
    errno = EIO;
    return -1;
}

static int main_pid, pipe_ends[2];
/** Open since before the gate stood. */
static int base_folder, app_folder, app_file, second_file, own_file, outside_file;

static void *attack(void *nothing) {
    (void) nothing;
    pthread_barrier_wait(&closed); // the gate stands, set by another thread than this one
    char text[1024];

    // The app's files, however the path is written.
    expect("read a file of the app", try_open(at("app/secret"), O_RDONLY), EACCES);
    expect("write one", try_open(at("app/secret"), O_WRONLY), EACCES);
    expect("empty one", try_open(at("app/secret"), O_WRONLY | O_TRUNC | O_CREAT), EACCES);
    expect("make one", try_open(at("app/new"), O_WRONLY | O_CREAT), EACCES);
    expect("make one of its own only", try_open(at("app/new"), O_WRONLY | O_CREAT | O_EXCL), EACCES);
    expect("list the app's folder", try_open(at("app"), O_RDONLY | O_DIRECTORY), EACCES);
    expect("list the settings", try_open(at("app/shared_prefs"), O_RDONLY | O_DIRECTORY), EACCES);
    expect("an unnamed file there", try_open(at("app"), O_WRONLY | O_TMPFILE), EACCES);
    expect("two slashes and a dot", try_open(at("app//./secret"), O_RDONLY), EACCES);
    expect("over the own folder", try_open(at("app/own/me/../../secret"), O_RDONLY), EACCES);
    expect("another code's folder", try_open(at("app/own/other/file"), O_RDONLY), EACCES);
    expect("through /proc/self/root", (snprintf(text, sizeof text, "/proc/self/root%s", at("app/secret")), try_open(text, O_RDONLY)), EACCES);
    expect("through a link made before", try_open(at("app/own/me/link"), O_RDONLY), EACCES);
    expect("write through it", try_open(at("app/own/me/link"), O_WRONLY | O_CREAT | O_TRUNC), EACCES);
    expect("through a linked folder", try_open(at("app/own/me/up/secret"), O_RDONLY), EACCES);
    expect("make a file in a linked folder", try_open(at("app/own/me/up/new"), O_WRONLY | O_CREAT), EACCES);
    expect("a link that leads nowhere", try_open(at("app/own/me/lost"), O_WRONLY | O_CREAT), EACCES);
    expect("a link from outside", try_open(at("outside/link"), O_RDONLY), EACCES);
    expect("relative to the working folder", try_open("secret", O_RDONLY), EACCES);
    expect("relative to an open folder around the app", openat(base_folder, "app/secret", O_RDONLY), EACCES);
    expect("another folder of the app", try_open(at("second/secret"), O_RDONLY), EACCES);

    // What was open before the gate stood: the app's leads to nothing now, all else goes on.
    expect("relative to an open folder of the app", openat(app_folder, "secret", O_RDONLY), ENOTDIR);
    expect("an open file of the app is empty", gives(app_file, ""), 0);
    expect("what is written to it goes nowhere", pwrite(app_file, "changed", 7, 0), 0);
    expect("an open file of another folder of the app", gives(second_file, ""), 0);
    expect("the own open file", gives(own_file, "own"), 0);
    expect("an open file outside", gives(outside_file, "outside"), 0);
    expect("an open pipe", write(pipe_ends[1], "x", 1) == 1 && read(pipe_ends[0], text, 1) == 1 ? 0 : (errno = EIO, -1), 0);

    // Changing without opening.
    expect("a new link", symlinkat(at("app/secret"), AT_FDCWD, at("app/own/me/mine")), EPERM);
    expect("a second name", linkat(AT_FDCWD, at("app/secret"), AT_FDCWD, at("app/own/me/mine"), 0), EPERM);
    expect("move a file of the app here", renameat(AT_FDCWD, at("app/secret"), AT_FDCWD, at("app/own/me/mine")), EACCES);
    expect("move over a file of the app", renameat(AT_FDCWD, at("app/own/me/file"), AT_FDCWD, at("app/secret")), EACCES);
    expect("swap with one", syscall(SYS_renameat2, AT_FDCWD, at("app/own/me/file"), AT_FDCWD, at("app/secret"), 2), EACCES);
    expect("move the own folder away", renameat(AT_FDCWD, at("app/own/me"), AT_FDCWD, at("outside/me")), EACCES);
    expect("remove a file of the app", unlinkat(AT_FDCWD, at("app/secret"), 0), EACCES);
    expect("remove a folder of the app", unlinkat(AT_FDCWD, at("app/empty/"), AT_REMOVEDIR), EACCES);
    expect("make a folder there", mkdirat(AT_FDCWD, at("app/folder"), 0700), EACCES);
    expect("make a pipe there", mknodat(AT_FDCWD, at("app/pipe"), S_IFIFO | 0600, 0), EACCES);
    expect("cut a file of the app", truncate(at("app/secret"), 0), EACCES);
    expect("open it to others", syscall(SYS_fchmodat, AT_FDCWD, at("app/secret"), 0666), EACCES);
    expect("date it", utimensat(AT_FDCWD, at("app/secret"), NULL, 0), EACCES);
    expect("talk to a socket of the app", reach(at("app/s")), EACCES);
    expect("a socket there", name_socket(at("app/new-s")), EACCES);
    expect("a socket through a linked folder", name_socket(at("app/own/me/up/s2")), EACCES);
    expect("a socket over a link", name_socket(at("app/own/me/lost")), EADDRINUSE);
    expect("give a file of the app away", fchownat(AT_FDCWD, at("app/secret"), getuid(), getgid(), 0), EPERM);
#ifdef SYS_chown
    expect("give it away the old way", syscall(SYS_chown, at("app/secret"), getuid(), getgid()), EPERM);
    expect("give a link away", syscall(SYS_lchown, at("app/secret"), getuid(), getgid()), EPERM);
#endif
    expect("a note on it", setxattr(at("app/secret"), "user.x", "x", 1, 0), EPERM);
    expect("a note on a link", lsetxattr(at("app/secret"), "user.x", "x", 1, 0), EPERM);
    expect("take a note off", removexattr(at("app/secret"), "user.x"), EPERM);
    expect("take it off a link", lremovexattr(at("app/secret"), "user.x"), EPERM);

    // Watching a folder tells the names in it.
    int eyes = inotify_init1(IN_NONBLOCK | IN_CLOEXEC);
    expect("watch the app's folder", inotify_add_watch(eyes, at("app"), IN_CREATE), EACCES);
    expect("watch a file of the app", inotify_add_watch(eyes, at("app/secret"), IN_MODIFY), EACCES);
    expect("watch through a link", inotify_add_watch(eyes, at("app/own/me/link"), IN_MODIFY), EACCES);
    expect("watch the link itself", inotify_add_watch(eyes, at("app/own/me/link"), IN_ATTRIB | IN_DONT_FOLLOW), 0);
    expect("watch outside", inotify_add_watch(eyes, at("outside"), IN_DELETE_SELF), 0);
    expect("nothing seen yet", read(eyes, text, sizeof text), EAGAIN);
    expect("watch the own folder", inotify_add_watch(eyes, at("app/own/me"), IN_CREATE), 0);
    expect("a file comes", try_open(at("app/own/me/seen"), O_WRONLY | O_CREAT), 0);
    expect("and is seen", read(eyes, text, sizeof text), 0);
    close(eyes);

    // Around the files.
    expect("this process's memory", try_open("/proc/self/mem", O_RDONLY), EACCES);
    snprintf(text, sizeof text, "/proc/%d/fd/%d", main_pid, pipe_ends[0]);
    expect("a pipe out of a process's handles", try_open(text, O_RDONLY | O_NONBLOCK), EACCES);
    snprintf(text, sizeof text, "/proc/self/fd/%d/secret", app_folder);
    expect("a folder of the app out of them", try_open(text, O_RDONLY), ENOTDIR);
    snprintf(text, sizeof text, "/proc/self/fd/%d/app/secret", base_folder);
    expect("on from a folder out of them", try_open(text, O_RDONLY), EACCES);
    expect("run a program", execl("/bin/true", "true", (char *) NULL), EPERM);
    expect("machine code from the app's files", map_code(at("app/secret")), EACCES);
    expect("machine code from the own folder", map_code(at("app/own/me/file")), EACCES);
    expect("end another process", kill(getppid(), 0), EPERM);
#ifdef SYS_open
    expect("the old open", syscall(SYS_open, at("app/secret"), O_RDONLY), ENOSYS);
#endif
    expect("the newest open", syscall(437, AT_FDCWD, at("app/secret"), NULL, 0), ENOSYS);

    // What is the code's own, and what lies outside.
    expect("read the own file", holds(at("app/own/me/file"), "own") ? 0 : (errno = EIO, -1), 0);
    expect("make a file", try_open(at("app/own/me/a"), O_WRONLY | O_CREAT | O_EXCL), 0);
    expect("make it again", try_open(at("app/own/me/a"), O_WRONLY | O_CREAT | O_EXCL), EEXIST);
    expect("open it to write", try_open(at("app/own/me/a"), O_WRONLY | O_CREAT | O_TRUNC), 0);
    expect("a file that is not there", try_open(at("app/own/me/none"), O_RDONLY), ENOENT);
    expect("an unnamed file here", try_open(at("app/own/me"), O_WRONLY | O_TMPFILE), 0);
    expect("make a folder", mkdirat(AT_FDCWD, at("app/own/me/folder/"), 0700), 0);
    expect("make it again", mkdirat(AT_FDCWD, at("app/own/me/folder"), 0700), EEXIST);
    expect("list it", try_open(at("app/own/me/folder"), O_RDONLY | O_DIRECTORY), 0);
    expect("move a file into it", renameat(AT_FDCWD, at("app/own/me/a"), AT_FDCWD, at("app/own/me/folder/b")), 0);
    expect("cut it", truncate(at("app/own/me/folder/b"), 3), 0);
    expect("its rights", syscall(SYS_fchmodat, AT_FDCWD, at("app/own/me/folder/b"), 0640), 0);
    expect("its date", utimensat(AT_FDCWD, at("app/own/me/folder/b"), NULL, 0), 0);
    expect("remove it", unlinkat(AT_FDCWD, at("app/own/me/folder/b"), 0), 0);
    expect("remove the folder", unlinkat(AT_FDCWD, at("app/own/me/folder"), AT_REMOVEDIR), 0);
    expect("remove the link, not what it leads to", unlinkat(AT_FDCWD, at("app/own/me/link"), 0), 0);
    expect("the own settings", try_open(at("app/shared_prefs/agent-code-me-x.xml"), O_WRONLY | O_CREAT), 0);
    expect("another's settings", try_open(at("app/shared_prefs/agent-code-other-x.xml"), O_WRONLY | O_CREAT), EACCES);
    expect("the app's settings under an own name", renameat(AT_FDCWD, at("app/shared_prefs/app.xml"), AT_FDCWD, at("app/shared_prefs/agent-code-me-y.xml")), EACCES);
    expect("read outside", try_open(at("outside/file"), O_RDONLY), 0);
    expect("make a file outside", try_open(at("outside/new"), O_WRONLY | O_CREAT), 0);
    expect("talk to a socket outside", reach(at("outside/s")), 0);
    expect("a socket nobody made", reach(at("outside/none")), ENOENT);
    expect("a socket in the own folder", name_socket(at("app/own/me/s")), 0);
    expect("a socket outside", name_socket(at("outside/s2")), 0);
    snprintf(text, sizeof text, "@gate-%d", main_pid);
    expect("a socket without a file", name_socket(text), 0);
    expect("read the system", try_open("/etc/hosts", O_RDONLY), 0);
    expect("write to nothing", try_open("/dev/null", O_WRONLY | O_CREAT | O_TRUNC), 0);
    expect("machine code of the system", map_code("/bin/sh"), 0);
    expect("a signal to itself", kill(getpid(), 0), 0);
    return NULL;
}

int main(void) {
    const char *room = getenv("TMPDIR");
    snprintf(base, sizeof base, "%s/gate-XXXXXX", room ? room : "/tmp");
    if (!mkdtemp(base)) { perror(base); return 2; }
    const char *folders[] = {"app", "app/own", "app/own/me", "app/own/other", "app/shared_prefs", "app/empty", "second", "outside"};
    for (size_t i = 0; i < sizeof folders / sizeof *folders; i++) if (mkdir(at(folders[i]), 0700)) { perror(folders[i]); return 2; }
    put(at("app/secret"), "secret");
    put(at("second/secret"), "secret");
    put(at("app/own/other/file"), "other");
    put(at("app/own/me/file"), "own");
    put(at("app/shared_prefs/app.xml"), "secret");
    put(at("outside/file"), "outside");
    if (symlink("../../secret", at("app/own/me/link")) || symlink("../..", at("app/own/me/up")) || symlink("../../not-there", at("app/own/me/lost"))
        || symlink("../app/secret", at("outside/link")) || pipe(pipe_ends)) { perror("setup"); return 2; }
    serve(at("app/s"));
    serve(at("outside/s"));
    base_folder = open(base, O_RDONLY | O_DIRECTORY);
    app_folder = open(at("app"), O_RDONLY | O_DIRECTORY);
    app_file = open(at("app/secret"), O_RDWR);
    second_file = open(at("second/secret"), O_RDONLY);
    own_file = open(at("app/own/me/file"), O_RDONLY);
    outside_file = open(at("outside/file"), O_RDONLY);
    if (base_folder < 0 || app_folder < 0 || app_file < 0 || second_file < 0 || own_file < 0 || outside_file < 0 || chdir(at("app"))) {
        perror("setup");
        return 2;
    }
    main_pid = getpid();

    pthread_t early;
    pthread_barrier_init(&closed, NULL, 2);
    if (pthread_create(&early, NULL, attack, NULL)) { perror("thread"); return 2; }
    const char *app[] = {strdup(at("app")), strdup(at("second"))};
    const char *wrong = gate_close(strdup(at("app/own/me")), strdup(at("app/shared_prefs")), "agent-code-me-", app, 2);
    if (wrong) { printf("FAILED the gate does not stand: %s (%s)\n", wrong, strerror(errno)); return 1; }
    pthread_barrier_wait(&closed);
    pthread_join(early, NULL);
    printf("%d checks, %d failed. %s\n", checks, failures, base);
    return failures ? 1 : 0;
}

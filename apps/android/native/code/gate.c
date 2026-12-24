// The gate around an agent's code (docs/PHONE_RUNTIME.md): it stands in the process ":code" before any code runs there.
// Owns: which files that process can open, change, move or remove, whichever Java class asks: the code's own folder and settings, and
// whatever Android lets the app reach outside its data; nothing else inside the app's data. The kernel hands each such call to
// caught() below (seccomp), which judges the file really reached, never the text of a path, and makes the call itself. What was open
// before the gate stood is judged by the same measure once it does (looked_through).
// Never: a way back (a filter stays until the process ends), a run without the gate (gate_close says why it does not stand, and
// CodeService then runs nothing), memory from the heap, or a C library call that sets errno: a signal handler may not.
// Left open on purpose: whether a file exists, its size and its times (stat). Android's own services are CodeGuard's part.
#ifndef _GNU_SOURCE
#define _GNU_SOURCE
#endif
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <linux/audit.h>
#include <linux/filter.h>
#include <linux/seccomp.h>
#include <signal.h>
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <sys/inotify.h>
#include <sys/mman.h>
#include <sys/prctl.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/un.h>
#include <sys/vfs.h>
#include <ucontext.h>
#include <unistd.h>
#include "gate.h"

#ifndef SYS_SECCOMP
#define SYS_SECCOMP 1
#endif
#ifndef __O_TMPFILE
#define __O_TMPFILE 020000000
#endif
#define MINE 0x4741 // marks this filter's traps; Android's own filter traps too
#define PROC_FS 0x9fa0
#define DEEPEST 64 // folders above a file; more is refused
#define TRIES 8 // a file made by another thread between two looks

// ---- The one place whose system calls pass the filter: it knows them by the address they return to.

long gate_call(long number, long a, long b, long c, long d, long e, long f);
extern const char gate_return[];
#if defined(__aarch64__)
#define ARCH AUDIT_ARCH_AARCH64
__asm__(".text\n.balign 16\n.globl gate_call\n.hidden gate_call\n.type gate_call,%function\ngate_call:\n"
    "mov x8, x0\nmov x0, x1\nmov x1, x2\nmov x2, x3\nmov x3, x4\nmov x4, x5\nmov x5, x6\nsvc #0\n"
    ".globl gate_return\n.hidden gate_return\ngate_return:\nret\n.size gate_call, .-gate_call\n");
#elif defined(__x86_64__)
#define ARCH AUDIT_ARCH_X86_64
__asm__(".text\n.balign 16\n.globl gate_call\n.hidden gate_call\n.type gate_call,@function\ngate_call:\n"
    "mov %rdi, %rax\nmov %rsi, %rdi\nmov %rdx, %rsi\nmov %rcx, %rdx\nmov %r8, %r10\nmov %r9, %r8\nmov 8(%rsp), %r9\nsyscall\n"
    ".globl gate_return\n.hidden gate_return\ngate_return:\nret\n.size gate_call, .-gate_call\n");
#else
#error "64-bit only"
#endif
#define CALL(number, a, b, c, d) gate_call(number, (long) (a), (long) (b), (long) (c), (long) (d), 0, 0)

// ---- What is whose

struct place { dev_t dev; ino_t ino; };
static struct place home, prefs, roots[GATE_ROOTS];
static int root_count;
static char prefix[128];
static size_t prefix_length;
static struct sigaction before;
static volatile sig_atomic_t closing;

static int same(const struct stat *file, const struct place *place) { return file->st_ino == place->ino && file->st_dev == place->dev; }

static void shut(long handle) { if (handle >= 0) CALL(__NR_close, handle, 0, 0, 0); }

/** "/proc/self/fd/<handle>": the file behind a handle, as a path that nobody can point elsewhere. */
static const char *by_handle(char into[32], long handle) {
    static const char start[] = "/proc/self/fd/";
    memcpy(into, start, sizeof start - 1);
    char digits[12];
    int count = 0, at = sizeof start - 1;
    do { digits[count++] = (char) ('0' + handle % 10); handle /= 10; } while (handle > 0);
    while (count > 0) into[at++] = digits[--count];
    into[at] = 0;
    return into;
}

static int near(const struct stat *file) {
    for (int i = 0; i < root_count; i++) if (file->st_dev == roots[i].dev) return 1;
    return 0; // another file system: nothing of the app's data is on it
}

/** A folder and all above it. The code's own is met before the app's, which holds it; own: 0 where not even that one counts. */
static int folder_allowed(long folder, int own) {
    long at = folder;
    int allowed = 0;
    for (int up = 0; up < DEEPEST; up++) {
        struct stat seen, top;
        if (CALL(__NR_fstat, at, &seen, 0, 0) < 0) break;
        if (own && same(&seen, &home)) { allowed = 1; break; }
        int inside = 0;
        for (int i = 0; i < root_count; i++) inside |= same(&seen, &roots[i]);
        if (inside) break;
        if (!near(&seen)) { allowed = 1; break; }
        long above = CALL(__NR_openat, at, "..", O_PATH | O_DIRECTORY | O_CLOEXEC, 0);
        if (above < 0) break;
        int end = CALL(__NR_fstat, above, &top, 0, 0) == 0 && top.st_ino == seen.st_ino && top.st_dev == seen.st_dev;
        if (at != folder) shut(at);
        at = above;
        if (end) { allowed = 1; break; } // the root of everything
    }
    if (at != folder) shut(at);
    return allowed;
}

/** A name inside a folder that is open as a handle: the code's settings are the one thing of its own outside its folder. */
static int name_allowed(long folder, const char *name) {
    struct stat seen;
    if (CALL(__NR_fstat, folder, &seen, 0, 0) < 0) return 0;
    if (same(&seen, &prefs)) return strncmp(name, prefix, prefix_length) == 0;
    return folder_allowed(folder, 1);
}

/** Where an open file really lies: its path into text (PATH_MAX bytes), its last part as *name. 0: it has no path. */
static int path_of(long file, char *text, char **name) {
    char link[32];
    long length = CALL(__NR_readlinkat, AT_FDCWD, by_handle(link, file), text, PATH_MAX - 1);
    if (length <= 0) return 0;
    text[length] = 0;
    // A pipe, a socket or shared memory: whoever opens one by a path took it from a process's list of handles.
    if (text[0] != '/' || strncmp(text, "/memfd:", 7) == 0) return 0;
    *name = strrchr(text, '/') + 1;
    return 1;
}

/** The folder of such a path, as a handle. */
static long folder_of(const char *text, char *name) {
    char first = *name;
    *name = 0;
    long folder = CALL(__NR_openat, AT_FDCWD, text, O_PATH | O_DIRECTORY | O_CLOEXEC, 0);
    *name = first;
    return folder;
}

/** An open file or folder, wherever the path to it went. text: PATH_MAX bytes to work with. */
static int file_allowed(long file, int writes, char *text) {
    struct stat seen;
    struct statfs system;
    char *name;
    long looked = CALL(__NR_fstat, file, &seen, 0, 0);
    // To a few places Android lets an app write without a look at them (the sockets that find names on the internet): their folder decides.
    if ((looked < 0 && looked != -EACCES) || CALL(__NR_fstatfs, file, &system, 0, 0) < 0 || !path_of(file, text, &name)) return 0;
    if (system.f_type == PROC_FS) return strcmp(name, "mem") != 0 && (!writes || strcmp(name, "comm") == 0);
    if (looked == 0 && S_ISDIR(seen.st_mode)) return folder_allowed(file, 1);
    if (looked == 0 && !near(&seen)) return 1;
    long folder = folder_of(text, name);
    if (folder < 0) return 0;
    int allowed = name_allowed(folder, name);
    shut(folder);
    return allowed;
}

// ---- The calls

/** Copies a path; its length, or what the kernel would answer. */
static long copied(char *to, const char *from) {
    if (!from) return -EFAULT;
    size_t length = strnlen(from, PATH_MAX);
    if (length == PATH_MAX) return -ENAMETOOLONG;
    if (length == 0) return -ENOENT;
    memcpy(to, from, length + 1);
    return (long) length;
}

/** The folder a path's last name is in, as a handle. text is a copy of the path and is cut; *name points into it. */
static long parent(int from, char *text, char **name) {
    size_t length = strlen(text);
    while (length > 1 && text[length - 1] == '/') text[--length] = 0;
    char *slash = strrchr(text, '/');
    *name = slash ? slash + 1 : text;
    if (!**name) return -EBUSY; // "/"
    if (strcmp(*name, ".") == 0 || strcmp(*name, "..") == 0) return -EINVAL;
    if (!slash) return CALL(__NR_openat, from, ".", O_PATH | O_DIRECTORY | O_CLOEXEC, 0);
    if (slash == text) return CALL(__NR_openat, from, "/", O_PATH | O_DIRECTORY | O_CLOEXEC, 0);
    *slash = 0;
    return CALL(__NR_openat, from, text, O_PATH | O_DIRECTORY | O_CLOEXEC, 0);
}

/** parent(), refused where the code may not make, move or remove a name. */
static long own_parent(int from, char *text, char **name) {
    long folder = parent(from, text, name);
    if (folder >= 0 && !name_allowed(folder, *name)) { shut(folder); return -EACCES; }
    return folder;
}

/** An existing file as a handle that can neither read nor write, refused where it is not the code's. */
static long own_file(int from, const char *path, int more, int writes, char *text) {
    long file = CALL(__NR_openat, from, path, O_PATH | O_CLOEXEC | more, 0);
    if (file >= 0 && !file_allowed(file, writes, text)) { shut(file); return -EACCES; }
    return file;
}

static long opened(int from, const char *path, int flags, int mode) {
    char text[PATH_MAX], link[32];
    int writes = (flags & O_ACCMODE) != O_RDONLY || (flags & O_TRUNC);
    if (!(flags & (O_CREAT | O_TRUNC | __O_TMPFILE)) || (flags & O_PATH)) {
        // Opening changes nothing here, so the file is judged once it is open.
        long file = CALL(__NR_openat, from, path, flags, mode);
        if (file >= 0 && !file_allowed(file, writes, text)) { shut(file); return -EACCES; }
        return file;
    }
    for (int i = 0; i < TRIES; i++) {
        long there = own_file(from, path, flags & O_NOFOLLOW, writes, text);
        if (there >= 0) {
            struct stat seen;
            long result = CALL(__NR_fstat, there, &seen, 0, 0);
            if (result == 0) {
                if ((flags & O_CREAT) && (flags & O_EXCL)) result = -EEXIST;
                else if (S_ISLNK(seen.st_mode)) result = -ELOOP;
                else result = CALL(__NR_openat, AT_FDCWD, by_handle(link, there), flags & ~(O_CREAT | O_EXCL | O_NOFOLLOW), mode);
            }
            shut(there);
            return result;
        }
        if (there != -ENOENT || !(flags & O_CREAT)) return there;
        char *name;
        long length = copied(text, path);
        if (length < 0) return length;
        if (text[length - 1] == '/') return -EISDIR;
        long folder = own_parent(from, text, &name);
        if (folder < 0) return folder;
        long made = CALL(__NR_openat, folder, name, flags | O_EXCL | O_NOFOLLOW, mode);
        shut(folder);
        if (made != -EEXIST || (flags & O_EXCL)) return made;
    }
    return -EACCES; // a link that leads nowhere
}

static long moved(int from, const char *old, int to, const char *new, unsigned flags) {
    char text[PATH_MAX], *name, other[NAME_MAX + 1];
    long length = copied(text, old);
    if (length < 0) return length;
    long source = own_parent(from, text, &name);
    if (source < 0) return source;
    size_t size = strlen(name);
    if (size > NAME_MAX) { shut(source); return -ENAMETOOLONG; }
    memcpy(other, name, size + 1);
    length = copied(text, new);
    long target = length < 0 ? length : own_parent(to, text, &name);
    long result = target;
    if (target >= 0) result = flags ? gate_call(__NR_renameat2, source, (long) other, target, (long) name, flags, 0)
                                    : CALL(__NR_renameat, source, other, target, name);
    shut(target);
    shut(source);
    return result;
}

/** A call on one name in a folder: made there and nowhere else. */
static long named(long number, int from, const char *path, long more, long last) {
    char text[PATH_MAX], *name;
    long length = copied(text, path);
    if (length < 0) return length;
    long folder = own_parent(from, text, &name);
    if (folder < 0) return folder;
    long result = CALL(number, folder, name, more, last);
    shut(folder);
    return result;
}

/** connect and bind: a socket's address may be a file, there already (connect) or made by the call (bind). */
static long addressed(long number, int socket, const void *address, socklen_t length) {
    union { struct sockaddr any; struct sockaddr_un file; char room[sizeof(struct sockaddr_storage)]; } copy;
    char text[PATH_MAX], link[32], *name = NULL;
    if (!address || length > sizeof copy || length < sizeof(sa_family_t)) return CALL(number, socket, 0, 0, 0);
    memset(&copy, 0, sizeof copy);
    memcpy(&copy, address, length);
    size_t before_path = offsetof(struct sockaddr_un, sun_path);
    if (copy.any.sa_family != AF_UNIX || length <= before_path || !copy.file.sun_path[0]) return CALL(number, socket, &copy, length, 0);
    if (length > sizeof copy.file) return -EINVAL;
    char path[sizeof copy.file.sun_path + 1];
    memcpy(path, copy.file.sun_path, length - before_path);
    path[length - before_path] = 0;
    long handle = number == __NR_bind ? own_parent(AT_FDCWD, path, &name) : own_file(AT_FDCWD, path, 0, 1, text);
    if (handle < 0) return handle;
    size_t size = strlen(by_handle(link, handle)), more = name ? strlen(name) + 1 : 0;
    long result = -ENAMETOOLONG;
    if (size + more < sizeof copy.file.sun_path) {
        memcpy(copy.file.sun_path, link, size);
        if (name) {
            copy.file.sun_path[size] = '/';
            memcpy(copy.file.sun_path + size + 1, name, more - 1);
        }
        copy.file.sun_path[size + more] = 0;
        result = CALL(number, socket, &copy, before_path + size + more + 1, 0);
    }
    shut(handle);
    return result;
}

/** Machine code from a file: never from the app's data, the code's own folder included. */
static long mapped(const long *a) {
    char text[PATH_MAX], *name;
    struct stat seen;
    if (CALL(__NR_fstat, a[4], &seen, 0, 0) == 0 && near(&seen)) {
        long folder = path_of(a[4], text, &name) ? folder_of(text, name) : -EACCES;
        int allowed = folder >= 0 && folder_allowed(folder, 0);
        shut(folder);
        if (!allowed) return -EACCES;
    }
    return gate_call(__NR_mmap, a[0], a[1], a[2], a[3], a[4], a[5]);
}

static long answer(long number, const long *a) {
    char text[PATH_MAX], link[32];
    long file, result;
    switch (number) {
        case __NR_openat: return opened((int) a[0], (const char *) a[1], (int) a[2], (int) a[3]);
        case __NR_mkdirat: return named(number, (int) a[0], (const char *) a[1], a[2], 0);
        case __NR_mknodat: return named(number, (int) a[0], (const char *) a[1], a[2], a[3]);
        case __NR_unlinkat: return named(number, (int) a[0], (const char *) a[1], a[2], 0);
        case __NR_renameat: return moved((int) a[0], (const char *) a[1], (int) a[2], (const char *) a[3], 0);
        case __NR_renameat2: return moved((int) a[0], (const char *) a[1], (int) a[2], (const char *) a[3], (unsigned) a[4]);
        case __NR_connect:
        case __NR_bind: return addressed(number, (int) a[0], (const void *) a[1], (socklen_t) a[2]);
        case __NR_mmap: return mapped(a);
        case __NR_inotify_add_watch: // a watch tells the names of the files in a folder
            file = own_file(AT_FDCWD, (const char *) a[1], (a[2] & IN_DONT_FOLLOW) ? O_NOFOLLOW : 0, 0, text);
            if (file < 0) return file;
            result = CALL(number, a[0], by_handle(link, file), a[2] & ~(long) IN_DONT_FOLLOW, 0);
            break;
        case __NR_truncate:
            file = own_file(AT_FDCWD, (const char *) a[0], 0, 1, text);
            if (file < 0) return file;
            result = CALL(number, by_handle(link, file), a[1], 0, 0);
            break;
        case __NR_fchmodat:
            file = own_file((int) a[0], (const char *) a[1], 0, 1, text);
            if (file < 0) return file;
            result = CALL(number, AT_FDCWD, by_handle(link, file), a[2], 0);
            break;
        case __NR_utimensat:
            if (!a[1]) return CALL(number, a[0], 0, a[2], a[3]); // a file that is open already
            file = own_file((int) a[0], (const char *) a[1], (a[3] & AT_SYMLINK_NOFOLLOW) ? O_NOFOLLOW : 0, 1, text);
            if (file < 0) return file;
            result = CALL(number, AT_FDCWD, by_handle(link, file), a[2], 0);
            break;
        default: return -ENOSYS;
    }
    shut(file);
    return result;
}

static void caught(int signal, siginfo_t *info, void *raw) {
    ucontext_t *at = raw;
    int mine = info->si_code == SYS_SECCOMP && info->si_errno == MINE;
    if (!mine && !(closing && info->si_code == SYS_SECCOMP)) { // Android's own filter, or a signal somebody sent
        if (before.sa_flags & SA_SIGINFO) before.sa_sigaction(signal, info, raw);
        else if (before.sa_handler != SIG_DFL && before.sa_handler != SIG_IGN) before.sa_handler(signal);
        else CALL(__NR_exit_group, 128 + signal, 0, 0, 0);
        return;
    }
#if defined(__aarch64__)
    long a[6];
    for (int i = 0; i < 6; i++) a[i] = (long) at->uc_mcontext.regs[i];
    at->uc_mcontext.regs[0] = (unsigned long) (mine ? answer((long) at->uc_mcontext.regs[8], a) : -ENOSYS);
#else
    greg_t *r = at->uc_mcontext.gregs;
    long a[6] = {r[REG_RDI], r[REG_RSI], r[REG_RDX], r[REG_R10], r[REG_R8], r[REG_R9]};
    r[REG_RAX] = mine ? answer(info->si_syscall, a) : -ENOSYS;
#endif
}

// ---- The filter

#define PUT(...) rules[count++] = (struct sock_filter) __VA_ARGS__
#define LOAD(field) PUT(BPF_STMT(BPF_LD | BPF_W | BPF_ABS, (unsigned) (field)))
#define END(what) PUT(BPF_STMT(BPF_RET | BPF_K, (unsigned) (what)))
#define UNLESS(value, skip) PUT(BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, (unsigned) (value), 0, skip))
#define ARG(i) (offsetof(struct seccomp_data, args) + 8 * (i)) // its lower half: both processors are little-endian
#define FAIL(error) (SECCOMP_RET_ERRNO | ((error) & SECCOMP_RET_DATA))

static long set_filter(void) {
    static const int judged[] = {
        __NR_openat, __NR_mkdirat, __NR_mknodat, __NR_unlinkat, __NR_renameat, __NR_renameat2, __NR_connect, __NR_bind, __NR_truncate,
        __NR_fchmodat, __NR_utimensat, __NR_inotify_add_watch,
    };
    static const int refused[] = {
        __NR_symlinkat, __NR_linkat, __NR_execve, __NR_execveat, __NR_ptrace, __NR_process_vm_readv, __NR_process_vm_writev, __NR_tkill,
        __NR_fchownat, __NR_setxattr, __NR_lsetxattr, __NR_removexattr, __NR_lremovexattr,
#ifdef __x86_64__
        __NR_chown, __NR_lchown,
#endif
    };
    // Whoever asks for one of these gets the answer of an older kernel and takes the way above.
    static const int unknown[] = {
        424 /* pidfd_send_signal */, 425 /* io_uring_setup */, 428 /* open_tree */, 434 /* pidfd_open */, 437 /* openat2 */,
        438 /* pidfd_getfd */, 452 /* fchmodat2 */, 463 /* setxattrat */, 466 /* removexattrat */, 467 /* open_tree_attr */,
        469 /* file_setattr */,
#ifdef __x86_64__
        __NR_open, __NR_creat, __NR_unlink, __NR_rmdir, __NR_rename, __NR_mkdir, __NR_mknod, __NR_link, __NR_symlink, __NR_chmod, __NR_utime,
        __NR_utimes, __NR_futimesat,
#endif
    };
    static const int signals[] = {__NR_kill, __NR_tgkill, __NR_rt_sigqueueinfo, __NR_rt_tgsigqueueinfo};
    struct sock_filter rules[192]; // about 140 are used
    unsigned short count = 0;
    uint64_t back = (uint64_t) (uintptr_t) gate_return;

    LOAD(offsetof(struct seccomp_data, arch));
    PUT(BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, ARCH, 1, 0));
    END(FAIL(ENOSYS));
    LOAD(offsetof(struct seccomp_data, instruction_pointer));
    UNLESS((uint32_t) back, 3);
    LOAD(offsetof(struct seccomp_data, instruction_pointer) + 4);
    UNLESS((uint32_t) (back >> 32), 1);
    END(SECCOMP_RET_ALLOW);
    LOAD(offsetof(struct seccomp_data, nr));
#ifdef __x86_64__
    PUT(BPF_JUMP(BPF_JMP | BPF_JGE | BPF_K, 0x40000000, 0, 1)); // the x32 numbers
    END(FAIL(ENOSYS));
#endif
    for (size_t i = 0; i < sizeof judged / sizeof *judged; i++) { UNLESS(judged[i], 1); END(SECCOMP_RET_TRAP | MINE); }
    for (size_t i = 0; i < sizeof refused / sizeof *refused; i++) { UNLESS(refused[i], 1); END(FAIL(EPERM)); }
    for (size_t i = 0; i < sizeof unknown / sizeof *unknown; i++) { UNLESS(unknown[i], 1); END(FAIL(ENOSYS)); }
    for (size_t i = 0; i < sizeof signals / sizeof *signals; i++) { // to itself only
        UNLESS(signals[i], 4);
        LOAD(ARG(0));
        UNLESS(getpid(), 1);
        END(SECCOMP_RET_ALLOW);
        END(FAIL(EPERM));
    }
    UNLESS(__NR_mmap, 6);
    LOAD(ARG(2));
    PUT(BPF_JUMP(BPF_JMP | BPF_JSET | BPF_K, PROT_EXEC, 0, 3));
    LOAD(ARG(3));
    PUT(BPF_JUMP(BPF_JMP | BPF_JSET | BPF_K, MAP_ANONYMOUS, 1, 0));
    END(SECCOMP_RET_TRAP | MINE);
    END(SECCOMP_RET_ALLOW);
    END(SECCOMP_RET_ALLOW);

    struct sock_fprog program = {count, rules};
    return syscall(__NR_seccomp, SECCOMP_SET_MODE_FILTER, SECCOMP_FILTER_FLAG_TSYNC, &program);
}

static int learn(const char *path, struct place *place) {
    struct stat seen;
    if (stat(path, &seen) || !S_ISDIR(seen.st_mode)) return 0;
    place->dev = seen.st_dev;
    place->ino = seen.st_ino;
    return 1;
}

/**
 * Every handle that was open before the gate stood. One that the code could not open now leads to /dev/null from here on: its number
 * stays taken, so whoever owns it can still close it. Pipes, sockets and shared memory have no path and stay. 0: not all were seen.
 */
static int looked_through(void) {
    char text[PATH_MAX], *name, *end;
    int nothing = open("/dev/null", O_RDWR | O_CLOEXEC);
    DIR *list = nothing < 0 ? NULL : opendir("/proc/self/fd");
    int all = list != NULL;
    while (all) {
        errno = 0;
        struct dirent *entry = readdir(list);
        if (!entry) { all = errno == 0; break; }
        long handle = strtol(entry->d_name, &end, 10);
        if (end == entry->d_name || *end) continue; // "." and ".."
        if (path_of(handle, text, &name) && !file_allowed(handle, 0, text)) all = dup3(nothing, (int) handle, O_CLOEXEC) >= 0;
    }
    if (list) closedir(list);
    if (nothing >= 0) close(nothing);
    return all;
}

const char *gate_close(const char *own, const char *settings, const char *settings_prefix, const char *const *app, int count) {
    if (count < 1 || count > GATE_ROOTS) return "the app's folders are not known";
    prefix_length = strlen(settings_prefix);
    if (prefix_length == 0 || prefix_length >= sizeof prefix) return "the settings have no name";
    memcpy(prefix, settings_prefix, prefix_length + 1);
    if (!learn(own, &home) || !learn(settings, &prefs)) return "the code's own folder is missing";
    for (root_count = 0; root_count < count; root_count++) if (!learn(app[root_count], &roots[root_count])) return "a folder of the app is missing";

    struct sigaction mine;
    memset(&mine, 0, sizeof mine);
    mine.sa_sigaction = caught;
    mine.sa_flags = SA_SIGINFO | SA_NODEFER;
    sigemptyset(&mine.sa_mask);
    closing = 1;
    if (sigaction(SIGSYS, &mine, &before)) return "the signal handler was refused";
    if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0)) return "no_new_privs was refused";
    long set = set_filter();
    closing = 0;
    if (set < 0) return "the system-call filter was refused";
    if (set > 0) return "a thread did not take the system-call filter";
    if (!looked_through()) return "the open files could not be looked through";

    // Believed only once it was seen to hold.
    int open_app = openat(AT_FDCWD, app[0], O_RDONLY | O_DIRECTORY | O_CLOEXEC);
    int refusal = errno;
    if (open_app >= 0) { close(open_app); return "the app's folder is still open"; }
    if (refusal != EACCES) return "the app's folder answers in another way than the gate";
    int open_own = openat(AT_FDCWD, own, O_RDONLY | O_DIRECTORY | O_CLOEXEC);
    if (open_own < 0) return "the code's own folder is closed too";
    close(open_own);
    return NULL;
}

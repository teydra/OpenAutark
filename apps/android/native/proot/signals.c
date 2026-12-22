/* Linked into proot, runs before its main: what runs in the phone's Linux gets the signals of an ordinary shell. An Android app has
 * SIGQUIT, SIGPIPE and SIGUSR1 blocked in every thread (ART, Runtime::BlockSignals) and SIGHUP ignored (its parent, zygote), and
 * every program it starts inherits both. SIGQUIT is how LinuxHome.stop ends proot with all it started: blocked, it never arrived, and
 * the programs stayed (seen on a plain Linux on 22 Dec 2026, where Java blocks SIGQUIT in the same way).
 * The kernel is asked itself: Android's sigprocmask keeps signal 32 blocked for its own timers, whatever one gives it
 * (bionic, filter_reserved_signals), and to glibc and musl inside that number means something of their own. */
#include <signal.h>
#include <sys/syscall.h>
#include <unistd.h>

__attribute__((constructor)) static void autark_signals(void) {
  unsigned long long none = 0; /* the kernel's own set: 64 signals */
  syscall(__NR_rt_sigprocmask, SIG_SETMASK, &none, (void *)0, sizeof none);
  signal(SIGHUP, SIG_DFL);
}

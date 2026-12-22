/* Linked into proot, runs before its main: what runs in the phone's Linux gets the signals of an ordinary shell. An Android app has
 * SIGQUIT, SIGPIPE and SIGUSR1 blocked in every thread (ART, Runtime::BlockSignals) and SIGHUP ignored (its parent, zygote), and
 * every program it starts inherits both. SIGQUIT is how LinuxHome.stop ends proot with all it started: blocked, it never arrived, and
 * the programs stayed (seen on a plain Linux on 22 Dec 2026, where Java blocks SIGQUIT in the same way). */
#include <signal.h>
#include <stddef.h>

__attribute__((constructor)) static void autark_signals(void) {
  sigset_t none;
  sigemptyset(&none);
  sigprocmask(SIG_SETMASK, &none, NULL);
  signal(SIGHUP, SIG_DFL);
}

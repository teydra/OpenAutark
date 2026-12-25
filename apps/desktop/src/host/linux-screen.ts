// Linux: the screen the app is started on. A PC with no screen at all (gap b5 G2: a server, monitors unplugged before boot, a lingering
// user session) gives each company a virtual one of its own: Xvfb (the package recommends xvfb), 1920x1080, no TCP. 12.1.16
// (25.12.2026): until then only the launcher's service started one, and it ended with the app. The wake helper, a restart, an update
// and a company another one opened kept its number, so what they started found no screen. Now every start of the app goes through the
// same sh text (appStart, linuxScreen), and the text decides anew:
//  * AUTARK_SCREEN marks a screen of ours; it always goes along with DISPLAY (main/linux-service.ts SERVICE_ENV). Who inherits both
//    belongs to a company that runs or ran on Xvfb: it gets a new one, also when a person has signed in to a real screen since.
//  * Any other DISPLAY is a person's (desktop, ssh -X, xvfb-run) and stays as it is, also a dead one: on Xvfb the company would
//    hold its single-instance lock and show its window where nobody looks.
//  * Neither: a virtual screen only when there is no real one (`real`), as before. Without Xvfb the app starts as before.
// Companies never share a virtual screen: the agents of one would see the other's windows and type into them.
// The text is one line without a single quote, a backslash or a percent sign: it also stands in a systemd unit (launcher-tasks.ts).
// Owns: that text and the app's start command. Never: decides whether or with which arguments the app starts.

/** `real`: whether there is a screen that is not one of ours. An X server counts by its live socket, unless its lock file names an Xvfb;
 *  what cannot be read counts as a real screen. (`p` is the path of a line of /proc/net/unix, then the server's process.) */
const REAL_SCREEN = [
  'real() { [ -n "$DISPLAY$WAYLAND_DISPLAY" ] && return 0;',
  'ls "${XDG_RUNTIME_DIR:-/nonexistent}"/wayland-* >/dev/null 2>&1 && return 0;',
  'for s in /tmp/.X11-unix/X*; do [ -e "$s" ] || continue;',
  'if [ -r /proc/net/unix ]; then l=; while read -r r r r r r r r p; do if [ "$p" = "$s" ]; then l=1; break; fi; done </proc/net/unix; [ -n "$l" ] || continue; fi;',
  'p=; c=; { read -r p <"/tmp/.X${s##*/X}-lock"; read -r c <"/proc/$p/comm"; } 2>/dev/null;',
  '[ "$c" = Xvfb ] || return 0; done; return 1; };',
].join(' ');

/** Xvfb on the first number from :99 that is really ours: two companies may start at the same moment, and then the lock file names the
 *  other one's. The loop beside it ends Xvfb after the app ($$ is the app's process: it takes this shell's place), because nothing else
 *  does outside the launcher's service, and touches the lock file once an hour: /tmp is cleaned of old files. */
const OWN_SCREEN = [
  'own=; if [ -n "$DISPLAY" ] && [ "$DISPLAY" = "$AUTARK_SCREEN" ]; then own=1; unset DISPLAY; fi; unset AUTARK_SCREEN;',
  'if { [ -n "$own" ] || ! real; } && command -v Xvfb >/dev/null 2>&1; then',
  'n=99; t=0; p=; x=none;',
  'while [ "$p" != $x ] && [ $t -lt 9 ]; do t=$((t+1));',
  'while [ -e /tmp/.X$n-lock ] || [ -e /tmp/.X11-unix/X$n ]; do n=$((n+1)); done;',
  'Xvfb :$n -screen 0 1920x1080x24 -nolisten tcp >/dev/null 2>&1 & x=$!;',
  'i=0; p=; while [ "$p" != $x ] && [ $i -lt 100 ] && kill -0 $x 2>/dev/null; do sleep 0.1; i=$((i+1)); p=; { read -r p </tmp/.X$n-lock; } 2>/dev/null; done;',
  'if [ "$p" != $x ]; then kill $x 2>/dev/null; n=$((n+1)); fi; done;',
  'if [ "$p" = $x ]; then',
  'i=0; while [ ! -S /tmp/.X11-unix/X$n ] && [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done;',
  'export DISPLAY=:$n AUTARK_SCREEN=:$n;',
  '( i=0; while kill -0 $$; do sleep 5; i=$((i+1)); if [ $i -ge 720 ]; then i=0; touch -c /tmp/.X$n-lock; fi; done;',
  'c=; read -r c </proc/$x/comm; if [ "$c" = Xvfb ]; then kill $x; fi ) >/dev/null 2>&1 &',
  'fi; fi;',
].join(' ');

/** The sh text that belongs right before the `exec` of the app. `first`: what a start does before the choice; it can ask `real`. */
export const linuxScreen = (first = ''): string => [REAL_SCREEN, first, OWN_SCREEN].filter(Boolean).join(' ');

/** The command that starts the app (Linux: on a screen that exists; the app takes the shell's place and keeps its process id). */
export function appStart(file: string, args: readonly string[], platform: string = process.platform): [string, string[]] {
  return platform === 'linux' ? ['/bin/sh', ['-c', `${linuxScreen()} exec "$@"`, 'sh', file, ...args]] : [file, [...args]];
}

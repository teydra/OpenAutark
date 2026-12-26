// Linux: the screen the app is started on. A PC with no screen at all (gap b5 G2: a server, monitors unplugged before boot, a lingering
// user session) gives each company a virtual one of its own: Xvfb (the package recommends xvfb), 1920x1080, no TCP. 12.1.16
// (25.12.2026): until then only the launcher's service started one, and it ended with the app. The wake helper, a restart, an update
// and a company another one opened kept its number, so what they started found no screen. Now every start of the app goes through the
// same sh text (appStart, linuxScreen), and the text decides anew:
//  * AUTARK_SCREEN marks a screen of ours; it always goes along with DISPLAY (main/linux-service.ts SERVICE_ENV). Who inherits both
//    belongs to a company that runs or ran on Xvfb: it gets a new one, also when a person has signed in to a real screen since.
//  * Any other DISPLAY is a person's (desktop, ssh -X, xvfb-run) and stays as it is, also a dead one: on Xvfb the company would
//    hold its single-instance lock and show its window where nobody looks.
//  * Neither: a virtual screen, unless this user is signed in to a desktop (`real`): then the app starts without one and fails, and the
//    launcher's service starts it again 30 s later, with the DISPLAY the desktop has named by then. A login screen, and another user's
//    desktop, are not this user's to show a window on: who signs in later takes the company along (main/linux-service.ts takeScreen).
//    Without Xvfb the app starts as before.
// Companies never share a virtual screen: the agents of one would see the other's windows and type into them. Each has a key of its own
// (12.1.25), in a file only this user can read; XAUTHORITY names it and goes along with DISPLAY and AUTARK_SCREEN.
// The text is one line without a single quote, a backslash or a percent sign: it also stands in a systemd unit (launcher-tasks.ts).
// Owns: that text and the app's start command. Never: decides whether or with which arguments the app starts.

/** `real`: whether this user has a screen that is not one of ours: named in the environment, a Wayland socket of their own, or a graphical
 *  session at logind that is not ending (a lingering program keeps one open as `closing`). An X server's socket says nothing: it may be the
 *  login screen's or another user's. No logind, no answer: no screen. (show-user prints `Sessions=2 5`, one word per round; an empty
 *  name would ask for the session this start runs in, which may be another user's.) */
const REAL_SCREEN = [
  'real() { [ -n "$DISPLAY$WAYLAND_DISPLAY" ] && return 0;',
  'ls "${XDG_RUNTIME_DIR:-/nonexistent}"/wayland-* >/dev/null 2>&1 && return 0;',
  'for s in $(loginctl show-user "$(id -u)" -p Sessions 2>/dev/null); do',
  's="${s#Sessions=}"; [ -n "$s" ] || continue;',
  'case "$(loginctl show-session "$s" -p Type -p State 2>/dev/null)" in',
  '*State=closing*) ;; *Type=x11*|*Type=wayland*) return 0;; esac; done; return 1; };',
].join(' ');

/** sh that writes these bytes; it has no other way to: a zero byte fits into no variable, and the text has no backslash. */
const bytes = (...parts: Array<string | number[]>): string =>
  `echo ${Buffer.concat(parts.map((part) => (typeof part === 'string' ? Buffer.from(part) : Buffer.from(part)))).toString('base64')} | base64 -d`;
const COOKIE = 'MIT-MAGIC-COOKIE-1';
const cookie: Array<string | number[]> = [[0, COOKIE.length], COOKIE, [0, 16]];

/** `key`: makes the key file of screen :$n and names it in `$k`, and in `$d` what is removed with the screen; it fails when the file is not
 *  whole. The file lies in the user's own runtime folder under the name KDE gives its own there, xauth_: a snap program, as Ubuntu's Firefox
 *  is one, may read no other name of ours in that folder, and nothing of ours in a folder below it. Where there is no such folder, or one made
 *  by hand that is another user's or that others can write in, it lies in one of its own in /tmp (no snap program sees that: each has its own
 *  /tmp). So in both nobody else can put a file in the key's place. Its format (libXau): family, address, number, kind and key, each but the
 *  family with its length before it, two bytes, the high one first. The key stands in it twice (`half`: from the number on): for any address
 *  (family ffff), which most programs take and which outlives a new name of the PC, and for this PC's name (family 0100), because
 *  python-xlib, and with it pyautogui, takes no other. It never stands on a command line: others read those. (`c` is unset first: a variable
 *  that came with the environment would hand it on.) */
const SCREEN_KEY = [
  `size() { ${bytes(Array.from({ length: 65 }, (_, size) => size))} | tail -c +$(($1+1)) | head -c 1; };`, // a PC's name has at most 64
  `half() { ${bytes([0])}; size \${#n}; echo $n | head -c \${#n}; ${bytes(...cookie)}; echo $c | base64 -d; };`,
  'key() { unset c; [ "$XDG_RUNTIME_DIR" = "/run/user/$(id -u)" ] && [ -O "$XDG_RUNTIME_DIR" ] &&',
  'case "$(ls -ld "$XDG_RUNTIME_DIR")" in drwx?-??-*) ;; *) false;; esac && d=$(mktemp "$XDG_RUNTIME_DIR/xauth_XXXXXX") && k=$d ||',
  '{ d=$(mktemp -d /tmp/autark-screen.XXXXXX) && k=$(mktemp "$d/XXXXXX"); } &&',
  'c=$(head -c 16 /dev/urandom | base64) && h=$(uname -n) && {',
  `${bytes([0xff, 0xff, 0, 0])}; half; ${bytes([1, 0, 0])}; size \${#h}; echo "$h" | head -c \${#h}; half;`,
  '} >"$k" && [ "$(wc -c <"$k")" -eq $((88+${#h}+2*${#n})) ]; };',
].join(' ');

/** Xvfb on the first number from :99 that is really ours: two companies may start at the same moment, and then the lock file names the
 *  other one's. Its key is there before it starts, because Xvfb reads it with the first program that connects; no key, no screen. The loop
 *  beside it ends Xvfb after the app ($$ is the app's process: it takes this shell's place), because nothing else does outside the
 *  launcher's service, and touches the lock file and the key once an hour: /tmp and the runtime folder may be cleaned of old files. (The key
 *  only as read: Xvfb reads a changed one anew.) When the loop is ended itself, as with that service, the screen and its key go together
 *  (`end`); a terminal that closes does not end it (HUP), so it sees whether the app went with that terminal. */
const OWN_SCREEN = [
  SCREEN_KEY,
  'own=; if [ -n "$DISPLAY" ] && [ "$DISPLAY" = "$AUTARK_SCREEN" ]; then own=1; unset DISPLAY XAUTHORITY; fi; unset AUTARK_SCREEN;',
  'if { [ -n "$own" ] || ! real; } && command -v Xvfb >/dev/null 2>&1; then',
  'n=99; t=0; p=; x=none;',
  'while [ "$p" != $x ] && [ $t -lt 9 ]; do t=$((t+1));',
  'while [ -e /tmp/.X$n-lock ] || [ -e /tmp/.X11-unix/X$n ]; do n=$((n+1)); done;',
  'key 2>/dev/null || { rm -rf "$d"; break; };',
  'Xvfb :$n -screen 0 1920x1080x24 -nolisten tcp -auth "$k" >/dev/null 2>&1 & x=$!;',
  'i=0; p=; while [ "$p" != $x ] && [ $i -lt 100 ] && kill -0 $x 2>/dev/null; do sleep 0.1; i=$((i+1)); p=; { read -r p </tmp/.X$n-lock; } 2>/dev/null; done;',
  'if [ "$p" != $x ]; then kill $x 2>/dev/null; rm -rf "$d"; n=$((n+1)); fi; done;',
  'if [ "$p" = $x ]; then',
  'i=0; while [ ! -S /tmp/.X11-unix/X$n ] && [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done;',
  'export DISPLAY=:$n AUTARK_SCREEN=:$n XAUTHORITY="$k";',
  '( end() { c=; read -r c </proc/$x/comm; if [ "$c" = Xvfb ]; then kill $x; fi; rm -rf "$d"; }; trap end EXIT; trap exit TERM; trap "" HUP;',
  'i=0; while kill -0 $$; do sleep 5; i=$((i+1)); if [ $i -ge 720 ]; then i=0; touch -c /tmp/.X$n-lock; touch -a -c "$k"; fi; done ) >/dev/null 2>&1 &',
  'fi; fi;',
].join(' ');

/** The sh text that belongs right before the `exec` of the app. `first`: what a start does before the choice; it can ask `real`. */
export const linuxScreen = (first = ''): string => [REAL_SCREEN, first, OWN_SCREEN].filter(Boolean).join(' ');

/** The command that starts the app (Linux: on a screen that exists; the app takes the shell's place and keeps its process id). */
export function appStart(file: string, args: readonly string[], platform: string = process.platform): [string, string[]] {
  return platform === 'linux' ? ['/bin/sh', ['-c', `${linuxScreen()} exec "$@"`, 'sh', file, ...args]] : [file, [...args]];
}

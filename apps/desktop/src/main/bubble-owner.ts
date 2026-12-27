// One floating bubble per person on this PC. Every company runs its own app process, so Electron's single-instance lock
// holds one company only; the bubble (float-bar-window.ts) and its global shortcut belong to the first company that
// gets this lock: a local socket the OS frees when its process ends (a named pipe on Windows, an abstract socket on
// Linux). A company that finds it held connects and waits; that connection closing is its turn to try again, a slow
// retry covers anything else. Every company shows the bubble's icon; a click or pull in a waiting company asks the
// holder ("take\n"), the holder closes its bubble (onLose) and lets go. A holder whose bubble fails to open lets go too.
// macOS: a socket file survives a crash and removing a stale one races (two bubbles), so macOS takes an flock instead:
// open(2) with O_EXLOCK|O_NONBLOCK (0x20; EWOULDBLOCK while held) on a fixed file in the person's Library, kept open
// while this company holds the bubble; the kernel lets go on quit, kill or crash (O_CLOEXEC: no child inherits it). The
// file is never removed. A waiting company tries again every 2 s. A click there asks over a second file beside the lock
// ("<lock>.ask", written anew with each ask): the holder looks at its time twice a second, closes its bubble and lets go.
// No locks on the file system (EOPNOTSUPP, some network homes) or another platform: the first company alone shows the
// bubble. A Wayland session shows none (runsOnWayland): Electron cannot place it and GNOME takes it for the app's window.
// Owns: who shows the bubble – the lock, the wait for it, and where there is none. Never: opens the bubble itself, reads
// a company's data, removes files.

import { createHash } from 'node:crypto';
import { closeSync, constants, mkdirSync, openSync, unwatchFile, watchFile, writeSync, type Stats } from 'node:fs';
import net from 'node:net';
import path from 'node:path';

/**
 * Electron draws this app's windows over Wayland itself (`ozone`: app.commandLine.getSwitchValue('ozone-platform')).
 * It is how Electron really runs, not the session: before our code it writes the display server it took into that switch,
 * and one given at start stays – so --ozone-platform=x11 (XWayland) on a Wayland session keeps the bubble.
 */
export function runsOnWayland(platform: string, ozone: string): boolean {
  return platform === 'linux' && ozone === 'wayland';
}

/** The slow retry while another company holds the lock (the closing connection is the fast way). */
export const BUBBLE_RETRY_MS = 15_000;
/** macOS: how often a waiting company tries the file lock again (no socket tells it the holder went). */
export const BUBBLE_POLL_MS = 2_000;
/** How long a click or pull waits for the holder's answer; then the caller says why nothing came (macOS before 0.3.76 never answers). */
export const BUBBLE_TAKE_MS = 5_000;
const ASK_TRY_MS = 200; // macOS, after an ask: how often the asker tries the lock
const ASK_AGAIN_MS = 1_000; // … and writes its request again (the holder may just have changed)
const ASK_LOOK_MS = 500; // macOS: how often the holder looks at the request file
const SOON_MS = 150; // after the holder went away: listen is atomic, so several waiters at once are fine
/** XNU sys/fcntl.h: open with an exclusive flock(2) lock, taken atomically with the open. Node names no constant for it. */
export const O_EXLOCK = 0x20;

export interface BubbleLockScope {
  platform: NodeJS.Platform;
  /** The person's home folder: one lock per person (named pipes are seen by every user of the PC). */
  home: string;
  /** The product's name; a development run gets a lock of its own, so it never takes the installed app's bubble. */
  product: string;
  packaged: boolean;
}

/**
 * The lock's address for this person and product: the same for every company, different for anyone else.
 * Windows: a named pipe; Linux: an abstract socket; macOS: an absolute file path in the person's Library for an flock
 * (isLockFile). null on any other platform: there the first company alone shows the bubble, as before.
 */
export function bubbleLockAddress(scope: BubbleLockScope): string | null {
  if (scope.platform !== 'win32' && scope.platform !== 'linux' && scope.platform !== 'darwin') return null;
  const who = scope.platform === 'win32' ? scope.home.toLowerCase() : scope.home;
  const hash = createHash('sha256').update(`${scope.product}\n${scope.packaged ? 'app' : 'dev'}\n${who}`).digest('hex').slice(0, 20);
  const name = `autark-bubble-${hash}`;
  if (scope.platform === 'win32') return `\\\\.\\pipe\\${name}`;
  // macOS: Application Support is the person's own (~/Library is 0700) and never cleaned by the system, unlike $TMPDIR
  // or Caches – a lock file removed under a holder would let a second company lock a new one. Beside the companies'
  // folders, never inside one: a company's backup, restore or removal must not touch it.
  if (scope.platform === 'darwin') return path.posix.join(scope.home, 'Library', 'Application Support', `${scope.product} Bubble`, `${name}.lock`);
  return `\0${name}`; // Linux abstract: no file, gone with the process
}

/** A macOS lock file (an absolute path), not a socket address (a Windows pipe "\\.\pipe\…" or a Linux "\0…"). */
export function isLockFile(address: string): boolean {
  return address.startsWith('/');
}

export interface BubbleLock {
  /** This process holds the bubble. */
  readonly owned: boolean;
  /** Another company held it at the last try. */
  readonly held: boolean;
  /** This process holds it and another company waits, which takes it over when this one ends. macOS: always false, the holder of an flock never hears who waits. */
  readonly waited: boolean;
  /** Asks the holder to hand the bubble over to this company, or tries at once when it is free (false: owned already, or gone). */
  take(): boolean;
  /** Lets the lock go (the app quits): the next company waiting takes it over; a waiter stops waiting. */
  dispose(): void;
}

export interface BubbleLockOptions {
  /** From bubbleLockAddress: a named pipe, an abstract socket or (macOS) a lock file that is never removed. */
  address: string;
  /** Called when this process got the lock: open the bubble now. If it throws, the lock goes back and is tried again later. */
  onOwn(): void;
  /** macOS: the file system takes no lock (EOPNOTSUPP); no more tries – the caller keeps the first-company rule. */
  onUnsupported?(): void;
  /** The holder handed the bubble to a company that asked (take): close it here. The lock is let go after this. */
  onLose?(): void;
  log(line: string): void;
  retryMs?: number;
  /** macOS: how often a waiting company tries again (BUBBLE_POLL_MS). */
  pollMs?: number;
}

/** Tries to take the lock now and, while another company holds it, waits for its turn. */
export function holdBubbleLock(options: BubbleLockOptions): BubbleLock {
  if (isLockFile(options.address)) return holdFileLock(options);
  const { address, log } = options;
  const retryMs = options.retryMs ?? BUBBLE_RETRY_MS;
  let disposed = false;
  let owned = false;
  let server: net.Server | null = null;
  let probe: net.Socket | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const waiters = new Set<net.Socket>();
  let wanted = false; // take() was asked: say so to the holder once connected
  let ask: (() => void) | null = null;

  const later = (ms: number) => {
    if (disposed || owned) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; tryHold(); }, ms);
  };

  /** Closes the server and tells every waiting company at once. */
  const release = () => {
    for (const socket of waiters) socket.destroy();
    waiters.clear();
    server?.close();
    server = null;
    owned = false;
  };

  const tryHold = () => {
    if (disposed || owned || server || probe) return;
    const candidate = net.createServer((socket) => {
      // a company waiting for its turn: it hears nothing, only the close when this process ends
      waiters.add(socket);
      socket.on('error', () => undefined);
      socket.on('close', () => waiters.delete(socket));
      socket.on('data', (chunk) => { if (owned && server === candidate && String(chunk).includes('take')) handOver(); });
    });
    server = candidate;
    candidate.on('error', (error: NodeJS.ErrnoException) => {
      if (server !== candidate) return; // released already
      if (owned) { log(`bubble lock: ${error.code ?? error.message}`); return; }
      server = null;
      candidate.close();
      if (disposed) return;
      if (error.code === 'EADDRINUSE') wait();
      else { log(`bubble lock not taken: ${error.code ?? error.message}`); later(retryMs); }
    });
    candidate.listen(address, () => {
      if (disposed || server !== candidate) { candidate.close(); return; }
      owned = true; wanted = false;
      if (timer) { clearTimeout(timer); timer = null; }
      log('bubble lock held: this company shows the bubble');
      try {
        options.onOwn();
      } catch (error) {
        // no bubble here: the lock must not stay with a company that shows none
        log(`bubble not opened, lock let go: ${error instanceof Error ? error.message : 'error'}`);
        release();
        later(retryMs);
      }
    });
  };

  /** A waiting company asked for the bubble: close it here, let the lock go (the asker hears the close), wait again later. */
  const handOver = () => {
    log('bubble handed over to the company that asked');
    release();
    try { options.onLose?.(); } catch (error) { log(`bubble not closed: ${error instanceof Error ? error.message : 'error'}`); }
    later(retryMs);
  };

  /** Another company holds it: stay connected until that connection closes. */
  const wait = () => {
    let connected = false;
    let refused = false;
    const socket = net.connect(address);
    probe = socket;
    socket.on('connect', () => {
      connected = true;
      ask = () => { socket.write('take\n'); };
      log('bubble lock held by another company: waiting');
      if (wanted) ask();
    });
    socket.on('data', () => undefined);
    socket.on('error', (error: NodeJS.ErrnoException) => { refused = !connected && (error.code === 'ECONNREFUSED' || error.code === 'ENOENT'); });
    socket.on('close', () => {
      if (probe === socket) { probe = null; ask = null; }
      if (disposed || owned) return;
      if (connected) { later(SOON_MS); return; } // the holder quit, died or let go
      later(refused ? SOON_MS * 4 : retryMs); // the holder is just going or the pipe is busy: once more soon
    });
  };

  tryHold();
  return {
    get owned() { return owned; },
    get held() { return !owned && ask !== null; },
    get waited() { return owned && waiters.size > 0; },
    take: () => {
      if (disposed || owned) return false;
      wanted = true;
      if (ask) ask();
      else if (!probe && !server) { if (timer) { clearTimeout(timer); timer = null; } tryHold(); } // between tries: try now
      return true;
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      if (timer) { clearTimeout(timer); timer = null; }
      probe?.destroy();
      probe = null;
      release(); // the waiting companies hear it at once
    },
  };
}

/** The open(2) error codes that mean "another descriptor holds the lock" and "this file system takes no lock". */
function lockError(error: unknown): 'held' | 'unsupported' | string {
  const { code, errno } = error as NodeJS.ErrnoException;
  if (code === 'EAGAIN' || code === 'EWOULDBLOCK') return 'held'; // macOS: EWOULDBLOCK == EAGAIN (35)
  if (code === 'ENOTSUP' || code === 'EOPNOTSUPP' || errno === -102) return 'unsupported'; // darwin EOPNOTSUPP 102 has no libuv name
  return code ?? (error instanceof Error ? error.message : 'error');
}

/** macOS: the lock is an flock on a file descriptor this process keeps open while it holds the bubble; asks come over a file. */
function holdFileLock(options: BubbleLockOptions): BubbleLock {
  const { address: file, log } = options;
  const retryMs = options.retryMs ?? BUBBLE_RETRY_MS;
  const pollMs = options.pollMs ?? BUBBLE_POLL_MS;
  const flags = constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK | O_EXLOCK;
  let disposed = false;
  let fd: number | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let waiting = false;
  let lastError = '';
  const askFile = `${file}.ask`;
  let askUntil = 0; // take() was asked: short tries until then
  let askedAt = 0;

  const later = (ms: number) => {
    if (disposed || fd !== null) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; tryHold(); }, ms);
  };
  /** Closing the descriptor is what lets the lock go; the file stays. */
  const release = () => {
    if (fd === null) return;
    unwatchFile(askFile, onAsk);
    const held = fd;
    fd = null;
    try { closeSync(held); } catch { /* closed already */ }
  };
  const ask = () => {
    if (Date.now() - askedAt < ASK_AGAIN_MS) return;
    askedAt = Date.now();
    try {
      const to = openSync(askFile, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o600);
      try { writeSync(to, `${process.pid} ${askedAt}\n`); } finally { closeSync(to); }
    } catch (error) { log(`bubble not asked for: ${lockError(error)}`); }
  };
  /** Another company wrote its request: close the bubble here, then let the lock go; the asker tries it several times a second. */
  function onAsk(now: Stats, before: Stats): void {
    if (fd === null || disposed || !now.mtimeMs || now.mtimeMs === before.mtimeMs) return; // 0: there is no such file yet
    log('bubble handed over to the company that asked');
    try { options.onLose?.(); } catch (error) { log(`bubble not closed: ${error instanceof Error ? error.message : 'error'}`); }
    release();
    later(Math.max(pollMs, ASK_TRY_MS * 5));
  }

  const tryHold = () => {
    if (disposed || fd !== null) return;
    let opened: number;
    try {
      mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      opened = openSync(file, flags, 0o600);
    } catch (error) {
      const kind = lockError(error);
      if (kind === 'held') {
        if (!waiting) { waiting = true; log('bubble lock held by another company: waiting'); }
        if (Date.now() < askUntil) { ask(); later(Math.min(pollMs, ASK_TRY_MS)); } else later(pollMs);
      } else if (kind === 'unsupported') {
        log('bubble lock: this file system takes no lock, the first company alone shows the bubble');
        disposed = true;
        options.onUnsupported?.();
      } else {
        waiting = false;
        if (kind !== lastError) { lastError = kind; log(`bubble lock not taken: ${kind}`); }
        later(retryMs);
      }
      return;
    }
    fd = opened;
    waiting = false;
    lastError = '';
    askUntil = 0;
    watchFile(askFile, { interval: ASK_LOOK_MS, persistent: false }, onAsk); // from now on: an ask of before is not news
    log('bubble lock held: this company shows the bubble');
    try {
      options.onOwn();
    } catch (error) {
      // no bubble here: the lock must not stay with a company that shows none
      log(`bubble not opened, lock let go: ${error instanceof Error ? error.message : 'error'}`);
      release();
      later(retryMs);
    }
  };

  tryHold();
  return {
    get owned() { return fd !== null; },
    get held() { return waiting; },
    get waited() { return false; },
    take: () => {
      if (disposed || fd !== null) return false;
      askUntil = Date.now() + BUBBLE_TAKE_MS;
      askedAt = 0;
      if (timer) { clearTimeout(timer); timer = null; }
      tryHold();
      return true;
    },
    dispose: () => {
      if (disposed && fd === null) return;
      disposed = true;
      if (timer) { clearTimeout(timer); timer = null; }
      release();
    },
  };
}

// 2.1.87 (cloud PCs): the headless host's power signal. No OS tells a headless runtime that it slept: a Claude Code cloud
// VM pauses a few minutes after a turn and may resume much later with the same process, whose sockets are dead while its
// timers just go on. A timer here that sees far more time pass than its interval (the process was frozen), or the wall
// clock move apart from the monotonic one (the clock was stepped after a resume, or set back), says 'resume' – and
// devices/connect.ts reconnects the meeting server at once instead of after its backoff or the 60 s watchdog.
// A resume whose clock did not move (measured on a cloud VM: the snapshot came back 30 min behind and stayed so) shows
// no jump; the session's SessionStart hook (resources/cloud/session-start.sh) sends SIGUSR2 then, which cli.ts passes to
// resume() here.
// Owns: the jump rule and the listener set behind host-node's onPower. Never: reconnects anything itself.

import type { PowerEvent } from '../shared/api/host-bridge.ts';

/** How often the watch looks; its timer never keeps the process alive. */
export const WATCH_MS = 15_000;
/** More than this beyond the interval (or between the two clocks) is a pause or a clock step, not a busy event loop. */
export const JUMP_MS = 30_000;

export interface WatchClock {
  /** Wall time (Date.now). */
  wall(): number;
  /** Monotonic time (performance.now). */
  mono(): number;
  /** A repeating timer; returns its stop. */
  every(fn: () => void, ms: number): () => void;
}

const systemClock: WatchClock = {
  wall: () => Date.now(),
  mono: () => performance.now(),
  every: (fn, ms) => {
    const handle = setInterval(fn, ms);
    handle.unref?.();
    return () => clearInterval(handle);
  },
};

/** One tick's verdict: either clock ran far past the interval, or wall and monotonic time moved apart. */
export function jumped(wallDelta: number, monoDelta: number, interval = WATCH_MS, jump = JUMP_MS): boolean {
  return wallDelta - interval > jump || monoDelta - interval > jump || Math.abs(wallDelta - monoDelta) > jump;
}

export interface PowerWatch {
  /** host-node's onPower: the watch runs while anyone listens. */
  onPower(listener: (event: PowerEvent) => void): () => void;
  /** 'resume' now (SIGUSR2 from the SessionStart hook). */
  resume(): void;
}

export function createPowerWatch(clock: WatchClock = systemClock, interval = WATCH_MS): PowerWatch {
  const listeners = new Set<(event: PowerEvent) => void>();
  let stop: (() => void) | undefined;
  let last = { wall: 0, mono: 0 };
  const read = () => ({ wall: clock.wall(), mono: clock.mono() });
  const emit = (event: PowerEvent) => {
    for (const listener of [...listeners]) {
      try { listener(event); } catch { /* one listener's error stays its own */ }
    }
  };
  const tick = () => {
    const now = read();
    const moved = jumped(now.wall - last.wall, now.mono - last.mono, interval);
    last = now;
    if (moved) emit('resume');
  };
  return {
    onPower(listener) {
      listeners.add(listener);
      if (!stop) {
        last = read();
        stop = clock.every(tick, interval);
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size || !stop) return;
        stop();
        stop = undefined;
      };
    },
    resume: () => emit('resume'),
  };
}

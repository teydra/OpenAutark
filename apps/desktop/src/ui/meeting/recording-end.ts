// 7.1.36: hanging up stops capture now. But a piece or its answer may still be on the way, and the PC can
// only take it while the call is running with its sign up. Hold just the word to the PC (lost-pc.ts) for the
// last pieces, including one retry after 5 s. A broken recorder must never hold a hang-up indefinitely.
// Owns: the end shared by Stop, the call disappearing here and this device leaving. Never: holds a microphone open.

import type { rpc } from '../lib/rpc.ts';
import { RecordingFeed } from './recording-feed.ts';
import { recordingPieces } from './recording-pieces.ts';

const DRAIN_MS = 7_000;
// The speakers' own files get what time is left after the sound and speech; on the way out they must leave room for the stop.
const TRACKS_WAIT_MS = 10_000;
const TRACKS_LEAVING_MS = 5_000;
const active = new Map<string, () => Promise<void>>();

interface RecordingWindow {
  call: typeof rpc.call;
  /** Stop taking sound now; answer with the time actually recorded once the browser sent its last piece. */
  end(): Promise<number>;
  close(): void;
  ended(): void;
  tellEnd(error: unknown): void;
}

/** Nothing to wait for on an ordinary call, or with an older PC that does not take numbered pieces. */
export function beforeLeaving(callId: string): Promise<void> | undefined {
  return active.get(callId)?.();
}

export function recordingEnd(callId: string, id: string, numbered: boolean | undefined, window: RecordingWindow) {
  let stopping = false;
  let failed: { error: unknown } | undefined;
  let flushed = false;
  let reported = false;
  const report = (error: unknown) => { if (!reported) { reported = true; window.tellEnd(error); } };
  const forget = () => { if (active.get(callId) === leave) active.delete(callId); };
  const feed = new RecordingFeed({
    ...recordingPieces(window.call, id, numbered),
    failed: (error) => {
      if (stopping) { failed = { error }; return; } // the end already owns the last pieces, not the next recording's Stop
      stopping = true;
      forget();
      window.ended();
      window.close();
      report(error);
    },
  });
  const drain = async (left: boolean) => {
    window.ended();
    const durationMs = await window.end();
    await feed.end();
    flushed = !failed;
    if (failed) {
      // The PC may still be recording after the last piece lost its way. Do not mask the first error with its answer.
      feed.dropTracks();
      const short = await feed.tracksEnd(0);
      if (numbered || !left) void window.call('calls.recordStop', { id, ...(numbered && short.length ? { short } : {}) }).catch(() => undefined);
      throw failed.error;
    }
    const short = await feed.tracksEnd(TRACKS_WAIT_MS);
    if (numbered || !left) await window.call('calls.recordStop', { id, ...(numbered ? { durationMs, ...(short.length ? { short } : {}) } : {}) });
  };
  // Set the shared promise before ending the local recording: a signal can run the other end in the same stack.
  let done: Promise<void> | undefined;
  function finish(left: boolean): Promise<void> {
    if (stopping) return done ?? Promise.resolve();
    stopping = true;
    let settle!: (result: Promise<void>) => void;
    done = new Promise<void>((resolve) => { settle = resolve; });
    void done.then(forget, forget);
    if (left) void done.catch(report);
    settle(drain(left));
    return done;
  }
  function leave(): Promise<void> {
    const end = finish(true);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        forget();
        if (!flushed) report(new Error('The last part of the recording may be missing.'));
        resolve();
      }, DRAIN_MS);
      const hurry = setTimeout(() => feed.dropTracks(), TRACKS_LEAVING_MS);
      const ready = () => { clearTimeout(timer); clearTimeout(hurry); resolve(); };
      void end.then(ready, ready);
    });
  }
  if (numbered) active.set(callId, leave);
  return { feed, finish, forget };
}

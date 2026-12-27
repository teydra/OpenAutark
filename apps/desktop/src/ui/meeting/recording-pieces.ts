// The way from this window to the recording's PC can change while a piece is on it (7.1.36). A piece or its
// answer can get lost without the connection closing. RecordingFeed sends one at a time per line; the PC counts the same
// way in recording.ts, so a second copy, even one that overtakes the first, writes nothing twice. A PC that did
// not say it knows numbers gets the old calls once only.
// Owns: the count for sound and speech, one more for each speaker's own file, and the repeats. Never: repeats a start or stop, or a refusal by the PC.

import { connectionFailure } from '../lib/rpc-error.ts';
import type { rpc } from '../lib/rpc.ts';
import type { FeedDeps } from './recording-feed.ts';

// The PC ends a recording after 20 s of quiet. Ask again before that even when the link never reports a loss.
// Three tries, at most 5 s each, with a short pause on a broken link. An earlier answer still counts.
const WAIT_MS = 5_000;
const PAUSE_MS = 500;

function deliver(send: () => Promise<unknown>): Promise<void> {
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout>;
    let tries = 0;
    let done = false;
    const finish = (settle: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      settle();
    };
    const ask = () => {
      const mine = ++tries;
      timer = setTimeout(() => {
        if (mine < 3) ask();
        else finish(() => reject(new Error('The recording PC did not answer.')));
      }, WAIT_MS);
      void Promise.resolve().then(send).then(() => finish(resolve), (error: unknown) => {
        if (done || mine !== tries) return;
        if (!connectionFailure(error) || mine === 3) { finish(() => reject(error)); return; }
        clearTimeout(timer);
        timer = setTimeout(ask, PAUSE_MS);
      });
    };
    ask();
  });
}

/** Only RecordingFeed calls these, waiting for the answer between pieces of one line. */
export function recordingPieces(call: typeof rpc.call, id: string, numbered?: boolean): Pick<FeedDeps, 'audio' | 'speech'> {
  let last = 0;
  const own = new Map<number, number>(); // the speakers' files: their line runs beside the mix's and may be overtaken
  const next = (send: (key: { id: string; piece?: number }) => Promise<unknown>, track?: number) => {
    if (!numbered) return send({ id });
    const piece = track === undefined ? ++last : (own.get(track) ?? 0) + 1;
    if (track !== undefined) own.set(track, piece);
    return deliver(() => send({ id, piece }));
  };
  return {
    audio: (data, track) => next((key) => call('calls.recordAudio', { ...key, data, ...(track ? { track } : {}) }), track?.n),
    speech: (part) => next((key) => call('calls.recordSpeech', { ...key, ...part })),
  };
}

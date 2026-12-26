// A phone app without its connection, as a picture, a recording or a file in a chat says it (24.12.2026): what the phone
// does not hold is on the PC and comes when the phone is connected. Said at once where the phone itself knows it is offline
// (flight mode), else after a short grace, counted from when the connection went – not anew for each picture scrolled to –
// so a start or a changed network shows no words for a second.
// Owns: these words, that grace, whether the phone holds the file after all, the wait before a loading sign, and the new try
// once the connection is back. Never: connects, loads from a PC, or speaks for the whole app (shell/connection-line.ts).

import { effect } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { rpc } from '../lib/rpc.ts';
import { keptFile } from './kept-files.ts';
import { onPhoneLink } from './phone-link.ts';

export const ON_PC = 'On your PC – comes when this phone is connected';
const GRACE_MS = 1_500;
/** What the phone holds is drawn sooner than this: no loading sign flickers before it. */
const SIGN_AFTER_MS = 200;

/** When the connection went (0: it stands). */
let since = 0;
effect(() => { since = rpc.status.value === 'open' ? 0 : since || Date.now(); });
const graceLeft = (): number => (globalThis.navigator?.onLine === false ? 0 : Math.max(0, since + GRACE_MS - Date.now()));

/** True once the connection is away long enough to say so. */
export function useAway(): boolean {
  const open = rpc.status.value === 'open';
  const [said, say] = useState(() => !open && graceLeft() === 0);
  useEffect(() => {
    if (open) { say(false); return undefined; }
    const timer = setTimeout(() => say(true), graceLeft());
    return () => clearTimeout(timer);
  }, [open]);
  return !open && said;
}

/** Counts up when the connection opens while `missing`: the next try of a view that did not get its file. Only in a phone app. */
export function useAgain(missing: boolean): number {
  const [times, setTimes] = useState(0);
  useEffect(() => (missing && onPhoneLink() ? rpc.onOpen(() => setTimes((n) => n + 1)) : undefined), [missing]);
  return times;
}

/**
 * True once the phone itself has answered that it cannot show `missing`, the file a view waits for while the connection is away
 * (null: none): it was never kept, its bytes are lost, or the storage does not answer. Until then a view shows nothing yet, so
 * a file the phone holds is never said to be on the PC. `ask`: how the phone is asked, for a view that waits for less than the bytes.
 */
export function useNotHere(missing: string | null, ask: (id: string) => Promise<unknown> = keptFile): boolean {
  const [answered, setAnswered] = useState<string | null>(null);
  useEffect(() => {
    setAnswered(null);
    if (!missing) return undefined;
    let alive = true;
    void ask(missing).then((held) => { if (alive && !held) setAnswered(missing); });
    return () => { alive = false; };
  }, [missing, ask]);
  return missing !== null && answered === missing;
}

/** True when `waiting` lasts long enough for a loading sign. */
export function useLate(waiting: boolean): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    setLate(false);
    if (!waiting) return undefined;
    const timer = setTimeout(() => setLate(true), SIGN_AFTER_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  return waiting && late;
}

/**
 * 24.12.2026: while a file is `missing` in a phone app – its PC cannot be reached and the phone does not hold `fileId` either
 * (`away`; no id: only the first), it takes long enough for a loading sign (`late`), the connection is back, so ask once more
 * (`again` counts up). Elsewhere the sign shows at once, as before.
 */
export function usePhoneWait(missing: boolean, fileId?: string, ask: (id: string) => Promise<unknown> = keptFile): { away: boolean; late: boolean; again: number } {
  const gone = useAway();
  const notHere = useNotHere(missing && gone && fileId ? fileId : null, ask);
  const away = fileId ? notHere : gone;
  const late = useLate(missing);
  const again = useAgain(missing);
  return onPhoneLink() ? { away, late, again } : { away: false, late: true, again: 0 };
}

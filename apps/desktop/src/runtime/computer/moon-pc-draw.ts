// A Moonwalk job draws on a program of this PC and gets its picture: the same free strokes and the same picture a phone
// gives (phone/moon-run.ts), in the pixels of the last reading of the window.
// Owns: moving those pixels onto the screen and back. Never: reads the screen or decides what is drawn (moon-side.ts).

import { WorkforceError } from '../../shared/errors.ts';
import type { MoonPicture, MoonStroke } from '../../shared/model/moon-call.ts';
import { PC_PICTURE } from '../phone/moon-places.ts';
import type { PcReading } from './moon-pc-screen.ts';
import { Refused } from './moon-pc-steps.ts';
import type { ComputerService } from './service.ts';

export interface PcDrawHands {
  computer: Pick<ComputerService, 'draw' | 'screenshot'>;
  signal: AbortSignal;
  how: () => Parameters<ComputerService['draw']>[0] extends infer Input ? Omit<Input, 'strokes' | 'coords' | 'button'> : never;
  /** Brings the job's window to the front, else another one would be touched or be in the picture. */
  front: () => Promise<void>;
  politely: <T>(go: () => Promise<T>) => Promise<T>;
  /** Keeps Moonwalk's own panel out of a picture, where the person lets recordings show it (on: before it, off: after it). */
  aside?: (on: boolean) => Promise<unknown>;
}

/** Free touches and shapes: the PC has one mouse, so the fingers go one after another. A string says why not. */
export async function pcGesture(hands: PcDrawHands, reading: PcReading | undefined, strokes: MoonStroke[]): Promise<string | void> {
  if (!reading) return 'the screen changed: look again before continuing';
  const { x, y } = reading.origin;
  const moved = strokes.map((stroke) => ({ ...stroke, points: stroke.points.map((point) => ({ x: point.x + x, y: point.y + y })) }));
  try {
    await hands.front();
    await hands.politely(() => hands.computer.draw({ strokes: moved, coords: 'screen', ...hands.how() }));
  } catch (error) {
    hands.signal.throwIfAborted();
    if (error instanceof Refused) return 'the program is not in front: look again';
    if (!(error instanceof WorkforceError)) throw error;
    return error.message;
  }
}

/** The window as it is seen on the screen. */
export async function pcPicture(hands: PcDrawHands, reading: PcReading | undefined): Promise<MoonPicture> {
  if (!reading) throw new WorkforceError('unavailable', 'Nothing was looked at yet.');
  await hands.front();
  const { origin: { x, y }, screen: { width, height } } = reading;
  // No answer holds no job: the worst is its own panel in the picture.
  await hands.aside?.(true).catch(() => {});
  const shot = await hands.computer.screenshot({ region: { x, y, width, height }, maxEdge: PC_PICTURE, format: 'jpeg', signal: hands.signal })
    .finally(() => { void hands.aside?.(false).catch(() => {}); });
  return { data: Buffer.from(shot.data).toString('base64'), mime: shot.mime, width: shot.width, height: shot.height };
}

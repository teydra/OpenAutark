// The one final press an agent allowed in its call: the page proves in plain code that button, content and recipient are the
// ordered ones, the press goes once, and the job ends with what the page shows then.
// A letter window that closes itself while it is pressed is told as not certain: nobody saw whether the page got the press.
// Owns: that press and its report. Never: a second press, the answer to a question of the page, or a claim that it worked.

import { isTrouble } from './guard.ts';
import { goesBy, nameOnly } from './job-press.ts';
import type { Press } from './job-press.ts';
import { MoonRefused } from './job-refused.ts';
import { Stopped } from './job-state.ts';
import type { JobState } from './job-state.ts';
import { stepOf } from './job-steps.ts';
import { readable } from './job-text.ts';
import type { MoonLine } from './words.ts';
import { quote } from '../../shared/model/moon-look.ts';
import { TIME_OVER } from '../../shared/model/moon-permit.ts';

const ends = (error: unknown): boolean => error instanceof MoonRefused || error instanceof Stopped;

/** Presses the named button itself, also when the model chose Enter. Whatever does not fit is left to the agent with the reason. */
export async function pressOnce(walk: JobState, c: MoonLine, press: Press): Promise<void> {
  const { page } = walk;
  const permit = walk.send;
  if (!permit) return walk.leave(c, press);
  walk.send = null; // spent before it goes: neither an error nor a later line can use it again
  walk.unpressed = permit.button; // a stop or an error up to the press says so in the report
  const no = async (why: string): Promise<void> => {
    walk.held += 1;
    await walk.leave(c, press, why);
  };
  const same = page.order.filter((m) => page.kinds[m] !== 'field' && goesBy(permit.button, nameOnly(page, m), page.labels?.[m]));
  const n = c.do === 'press' ? c.n : c.do === 'key' && same.length === 1 ? same[0] : undefined;
  if (n === undefined) return no(c.do === 'key' ? `${same.length} buttons have this name` : 'it is only for a press on the button');

  const before = new Set(walk.at.last.lines);
  let lost = '';
  let why: string | null = null;
  walk.step(stepOf(c.do === 'press' ? c : { ...c, do: 'press' }, permit.button)); // before the last look at Stop: whoever watches may press it now
  walk.alive();
  if (walk.late()) return no(TIME_OVER); // the answers it waited for may have used it up
  try {
    why = await page.do({ do: 'press', n, permit, within: walk.rest() });
  } catch (error) {
    if (ends(error)) throw error;
    lost = (error instanceof Error ? error.message : String(error)) || 'no word came back';
  }
  if (why) return no(why);
  walk.unpressed = null;
  walk.acted += 1;
  walk.did.push(`pressed ${quote(permit.button)} once${lost ? ', though it is not certain that the page received it' : ''}`);

  const pressed = (said: string[]): void => {
    walk.end = {
      end: 'pressed', fixed: true, button: permit.button, said,
      answer: `${quote(permit.button)} was pressed once${lost ? `, but it is not certain that the page received it (${lost.slice(0, 160)})` : ''}. `
        + 'Nobody has checked whether it worked. Take a fresh snapshot, and do not press it again before you know.',
    };
  };
  pressed([]); // it stands from here on: neither a stop nor a lost line hides the press any more
  try {
    await walk.settle();
    const now = await walk.look(false);
    const fresh = now.lines.filter((l) => !before.has(l)).map((l) => readable(l).slice(0, 200)).filter(Boolean);
    pressed(page.ask ? [`(a question, not answered) ${page.dialog?.text ?? ''}`.slice(0, 200)]
      : [...fresh.filter(isTrouble), ...fresh.filter((l) => !isTrouble(l))].slice(0, 6));
  } catch (error) {
    if (error instanceof MoonRefused) pressed([error.message]); // a browser that asks whether to leave the page still holds the letter back
    if (ends(error)) throw error;
  }
}

// One command of the worker, carried out. The worker has judged it already (rules.ts), so it goes to the hands at once.
// Owns: the hands' command, stored values on their way into a field, and what a step changed. Never: whether a step may go, or
// moving on to another command.

import { nameOf, nameOnly } from './job-page.ts';
import { pcStepOf, phoneStepOf, stepOf } from './job-steps.ts';
import { isHidden } from './job-text.ts';
import { ENTER, TRIES } from './login-tries.ts';
import type { MoonCommand } from './types.ts';
import { address } from './words.ts';
import type { MoonLine } from './words.ts';
import { quote } from '../../shared/model/moon-look.ts';
import type { JobState } from './job-state.ts';

const ROUND = Array.from({ length: 25 }, (_, i): [number, number] => [Math.cos((i / 24) * 2 * Math.PI), Math.sin((i / 24) * 2 * Math.PI)]);

/** What the hands get of a line. */
function commandOf(c: MoonLine): MoonCommand {
  const { n, text, old, enter, submit, keys, to, side, up, points, whole } = c;
  return { do: c.do as MoonCommand['do'], n, text, old, enter, submit, keys, to, side, up, points, whole };
}

const LOCKS = 'and the site did not take it, a third try may lock the account: stop with x';

/** What this step may send a form with: a button by its name, or Enter. Null: it sends nothing. */
function senderOf(page: JobState['page'], c: MoonLine): string | null {
  if (c.do === 'key') return /(?:^|\+)(?:enter|return)$/i.test(c.keys ?? '') ? ENTER : null;
  return (c.do === 'press' || c.do === 'double') && c.n !== undefined && page.kinds[c.n] === '' ? nameOf(page, c.n) : null;
}

/** One command for the hands. A stored value goes from the logins into it and nowhere else. */
async function hand(walk: JobState, c: MoonLine): Promise<string | null> {
  const { page } = walk;
  const command = commandOf(c);
  if (c.do === 'secret' && c.n !== undefined) {
    const ref = c.ref ?? '';
    const host = walk.place();
    const v = walk.logins ? await walk.wait(walk.logins.value(ref, host)) : { why: 'no logins were handed over' };
    if ('why' in v) return v.why;
    command.open = isUser(ref);
    if (!command.open && !isHidden(page, c.n)) return `${c.n} "${nameOf(page, c.n)}" is no password field, everybody could read it there`;
    if (!command.open && walk.tries.fills(host, ref) >= TRIES) return `this password went in here twice already ${LOCKS}`;
    command.text = v.value;
    command.host = host;
  }
  if (c.circle && c.n !== undefined) {
    const { w, h } = await walk.wait(page.size(c.n));
    const r = 35 * Math.min(w, h);
    command.points = ROUND.map(([x, y]) => [50 + (x * r) / w, 50 + (y * r) / h]);
  }
  const place = walk.place();
  const by = walk.loginStands() ? senderOf(page, c) : null;
  if (by !== null && walk.tries.sends(place, by) >= TRIES) return `this password was sent from here twice already ${LOCKS}`;
  walk.alive();
  walk.step(told(page, c));
  const why = await page.do(command);
  if (!why && by !== null) walk.tries.send(place, by);
  return why;
}

function told(page: JobState['page'], c: MoonLine): string {
  const name = nameOnly(page, c.n);
  if (page.pc) return pcStepOf(c, name, nameOnly(page, c.to));
  return page.apps ? phoneStepOf(c, name, page.kinds[c.n ?? -1]) : stepOf(c, name, nameOnly(page, c.to));
}

/** The hands could not do it. A phone says so together with its new screen: the worker decides on that one, not on the old. */
async function missed(walk: JobState, why: string): Promise<void> {
  walk.failed.push(why);
  if (!walk.page.apps || walk.acted) return; // after an act the walk looks by itself
  await walk.settle();
  await walk.look();
}

/**
 * Does one line of the answer. Whether the thing is still the one the worker saw is looked at by the hands, in the same trip.
 * Writing and its Enter are two steps, so that words of the person that come in between win over the Enter.
 */
export async function act(walk: JobState, c: MoonLine, line: string): Promise<void> {
  const { page } = walk;
  if (c.do === 'address' && !page.apps) c.whole = address(c.text, page.raw ?? '') ?? undefined;
  const label = nameOf(page, c.n);
  const from = performance.now();
  const submit = c.enter && c.n !== undefined && !page.ask && page.kinds[c.n] === 'field';
  const first: MoonLine = c.enter ? { ...c, enter: false } : c;
  let why = await hand(walk, first);
  if (!why) {
    keep(walk, first, label);
    if (submit && !walk.waiting) {
      const enter: MoonLine = { do: 'key', keys: 'enter', n: c.n, submit: true };
      why = await hand(walk, enter);
      if (!why) {
        keep(walk, enter, label);
        walk.lastOne = c;
      }
    }
  }
  walk.note({ line, name: label, ms: Math.round(performance.now() - from), ...walk.by, ...(why ? { why } : {}) });
  if (why) await missed(walk, why);
}

/** What a command that went changes for those after it, and for the result. */
function keep(walk: JobState, c: MoonLine, label: string): void {
  const { page } = walk;
  const { n } = c;
  walk.acted += 1;
  walk.lastOne = c;
  if (c.do === 'secret' && !isUser(c.ref ?? '')) walk.tries.fill(walk.place(), c.ref ?? '');
  const writes = /^(?:type|add|change|secret)$/.test(c.do);
  const kind = n === undefined || c.submit ? '' : page.kinds[n] ?? '';
  if (writes || walk.going) walk.typed.clear(); // handed on: the PIN or the next amount starts afresh
  else walk.typed.other();
  if (walk.going) walk.out.push(walk.going);
  walk.going = null;
  walk.dirty = !writes || !!c.enter;
  if (c.do === 'address' && page.apps) walk.opened(c.text ?? '');
  if (writes && n !== undefined) walk.written.add(n);
  if (writes || /^(?:box|pick|choice|upload)$/.test(kind)) walk.wrote = true;
  walk.did.push(didOf(c, label, c.to === undefined ? '' : nameOf(page, c.to)));
}

/** The user name of a login: everybody may read it. Every other value belongs into a password field. */
const isUser = (ref: string): boolean => /\.user$/.test(ref);

export const WENT_BACK = 'went back';
export const WENT_HOME = 'went to the home screen';
export const SCROLLED = 'scrolled ';

/** What was done, in words for the agent. */
export function didOf(c: MoonLine, label: string, onto: string): string {
  const text = quote((c.text ?? '').slice(0, 60));
  const thing = label ? quote(label) : String(c.n ?? '');
  switch (c.do) {
    case 'press': return `pressed ${thing}`;
    case 'type': return `wrote ${text} into ${thing}`;
    case 'add': return `added ${text} to ${thing}`;
    case 'change': return `changed ${quote(c.old)} to ${quote(c.text)} in ${thing}`;
    case 'secret': return `put ${c.ref} into ${thing}`;
    case 'drag': return `dragged ${thing} ${c.side ?? 'onto'} ${quote(onto)}`;
    case 'path': return `drew in ${thing}`;
    case 'upload': return `put ${text} into ${thing}`;
    case 'address': return `went to ${quote(c.text)}`;
    case 'back': return WENT_BACK;
    case 'home': return WENT_HOME;
    case 'scroll': return `${SCROLLED}${c.up ? 'up' : 'down'}${thing ? ` in ${thing}` : ''}`;
    case 'key': return `pressed the key ${quote(c.keys)}`;
    default: return `${c.do} ${thing}`;
  }
}

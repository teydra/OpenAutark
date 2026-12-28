// What must still be true when the hands move. These keys stay here: they can contain the address of a private page.
// Owns: binding a command to its target, and a verdict to what was checked. Never: a verdict or a browser call.
import { isNotice } from './guard.ts';
import { flat, quiet, readable } from './job-text.ts';
import { inside, visibleLink } from './job-press.ts';
import type { Press, Stand } from './job-press.ts';
import type { MoonLine } from './words.ts';

/** Only a whole, plain countdown line can tick. Never a quantity, price, field, button or date. */
function countdown(line: string): [string, number] | null {
  const clock = /^(Reserved for|Reserviert für) (\d{1,3}):([0-5]\d) min$/.exec(line);
  if (clock) return [clock[1], Number(clock[2]) * 60 + Number(clock[3])];
  const seconds = /^(?:(\d{1,5}) seconds left|Noch (\d{1,5}) Sekunden)$/.exec(line);
  return seconds ? [seconds[1] ? 'left' : 'noch', Number(seconds[1] ?? seconds[2])] : null;
}

function still(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const from = countdown(a);
  const to = countdown(b);
  return !!from && !!to && from[0] === to[0] && from[1] - to[1] === 1;
}

/** All other changes, however small, need a new verdict. */
export function samePress(before: Press, now: Press): boolean {
  if (before.where !== now.where || before.at !== now.at || before.name !== now.name || before.label !== now.label || before.floor !== now.floor) return false;
  const { near: a, ...first } = before.press;
  const { near: b, ...last } = now.press;
  if (JSON.stringify(first) !== JSON.stringify(last)) return false;
  if (!Array.isArray(a) || !Array.isArray(b)) return a === b;
  return a.length === b.length && a.every((line, i) => still(line, b[i]));
}

// A second link to the same report may omit a charge stated beside the first one.
// Compare locally; never send an old page or field contents along with the new one.
function notices(last: Stand['last']): string[] {
  return quiet(last).lines.map(readable).filter(isNotice);
}

/** Store one list per look, shared by all its destinations. A later sighting cannot erase earlier terms. */
export function rememberLinks({ page, last, links }: Stand): void {
  const destinations = new Set(page.order.filter((n) => page.to[n]).map((n) => flat(page.to[n])));
  if (!destinations.size) return;
  const terms = notices(last);
  for (const href of destinations) {
    const history = links.get(href) ?? [];
    if (terms.length) history.push(terms);
    links.set(href, history);
  }
}

/** A number can be reused on another page. And two identical buttons are numbered by their order on this one. */
export function target({ page, last, links }: Stand, c: MoonLine): string | null {
  // A remembered address alone loses the row and fee notices that went with its link.
  const href = c.do === 'address' ? c.whole : undefined;
  const link = href ? visibleLink(page, href) : undefined;
  if (href && links.has(href) && link === undefined) return null;
  const focus = c.do === 'key' || c.do === 'write' ? page.focus : null;
  const refs = [c.n, c.to, focus, link].filter((n): n is number => n !== undefined && n !== null);
  if (refs.some((n) => page.index[n] === undefined)) return null;
  // This includes clicking the copy or using its key, not just opening it by address.
  let current: Set<string> | undefined;
  for (const n of refs) {
    if (!page.to[n]) continue;
    const history = links.get(flat(page.to[n]));
    if (!history?.length) continue;
    const shown = current ??= new Set(notices(last));
    if (history.some((terms) => terms.some((term) => !shown.has(term)))) return null;
  }
  const things = refs.map((n) => {
    const twins = page.order.some((k) => k !== n && page.kinds[k] === page.kinds[n] && page.what[k] === page.what[n]);
    return [n, page.kinds[n], page.what[n], page.how[n], page.to[n], page.enter[n], twins ? page.order : null];
  });
  return JSON.stringify([page.raw, page.binding?.route, page.ask, page.dialog?.id, page.dialog?.type, page.dialog?.text, inside(last), focus, things]);
}

/** A sign-in may fill its two fields and enable its button, but not change the terms beside them. */
export function loginView(at: Stand, user: number, pass: number, go: number): string | null {
  const { page, last } = at;
  const refs = [user, pass, go];
  const ids = refs.map((n) => target(at, { do: 'press', n }));
  if (ids.includes(null)) return null;
  const lines = last.lines.map((line) => {
    for (const n of refs) {
      const state = page.state[n];
      if (!state || (n === go && state !== '(off)')) continue;
      const kind = page.kinds[n];
      const name = page.names[n];
      const start = `[${kind ? `${kind} ` : ''}${n}${name ? ` ${name}` : ''}`;
      line = line.replace(`${start} ${state}]`, () => `${start}]`);
    }
    return line;
  });
  return JSON.stringify([ids, page.order, last.head, lines]);
}

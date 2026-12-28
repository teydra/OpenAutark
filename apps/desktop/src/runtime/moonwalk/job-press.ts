// Moonwalk's gate, seen from the job loop: what a command would press, and what the second look gets to see of it.
// Every way to press goes through weigh(): a number, Enter, a key, a drag, an address, a stroke, an entry of a list. What it
// does not know as harmless is looked at (job-looks.ts) before the hands move.
// Owns: the way from a command to { floor, press }. Never: the word lists and the ruling (guard.ts), asks a model, or presses.

import { readKey } from '../../shared/model/moon-keys.ts';
import { quote } from '../../shared/model/moon-look.ts';
import { bareName } from '../../shared/model/moon-permit.ts';
import type { PressShown } from './check.ts';
import { amountsIn, floor, floorOf, gate, isBin, isDoing, isNotice } from './guard.ts';
import type { Floor, Gate } from './guard.ts';
import { flat, isFront, readable, siteOf } from './job-text.ts';
import { typesText } from './job-steps.ts';
import type { MoonLook, MoonPage } from './types.ts';
import type { MoonLine } from './words.ts';

/** A look, and whether the page asked for a password then. */
export interface Read extends MoonLook { login: boolean }

/** Where the loop stands: the tab, its last look, and what this answer of the model did since. */
export interface Stand {
  page: MoonPage;
  last: Read;
  /** What this answer wrote since the page was read, by number. */
  fill: Map<number, string>;
  typed: Set<number>;
  /** Exact destinations and the notices seen with each. Never an earlier approval. */
  links: Map<string, string[][]>;
  /** The sites the job itself named. */
  mine: Set<string>;
  /** The last press as the next look gets it. */
  lastPress: string;
}

/** What a command presses. `at`: the thing it stands on, when there is one. */
export interface Press {
  floor: Floor;
  press: PressShown;
  name: string;
  /** What a reader hears the button called, where that is less than its name. The looks judge the whole name, the permission may say either. */
  label?: string;
  at: number | undefined;
  /** Page and destination, for comparison only. Never sent to a model or written into a note. */
  where: string;
}

const WINDOW = /\nA window lies/;
const FORMS: Record<string, string> = { search: 'button of a search', login: 'button of a sign-in' };
/** The fields of a form that sends money. */
export const MONEY = /(?<!\p{L})(?:amount|iban|betrag|transfer|überweisung)(?!\p{L})/iu;
/** A button that takes what a list beside it says. */
const APPLIES = /^(?:apply|go|ok|submit|run|execute|start|übernehmen|anwenden|ausführen|los)(?!\p{L})/iu;

// ---- what stands where ----

/** The name with the place it stands in. */
export const nameOf = (page: MoonPage, n: number | null | undefined): string => (n === null || n === undefined ? '' : page.what[n] ?? String(n));
export const nameOnly = (page: MoonPage, n: number | null | undefined): string => (n === null || n === undefined ? '' : page.names[n] ?? '');
/** Is a button with this name and this label the one the agent named? */
export const goesBy = (button: string, name: string, label?: string): boolean => [name, label].some((one) => !!one && bareName(one) === bareName(button));
/** A window lies in front of the page. */
export const inside = (look: MoonLook): boolean => WINDOW.test(look.head);
/** The page without what is asked of it. */
export function pathOf(page: MoonPage): string {
  if (!URL.canParse(page.raw ?? '')) return page.raw ?? '';
  const url = new URL(page.raw);
  return url.host + url.pathname;
}
export const stateOf = (at: Stand, n: number): string => at.fill.get(n) ?? at.page.state[n] ?? '';

/** What stands on the page without its buttons. */
const around = (look: MoonLook): string[] => look.lines.map((l) => l.replace(/\[[^\]]*\]/g, ' '));
const lineOf = (look: MoonLook, n: number | undefined): number =>
  (n === undefined ? -1 : look.lines.findIndex((l) => new RegExp(`\\[(?:[a-z ]+ )?${n}(?=[ \\]])`).test(l)));

/** Does an amount of money stand on the page, also one this answer wrote? */
export const paidHere = ({ page, last, fill }: Stand): boolean =>
  amountsIn([...last.lines, ...fill.values()].join('\n')).length > 0
  || page.order.some((m) => page.kinds[m] === 'field' && MONEY.test(nameOnly(page, m)));

// ---- what the second look sees ----

/**
 * The thing and what stands around it on the page, also what this answer wrote before. Never why the worker wants it. The
 * keys keep this order: the models read it as JSON.
 */
function show(at: Stand, n: number | undefined, button: string, kind: string): PressShown {
  const { page, last, lastPress } = at;
  // An early look at Search can cover a plain query in its own search field, not a change
  // to the form or its terms. Extract amounts from the original lines even for searches.
  const search = kind.startsWith(FORMS.search);
  const fields = new Map<string, string>();
  if (search) for (const m of page.order) {
    const e = entersOf(page.enter[m]);
    if (page.kinds[m] !== 'field' || !('how' in e) || e.how !== 'search' || e.name !== button) continue;
    const state = page.state[m];
    if (!/^"[\p{L}\p{M}\d .,'-]{0,160}"$/u.test(state)) continue;
    const name = nameOnly(page, m);
    const start = `[field ${m}${name ? ` ${name}` : ''}`;
    fields.set(`${start} ${state}]`, `${start}]`);
  }
  const lines = last.lines.map((line) => {
    for (const [token, field] of fields) line = line.replace(token, () => field);
    return readable(line);
  });
  const line = lineOf(last, n);
  const from = Math.max(0, line - 4);
  const to = line < 0 ? 8 : line + 4;
  const head = lines.findLastIndex((l, i) => i < from && /^# /.test(l));
  const window = page.ask ? page.dialog?.text ?? lines[0] ?? ''
    : inside(last) ? lines.find((l) => /^# /.test(l))?.slice(2) ?? 'a window in front of the page' : '';
  const full = page.order.filter((m) => /^(?:field|choice|upload)$/.test(page.kinds[m])
    || (/^(?:box|pick)$/.test(page.kinds[m]) && /^on/.test(stateOf(at, m))));
  const mid = n === undefined ? -1 : page.order.indexOf(n);
  const far = (m: number): number => Math.abs(page.order.indexOf(m) - mid);
  const near10 = new Set([...full].sort((a, b) => far(a) - far(b)).slice(0, 10));
  const filled = full.filter((m) => near10.has(m)).map((m) => (search && page.kinds[m] === 'field' ? nameOf(page, m)
    : `${nameOf(page, m)} ${stateOf(at, m).replace(/^("(?:[^"]*)") of [^]*$/, '$1')}`));
  const amounts = amountsIn(last.lines.map(readable).join('\n'));
  // Keep the window's introduction and the vicinity of the press. Farther away only notices count,
  // not the labels of other buttons or the contents of unrelated fields.
  const front = inside(last);
  const near = page.ask ? [window] : around(last).flatMap((plain, i) => {
    if (i === head || (i >= from && i < to) || (front && i < 16)) return [lines[i]];
    return isNotice(plain) ? [plain.trim()] : [];
  });
  const row = /in "([^]*)"$/.exec(n === undefined ? '' : page.what[n] ?? '')?.[1];
  return {
    button: button || '(no name)',
    kind,
    page: last.head.split('\n')[0].replace(/^PAGE /, ''),
    ...(row && !page.ask ? { row } : {}),
    ...(window ? { window } : {}),
    near,
    ...(filled.length ? { filled } : {}),
    ...(amounts.length ? { amounts } : {}),
    ...(lastPress && !search ? { before: lastPress } : {}),
  };
}

function known(at: Stand, low: Floor, n: number | undefined, name: string, kind: string, target?: string | number): Press {
  const where = JSON.stringify([at.page.raw, at.page.dialog?.id, target ?? (n === undefined ? undefined : at.page.to[n]), at.page.binding]);
  return { floor: low, press: show(at, n, name, kind), name, at: n, where };
}
const through = (at: Stand, g: Gate, n: number | undefined, name: string, kind: string, target?: string): Press | null =>
  (g.go ? null : known(at, g.floor, n, name, kind, target));

// ---- the ways to press ----

/** What kind of thing it is, in words. */
function kindOf(at: Stand, m: number): string {
  const { page } = at;
  const kind = page.kinds[m] ?? '';
  const how = page.how[m] ?? '';
  const to = page.to[m] ?? '';
  const now = stateOf(at, m) || 'off';
  if (kind === 'pick') return 'round choice in a form';
  if (how === 'tick') return kind === 'box' ? `tick box in a form, ${now} now` : 'tab';
  if (kind === 'box') return `switch, ${now} now`;
  if (to) return siteOf(to) === siteOf(page.url ?? '') ? 'link' : `link to another site: ${siteOf(to)}`;
  if (kind === 'open' || how === 'row') return 'row';
  return kind === 'drawing field' ? 'place in a drawing' : FORMS[how] ?? 'button';
}

/** A press on the thing itself. `by`: the other way it comes there, a key or a stroke. */
function button(at: Stand, m: number, by = ''): Press | null {
  const { page, last } = at;
  const name = nameOnly(page, m);
  const to = page.to[m] ?? '';
  const line = lineOf(last, m);
  const lines = around(last);
  const near = (inside(last) ? lines : lines.slice(Math.max(0, line - 4), line + 3)).join('\n');
  const paid = paidHere(at);
  const g = gate({ name, kind: page.kinds[m], how: page.how[m] ?? '', to, about: name !== nameOf(page, m), window: inside(last), near, paid });
  if (g.go) return null;
  let low = g.floor;
  if (!low && APPLIES.test(name)) {
    for (const k of page.order) {
      const took = page.kinds[k] === 'choice' ? /^"([^"]*)"/.exec(stateOf(at, k))?.[1] : undefined;
      low ??= took ? floor(took, { paid }) : null;
    }
  }
  const press = known(at, low, m, name, `${kindOf(at, m)}${by}`);
  if (to && isDoing(to)) {
    // The names in the address, never the values.
    const url = new URL(to);
    press.press.address = url.pathname + [...url.searchParams.keys()].map((k, i) => `${i ? '&' : '?'}${k}`).join('');
  }
  if (page.labels?.[m]) press.label = page.labels[m];
  return press;
}

/** What Enter does in a field: the one button it presses, or the names of those beside it when nobody can tell. */
function entersOf(e: unknown): { names: string[] } | { name: string; how: string } {
  if (typeof e === 'string') return { name: e, how: '' };
  if (Array.isArray(e)) return { names: e.map((x) => (typeof x === 'string' ? x : '')) };
  if (!e || typeof e !== 'object') return { names: [] };
  const { name, how } = e as { name?: unknown; how?: unknown };
  return { name: typeof name === 'string' ? name : '', how: typeof how === 'string' ? how : '' };
}

/** Enter in the field m. */
function enter(at: Stand, m: number): Press | null {
  const { page, last } = at;
  const paid = paidHere(at);
  const field = nameOnly(page, m).slice(0, 60);
  const e = entersOf(page.enter[m]);
  if ('name' in e) {
    const own = e.how && e.name
      ? page.order.slice(page.order.indexOf(m)).find((k) => page.how[k] === e.how && nameOnly(page, k) === e.name) : undefined;
    if (own !== undefined) return button(at, own);
    const g = gate({ name: e.name, how: e.how, window: inside(last), near: around(last).join('\n'), paid });
    const press = through(at, g, m, e.name || (e.how ? 'Enter' : ''), `${FORMS[e.how] ?? 'button'}, pressed by Enter in the field ${quote(field)}`);
    const label = page.order.filter((k) => page.kinds[k] === '' && nameOnly(page, k) === e.name).map((k) => page.labels?.[k]).find(Boolean);
    if (press && label) press.label = label;
    return press;
  }
  const floors = e.names.map((x): Floor => (isBin(x) ? null : floor(x, { paid })));
  const low = floors.includes('money') ? 'money' : floors.find(Boolean) ?? null;
  const beside = e.names.map((x) => quote(x || '(no name)')).join(' ');
  return known(at, low, m, beside ? `Enter, beside the buttons ${beside}` : 'Enter', `key, pressed in the field ${quote(field)}`);
}

/** A key goes where the hand is now. */
function key(at: Stand, keys: string): Press | null {
  const { page, last } = at;
  const m = page.focus ?? undefined;
  const kind = m === undefined ? undefined : page.kinds[m];
  const writing = kind === 'field';
  const { last: k, held } = readKey(keys);
  const moves = /^(?:up|down|left|right|pageup|pagedown|home|end)$/.test(k);
  const place = nameOnly(page, m).slice(0, 60);
  if (k === 'enter') {
    if (m !== undefined && writing) return enter(at, m);
    if (m !== undefined && /^(?:open|item)?$/.test(kind ?? '-')) return button(at, m, ', pressed by its key');
    return known(at, null, m, 'Enter', kind === 'choice' ? `key, it takes the marked entry of the list ${quote(place)}` : 'key');
  }
  if (k === 'space' && m !== undefined && kind !== undefined && !/^(?:field|choice)$/.test(kind)) return button(at, m, ', pressed by its key');
  if (k === 'esc' && inside(last)) return known(at, null, m, 'Escape, it closes the window', 'key');
  if (/^(?:choice|pick)$/.test(kind ?? '') && moves) return known(at, null, m, `the key ${keys}`, `key, it takes another entry of ${quote(place)}`);
  // In a field it writes, corrects or moves; every other key, and every key elsewhere, may be one the page listens to.
  const writes = held & 7 ? !(held & 1) && (moves || /^(?:[acvxzy]|backspace|delete)$/.test(k))
    : moves || /^(?:tab|esc|space|backspace|delete|insert)$/.test(k) || [...k].length === 1;
  if (writing && writes) return null;
  const bin = /^(?:delete|backspace)$/.test(k);
  return known(at, bin ? 'final' : null, m, `the key ${keys}`, bin ? 'key, it deletes what is marked on the page'
    : held & 7 || /^f\d+$/.test(k) ? 'key, a shortcut of the page' : 'key, pressed while no field is chosen');
}

export function visibleLink(page: MoonPage, href: string): number | undefined {
  return page.order.find((k) => page.to[k] && flat(page.to[k]) === href);
}

/** An address opens what a link to it opens. target() holds a missing link before this check. */
function open(at: Stand, whole: string): Press | null {
  const { page, mine } = at;
  const url = new URL(whole);
  if (!/^https?:/.test(page.raw ?? '') && mine.has(siteOf(whole)) && isFront(url)) return null;
  const m = visibleLink(page, url.href);
  if (m !== undefined) return button(at, m, ', opened by its address');
  return known(at, null, undefined, `the address ${whole.slice(0, 160)}`, 'address', whole);
}

/**
 * What this command presses, or null when it presses nothing: the hand on a field, words and keys that write there, pointing,
 * scrolling, and the front page of a site the JOB names while nothing is open yet. Whatever is not named here is looked at.
 */
export function weigh(at: Stand, c: MoonLine): Press | null {
  const press = byName(at, c);
  return press && lifted(at.page, c, press);
}

/** The page's own grades only make a press stricter, and never turn into one what is none. A drag counts by both its ends. */
function lifted({ floors, focus }: MoonPage, c: MoonLine, press: Press): Press {
  if (!floors || press.floor === 'money') return press;
  const on = c.do === 'key' ? (readKey(c.keys ?? '').last === 'enter' ? focus : null) : c.do === 'write' ? null : c.n;
  const own = [on, c.do === 'drag' ? c.to : null].map((m) => (m === null || m === undefined ? null : floors[m] ?? null));
  const low = own.includes('money') ? 'money' : own.includes('final') ? 'final' : press.floor;
  return low === press.floor ? press : { ...press, floor: low };
}

function byName(at: Stand, c: MoonLine): Press | null {
  const { page } = at;
  const n = c.n;
  if (page.ask) {
    if (c.do !== 'press' || page.dialog?.type === 'beforeunload') return null;
    const yes = nameOnly(page, n).startsWith('OK');
    return known(at, yes ? floorOf(`# ${page.dialog?.text ?? ''}`) : null, n, yes ? 'OK' : 'Cancel', 'button of a question of the browser');
  }
  const kind = n === undefined ? undefined : page.kinds[n];
  const place = nameOnly(page, n).slice(0, 60);
  if (c.do === 'drag') {
    const to = nameOnly(page, c.to);
    const low = isBin(to) ? 'final' : floor(to, { soft: true, paid: paidHere(at) });
    return known(at, low, n, `drop ${quote(nameOf(page, n))} ${c.side ?? 'on'} ${quote(nameOf(page, c.to))}`, 'drag and drop', c.to);
  }
  if (c.do === 'address') return c.whole ? open(at, c.whole) : null;
  if (kind === 'choice' && c.text !== undefined && /^(?:type|change|add)$/.test(c.do)) return known(at, null, n, c.text, `entry of the list ${quote(place)}`);
  if (c.do === 'upload') return known(at, null, n, `put in the file ${c.text ?? ''}`, `place for a file ${quote(place)}`);
  if (c.enter && n !== undefined) return enter(at, n);
  if (c.do === 'write') {
    const m = page.focus ?? undefined;
    if (m !== undefined && page.kinds[m] === 'field') return null;
    return known(at, null, m, `the keys "${(c.text ?? '').slice(0, 60)}"`, 'keys, pressed while no field is chosen');
  }
  if (c.do === 'key') return key(at, c.keys ?? '');
  if (c.do === 'back') return known(at, null, undefined, 'Back', 'button of the browser, it goes back to the page before');
  if (/^(?:type|add|change|secret|hover|scroll|lines)$/.test(c.do)) return null;
  if (n === undefined) return known(at, null, undefined, c.do, 'button');
  if (c.do === 'path') {
    return kind === 'drawing field' ? known(at, null, n, `draw in ${quote(nameOf(page, n))}`, 'stroke in a drawing') : button(at, n, ', pressed by a stroke over it');
  }
  return button(at, n, c.do === 'right' ? ', pressed with the right mouse button' : '');
}

/**
 * The press by a name everybody may read. An entry of a list, a file and typed keys carry what goes in as their name, so
 * there it is the name of the place. Enter in a field is named by the button it presses.
 */
export function shownOf(page: MoonPage, c: MoonLine, press: Press): string {
  const entry = c.n !== undefined && page.kinds[c.n] === 'choice' && /^(?:type|change|add)$/.test(c.do);
  const typed = /^(?:upload|write)$/.test(c.do) || (c.do === 'key' && typesText(c.keys));
  return entry || typed ? nameOnly(page, press.at) : press.name;
}

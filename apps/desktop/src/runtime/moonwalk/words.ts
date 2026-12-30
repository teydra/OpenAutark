// Moonwalk's words: the lines of a page, addresses as a person types them, and the lines of the model as commands.
// Owns: what changed between two looks, the one whole address that is checked and opened, and the command language that
// rules.ts tells the model. Never: runs a command, or decides whether one may run (guard.ts, job.ts).

import type { MoonCommand } from './types.ts';

/**
 * What changed between two looks at the same page: null = nothing, '' = so much that the whole page is shorter. A list in a
 * new order has the same lines, so the order counts too.
 */
export function changes(old: { lines: readonly string[] }, now: { lines: readonly string[] }): string | null {
  const a = new Set(old.lines);
  const b = new Set(now.lines);
  const gone = old.lines.filter((l) => !b.has(l));
  const add = now.lines.filter((l) => !a.has(l));
  const was = old.lines.filter((l) => b.has(l));
  const is = now.lines.filter((l) => a.has(l));
  const moved = was.join('\n') !== is.join('\n');
  if (!gone.length && !add.length && !moved) return null;
  if (gone.length + add.length >= now.lines.length * 0.5) return '';
  const list = [...gone.map((l) => `- ${l}`), ...add.map((l) => `+ ${l}`)].join('\n');
  if (!moved) return list;
  if (was.length !== is.length) return '';
  let i = 0;
  while (was[i] === is[i]) i += 1;
  let j = is.length - 1;
  while (was[j] === is[j]) j -= 1;
  return `${list}${list ? '\n' : ''}In a new order now:\n${is.slice(i, j + 1).join('\n')}`;
}

/** A line without numbers, brackets and quotes, to compare words only. */
export const bare = (s: string): string => s
  .replace(/\[(?:(?:field|box|pick|choice|item|upload|drawing field|open) )?\d{3,4} ?/g, '')
  .replace(/[\]|#]/g, ' ').replace(/["“”„']/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** A Windows path written as it is, C:\notes\new.txt or \\server\share: its backslashes are its own. Doubled ones are read as escaped. */
const PATH = /^(?:[a-z]:\\(?!\\)|\\\\[^\\"])/i;

/** The text in a quoted piece: \n is a new line, any other sign after a backslash stands for itself. */
export const un = (s: string | null | undefined): string => (PATH.test(s ?? '') ? s!.replace(/\\"/g, '"') : (s ?? '').replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c)));

// ---- addresses ----

const OWN = /^(?:(?:[a-z\d-]+\.)*localhost|\d+(?:\.\d+){3}|\[[\da-f:]+\])(?:[:/\\?#]|$)/i;

/** An address the way a person types it: "shop.example" means https, a program on the own PC http. */
export function web(a: string): string {
  const s = a.trim();
  return !s || /^(?:[a-z][a-z\d+.-]*:\/\/|about:)/i.test(s) ? s : `${OWN.test(s) ? 'http' : 'https'}://${s}`;
}

/**
 * The whole address a browser on the page `here` would open for these words, null when that is no web page. What is checked
 * and what is opened is this one, so that "//other.site" can't mean two things.
 */
export function address(a: string | null | undefined, here: string | null | undefined = ''): string | null {
  const s = String(a ?? '').replace(/[\t\n\r]/g, '').replace(/^[\0-\x20]+|[\0-\x20]+$/g, '');
  if (!s) return null;
  const from = here ?? '';
  const base = URL.canParse(from) && /^https?:/.test(from) ? new URL(from) : null;
  let whole: URL | null = null;
  if (/^[/\\?#]/.test(s)) {
    whole = base && URL.canParse(s, base) ? new URL(s, base) : null;
  } else if (URL.canParse(web(s))) {
    whole = new URL(web(s));
    if (!/^[a-z][a-z\d+.-]*:\/\//i.test(s) && base?.protocol === 'http:' && base.hostname === whole.hostname) whole = new URL(`http://${s}`);
  }
  return whole && /^https?:$/.test(whole.protocol) ? whole.href : null;
}

// ---- the commands ----

/**
 * One line of the model. Beside what the hands can do (MoonCommand) there are lines only the job loop answers:
 * pad = keys pressed by the signs on them (pad.ts), ask = the person is asked and answers, lines = show lines with these words, more = the JOB breaks off and its rest
 * is still being spoken, done and stop = the end.
 */
export interface MoonLine extends Omit<MoonCommand, 'do'> {
  do: MoonCommand['do'] | 'pad' | 'ask' | 'lines' | 'more' | 'done' | 'stop';
  /** A step prepared for a page not seen yet: the name of its thing, which has no number so far (ahead.ts). */
  ahead?: string;
  /** press: words after the number that belong to no command. */
  tail?: string;
  /** The model marked the step itself as one that can't be taken back, and what it said about it. */
  final?: string;
  /** secret: the name of the login value, "@name.user". */
  ref?: string;
  /** path: a circle instead of points. */
  circle?: boolean;
  /** done: the piece of the page that shows the answer. */
  shown?: string;
}

const Q = '"((?:[^"\\\\]|\\\\.)*)"';

/** A command in the dress a model puts on it now and then: as code, bold, as a list item, or with a word for a press: its own, the kind
 *  the page shows ("pick 116") or the k of a key, which never has three digits. */
const undressed = (line: string): string => line.trim().replace(/^[-*•] /, '').replace(/^(`+|\*\*)(.+)\1$/, '$2').trim()
  .replace(/^(?:press|click|tap|pick|box|k) (?=\d{3,4}$)/i, '');

/** A line that can't be read, but was meant as a command. Every other one is talk: it is passed over, and what follows it goes. */
export const meant = (line: string): boolean => /^(?:!|\?|=|\.\.\.|…|\d{3,4}(?!\d)|> ?(?:"|[ts] )|a \d|[tscpwkorhdgfvlbuxn] )/.test(undressed(line));

/** Whether the words behind a number only repeat the name of its thing ("104 Reply"). "104 is the Reply button" is a sentence. */
export function repeatsName(tail: string, name: string): boolean {
  const said = bare(tail).replace(/^[^\p{L}\p{N}]+/u, '');
  const own = bare(name).replace(/^[^\p{L}\p{N}]+/u, '');
  return !said || (!!own && (said.startsWith(own.slice(0, 30)) || own.startsWith(said)));
}

/** The words, when nothing but quoted ones stand behind a number: 107 "Yes, noon works" is `t 107 "…"` without its letter, no talk. */
export const quotedOnly = (tail: string): string | null => { const r = new RegExp(`^${Q}$`).exec(tail.trim()); return r && un(r[1]); };

/** One line of the model as a command, null when it can't be read. */
export function parse(line: string): MoonLine | null {
  const s = undressed(line);
  const m = (re: string): RegExpExecArray | null => new RegExp(`^${re}$`).exec(s);
  let r: RegExpExecArray | null;
  if ((r = m('(\\d{3,4})(?: (.*))?'))) return { do: 'press', n: +r[1], ...(r[2] ? { tail: r[2] } : {}) };
  if ((r = m(`! ?(\\d{3,4})(?: ${Q})?`))) return { do: 'press', n: +r[1], final: un(r[2]) };
  if ((r = m(`> ?${Q}`))) return { do: 'press', ahead: un(r[1]) };
  if ((r = m(`> ?([ts]) ${Q} ${Q}`))) return { do: 'type', ahead: un(r[2]), text: un(r[3]), enter: r[1] === 's' };
  if ((r = m(`\\? ?${Q}`))) return { do: 'ask', text: un(r[1]) };
  if ((r = m(`([tas]) (\\d{3,4}) ${Q}`))) return { do: r[1] === 'a' ? 'add' : 'type', n: +r[2], text: un(r[3]), enter: r[1] === 's' };
  if ((r = m(`c (\\d{3,4}) ${Q} ${Q}`))) return { do: 'change', n: +r[1], old: un(r[2]), text: un(r[3]) };
  if ((r = m('p (\\d{3,4}) "?@?([\\w-]+\\.\\w+)"?'))) return { do: 'secret', n: +r[1], ref: `@${r[2]}` };
  if ((r = m(`n ${Q}`))) return { do: 'pad', text: un(r[1]) };
  if ((r = m(`w ${Q}`))) return { do: 'write', text: un(r[1]) };
  if ((r = m(`(!?) ?k "?([^\\s"]+)"?(?: ${Q})?`)) && (r[1] || r[3] === undefined)) return { do: 'key', keys: r[2], ...(r[1] ? { final: un(r[3]) } : {}) };
  if ((r = m(`(!?) ?([orh]) (\\d{3,4})(?: ${Q})?`)) && (r[1] || r[4] === undefined)) {
    return { do: r[2] === 'o' ? 'double' : r[2] === 'r' ? 'right' : 'hover', n: +r[3], ...(r[1] ? { final: un(r[4]) } : {}) };
  }
  if ((r = m(`(!?) ?d (\\d{3,4}) (?:(before|after|on|to) )?(\\d{3,4})(?: ${Q})?`)) && (r[1] || r[5] === undefined)) {
    const side = r[3] === 'before' || r[3] === 'after' ? r[3] : undefined;
    return { do: 'drag', n: +r[2], to: +r[4], side, ...(r[1] ? { final: un(r[5]) } : {}) };
  }
  if ((r = m('g (\\d{3,4}) "?circle"?'))) return { do: 'path', n: +r[1], circle: true };
  if ((r = m(`g (\\d{3,4}) ${Q}`))) {
    const points = r[2].trim().split(/\s+/).map((x) => x.split(',').map(Number));
    return points.length > 1 && points.every((p) => p.length === 2 && p.every((v) => v >= 0 && v <= 100))
      ? { do: 'path', n: +r[1], points: points as [number, number][] } : null;
  }
  if ((r = m(`f (\\d{3,4}) ${Q}`))) return { do: 'upload', n: +r[1], text: un(r[2]) };
  if ((r = m('v(?: (\\d{3,4}))?( up)?'))) return { do: 'scroll', ...(r[1] ? { n: +r[1] } : {}), ...(r[2] ? { up: true } : {}) };
  if ((r = m(`l ${Q}`))) return { do: 'lines', text: un(r[1]) };
  if (s === 'b') return { do: 'back' };
  if (s === 'h') return { do: 'home' };
  if (s === '...' || s === '…') return { do: 'more' };
  if ((r = m(`u ${Q}`) ?? m('u (\\S+)'))) return { do: 'address', text: un(r[1]) };
  if ((r = m(`([=x]) ${Q}(?: ${Q})?`) ?? /^([=x]) "(.*?)"(?: "(.*)")?$/.exec(s))) return { do: r[1] === '=' ? 'done' : 'stop', text: un(r[2]), shown: un(r[3]) };
  return null;
}

const ONLY_GERMAN = new Set('und das eine einen einem einer auf nicht bitte für zu zum zur ins ist ich mir mich dass öffne schließ schließe schick schicke schreib schreibe geh gehe zeig zeige mach mache stell stelle wähle klick klicke lösch lösche such suche kauf kaufe spiel spiele lies buch buche bestell bestelle sag ruf antworte trag herunter runter hoch'.split(' '));
/** Names and the neighbours' languages have these too: Ursula von der Leyen, "send den til dem" and "lad den" (Danish). */
const ALSO_GERMAN = new Set('der den dem ein mit bei von im wie lad lade'.split(' '));

/** Whether an order is German: two different everyday words, one of them in German alone. The rules are in English, and a small model
 *  answered every second German order in English (30.12.2026). */
export const inGerman = (order: string): boolean => {
  const words = [...new Set(order.toLowerCase().match(/\p{L}+/gu))];
  const only = words.filter((word) => ONLY_GERMAN.has(word)).length;
  return only > 0 && only + words.filter((word) => ALSO_GERMAN.has(word)).length >= 2;
};

// The Context view's arithmetic: long texts in pieces the browser can lay out one by one, the height a text will take, the
// blocks' keys and the rail's ticks.
// Owns: those rules. Never: touches the page.

import { modelTables, type ContextBlock, type ModelTable } from '../../shared/text/context-text.ts';

const PIECE = 4000;

/** A text in pieces of about 4,000 characters, cut at line ends where there are any; joined they are the text again. */
export function textPieces(text: string, size = PIECE): string[] {
  const out: string[] = [];
  let at = 0;
  while (text.length - at > size * 1.5) {
    const line = text.slice(at, at + size + 1).lastIndexOf('\n'); // only this piece: a look back over the whole text at each piece is quadratic
    let end = line > 0 ? at + line + 1 : at + size;
    if (/[\uD800-\uDBFF]/.test(text[end - 1]!)) end++; // never through one character
    out.push(text.slice(at, end));
    at = end;
  }
  out.push(text.slice(at));
  return out;
}

const WIDE = 80, NARROW = 40; // characters in a row: about the Activity page's width, and a phone's

/** About how many rows a text takes. A line break at its end begins none: nothing is drawn behind it. */
export function textRows(text: string, columns = WIDE): number {
  let rows = text ? 0 : 1;
  for (let at = 0; at < text.length;) {
    const line = text.indexOf('\n', at), end = line < 0 ? text.length : line;
    rows += Math.max(1, Math.ceil((end - at) / columns));
    at = end + 1;
  }
  return rows;
}

/** The room a text holds before the browser lays it out, so the rail lands right and a scroll does not jump: its rows at both widths, of which activity.css takes the panel's. */
export type Rows = { '--wide': number; '--narrow': number };
export const rowsOf = (count: (columns: number) => number): Rows => ({ '--wide': count(WIDE), '--narrow': count(NARROW) });

/** `section`: the part of the live block that begins with this piece; `inside`: the one it stands in. */
export interface TextPart { text: string; rows: Rows; section?: string; inside?: string; table?: ModelTable }

/**
 * A part's text as it is drawn: in pieces, cut too where a part the rail jumps to begins and ends (`cuts`) and around each
 * models table, which is drawn as cards: the line break behind it goes with it, it would stand as an empty line under the last
 * card. Joined it is the text again.
 */
export function textParts(text: string, cuts: ReadonlyArray<{ at: number; to: number; name: string }> = []): TextPart[] {
  const tables = modelTables(text);
  const marks = [...new Set([0, ...cuts.flatMap((cut) => [cut.at, cut.to]), ...tables.flatMap((table) => [table.from, table.to + 1]), text.length])].filter((mark) => mark <= text.length).sort((a, b) => a - b);
  return marks.slice(1).flatMap((end, i) => {
    const from = marks[i]!, table = tables.find((one) => one.from === from), cut = cuts.find((one) => one.at <= from && from < one.to);
    const slice = text.slice(from, end);
    return (table ? [slice] : textPieces(slice)).map((piece, nth) => (
      { text: piece, rows: rowsOf((columns) => textRows(piece, columns)), section: !nth && cut?.at === from ? cut.name : undefined, inside: cut?.name, table }
    ));
  });
}

/** The skills' list cut around each skill's name ("- name – what it is for"): every second part is a name. Joined it is the text again. */
export const skillNames = (text: string): string[] => text.split(/(?<=^- )(\S+)(?= – )/m);

/** The rows a folded piece takes: one, and a tool's row has its description under its name, in two rows at most. */
export const foldRows = (kind: string, line: string, columns = WIDE): number => (kind === 'tool' && line ? 1 + Math.min(2, textRows(line, columns)) : 1);

/** A key per block that stays with it when the view refreshes and blocks before it come or go: its drawn text stays. */
export function blockKeys(blocks: ReadonlyArray<{ kind: string; head: string; body: string }>): string[] {
  const seen = new Map<string, number>();
  return blocks.map(({ kind, head, body }) => {
    const key = `${kind} ${head} ${body.slice(0, 80)}`, nth = (seen.get(key) ?? 0) + 1;
    seen.set(key, nth);
    return `${key} ${nth}`;
  });
}

/** What the rail marks: a person's chat line, other text that went to the agent, the agent's own words, a tool call (a tool's card too) and its result. */
export type RailKind = 'person' | 'input' | 'own' | 'call' | 'result';

/** A person's chat line by its label: "(CEO)" or their device's number behind the name, which no agent has (runtime/context/render.ts lineLabel). */
const PERSON = /^\[[^\]\n]* · [^·\]\n]*(?:\(CEO\)| \d+\.\d+)(?: \(quiet\))? · [^\]\n]* #\d+\]/m;

export function railKind({ kind, area, tools, body }: ContextBlock): RailKind | undefined {
  if (kind === 'user' || (kind === 'system' && area === 'chat')) return PERSON.test(body) ? 'person' : 'input';
  if (kind === 'agent') return 'own';
  if (kind === 'result') return 'result';
  return kind === 'call' || tools ? 'call' : undefined;
}

export interface RailTick { at: number; kind: RailKind; stop: number }

const TELLS: Record<RailKind, number> = { result: 0, call: 1, own: 2, input: 3, person: 4 };

/**
 * The ticks for `kinds.length` stops, at most `most` of them. Neighbours share one; it takes the look of the most telling
 * among them, and `stop`, where a press on it lands, is that one. `at`: 0 to 1 along the rail.
 */
export function railTicks(kinds: readonly RailKind[], most: number): RailTick[] {
  const n = kinds.length;
  const slots = Math.max(1, Math.min(n, Math.floor(most)));
  const ticks: RailTick[] = [];
  kinds.forEach((kind, stop) => {
    const slot = n <= slots ? stop : Math.floor((stop * slots) / n);
    const at = slots === 1 ? 0 : slot / (slots - 1);
    const last = ticks.at(-1);
    if (last?.at !== at) ticks.push({ at, kind, stop });
    else if (TELLS[kind] > TELLS[last.kind]) Object.assign(last, { kind, stop });
  });
  return ticks;
}

/** The one of `n` a point of the rail (0 to 1) stands for. */
export const railIndex = (ratio: number, n: number): number => Math.min(n - 1, Math.max(0, Math.round(ratio * (n - 1))));

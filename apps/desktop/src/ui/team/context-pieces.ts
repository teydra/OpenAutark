// The Context view's arithmetic: long texts in pieces the browser can lay out one by one, the height a text will take, the
// blocks' keys and the rail's ticks.
// Owns: those rules. Never: touches the page.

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

const COLUMNS = 80; // characters in a row: about the Activity page's width; a narrower panel corrects itself once drawn

/** About how many rows a text takes: the room it holds before the browser lays it out, so the rail lands right. */
export function textRows(text: string): number {
  let rows = 0;
  for (let at = 0; at <= text.length;) {
    const line = text.indexOf('\n', at), end = line < 0 ? text.length : line;
    rows += Math.max(1, Math.ceil((end - at) / COLUMNS));
    at = end + 1;
  }
  return rows;
}

/** A key per block that stays with it when the view refreshes and blocks before it come or go: its drawn text stays. */
export function blockKeys(blocks: ReadonlyArray<{ kind: string; title: string; text: string }>): string[] {
  const seen = new Map<string, number>();
  return blocks.map(({ kind, title, text }) => {
    const key = `${kind} ${title} ${text.slice(0, 80)}`, nth = (seen.get(key) ?? 0) + 1;
    seen.set(key, nth);
    return `${key} ${nth}`;
  });
}

export interface RailTick { at: number; user: boolean }

/** The ticks for `users.length` messages (true: to the agent), at most `most` of them: neighbours share one, and then all are alike. `at`: 0 to 1 along the rail. */
export function railTicks(users: readonly boolean[], most: number): RailTick[] {
  const n = users.length;
  const slots = Math.max(1, Math.min(n, Math.floor(most)));
  const ticks: RailTick[] = [];
  users.forEach((user, i) => {
    const slot = n <= slots ? i : Math.floor((i * slots) / n);
    const at = slots === 1 ? 0 : slot / (slots - 1);
    const last = ticks.at(-1);
    if (last?.at !== at) ticks.push({ at, user: user && n <= slots });
  });
  return ticks;
}

/** The message a point of the rail (0 to 1) stands for. */
export const railIndex = (ratio: number, n: number): number => Math.min(n - 1, Math.max(0, Math.round(ratio * (n - 1))));

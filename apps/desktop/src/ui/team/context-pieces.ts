// The Context view's arithmetic: long texts in pieces the browser can lay out one by one, and the rail's ticks.
// Owns: those two rules. Never: touches the page.

const PIECE = 4000;

/** A text in pieces of about 4,000 characters, cut at line ends where there are any; joined they are the text again. */
export function textPieces(text: string, size = PIECE): string[] {
  const out: string[] = [];
  let at = 0;
  while (text.length - at > size * 1.5) {
    const line = text.lastIndexOf('\n', at + size);
    let end = line > at ? line + 1 : at + size;
    if (/[\uD800-\uDBFF]/.test(text[end - 1]!)) end++; // never through one character
    out.push(text.slice(at, end));
    at = end;
  }
  out.push(text.slice(at));
  return out;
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

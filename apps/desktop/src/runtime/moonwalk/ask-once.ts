// Hands on a plan's answer line by line while its program still writes it, and each line once, although the program can throw a
// try away and begin the answer again behind the engine's back.
// A new try is held against the lines that went out: as long as it says the same it is only followed, what comes after them goes
// out. Once it says something else nothing more goes out: the presses of the try before are done, and only the page can tell what
// they changed. `end` says so, and the job looks again.
// A program that does not say where a try begins is not trusted with that: its text counts when it is complete.
// Owns: which line of which try goes out. Never: reads what a line means.

export interface OnceReader {
  /** The model begins an answer: everything before it in this turn is void. */
  start(): void;
  push(delta: string): void;
  /** A block of text is complete: a last line without a break is whole. */
  block(): void;
  /** The whole answer as the program names it at its end. False: other lines than these went out. */
  end(text: string): boolean;
}

export function onceReader(feed: (delta: string) => void): OnceReader {
  const out: string[] = []; // the lines that went out, over all tries
  let at = 0; // the line of this try that comes next
  let rest = '';
  let told = false;
  let other = false;
  const line = (raw: string): void => {
    const text = raw.trim();
    if (!text || other) return;
    if (at === out.length) {
      out.push(text);
      feed(`${text}\n`);
    } else if (out[at] !== text) {
      other = true;
      return;
    }
    at++;
  };
  const take = (text: string): void => {
    const lines = (rest + text).split('\n');
    rest = lines.pop() ?? '';
    lines.forEach(line);
  };
  const block = (): void => { const last = rest; rest = ''; line(last); };
  const start = (): void => { at = 0; rest = ''; other = false; };
  return {
    start() { told = true; start(); },
    push(delta) { if (told) take(delta); },
    block() { if (told) block(); },
    end(text) {
      start();
      take(text);
      block();
      return !other && at === out.length;
    },
  };
}

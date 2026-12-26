// Cuts a model's answer into lines while it is still being written, so the job presses on the first one before the last is there.
// A line counts once its line break has arrived. The last line has none: it counts only when the model ended by itself. An
// answer the limit or a broken connection cut off ends in half a command ("press 1" of "press 12"), so that rest is dropped.
// Owns: where a line ends and what of a cut answer still counts. Never: reads what a line means, or asks a model.

export interface LineReader {
  /** The next piece of the answer; every line it completes goes out at once, in order. */
  push(delta: string): void;
  /** The answer is over. `whole`: the model ended by itself, so a last line without a break counts too. Returns the text that counts. */
  end(whole: boolean): string;
  /** How many lines went out so far. */
  given(): number;
  /** How many characters arrived so far, a cut rest included. */
  size(): number;
}

export function lineReader(onLine?: (line: string) => void): LineReader {
  let text = '';
  let seen = 0;
  let lines = 0;
  const give = (raw: string) => {
    const line = raw.trim();
    if (!line) return;
    lines++; // before the call: a reader that throws has still been given this line, so the question is not sent again
    onLine?.(line);
  };
  return {
    push(delta) {
      text += delta;
      for (let at = text.indexOf('\n', seen); at >= 0; at = text.indexOf('\n', seen)) {
        const line = text.slice(seen, at);
        seen = at + 1;
        give(line);
      }
    },
    end(whole) {
      if (whole && seen < text.length) {
        const line = text.slice(seen);
        seen = text.length;
        give(line);
      }
      return text.slice(0, seen).trim();
    },
    given: () => lines,
    size: () => text.length,
  };
}

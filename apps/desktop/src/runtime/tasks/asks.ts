// Build list 2#38 ("never lose an ask: every ask in a line becomes a task"): the asks a person's line lists – a list of
// bullet or numbered lines, or one dictated sentence of three or more short steps between commas or semicolons ("Antrag
// schicken, unten Zusatz dazuschreiben, in den Kalender eintragen"). A line of prose – a question, sentences that end
// inside it, long parts – or a goal with its steps after a colon lists none: it stays one task as before.
// Owns: reading the asks out of a line. Never: makes tasks itself (tasks/quick.ts does).

const BULLET = /^\s*(?:[-*•]|\d+[.)])\s+/;
const words = (part: string) => part.split(/\s+/).filter(Boolean).length;

/** The asks a line lists, in its order; [] when it is no list (see the header). */
export function asksOf(text: string): string[] {
  // A goal with its steps ("Get signing done: buy …, sign …") is one piece of work its owner plans – no list of asks.
  if (/:\s/.test(text) || /:\s*$/m.test(text)) return [];
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const bullets = lines.filter((line) => BULLET.test(line)).map((line) => line.replace(BULLET, '').trim()).filter((part) => words(part) >= 2);
  if (bullets.length >= 2) return bullets;
  if (lines.length !== 1) return [];
  const line = lines[0]!.replace(/[.!]+$/, '');
  if (/[?]/.test(line) || /[.!]\s/.test(line)) return [];
  const parts = line.split(/[,;]/).map((part) => part.replace(/^\s*(?:und|and|dann|then)\s+/i, '').trim()).filter(Boolean);
  if (parts.length < 3 || parts.some((part) => words(part) < 2 || words(part) > 10)) return [];
  return parts;
}

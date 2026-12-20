// A call line that only asks for the sound ("leiser" / "lauter"). Shared: the UI steps the volume by it, the transcript keeps such a line apart.
// Owns: the words that ask for a softer or louder voice. Never: changes the volume itself.

// "(bitte) (etwas|ein bisschen|noch) leiser (bitte)", "lauter", "quieter", "louder", "turn it down/up" – the whole line, nothing else.
const FILL = String.raw`(?:bitte|mal|etwas|ein\s+bisschen|bisschen|ein\s+wenig|noch|viel|mach(?:\s+es)?|sprich|rede|please|a\s+bit|a\s+little|bit|much|be|speak|talk|it|du|kannst\s+du|could\s+you|can\s+you)`;
const WORD = new RegExp(String.raw`^(?:${FILL}\s+)*(leiser|lauter|quieter|louder|softer|turn\s+(?:it\s+)?down|turn\s+(?:it\s+)?up)(?:\s+${FILL})*(?:\s+(?:sein|sprechen|reden|machen|stellen))?(?:\s+bitte|\s+please)?[\s.!?,]*$`, 'i');

/** A call line that only asks for the sound: -1 quieter, +1 louder; anything else 0. */
export function volumeWord(line: string): -1 | 0 | 1 {
  const match = WORD.exec(line.trim().replace(/\s+/g, ' '));
  if (!match) return 0;
  return /^(leiser|quieter|softer|turn\s+(it\s+)?down)$/i.test(match[1]!) ? -1 : 1;
}

// Who spoke a call line: the live voice model names the voice it heard (a participant's name, or a placeholder such as
// "Speaker 2" until it knows), and renames a placeholder once the name comes up (rename_speaker).
// The label is stored as meta.call.speaker; where an agent reads the line it stands before the words in the open mark
// format of dictation: "⟦@Anna⟧ Ja, passt." (marks.ts: SPEAKER_OPEN '⟦@', MARK_CLOSE '⟧'; same name rule).
// Owns: the label's form and the pure steps over stored lines. Never: where lines are stored (runtime/calls/live/speakers.ts).

/** A speaker label as it stands before the words. */
export function speakerTag(name: string): string {
  return `⟦@${name}⟧ `;
}

/** The label as it may be stored: letters, digits, spaces and . ' ’ -, at most 40 characters; '' when nothing is left. */
export function cleanSpeakerName(name: string): string {
  return name.normalize('NFC').replace(/[^\p{L}\p{N} .'’-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 40).trim();
}

const PLACEHOLDER = /^speaker \d{1,3}$/i;

/** "Speaker 2": a voice whose name the model does not know yet. */
export function isPlaceholder(label: string): boolean {
  return PLACEHOLDER.test(label.trim());
}

/** The next free placeholder for the labels given so far. */
export function nextPlaceholder(labels: Iterable<string>): string {
  let max = 0;
  for (const label of labels) {
    const n = isPlaceholder(label) ? Number(label.trim().slice(8)) : 0;
    if (n > max) max = n;
  }
  return `Speaker ${max + 1}`;
}

/** The rule every ask "who spoke" gives the model that hears (realtime/openai.ts, voices.ts). `alone`: who is the only person in the call has their name. */
export function speakerRule(alone: boolean): string {
  return `I use a person's name only when I know it is theirs: they said it, ${alone ? 'someone addressed them by it, or they are the only person in the call' : 'or someone addressed them by it'}. Otherwise the voice is "Speaker 1", "Speaker 2" … – a new number only for a voice not heard before.`;
}

/** One call line as far as its speaker goes. */
export interface SpeakerLine {
  id: string;
  speaker?: string;
}

/** The lines whose label `placeholder` becomes `name` – case-insensitive on the placeholder, nothing else changes. */
export function renamedLines<T extends SpeakerLine>(lines: readonly T[], placeholder: string, name: string): T[] {
  const from = placeholder.trim().toLowerCase();
  if (!from || !name.trim() || from === name.trim().toLowerCase()) return [];
  return lines.filter((line) => line.speaker?.trim().toLowerCase() === from).map((line) => ({ ...line, speaker: name }));
}

/** Follows a chain of renames ("Speaker 2" → "Klaus"), so a label that comes in late still lands on the name. */
export function resolvedSpeaker(label: string, renames: ReadonlyMap<string, string>): string {
  let name = label;
  for (let i = 0; i < 5; i++) {
    const next = renames.get(name.toLowerCase());
    if (!next || next.toLowerCase() === name.toLowerCase()) break;
    name = next;
  }
  return name;
}

/** The model's answer to "who spoke": {"speaker": "Anna"} or {"speaker": "Klaus", "was": "Speaker 2"}; lenient. */
export function parseSpeakerAnswer(text: string): { speaker: string; was?: string } | undefined {
  const raw = text.trim();
  if (!raw) return undefined;
  const json = raw.match(/\{[\s\S]*\}/)?.[0];
  if (json) {
    try {
      const value = JSON.parse(json) as { speaker?: unknown; was?: unknown };
      const speaker = typeof value.speaker === 'string' ? cleanSpeakerName(value.speaker) : '';
      if (!speaker || /^(unknown|none|null)$/i.test(speaker)) return undefined;
      const was = typeof value.was === 'string' ? cleanSpeakerName(value.was) : '';
      return was && isPlaceholder(was) && was.toLowerCase() !== speaker.toLowerCase() ? { speaker, was } : { speaker };
    } catch { /* falls through to the plain line */ }
  }
  const line = cleanSpeakerName(raw.split('\n')[0]!.replace(/^speaker\s*[:=]\s*/i, ''));
  return line && !/^(unknown|none|null)$/i.test(line) && line.split(' ').length <= 4 ? { speaker: line } : undefined;
}

/** The speaker of the line nearest `at` within `windowMs`, for a turn that carries no label of its own. */
export function speakerAt(lines: ReadonlyArray<{ at: number; speaker?: string }>, at: number, windowMs = 15_000): string | undefined {
  let best: { gap: number; speaker: string } | undefined;
  for (const line of lines) {
    if (!line.speaker) continue;
    const gap = Math.abs(line.at - at);
    if (gap <= windowMs && (!best || gap < best.gap)) best = { gap, speaker: line.speaker };
  }
  return best?.speaker;
}

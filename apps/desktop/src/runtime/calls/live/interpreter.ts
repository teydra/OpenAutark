// Gap b6 G1 (owner, company-6 #35: "Wir können ja mit KI einen Dolmetscher haben, der einfach im Meeting dabei ist."): the
// live voice of a call interprets. A chat's setting names the languages (settings.interpret, e.g. "German and English");
// while it is set, every voice of a call in that chat – in an Autark meeting or an agent's seat in Google Meet, Teams or
// Zoom (call.outside join with interpret) – says each line again in the other language and adds nothing of its own.
// Owns: the setting's form and the voice's interpreter instruction. Never: opens or steers a voice (realtime/setup.ts
// puts the line into the voice's standing text).

export const INTERPRET_MAX = 80;
/** Letters of any script, spaces and the joiners people write between languages. */
const LANGUAGES = /^[\p{L}][\p{L}\s,;/&+↔()-]*$/u;

/** The setting as it is stored: trimmed, one line, plain language names; undefined for an empty text or anything else. */
export function interpretOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(/\s+/g, ' ').trim();
  return text && text.length <= INTERPRET_MAX && LANGUAGES.test(text) ? text : undefined;
}

/** The voice's interpreter instruction for this setting; '' without one. */
export function interpreterLine(languages: string | undefined): string {
  const set = interpretOf(languages);
  if (!set) return '';
  return [
    `Interpreter mode (this chat's setting, it overrides how I talk otherwise): I am the interpreter of this call between ${set}.`,
    'Whatever anyone says in one of these languages I say again at once in the other one – whole and faithful, in the speaker\'s first person, with their tone; no answer, comment, summary or question of my own, and no limit of two sentences.',
    'Names, numbers and dates stay exactly as said. A line already in the language the listener needs I leave unsaid.',
    'Only when someone speaks to me by my name do I answer for myself, briefly, and then go back to interpreting.',
  ].join(' ');
}

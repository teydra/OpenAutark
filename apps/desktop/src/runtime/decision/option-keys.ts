// Letters in place of options a provider's strict answer schema refuses. OpenAI turns the whole request down when an
// enum text holds a quote or a line break ("strict-schema string literals cannot contain a quote or newline"), and an
// option is often somebody's own words, such as a task's title. Then the schema holds only letters, the prompt says
// which option each one stands for, and the answer's letter becomes the option again.
// Letters, not numbers: such titles often begin with a number of their own ("13. Check …").
// Owns: which options need a letter, the letters, and the way back.
// Never: letters where every option passes as it is – a readable option is the better answer.

import { NONE_OPTION } from './types.ts';

/** A quote of either kind, or anything JSON has to escape (a line break, a tab, a backslash). */
const refused = (option: string): boolean => option.includes("'") || JSON.stringify(option) !== `"${option}"`;

/** 0 → A, 25 → Z, 26 → AA. */
function letter(index: number): string {
  const last = String.fromCharCode(65 + (index % 26));
  return index < 26 ? last : letter(Math.floor(index / 26) - 1) + last;
}

export type OptionKeys = {
  /** What the schema offers: a letter per option, and "none" as itself. */
  keys: string[];
  /** The options as the prompt lists them, each on one line behind its letter. */
  lines: string[];
  /** The option an answer means; an answer that is no letter stays as it came. */
  back(answer: string): string;
};

/** The letters for these options, or undefined when all of them can stand in a schema themselves. */
export function optionKeys(options: readonly string[]): OptionKeys | undefined {
  if (!options.some(refused)) return undefined;
  const named = options.map((option, index) => ({ key: option === NONE_OPTION ? NONE_OPTION : letter(index), option }));
  return {
    keys: named.map(({ key }) => key),
    lines: named.map(({ key, option }) => (key === option ? option : `${key}: ${option.replace(/\s+/g, ' ')}`)),
    back: (answer) => named.find(({ key }) => key.toLowerCase() === answer.trim().toLowerCase())?.option ?? answer,
  };
}

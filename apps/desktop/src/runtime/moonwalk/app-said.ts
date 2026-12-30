// Which app a person wants in front of them, while they still speak: "Open Spotify and pl..." is enough to open it (30.12.2026).
// Only apps whose name was said are asked about, so without a name nothing goes to a model, and never the list of what is installed.
// Owns: which names stand in the words, the question to the quick model (ask-quick.ts) and what its answer counts as.
// Never: sends anything, opens an app, or hears a word (computer/moon-ahead.ts).

import { QUICK_MODEL } from './quick.ts';

/** Asked word by word about 92 sentences, 30.12.2026: 39 opened the right app, 4 another one first, the others waited for the whole sentence. */
const SURE = 0.9;
/** One word alone can be the start of anything. */
const LEAST_WORDS = 2;
const CHOICES_MOST = 8;
const NONE = 'none';

/** Words of an app's name that say nothing alone: they stand in many sentences and many names. */
const PLAIN = new Set(['google', 'microsoft', 'windows', 'media', 'player', 'play', 'store', 'file', 'tool', 'tools', 'manager', 'task', 'studio', 'code',
  'shopping', 'app', 'desktop', 'system', 'get', 'help', 'hilfe', 'the', 'and', 'for', 'und', 'der', 'die', 'das', 'mit', 'für']);
/** What stands beside a program in the start menu and is none. */
const BESIDE = /(?<![\p{L}])(?:(?:un|de)install\p{L}*|deinstall\p{L}*|documentation|docs|manuals?|readme|read me|release notes|website|web site|handbuch|dokumentation)(?![\p{L}])/iu;

/** What they point at is on the screen now: another app in front would take "this picture" away before the job has it. */
const HERE = /^(?:this|these|here|hier|dies(?:e[mnrs]?)?)$/u;

/** Words without case, accents and signs. */
const wordsOf = (text: string): string[] => text.toLowerCase().normalize('NFKD').replace(/[\p{M}'’]/gu, '').match(/[\p{L}\p{N}]+/gu) ?? [];

/** The apps of a list that somebody could ask for, each once. */
export const askable = (names: readonly string[]): string[] => [...new Set(names.map((name) => name.trim()))].filter((name) => name.length <= 80 && wordsOf(name).length > 0 && !BESIDE.test(name));

/** The apps named in the words, the one named last first: by their whole name, or by one word that is theirs. None while the words point at the screen.
 *  `least`: so many words it takes; a finished order can be one. */
export function namedApps(apps: readonly string[], words: string, least = LEAST_WORDS): string[] {
  const said = wordsOf(words);
  if (said.length < least || said.some((word) => HERE.test(word))) return [];
  const last = (app: string): number => {
    const name = wordsOf(app);
    const own = new Set(name.filter((word) => word.length > 2 && !PLAIN.has(word)));
    const whole = name.length > 1 || name[0]!.length > 2 ? name : [];
    return said.findLastIndex((word, i) => own.has(word) || (whole.length > 0 && i >= whole.length - 1 && whole.every((one, k) => said[i - whole.length + 1 + k] === one)));
  };
  return apps.map((app) => ({ app, at: last(app) })).filter(({ at }) => at >= 0).sort((a, b) => b.at - a.at).slice(0, CHOICES_MOST).map(({ app }) => app);
}

/** The question about these apps. `on`: whose they are. */
export function appBody(words: string, apps: readonly string[], on: 'pc' | 'phone'): Record<string, unknown> {
  return {
    model: QUICK_MODEL,
    input: `An assistant works ${on === 'pc' ? 'the programs of a Windows PC' : 'the apps of an Android phone'} for a person. The person is still speaking: these are their words so far, and the sentence may go on.\nWORDS SO FAR: ${words}`,
    questions: [{ type: 'choice', name: 'app', instructions: 'Which app does the person want to have in front of them for what they say?', choices: [
      ...apps.map((app, n) => ({ value: String(n), description: `The app ${app}` })),
      { value: NONE, description: 'No app is clear yet, or they want something done on the screen that is open now.' },
    ] }],
  };
}

/** The app an answer to `appBody` is sure of. */
export function appSaid(answer: unknown, apps: readonly string[]): { app: string; sure: number } | undefined {
  const { answers } = (answer ?? {}) as { answers?: { choice?: unknown; confidence?: unknown }[] };
  const { choice, confidence } = (Array.isArray(answers) && answers[0]) || {};
  const app = typeof choice === 'string' && choice !== NONE ? apps[Number(choice)] : undefined;
  return app !== undefined && typeof confidence === 'number' && confidence >= SURE ? { app, sure: confidence } : undefined;
}

// The words of a permission ask, in German and English (10.12.2026, task 3.4.26: an older user in Secure mode saw
// "Run: cd … for b in google-chrome…" with English buttons while the agent spoke German). Every ask leads with one plain
// sentence – what the agent wants to do, in the first person – and keeps the exact step behind "Details". That sentence is
// always the app's own, built from the real tool and its arguments; the agent's purpose, when it gave one in the person's
// language, only follows it – never replaces it (an agent could write "I only want to look" over a delete).
// One home for both sides: the runtime writes the to-do, its push and the "Blocked" line (runtime/security/service.ts,
// runtime/tasks/approval-todo.ts), the UI the waiting line, Settings › Security and the Secure-mode notice.
// Owns: these words and which language they come in. Never: reads settings, decides a step or asks anything.
// The rest of the app is English; only what a person must understand to say yes or no follows their language.

import { SECURITY_LABELS, type ApprovalAnswer, type ApprovalPlace, type JobKind, type JobScope, type SecuritySwitch } from '../model/security-settings.ts';
import { welcomeLanguage } from './welcome-languages.ts';

export type PermissionLang = 'de' | 'en';

/** settings.json profile.language → the language of an ask ('de-AT' → German; anything else English). */
export const permissionLang = (code: string | undefined): PermissionLang => (welcomeLanguage(code) === 'de' ? 'de' : 'en');

/** What a step is about besides its switch: said by the tool or the engine that asks. */
export interface AskAbout {
  verb?: 'delete' | 'search';
  /** What the sentence names: the words searched for, the PC a call comes from. */
  text?: string;
  /** Further files of the same step. */
  more?: number;
  /** The agent's own one sentence of purpose (shell.exec `why`, Claude Code's `description`, Codex's `reason`). */
  why?: string;
  /** The exact step, whole (a command with its line breaks) – shown behind "Details". */
  detail?: string;
}

export interface AskStep extends AskAbout {
  capability: SecuritySwitch;
  /** A step the person allows once for the whole job (shared/model/security-settings.ts JobKind): the sentence names the job's kind, not the step. */
  job?: JobKind;
  /** The file or folder the step reaches, by its last name. */
  name?: string;
  folder?: boolean;
  app?: string;
  /** A 'use' job: the agent's name – the ask says who taps in which app. */
  who?: string;
  site?: string;
  /** web: a search, or a step in a tab that is open. */
  web?: 'search' | 'tab';
  /** web 'chosen': the site is new to this PC's list (the ask offers "Always: <site>"). */
  newSite?: boolean;
}

const WHY_MAX = 200;
/** The agent's sentence is taken only when it is one the person can read: first person, in their language. */
const FIRST_PERSON: Readonly<Record<PermissionLang, RegExp>> = { de: /^Ich\s/, en: /^I(\s|['’])/ };

/** The agent's purpose as one line, or undefined when it is not the sentence asked for (then the app's own stands). */
export function agentPurpose(why: string | undefined, lang: PermissionLang): string | undefined {
  const line = (why ?? '').replace(/[`*_#<>[\]|]+/g, '').replace(/\s+/g, ' ').trim();
  if (!FIRST_PERSON[lang].test(line)) return undefined;
  const cut = line.length > WHY_MAX ? `${line.slice(0, WHY_MAX - 1).trimEnd()}…` : line;
  return /[.!?…]$/.test(cut) ? cut : `${cut}.`;
}

const short = (text: string | undefined): string => {
  const line = (text ?? '').replace(/\s+/g, ' ').trim();
  return line.length > 60 ? `${line.slice(0, 59)}…` : line;
};

/** Shell words that only set a command up or build a loop – the program is the word after them. */
const SETUP_WORDS = new Set(['sudo', 'env', 'time', 'nohup', 'exec', 'command', 'nice', 'do', 'then', 'else', 'elif', '!', '{', '(']);
/** Shell syntax and moves that name no program of their own: a segment starting with one says nothing (`cd /tmp && uname`). */
const SYNTAX_WORDS = new Set(['cd', 'pushd', 'popd', 'export', 'unset', 'set', 'for', 'while', 'until', 'if', 'case', 'select', 'function', 'done', 'fi', 'esac', 'in', '}', ')']);

/** The program a command segment runs, by its bare name ("/usr/bin/uname -a" → "uname"); undefined when it names none. */
function programOf(segment: string): string | undefined {
  const words = segment.trim().split(/\s+/);
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i].replace(/^[({]+/, '');
    if (!word || /^[A-Za-z_][A-Za-z0-9_]*=/.test(word) || SETUP_WORDS.has(word)) continue;
    if (word.startsWith('-') && i > 0 && SETUP_WORDS.has(words[i - 1])) continue; // sudo -n, env -i
    if (SYNTAX_WORDS.has(word)) return undefined;
    if (/[$`~]/.test(word)) return undefined; // a variable or a home path is no program name we can read
    const name = (word.split(/[\\/]/).pop() ?? '').replace(/\.(exe|cmd|bat|ps1)$/i, '');
    return /^[A-Za-z0-9][A-Za-z0-9_.+-]{0,39}$/.test(name) ? name : undefined;
  }
  return undefined;
}

/** "uname", "uname and grep": the first two programs a shell command runs, in the person's language; undefined when none can be read (then the sentence stays generic). */
export function namedPrograms(command: string | undefined, lang: PermissionLang): string | undefined {
  const bare = (command ?? '').replace(/"[^"]*"|'[^']*'/g, '""').replace(/\$\([^)]*\)|`[^`]*`/g, '');
  const names: string[] = [];
  for (const segment of bare.split(/&&|\|\||[;|&\n]/)) {
    const name = programOf(segment);
    if (name && !names.includes(name)) names.push(name);
    if (names.length === 2) break;
  }
  return names.join(lang === 'de' ? ' und ' : ' and ') || undefined;
}

type Say = (step: AskStep, name: string, text: string) => string;

/** The app's own sentence per switch. `name`: the file, folder, app or site; `text`: AskAbout.text. */
const SAY: Readonly<Record<PermissionLang, Record<SecuritySwitch, Say>>> = {
  en: {
    read: (s, name, text) => s.verb === 'search' ? (text ? `I want to search your files for “${text}”.` : 'I want to search your files.')
      : !name ? 'I want to read files on this PC.' : s.folder ? `I want to look into the folder “${name}”.` : `I want to read the file “${name}”.`,
    write: (s, name) => s.verb === 'delete' ? (!name ? 'I want to delete files.' : s.more ? `I want to delete “${name}” and ${s.more} more.` : `I want to delete “${name}”.`)
      : !name ? 'I want to change files on this PC.' : s.folder ? `I want to change files in the folder “${name}”.` : `I want to change the file “${name}”.`,
    commands: (s) => { const named = namedPrograms(s.detail, 'en'); return named ? `I want to run ${named} on this PC.` : 'I want to run a command on this PC.'; },
    web: (s, name, text) => s.web === 'search' ? (text ? `I want to search the web for “${text}”.` : 'I want to search the web.')
      : name ? `I want to open the website ${name}${s.newSite ? ' for the first time' : ''}.` : 'I want to use a website.',
    computer: (_s, name) => name ? `I want to use the app ${name} on this PC.` : 'I want to use an app on this PC.',
    phone: (s) => s.job === 'look' ? 'I want to look at your phone for this job – only read, I tap nothing in your apps.'
      : s.job === 'use' && s.app ? `${s.who ?? 'The agent'} wants to tap and swipe in ${s.app}.` : 'I want to use your phone.',
    message: (_s, name) => name ? `I want to send a message to someone on ${name}.` : 'I want to send a message to someone.',
    publish: (_s, name) => name ? `I want to publish something on ${name}.` : 'I want to publish something.',
    accounts: () => 'I want to use one of your sign-ins or passwords.',
    setup: () => 'I want to change a setting of Autark.',
    team: () => 'I want to add or change an agent in your team.',
    money: (_s, name) => name ? `I want to pay for something on ${name}.` : 'I want to pay for something.',
    otherPcs: (_s, _name, text) => text ? `I want to do something on this PC, asked from ${text}.` : 'I want to do something on this PC, asked from another PC.',
    feedback: () => 'I want to send a report to the maker of Autark.',
  },
  de: {
    read: (s, name, text) => s.verb === 'search' ? (text ? `Ich möchte deine Dateien nach „${text}“ durchsuchen.` : 'Ich möchte deine Dateien durchsuchen.')
      : !name ? 'Ich möchte Dateien auf diesem PC lesen.' : s.folder ? `Ich möchte in den Ordner „${name}“ schauen.` : `Ich möchte die Datei „${name}“ lesen.`,
    write: (s, name) => s.verb === 'delete' ? (!name ? 'Ich möchte Dateien löschen.' : s.more ? `Ich möchte „${name}“ und ${s.more} weitere löschen.` : `Ich möchte „${name}“ löschen.`)
      : !name ? 'Ich möchte Dateien auf diesem PC ändern.' : s.folder ? `Ich möchte Dateien im Ordner „${name}“ ändern.` : `Ich möchte die Datei „${name}“ ändern.`,
    commands: (s) => { const named = namedPrograms(s.detail, 'de'); return named ? `Ich möchte ${named} auf diesem PC ausführen.` : 'Ich möchte einen Befehl auf diesem PC ausführen.'; },
    web: (s, name, text) => s.web === 'search' ? (text ? `Ich möchte im Internet nach „${text}“ suchen.` : 'Ich möchte im Internet suchen.')
      : name ? `Ich möchte die Website ${name}${s.newSite ? ' zum ersten Mal' : ''} öffnen.` : 'Ich möchte eine Website benutzen.',
    computer: (_s, name) => name ? `Ich möchte die App ${name} auf diesem PC benutzen.` : 'Ich möchte eine App auf diesem PC benutzen.',
    phone: (s) => s.job === 'look' ? 'Ich möchte für diese Aufgabe auf dein Handy schauen – nur lesen, in deinen Apps tippe ich nichts an.'
      : s.job === 'use' && s.app ? `${s.who ?? 'Der Agent'} möchte in ${s.app} tippen und wischen.` : 'Ich möchte dein Handy benutzen.',
    message: (_s, name) => name ? `Ich möchte jemandem auf ${name} eine Nachricht schicken.` : 'Ich möchte jemandem eine Nachricht schicken.',
    publish: (_s, name) => name ? `Ich möchte etwas auf ${name} veröffentlichen.` : 'Ich möchte etwas veröffentlichen.',
    accounts: () => 'Ich möchte eine deiner Anmeldungen oder Passwörter benutzen.',
    setup: () => 'Ich möchte eine Einstellung von Autark ändern.',
    team: () => 'Ich möchte einen Agenten in deinem Team einstellen oder ändern.',
    money: (_s, name) => name ? `Ich möchte auf ${name} etwas bezahlen.` : 'Ich möchte etwas bezahlen.',
    otherPcs: (_s, _name, text) => text ? `Ich möchte auf diesem PC etwas tun, das von ${text} kommt.` : 'Ich möchte auf diesem PC etwas tun, das von einem anderen PC kommt.',
    feedback: () => 'Ich möchte einen Bericht an den Hersteller von Autark schicken.',
  },
};

/** What the gate knows of a step, as the sentence reads it: the file or folder by its last name, the app, the site (a new one says so). */
export function askStep(req: { ask?: AskAbout; path?: string; app?: string; site?: string; web?: 'search' | 'tab'; job?: JobKind; scope?: JobScope; who?: string }, capability: SecuritySwitch, folder: boolean, place?: ApprovalPlace): AskStep {
  const name = req.path ? req.path.split(/[\\/]/).filter(Boolean).pop() : undefined;
  const site = place?.kind === 'site' ? place.value : req.site;
  // A phone app's label is its maker's text: no markup, no direction marks, kept short.
  const inApp = req.scope ? short(req.scope.name.replace(/[`*#<>[\]|‎‏‪-‮⁦-⁩]+/g, '')) : '';
  return {
    ...req.ask, capability, ...(req.job ? { job: req.job } : {}), ...(name ? { name, folder } : {}), ...(capability === 'computer' && req.app ? { app: req.app } : {}),
    ...(inApp ? { app: inApp, who: req.who } : {}),
    ...(site ? { site } : {}), ...(req.web ? { web: req.web } : {}), ...(place?.kind === 'site' ? { newSite: true } : {}),
  };
}

/** The exact step behind "Details": the step's own whole text (a command with its line breaks), else its one-line summary; kept to 4,000 characters. */
export const detailOf = (ask: AskAbout | undefined, summary: string): string => (ask?.detail ?? '').trim().slice(0, 4_000) || summary;

/** A shell command that deletes (rm, Remove-Item, del, find -delete …), so the app's sentence names it. A miss still says "run a command". */
const DELETES = /(?:^|[;&|\n({]|\b(?:sudo(?:\s+-\S+)*|xargs(?:\s+-\S+)*|then|do)\s|\s-exec(?:dir)?\s|(?:-c|\/c|-Command)\s+["'])\s*(?:(?:[^\s;&|"']*\/)?(?:rm|rmdir|unlink|shred|rd|del|erase|ri|Remove-Item)(?=\s|$)|git\s+(?:rm|clean)\b)|\s-delete\b/i;
const DELETING_COMMAND: Readonly<Record<PermissionLang, string>> = {
  en: 'I want to delete files on this PC with a command.',
  de: 'Ich möchte mit einem Befehl auf diesem PC Dateien löschen.',
};

/** The app's sentence for a step, from what the tool really does. */
function appSentence(step: AskStep, lang: PermissionLang): string {
  // `write` too: a command in a closed folder, or one Codex wants to run outside its sandbox
  if (step.verb !== 'delete' && (step.capability === 'commands' || step.capability === 'write') && DELETES.test(step.detail ?? '')) return DELETING_COMMAND[lang];
  const name = step.capability === 'read' || step.capability === 'write' ? short(step.name) : step.app ?? step.site ?? '';
  return SAY[lang][step.capability](step, name, short(step.text));
}

/** What an ask leads with: the app's sentence first, then the agent's own purpose when it gave one. */
export function plainSentence(step: AskStep, lang: PermissionLang): string {
  const app = appSentence(step, lang);
  const own = agentPurpose(step.why, lang);
  return own && own !== app ? `${app} ${own}` : app;
}

const GERMAN_LABELS: Readonly<Record<SecuritySwitch, string>> = {
  read: 'Dateien lesen', write: 'Dateien ändern und löschen', commands: 'Befehle ausführen', web: 'Internet',
  computer: 'Apps auf diesem PC bedienen', phone: 'Dein Handy bedienen', message: 'Nachrichten an andere', publish: 'Veröffentlichen',
  accounts: 'Konten, Anmeldungen und Passwörter', setup: 'Einstellungen von Autark', team: 'Agenten einstellen und ändern',
  money: 'Geld ausgeben', otherPcs: 'Anfragen von anderen PCs', feedback: 'Berichte an den Hersteller',
};

/** A switch by its name in an ask (English: the same words as Settings › Security). */
export const switchLabel = (capability: SecuritySwitch, lang: PermissionLang): string => (lang === 'de' ? GERMAN_LABELS[capability] : SECURITY_LABELS[capability]);

/** An answer as its button says it, and as the to-do and the agent's wake quote it. */
export function answerWords(request: { capability: SecuritySwitch; place?: ApprovalPlace; job?: JobKind }, answer: ApprovalAnswer, lang: PermissionLang, placeName?: string): string {
  const de = lang === 'de';
  const always = de ? 'Immer' : 'Always';
  switch (answer) {
    case 'once': return request.job ? (de ? 'Für diese Aufgabe erlauben' : 'Allow for this job') : de ? 'Einmal erlauben' : 'Allow once';
    case 'setting': return `${always}: ${switchLabel(request.capability, lang)}`;
    case 'place': return `${always}: ${placeName ?? request.place?.value ?? switchLabel(request.capability, lang)}`;
    case 'decline': return de ? 'Nein' : 'No';
  }
}

/** The PC a held step runs on, as its card names it: the PC's name, or – none given – "your computer". */
export const pcWords = (pc: string | undefined, lang: PermissionLang): string => pc ?? (lang === 'de' ? 'deinem Computer' : 'your computer');

/** The to-do's own reason when Secure mode holds the step (the app's names stay as Settings shows them). */
export function secureWords(pc: string | undefined, lang: PermissionLang): string {
  return lang === 'de'
    ? `Secure mode ist auf ${pcWords(pc, lang)} an, darum fragt Autark dich zuerst. Im Modus Trust AI macht das Team so etwas allein – ändern unter [Settings › Security](#/settings/security).`
    : `Secure mode is on for ${pcWords(pc, lang)}, so Autark asks you first. In Trust AI mode the team does this alone – change it in [Settings › Security](#/settings/security).`;
}

/** The to-do's reason when only a switch holds the step. */
export function closedWords(capability: SecuritySwitch, pc: string | undefined, lang: PermissionLang): string {
  return lang === 'de' ? `„${switchLabel(capability, lang)}“ ist auf ${pcWords(pc, lang)} gesperrt, bis du antwortest.` : `${switchLabel(capability, lang)} is closed on ${pcWords(pc, lang)} until you answer.`;
}

/** Why a step did not run, in the chat line below. */
export function blockedWhy(why: { declined: string } | { closed: SecuritySwitch; pc: string; secure: boolean }, lang: PermissionLang): string {
  const de = lang === 'de';
  if ('declined' in why) return de ? 'du hast Nein gesagt' : `${why.declined} declined it`;
  const mode = why.secure ? (de ? ' im Secure mode' : ' in Secure mode') : '';
  return de ? `„${switchLabel(why.closed, lang)}“ ist auf ${why.pc} gesperrt${mode}` : `${switchLabel(why.closed, lang)} is closed on ${why.pc}${mode}`;
}

/** The quiet line a refused step leaves in the chat it was asked from. */
export function blockedWords(who: string, sentence: string, why: string, lang: PermissionLang): string {
  return lang === 'de' ? `Blockiert: ${who} – „${sentence}“ Das ist nicht passiert (${why}).` : `Blocked: ${who} – “${sentence}” This did not run (${why}).`;
}

/** What a work task, its header and the live bar say while a step waits for the person's click. */
export const waitsForYouWords = (lang: PermissionLang): string => (lang === 'de' ? 'Wartet auf dich: Schritt erlauben' : 'Waits for you: allow a step');

/** "Details", the link under an ask that opens the exact step – the same word in German and English, so it needs no second copy. */
export const DETAILS_WORD = 'Details';

/** The ask card's Trust-switch button in German (the English words are Settings' own: security-model.ts modeTitle, confirmText, LOCK_WORD). 'Trust AI' stays the mode's name. */
export const TRUST_SWITCH_DE = {
  rest: 'Zu Trust AI wechseln',
  confirm: 'Ja, wechseln',
  ask: 'Trust AI öffnet dem Team alles. Modus wechseln?',
  failed: 'Der Modus konnte nicht gewechselt werden',
} as const;
export interface TrustSwitchWords { rest: string; confirm: string; ask: string; failed: string }

/** The Trust-switch words in the ask's language: German here, else the English ones the caller holds (Settings' own, never copied). */
export const trustSwitchWords = (lang: PermissionLang, english: TrustSwitchWords): TrustSwitchWords => (lang === 'de' ? TRUST_SWITCH_DE : english);

/** The quiet Secure-mode line on the Tasks page. */
export const secureNoticeWords = (lang: PermissionLang): { text: string; action: string } => (lang === 'de'
  ? { text: 'Secure mode: Die App fragt dich, bevor das Team mehr tut, als du freigegeben hast.', action: 'Sicherheits-Einstellungen' }
  : { text: 'Secure mode: the app asks you before the team goes beyond what you opened.', action: 'Security settings' });

/** How an ask ends whose job ended first (its run is over, or the app restarted): nobody waits for it any more. */
export const askEndedWords = (lang: PermissionLang): string => (lang === 'de' ? 'Nicht mehr nötig – die Aufgabe ist zu Ende.' : 'No longer needed – the job has ended.');

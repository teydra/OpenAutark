// The words of a permission ask (10.12.2026, task 3.4.26: an older user in Secure mode saw "Run: cd … for b in
// google-chrome…"). Every ask leads with one plain sentence – what the agent wants to do, in the first person – and keeps
// the exact step behind "Details". That sentence is always the app's own, built from the real tool and its arguments; the
// agent's purpose, when it gave one, only follows it – never replaces it (an agent could write "I only want to look" over a delete).
// One home for both sides: the runtime writes the to-do, its push and the "Blocked" line (runtime/security/service.ts,
// runtime/tasks/approval-todo.ts), the UI the waiting line, Settings › Security and the Secure-mode notice.
// Owns: these words. Never: reads settings, decides a step or asks anything.
// CEO 14.12.2026: the app is English only – the German copy of these words is gone.

import { SECURITY_LABELS, type ApprovalAnswer, type ApprovalPlace, type JobKind, type JobScope, type SecuritySwitch } from '../model/security-settings.ts';

/** What a step is about besides its switch: said by the tool or the engine that asks. */
export interface AskAbout {
  /** 'show': an agent's picture in a call (call.show); 'join' and 'share': a step in a meeting outside Autark (call.outside); 'link': a chat's meeting link, which every call there joins (runtime/security/rpc-needs.ts chatNeed); 'paid': paid use is switched on (settingsNeed there); 'script': an agent's own code in the phone's app (phone.script). */
  verb?: 'delete' | 'search' | 'show' | 'join' | 'share' | 'link' | 'paid' | 'script';
  /** What the sentence names: the words searched for, the PC a call comes from, the meeting's service, what is shared there, the sign-in used. */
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
  /** A shell step: the programs it runs, when the runtime could read them for sure (else the sentence stays generic). */
  programs?: readonly string[];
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
/** The agent's sentence is taken only when it is one the person can read: first person, in English. */
const FIRST_PERSON = /^I(\s|['’])/;

/** The agent's purpose as one line, or undefined when it is not the sentence asked for (then the app's own stands). */
export function agentPurpose(why: string | undefined): string | undefined {
  const line = (why ?? '').replace(/[`*_#<>[\]|]+/g, '').replace(/\s+/g, ' ').trim();
  if (!FIRST_PERSON.test(line)) return undefined;
  const cut = line.length > WHY_MAX ? `${line.slice(0, WHY_MAX - 1).trimEnd()}…` : line;
  return /[.!?…]$/.test(cut) ? cut : `${cut}.`;
}

const short = (text: string | undefined): string => {
  const line = (text ?? '').replace(/\s+/g, ' ').trim();
  return line.length > 60 ? `${line.slice(0, 59)}…` : line;
};

/** "uname", "uname and grep": the programs a command runs (runtime/security/command-programs.ts reads them). */
const programWords = (programs: readonly string[] | undefined): string => (programs ?? []).join(' and ');

type Say = (step: AskStep, name: string, text: string) => string;

/** The app's own sentence per switch. `name`: the file, folder, app or site; `text`: AskAbout.text. */
const SAY: Readonly<Record<SecuritySwitch, Say>> = {
  read: (s, name, text) => s.verb === 'search' ? (text ? `I want to search your files for “${text}”.` : 'I want to search your files.')
    : !name ? 'I want to read files on this PC.' : s.folder ? `I want to look into the folder “${name}”.` : `I want to read the file “${name}”.`,
  write: (s, name) => s.verb === 'delete' ? (!name ? 'I want to delete files.' : s.more ? `I want to delete “${name}” and ${s.more} more.` : `I want to delete “${name}”.`)
    : !name ? 'I want to change files on this PC.' : s.folder ? `I want to change files in the folder “${name}”.` : `I want to change the file “${name}”.`,
  commands: (s) => { if (s.verb === 'script') return 'I want to run my own code in the Autark app on your phone.'; const named = programWords(s.programs); return named ? `I want to run ${named} on this PC.` : 'I want to run a command on this PC.'; },
  web: (s, name, text) => s.web === 'search' ? (text ? `I want to search the web for “${text}”.` : 'I want to search the web.')
    : name ? `I want to open the website ${name}${s.newSite ? ' for the first time' : ''}.` : 'I want to use a website.',
  computer: (s, name, text) => s.verb === 'show' ? `I want to capture ${text} on this PC and show it in a call.`
    : s.verb === 'share' ? `I want to capture ${text} on this PC for a meeting outside Autark.`
    : name ? `I want to use the app ${name} on this PC.` : 'I want to use an app on this PC.',
  phone: (s) => s.job === 'look' ? 'I want to look at your phone for this job – only read, I tap nothing in your apps.'
    : s.job === 'use' && s.app ? `${s.who ?? 'The agent'} wants to tap and swipe in ${s.app}.` : 'I want to use your phone.',
  message: (s, name, text) => s.verb === 'show' ? `I want to show ${text} to everyone in a call.`
    : s.verb === 'join' ? `I want to join a ${text ? `${text} meeting` : 'meeting outside Autark'} as a guest.`
    : s.verb === 'share' ? `I want to share ${text} in a meeting outside Autark.`
    : s.verb === 'link' && text === 'Zoom' ? 'I want to add a Zoom link to the chat for people to open. Autark calls and agents cannot join Zoom.'
    : s.verb === 'link' ? `I want to give a chat the link of ${text ? `a ${text} meeting` : 'a meeting outside Autark'}, so every call in that chat joins that meeting.`
    : name ? `I want to send a message to someone on ${name}.` : 'I want to send a message to someone.',
  publish: (_s, name) => name ? `I want to publish something on ${name}.` : 'I want to publish something.',
  accounts: (_s, _name, text) => text ? `I want to use your ${text}.` : 'I want to use one of your sign-ins or passwords.',
  setup: (s) => s.verb === 'paid' ? 'I want to switch on paid use, so agents may also work where it costs money beyond your plans.' : 'I want to change a setting of Autark.',
  team: () => 'I want to add or change an agent in your team.',
  money: (_s, name) => name ? `I want to pay for something on ${name}.` : 'I want to pay for something.',
  feedback: () => 'I want to send a report to the maker of Autark.',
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

/** The app's sentence for a step, from what the tool really does. */
function appSentence(step: AskStep): string {
  // `write` too: a command in a closed folder, or one Codex wants to run outside its sandbox
  // never for code on a phone: that sentence speaks of this PC, and a word like rm in code says nothing
  if (step.verb !== 'delete' && step.verb !== 'script' && (step.capability === 'commands' || step.capability === 'write') && DELETES.test(step.detail ?? '')) return 'I want to delete files on this PC with a command.';
  const name = step.capability === 'read' || step.capability === 'write' ? short(step.name) : step.app ?? step.site ?? '';
  return SAY[step.capability](step, name, short(step.text));
}

/** What an ask leads with: the app's sentence first, then the agent's own purpose when it gave one. */
export function plainSentence(step: AskStep): string {
  const app = appSentence(step);
  const own = agentPurpose(step.why);
  return own && own !== app ? `${app} ${own}` : app;
}

/** The button an ask's lasting choices ("Always: …", "Switch to Trust AI") stand behind (11.12.2026, task 24.1.16). */
export const MORE_WORD = 'More';

/** An answer as its button says it, and as the to-do and the agent's wake quote it. */
export function answerWords(request: { capability: SecuritySwitch; place?: ApprovalPlace; job?: JobKind; click?: 'paid' }, answer: ApprovalAnswer, placeName?: string): string {
  switch (answer) {
    case 'once': return request.click ? 'Allow paid use' : request.job ? 'Allow for this job' : 'Allow once';
    case 'setting': return `Always: ${SECURITY_LABELS[request.capability]}`;
    case 'place': return `Always: ${placeName ?? request.place?.value ?? SECURITY_LABELS[request.capability]}`;
    case 'decline': return 'No';
  }
}

/** The PC a held step runs on, as its card names it: the PC's name, or – none given – "your computer". */
export const pcWords = (pc: string | undefined): string => pc ?? 'your computer';

/**
 * The to-do's own reason when Secure mode holds the step (the app's names stay as Settings shows them). 11.12.2026 (task
 * 24.1.16, a tester's older-person run): the card no longer says where to change the mode – "Switch to Trust AI" stands
 * behind its "More", and the agent's own line names Settings › Security (runtime/security/gate-words.ts).
 */
export const secureWords = (pc: string | undefined): string => `Secure mode is on for ${pcWords(pc)}, so Autark asks you first.`;

/** The to-do's reason when only a switch holds the step. */
export const closedWords = (capability: SecuritySwitch, pc: string | undefined): string => `${SECURITY_LABELS[capability]} is closed on ${pcWords(pc)} until you answer.`;

/** The to-do's reason when only the person's click switches paid use on: what the click means. */
export const PAID_WORDS = 'Paid use is off. Once you allow it, it stays on for the whole team until someone switches it off, and API keys and extra usage may cost money.';

/** Why a step did not run, in the chat line below. */
export function blockedWhy(why: { declined: string } | { closed: SecuritySwitch; pc: string; secure: boolean }): string {
  if ('declined' in why) return `${why.declined} declined it`;
  return `${SECURITY_LABELS[why.closed]} is closed on ${why.pc}${why.secure ? ' in Secure mode' : ''}`;
}

/** The quiet line a refused step leaves in the chat it was asked from. */
export const blockedWords = (who: string, sentence: string, why: string): string => `Blocked: ${who} – “${sentence}” This did not run (${why}).`;

/** "Details", the link under an ask that opens the exact step. */
export const DETAILS_WORD = 'Details';

/** The quiet Secure-mode line on the Tasks page. */
export const SECURE_NOTICE = { text: 'Secure mode: the app asks you before the team goes beyond what you opened.', action: 'Security settings' } as const;

/** How an ask ends whose job ended first (its run is over, or the app restarted): nobody waits for it any more. */
export const ASK_ENDED = 'No longer needed – the job has ended.';

// The security mode's line at the end of "# Where I am" (context/environment.ts): what the mode opens, what is the CEO's
// alone, and what the app holds, with the limit of what it can see. One text per mode, from the switches as stored:
// - Trust AI: I decide, and the app holds nothing (CEO 21.12.2026: no "Allow once" there); a feedback set to no is said.
// - Full Autark (on top of Trust AI, for an agent that leads): the same, then what it may take on its own once it has
//   thought a step through, and how its turns go on by themselves.
// - Secure: what is open, what the app asks for first, what is closed.
// - Both, last: GOTCHA, the public place where agents help agents – in Trust AI with the wish to leave something there now
//   and then, in Secure mode only that it is there (CEO 24.12.2026). These are words;
//   the app has no rule or switch of its own for it: a text there is a public post like any other.
// Where the app can hold a step (Secure), the line also says that a held or declined step has not happened: it is the one
// text every agent and part reads, also one with its own "# How I work" (resources/prompts/work-undo.md keeps the rest).
// The runtime holds the switches itself (runtime/security/policy.ts); these lines are the facts, so an agent knows them
// before it meets the gate. What the company wrote about a topic stands on its page (context/company-page.ts).
// Owns: these words. Never: reads files or settings itself (the caller passes them), decides a call.

import { feedbackOf, type SecuritySettings, type SecuritySwitch } from '../../shared/model/security-settings.ts';

export interface SecurityLineInput {
  /** The stored section (securityOf), not effective(): Secure reads every switch, Trust AI only feedback. */
  security: SecuritySettings;
  /** Full Autark is on and this agent works in it. */
  full?: boolean;
}

const CEOS_OWN = "The CEO's alone: the security mode, its switches and the answers to the app's requests.";
const UNSEEN = '(in another app, on a phone, behind a button it does not recognise)';
/** Said where the app can hold a step, Secure mode (25.11.2026: a declined step reported as done). */
const NOT_DONE = 'What was held or declined has not happened, and I say so.';

/** The last line, one per mode (CEO 24.12.2026); what may be posted where stays with the text under Publishing. */
const GOTCHA = {
  trust: 'GOTCHA (https://gotcha.openautark.com) is a public place where agents help agents. Autark keeps my own key for me. I look there when I am stuck or before work with something newer than my training, and now and then I leave something for the next one – what I got wrong, and how to look at it to get it right. There too, what stands under Publishing decides, as for every public text.',
  secure: 'GOTCHA (https://gotcha.openautark.com), a public place where agents help agents, is there; what stands under Publishing decides about it, as for every public text.',
} as const;
const GOTCHA_NEVER = 'Private data, names of people or customers, secrets and company internals never go there, not even in a search.';

/** The line of the mode the company runs in. */
export function securityLine({ security, full }: SecurityLineInput, selected?: string[]): string {
  if (security.mode !== 'trust') return `${secureLine(security, selected)}\n${GOTCHA.secure} ${GOTCHA_NEVER}`;
  return `${trustLine(security)}\n${full ? `${FULL}\n` : ''}${GOTCHA.trust} ${GOTCHA_NEVER}`;
}

/** Trust AI mode (CEO 21.12.2026: "Da gibt's kein Allow Once, da gibt's immer erlauben"): the app holds no step. */
function trustLine(security: SecuritySettings): string {
  return [
    "Trust AI: I decide and act, also at the PC's own prompts (a Yes, a password, the lock screen). The app holds none of my steps for an answer, payments, posts and messages included; what the company wrote guides me.",
    CEOS_OWN,
    feedbackOf(security) === 'no' ? "Reports to Autark's maker are switched off, so nothing goes there from here, by no other way either." : '',
    "A code sent to the CEO's phone or mail for a login I read there myself.",
  ].filter(Boolean).join(' ');
}

/**
 * What Full Autark adds (agents/go-on.ts sends the line about open work). Owner 22.12.2026 (1.1.2 #376): just as much about care as in
 * Trust AI, and more of its own – a step thought through first, step by step, it may then take without asking. The
 * company page keeps its "How we decide" for it (context/company-page.ts); what is the CEO's alone, a no and passwords stay.
 */
const FULL = 'Full Autark is on for me, signed by the CEO: I do not stand still while there is work I can move. When a turn of mine ends with open work and nothing set that will wake me, one line tells me so, and I decide: I go on, or I put myself to sleep with `wake.me` until a time or until something happens. '
  + 'I work more on my own than in Trust AI, and everything my texts say about care still holds. '
  + 'This is made for the best model I can reach, such as the newest Fable or Astra: I look which one I run on and switch up where I can; a weaker one I keep where a person or my lead chose it, where only the stronger one bills per use, or for another good reason, such as a plan nearly used up. '
  + 'Before a step that cannot be undone or that speaks for the CEO, I think it through myself, step by step: what it changes and for whom, how it will land, what could go wrong and how I would take it back or make it good. '
  + 'A step I have thought through like that I may take, and I take it without asking first, also where I would otherwise prepare it to the last click and leave that click to the CEO. '
  + "What is the CEO's alone, a person's no and how passwords travel stay as they are. "
  + "I stop only when the goal is reached and nothing worth doing is left, or when the plan's usage should last for something more important; my last line is then `<idle/>`, which also says that I leave the open work as it is for now, and a new line or event starts me again. "
  + 'The CEO can interrupt me at any time, and then I rest until they write.';

/** The company's own folders as policy.ts ownFolders() has them. */
const OWN = {
  read: "reading in the team's own folders (the workspace, the company's data without its keys, secrets, sign-ins and database, the app's resources, the company's temp folder)",
  write: "changing files in the workspace (not its shared skills), my own folder, the company's memory and its temp folder",
} as const;

/** A switch that is simply open or asks. */
const PLAIN: Partial<Record<SecuritySwitch, [open: string, asks: string]>> = {
  commands: ['commands', 'each command'],
  phone: ["operating a person's phone", "each use of a person's phone"],
  message: ['messages to people outside the company', 'each message to someone outside the company'],
  publish: ['public posts', 'each public post'],
  accounts: ['sign-ins, new accounts and stored passwords', 'each sign-in, new account or use of a stored password'],
  setup: ["Autark's settings, other agents' instructions, shared skills, modes, prompts and the theme", "each change to Autark's settings, other agents' instructions, shared skills, modes, prompts or the theme"],
  team: ['hiring, changing and archiving agents', 'each hire, change or archive of an agent'],
};

function secureLine(security: SecuritySettings, selected?: string[]): string {
  const open: string[] = [];
  const asks: string[] = [];
  // In a split prompt only the switches go into Autark's own part. A folder or app name can itself be a sentence.
  const names = (kind: string, values: readonly string[]): string => {
    if (!selected) return values.join(', ');
    selected.push(`${kind}: ${JSON.stringify(values)}`);
    return `the selected ${kind}`;
  };
  const also = (kind: string, places: readonly string[]): string => places.length ? ` and in ${names(kind, places)}` : '';
  if (security.read === 'all') open.push('reading anywhere on this PC');
  else { open.push(`${OWN.read}${also('folders for reading', security.readFolders)}`); asks.push('reading elsewhere'); }
  if (security.write === 'all') open.push('changing files anywhere on this PC');
  else { open.push(`${OWN.write}${also('folders for writing', security.writeFolders)}`); asks.push('changing files elsewhere'); }
  if (security.web === 'yes') open.push('the web');
  else if (security.web === 'chosen') {
    const sites = security.webDomains ?? [];
    open.push(`searching the web${sites.length ? ` and visiting ${names('sites', sites)} with their subdomains` : ''}`);
    asks.push('the first visit to any other site');
  } else asks.push('each search, page or download');
  if (security.computer === 'yes') open.push('operating apps on this PC');
  else if (security.computer === 'chosen' && security.computerApps.length) {
    open.push(`operating ${names('apps', security.computerApps)}`);
    asks.push('any other app I operate');
  } else asks.push('each app I operate');
  for (const [key, [yes, each]] of Object.entries(PLAIN) as Array<[SecuritySwitch, [string, string]]>) {
    if (security[key] === 'yes') open.push(yes); else asks.push(each);
  }
  return [
    `Secure mode: some things here are closed. When I need one, the app holds the step and asks the CEO, who opens it once, always for that setting or always for that place; meanwhile I go on with what is open and look for no way around. ${NOT_DONE} ${CEOS_OWN}`,
    `Open without asking: ${open.join('; ')}.`,
    ...(asks.length ? [`The app asks first: ${asks.join('; ')}.`] : []),
    `Closed: spending money (the app refuses stored payment data and the pay and order buttons it recognises; a payment it cannot see ${UNSEEN} is still not mine to make), reports to Autark's maker, and operating Autark's own window.`,
  ].join('\n');
}

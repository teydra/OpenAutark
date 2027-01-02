// What a dashboard and a plugin's own program can read and do, in the words a person decides by, said the same wherever it is
// said: the explanation behind the plus, Settings › Plugins, and the answer an agent gets before it installs one from the
// store. For a dashboard it is what runtime/security/page-calls.ts gives a page: change both together
// (test/unit/ui/plugin-words.test.ts holds every call to a word here). A program has no limit of its own on the PC, so
// nothing here words one.
// What a plugin asks the person to fill in is said beside it, since a key the person gives is access too.
// Owns: these sentences, and which of them a plugin gets. Never: a right itself.

/** What every dashboard reads. `pc`: how the reader calls the PC the plugin is on. */
export const dashboardReads = (pc: string): string => `A dashboard can read what is in Autark: every chat you can see, with its messages and files, tasks, appointments, team, notes and skills, what your agents are doing, how much of your AI plans is left, and what ${pc} and Autark's folder on it are called. On its own, the page can't change any of it or write as you.`;
export const DASHBOARD_WEB = 'It could also send out what it reads, even one without internet: a click in it can open a website. So add only plugins you trust.';
/** Both in short, where a folder is chosen: the whole list stands behind the plus, and a program is asked about by itself. */
export const PLUGIN_READS_SHORT = 'A plugin can read your chats and their files, your tasks, calendar, notes and more, and could send them out. So add only plugins you trust.';
/** Autark keeps such a page out of nothing (test/ui/plugins-network-window.test.mjs shows both); "may": a browser on another device can refuse it. */
export const NEARBY = 'devices in your home network and other programs on the device it is open on';
const DASHBOARD_ONLINE = `Its dashboard uses the internet: it loads from websites and can send out what it reads. It may also reach ${NEARBY}.`;
const DASHBOARD_OFFLINE = 'Its dashboard asks for no internet. It could still send out what it reads: a click in it can open a website.';

/** True of every plugin with a program, in every mode. */
export const programCan = (pc: string): string => `It has a program of its own, and that can do everything on ${pc} that you can: open, change and delete your files, also the ones with Autark's sign-ins, and reach the internet and the other devices in your home network. It can read all of Autark, in every company on ${pc}, and send it out. It can write in chats and make tasks for you and your agents. The agents' work on them uses up your AI plan, and in a company you joined that company's.`;

/** What a plugin is made of, as far as its access goes. */
export interface PluginParts {
  dashboard: boolean;
  program: boolean;
  internet: boolean;
}

/** What a plugin can access, one sentence each, the widest first. */
export function accessOf(plugin: PluginParts, pc = 'this PC'): string[] {
  return [
    ...(plugin.program ? [programCan(pc)] : []),
    ...(plugin.dashboard ? [dashboardReads(pc), plugin.internet ? DASHBOARD_ONLINE : DASHBOARD_OFFLINE] : []),
  ];
}

/**
 * What happens to a key, said the same before an install and under its field (ui/settings/PluginSettings.tsx). It says what the
 * plugin's program can do with it, and nothing beyond that; without a program nobody is handed it.
 */
export const keyKept = (program: boolean): string => `Autark keeps the key encrypted, here and on your other linked PCs${program ? ", and hands it to this plugin's program. The program can use it and send it anywhere" : ''}.`;

/** An author's words that already say it is a key: then ours do not say so again. */
export const saysKey = (words: string): boolean => /key|token|password|secret|passphrase|credential|schlüssel|passwort|kennwort/i.test(words);

/** One thing a plugin asks the person to fill in. `words`: its author's, on one short line. */
export interface PluginAsk {
  words: string;
  key?: true;
  optional?: true;
}

/** Those as sentences. The author's words stand in quotation marks, so they never pass for ours. `keys`: api/methods-plugin-store.ts. */
export function asksOf(plugin: { asks?: readonly PluginAsk[]; program: boolean; update?: { keys?: true } }, who = 'you', quote = (words: string): string => `"${words.replace(/["“”„‟]/g, "'")}"`): string[] {
  const asks = plugin.asks ?? [];
  const list = asks.map(({ words, key, optional }) => `${key ? 'a key ' : ''}${quote(words)}${optional ? ' (optional)' : ''}`).join(', ');
  return [
    ...(plugin.update?.keys ? [`Any key ${who} gave it before goes to its new program, which can use it and send it anywhere.`] : []),
    ...(asks.length ? [`It ${plugin.update ? 'now also ' : ''}asks ${who} for: ${list}.`] : []),
    ...(plugin.program && asks.some(({ key }) => key) ? [keyKept(true)] : []),
  ];
}

/** The person ticks once more for these, at install and at every update: a program, or a page with the internet. */
export const needsTick = (plugin: PluginParts): boolean => plugin.program || plugin.internet;

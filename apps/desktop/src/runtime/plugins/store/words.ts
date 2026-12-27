// What an agent reads of the plugin store. Whatever an author wrote is quoted behind the mark every plugin's words carry
// (shared/text/plugin-label.ts), on one line and clipped; the facts beside it come from the store's list and from the files.
// How often a plugin was installed and its stars are left out: anybody can make them up.
// Owns: these sentences, for the tools (tools/builtin/plugins.ts) and for an agent's call (rpc/handlers/plugin-store.ts).
// Never: who may do what, or a word that a plugin is safe.

import type { StoreDone, StoreLook, StorePlugin } from '../../../shared/api/methods-plugin-store.ts';
import { pluginAuthor } from '../../../shared/model/external-contacts.ts';
import { asksOf } from '../../../shared/model/plugin-access.ts';
import { pluginLink } from '../../../shared/model/plugins.ts';
import { said } from '../../../shared/text/plugin-label.ts';

const MAX_TITLE = 80;
const MAX_ABOUT = 200;

/** Where the person sees one plugin of the store; opening it installs nothing. */
export const storeRoute = pluginLink;

/** An agent asked to install, and only the person does that here. */
export const onlyPerson = (id: string): string => `In Secure mode only the person installs or updates a plugin from the store. This link opens it for them: ${storeRoute(id)}`;

const quoted = (id: string, words: string, max: number): string => said(pluginAuthor(id, id), words, max);

/** The same answer with its author's words marked and without what nobody can check. */
export function plainFor(plugin: StorePlugin): StorePlugin {
  const { installs: _installs, stars: _stars, votes: _votes, ...rest } = plugin;
  return { ...rest, title: quoted(plugin.id, plugin.title, MAX_TITLE), ...(plugin.about ? { about: quoted(plugin.id, plugin.about, MAX_ABOUT) } : {}) };
}

export const plainLook = (look: StoreLook): StoreLook => ({
  ...look, title: quoted(look.id, look.title, MAX_TITLE),
  ...(look.asks ? { asks: look.asks.map((ask) => ({ ...ask, words: quoted(look.id, ask.words, MAX_TITLE) })) } : {}),
  ...(look.asksThere ? { asksThere: look.asksThere.map((ask) => ({ ...ask, words: quoted(look.id, ask.words, MAX_TITLE) })) } : {}),
});

type Part = 'dashboard' | 'program' | 'internet';
const PART: Readonly<Record<Part, string>> = { dashboard: 'a dashboard', program: 'a program of its own', internet: 'a dashboard that uses the internet' };

function partsOf(has: (part: Part) => boolean): string {
  return [...(has('internet') ? [PART.internet] : has('dashboard') ? [PART.dashboard] : []), ...(has('program') ? [PART.program] : [])].join(' and ');
}

const sizeOf = (bytes: number): string => (bytes < 1024 ? `${bytes} bytes` : bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

export function foundText(found: { total: number; plugins: StorePlugin[]; notYet?: true }, query: string): string {
  if (found.notYet) return 'The plugin store is not open yet: nothing can be found, installed or listed there. A plugin goes to somebody else as its folder, which they add in Settings, Plugins.';
  if (!found.total) return query.trim() ? 'The store has no plugin with these words.' : 'The store is empty.';
  return [
    `${found.total === 1 ? 'One plugin' : `${found.total} plugins`}${found.total > found.plugins.length ? `, the first ${found.plugins.length} here` : ''}. A program takes them in by the same rules for everyone; no person reads their code.`,
    ...found.plugins.map((plugin) => {
      const { title, about } = plainFor(plugin);
      return [
        `- ${plugin.id}, by ${plugin.owner} on GitHub: ${partsOf((part) => plugin[part])}. In the store since ${plugin.listed}, this version since ${plugin.since}.${plugin.installed === undefined ? '' : ` Installed here as ${JSON.stringify(plugin.installed)}.`}`,
        `  Title: ${title}`, ...(about ? [`  About: ${about}`] : []),
      ].join('\n');
    }),
    'plugins.install {id} first says what one can access and installs nothing yet.',
  ].join('\n');
}

export function installText(answer: StoreLook | StoreDone): string {
  if (answer.step === 'done') return `Installed. Its folder is ${JSON.stringify(`plugins/${answer.plugin}`)}; Settings, Plugins shows it and how it runs.`;
  const { update } = answer;
  const asks = asksOf(answer, 'the person', (words) => quoted(answer.id, words, MAX_TITLE));
  return [
    `Nothing is ${update ? 'updated' : 'installed'} yet. ${answer.id}, by ${answer.owner} on GitHub, the version of ${answer.since}: ${answer.files} ${answer.files === 1 ? 'file' : 'files'}, ${sizeOf(answer.bytes)}. No person has read its code for the store; its files: ${answer.url}`,
    `Title: ${quoted(answer.id, answer.title, MAX_TITLE)}`,
    ...(update ? [
      `It is installed here already, and this would replace it. ${update.grew.length ? `New in it: ${partsOf((part) => update.grew.includes(part))}. ` : ''}What changed in its files: ${update.changes}`,
      ...(answer.program ? ['A new version is new code. It can do everything on this PC that your own programs can.'] : []),
      ...(update.changedHere ? [`${update.changedHere === 1 ? 'One of its files was' : `${update.changedHere} of its files were`} changed on this PC. The update replaces them; the old folder goes to the Recycle Bin.`] : []),
    ] : []),
    'What it can access once it is installed:',
    ...answer.access.map((line) => `- ${line}`),
    ...(asks.length ? [`${asks.join(' ')}${answer.asks ? ' They fill it in under Settings, Plugins, not in a chat.' : ''}`] : []),
    `The same call again within 30 minutes ${update ? 'updates to' : 'installs'} exactly these files.`,
  ].join('\n');
}

// What Moonwalk is doing at this moment, in a few words for whoever watches: "pressing "Search"".
// Owns: the words of a step while it happens. Never: what was written into a field or a stored value, since everybody who
// sees the chat or the window reads this line; nor, on a phone, the name of what is tapped; what was done, for the agent, is
// told by didOf (job-action.ts).

import { siteOf } from './job-text.ts';
import type { MoonLine } from './words.ts';
import { readKey } from '../../shared/model/moon-keys.ts';

const NAME_MAX = 48;

const cut = (name: string): string => (name.length > NAME_MAX ? `${name.slice(0, NAME_MAX - 1).trimEnd()}…` : name);
const named = (name: string, other: string): string => (name.trim() ? `"${cut(name.trim())}"` : other);

/** A site as people say it. Only for these words: whether two addresses are the same site is asked of siteOf, www and all. */
const said = (host: string): string => host.replace(/^www\./, '');

/** A key that writes a character, or a word that is no key at all: either may be a piece of what goes in. */
export function typesText(keys = ''): boolean {
  const { last, held, wrong } = readKey(keys);
  return wrong !== null || (!(held & 7) && [...last].length === 1);
}

export const openingStep = (address: string): string => `opening ${said(siteOf(address)) || 'the page'}`;
export const readingStep = (host: string): string => `reading ${said(host) || 'the page'}`;
export const LISTENING_STEP = 'listening for the rest';
export const signingInStep = (host: string): string => `signing in on ${said(host)}`;

/** The second look before a press that may matter. An address can carry more than its site, so only the site is named. */
export const checkingStep = (c: MoonLine, name: string): string =>
  `checking ${c.do === 'address' ? said(siteOf(c.whole ?? '')) || 'the address' : named(name, 'this step')} first`;

/** Said just before the hands move. The names are those on the page; what goes into a field is not named. */
export function stepOf(c: MoonLine, name: string, onto = ''): string {
  switch (c.do) {
    case 'press': return `pressing ${named(name, 'a button')}`;
    case 'double': return `double-clicking ${named(name, 'the page')}`;
    case 'right': return `right-clicking ${named(name, 'the page')}`;
    case 'hover': return `pointing at ${named(name, 'the page')}`;
    case 'type':
    case 'add':
    case 'change': return `writing into ${named(name, 'a field')}`;
    case 'write': return 'writing';
    case 'secret': return `filling in the stored login at ${named(name, 'a field')}`;
    case 'upload': return `adding a file to ${named(name, 'the page')}`;
    case 'drag': return `dragging ${named(name, 'something')}${onto.trim() ? ` to ${named(onto, '')}` : ''}`;
    case 'path': return `drawing in ${named(name, 'the page')}`;
    case 'scroll': return 'scrolling';
    case 'address': return openingStep(c.whole ?? c.text ?? '');
    case 'back': return 'going back';
    case 'key': return `pressing ${typesText(c.keys) ? 'a key' : c.keys}`;
    default: return 'working on the page';
  }
}

// ---- on a PC ----

export const pcCheckingStep = (c: MoonLine, name: string): string => (c.do === 'address' ? 'checking the program first' : checkingStep(c, name));

/** As in a browser, but with a program in place of an address and a window in place of the page. */
export function pcStepOf(c: MoonLine, name: string, onto = ''): string {
  if (c.do === 'address') return `opening ${named(c.text ?? '', 'a program')}`;
  return stepOf(c, name, onto).replace(/the page$/, 'the window');
}

// ---- on a phone ----

/** Names that every app gives its own buttons. On a phone the things to tap are mostly people, messages and files, and nothing in a
 *  reading tells those from a button: so only these names are said, and anything else is "the screen". */
const OWN_WORDS = new Set([
  'search', 'next', 'back', 'menu', 'settings', 'ok', 'done', 'cancel', 'close', 'save', 'send', 'new', 'new chat', 'new message', 'compose', 'edit',
  'more', 'more options', 'home', 'share', 'call', 'add', 'inbox', 'delete', 'reply', 'navigate up',
  'suche', 'suchen', 'weiter', 'zurück', 'menü', 'einstellungen', 'fertig', 'abbrechen', 'schließen', 'speichern', 'senden', 'neu', 'neuer chat', 'neue nachricht',
  'schreiben', 'bearbeiten', 'mehr', 'weitere optionen', 'startseite', 'teilen', 'anrufen', 'hinzufügen', 'posteingang', 'löschen', 'antworten', 'nach oben',
]);
const own = (name: string): string => (OWN_WORDS.has(name.trim().toLowerCase()) ? `"${name.trim()}"` : '');
const KINDS: Record<string, string> = { field: 'a field', box: 'a switch', pick: 'a choice' };

export const PHONE_READING = 'reading the screen';

export const phoneCheckingStep = (c: MoonLine, name: string): string =>
  (c.do === 'address' ? 'checking the app first' : `checking ${own(name) || 'the next tap'} first`);

/** `kind`: what the look calls the thing (types.ts MoonPage.kinds). */
export function phoneStepOf(c: MoonLine, name: string, kind = ''): string {
  switch (c.do) {
    case 'press': return `tapping ${KINDS[kind] ?? (own(name) || 'on the screen')}`;
    case 'right': return 'long-pressing';
    case 'type':
    case 'add':
    case 'change':
    case 'write': return 'typing into a field';
    case 'drag': return 'dragging';
    case 'scroll': return 'scrolling';
    case 'address': return 'opening an app';
    case 'back': return 'going back';
    case 'key': return `pressing ${typesText(c.keys) ? 'a key' : c.keys}`;
    default: return 'working on the phone';
  }
}

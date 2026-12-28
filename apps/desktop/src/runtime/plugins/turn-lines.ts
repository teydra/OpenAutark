// What plugins add before an agent's turn: autark.hook('turn', …). Every plugin that has one is asked side by side as the
// turn is planned, and agents/turn-prepare.ts puts what came back in front of the turn's news. A turn never fails and never
// waits longer than TURN_MS because of a plugin: whoever is late or broken is left out of this turn, and one that is late again and
// again is not asked for a while.
// An agent acts on what it reads, so each text stands under a line that names the plugin, and every line of it begins with
// "> ": nothing in it can pass for a person's line, a note or a header of Autark.
// A turn in another CEO's own chat (chat/own-pair.ts) is planned without them: a plugin works for the person of this PC, so no
// hook hears of that turn and none adds to it.
// Owns: what a hook is told about the turn, the time and the size all of them have, who is left out, and how their words are marked.
// Never: runs a plugin's code (services.pluginCode does), writes its words into the log, or touches the standing prompt.

import type { RuntimeServices } from '../contracts.ts';
import type { PluginCode, PluginOffers } from '../contracts/plugins.ts';
import type { Message } from '../../shared/model/chat.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { WakeReason } from '../../shared/model/runs.ts';
import { externalName, pluginAuthor } from '../../shared/model/external-contacts.ts';
import { ownChats } from '../chat/own-pair.ts';
import { isPrivatePhoneCall } from '../../shared/text/chat-names.ts';
import { chatTitleFor } from '../chat/titles.ts';
import { pluginLineLabel, pluginQuote, pluginWords } from '../../shared/text/plugin-label.ts';
import { redactText } from '../context/render.ts';
import type { Turn } from './host/api.ts';
import { TURN_MS } from './host/protocol.ts';

/** What stands before a turn from one plugin, and from all together, with labels, marks and line breaks: when many speak, each gets an equal share. */
export const PLUGIN_CHARS = 2000;
export const ALL_CHARS = 6000;
/** More than these do not speak in one turn: the label alone would fill a smaller share. */
const SPEAKERS = 12;
/** The empty line turn-prepare.ts puts after each. */
const BREAK = 2;
/** Of a longer answer only this much is read: cleaning and redacting take their time per character, and nothing else runs meanwhile. */
const RAW_CHARS = 4 * PLUGIN_CHARS;
const RAW_TITLE = 500;
/** So many late turns in a row, and a plugin is not asked for so long. */
const LATE_TURNS = 3;
const REST_MS = 10 * 60_000;
/** The turn's news as a hook gets it: the newest part when it is longer. */
const NEWS_CHARS = 20_000;

/** The planned turn, as turn-prepare.ts knows it. */
export interface PlannedTurn {
  agent: Pick<Agent, 'id' | 'name'>;
  conversationId?: string;
  reason: WakeReason;
  /** The chat's lines the agent has not read. */
  unseen: ReadonlyArray<Pick<Message, 'authorId' | 'kind' | 'body'>>;
  notes: ReadonlyArray<{ text: string }>;
}

/** Asks them all now; what they add arrives within TURN_MS and never fails. Undefined when nobody is asked: no plugin has such a hook, or this is a private phone call or another CEO's own chat. */
export function askPlugins(services: RuntimeServices, planned: PlannedTurn): Promise<string[]> | undefined {
  try {
    const code = services.pluginCode;
    const asked = code?.offers().filter((plugin) => plugin.turn);
    if (!code || !asked?.length) return undefined;
    const id = planned.conversationId;
    if (id && (ownChats(services)?.theirs(id) || isPrivatePhoneCall(services.chats.get(id)?.settings))) return undefined;
    return gather(services, code, asked, turnOf(services, planned)).catch((error: unknown) => {
      services.log.warn('the plugins\' lines before a turn failed', { agentId: planned.agent.id, error: String(error) });
      return [];
    });
  } catch (error) {
    services.log.warn('the plugins could not be asked before a turn', { agentId: planned.agent.id, error: String(error) });
    return undefined;
  }
}

function turnOf(services: RuntimeServices, { agent, conversationId, reason, unseen, notes }: PlannedTurn): Turn {
  const lines = unseen.filter((line) => line.authorId !== agent.id && line.kind !== 'status' && line.body.trim()).map((line) => line.body);
  const text = (lines.length ? lines : notes.map((note) => note.text)).join('\n');
  return {
    agent: { id: agent.id, name: agent.name },
    ...(conversationId ? { chat: { id: conversationId, title: chatTitleFor(services, conversationId, agent.id) } } : {}),
    reason,
    text: redactText(services, text).slice(-NEWS_CHARS),
  };
}

const LATE = Symbol('late');

/** A plugin that was late last time. */
interface Slow {
  turns: number;
  /** Asks up to this number had begun when it was counted: turns side by side are late once. */
  upTo: number;
  /** Not asked before this time. */
  until: number;
  /** The hash of its files then. */
  mark: Promise<string | undefined>;
}
interface Book { asks: number; slow: Map<string, Slow> }
const books = new WeakMap<PluginCode, Book>();

function bookOf(code: PluginCode): Book {
  let book = books.get(code);
  if (!book) {
    const { slow } = book = { asks: 0, slow: new Map() };
    books.set(code, book);
    // One that was paused, removed or broke for good starts fresh when it is back.
    code.onChange(() => { const here = new Set(code.offers().map((plugin) => plugin.id)); for (const id of slow.keys()) if (!here.has(id)) slow.delete(id); });
  }
  return book;
}

const markOf = async (services: RuntimeServices, id: string): Promise<string | undefined> => {
  try { return (await services.plugins?.get(id))?.code?.mark; } catch { return undefined; }
};

async function gather(services: RuntimeServices, code: PluginCode, asked: readonly PluginOffers[], turn: Turn): Promise<string[]> {
  const book = bookOf(code);
  const late = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const over = new Promise<typeof LATE>((resolve) => {
    timer = setTimeout(() => { resolve(LATE); late.abort(new Error('too late for this turn')); }, TURN_MS);
  });
  const context = { agentId: turn.agent.id, ...(turn.chat ? { chatId: turn.chat.id } : {}) };
  const nothing = (plugin: string, reason: string): string => {
    services.log.info('a plugin added nothing before a turn', { plugin, agentId: turn.agent.id, reason });
    return '';
  };
  /** Whether it is left out now. A plugin whose files changed since it was late starts fresh. */
  const rests = async (id: string, known: Slow): Promise<boolean> => {
    const marks = await Promise.race([Promise.all([known.mark, markOf(services, id)]), over]);
    if (marks !== LATE && marks[0] !== marks[1] && book.slow.get(id) === known) book.slow.delete(id);
    return marks === LATE || services.clock.now() < (book.slow.get(id)?.until ?? 0);
  };
  const ask = async ({ id }: PluginOffers): Promise<string> => {
    const nth = ++book.asks;
    const known = book.slow.get(id);
    if (known && await rests(id, known)) return '';
    try {
      // The signal too: `timeoutMs` counts from when the plugin runs, and one that still starts must not hold the turn.
      const answer = await Promise.race([code.ask(id, 'hook', 'turn', turn, { timeoutMs: TURN_MS, signal: late.signal, context }), over]);
      if (answer !== LATE) { book.slow.delete(id); return words(services, answer); }
    } catch (error) {
      const kind = (error as { code?: unknown } | undefined)?.code;
      if (!late.signal.aborted && kind !== 'timeout') { book.slow.delete(id); return nothing(id, typeof kind === 'string' && /^[a-z_]{1,40}$/i.test(kind) ? kind : 'failed'); }
    }
    const before = book.slow.get(id);
    if (!before || nth > before.upTo) {
      const turns = (before?.turns ?? 0) + 1;
      book.slow.set(id, { turns, upTo: book.asks, until: turns < LATE_TURNS ? 0 : services.clock.now() + REST_MS, mark: before?.mark ?? markOf(services, id) });
      if (turns >= LATE_TURNS) services.log.info('a plugin was late too often and is not asked before turns for a while', { plugin: id, minutes: REST_MS / 60_000 });
    }
    return nothing(id, 'late');
  };
  try {
    const texts = await Promise.all(asked.map(ask));
    const speak = asked.flatMap((plugin, at) => (texts[at] ? [{ plugin, text: texts[at] }] : []));
    for (const { plugin } of speak.splice(SPEAKERS)) nothing(plugin.id, 'too_many_speak');
    const share = Math.min(PLUGIN_CHARS, Math.floor(ALL_CHARS / Math.max(1, speak.length)) - BREAK);
    return speak.map(({ plugin, text }) => { const label = labelOf(plugin); return `${label}\n${quoted(text, share - label.length - 1)}`; });
  } finally {
    clearTimeout(timer);
  }
}

/** Its answer as text, without anything invisible or stored in the vault; the process has told the author of any other answer (host-main.ts). */
function words(services: RuntimeServices, answer: unknown): string {
  if (typeof answer !== 'string') return '';
  const text = redactText(services, pluginWords(answer.slice(0, RAW_CHARS)));
  if (answer.length <= RAW_CHARS) return text;
  // Cut in the middle of a stored value, its first half is none that redactText knows.
  const kept = text.slice(0, text.length - (services.secrets.unfinished?.(text) ?? 0)).trimEnd();
  return kept && `${kept}…`;
}

/** The quote in at most `room` characters, its marks counted; the sign of the cut never stands on a line without a mark. */
function quoted(text: string, room: number): string {
  const whole = pluginQuote(text);
  return whole.length <= room ? whole : `${whole.slice(0, room - 1).replace(/[\uD800-\uDBFF]$/, '').replace(/\n(?:> ?)?$/, '')}…`;
}

/** Named as in a chat, and with the id: titles are not unique. Both are the author's text, so both are cleaned like a title. */
function labelOf({ id, title }: PluginOffers): string {
  const folder = externalName(pluginAuthor('plugin', pluginWords(id)));
  return `[${pluginLineLabel(pluginAuthor(folder ?? 'plugin', pluginWords(title.slice(0, RAW_TITLE))))} · id "${folder}"]`;
}

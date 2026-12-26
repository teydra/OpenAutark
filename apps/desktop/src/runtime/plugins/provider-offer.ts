// What a plugin's provider may bring into its connection. The entry stands in settings.json, on the person's pages and in the
// text every agent reads, so it is built here field by field from the offer and takes over nothing else:
//   Names: one line of at most 80 characters without a sign nobody sees. The provider's ends in "(plugin <title>)", so it is
// never taken for a connection of Autark or of the person; when it is too long, the name is cut and the mark stays whole.
//   Models: id, name and uses, each id once, MODELS_MOST at most (`left` tells when some are left out). A name that is no text
// is left away; an id with a space or a sign nobody sees refuses the offer, because it would be another id than the one shown.
//   Address: kept in the form that is called (engines/http/common.ts endpointFor), so shown, stored and called are one. What
// can be read as another address than it is, is refused.
//   Key: text without spaces, of 16 KB at most.
// Owns: these checks and their reasons, which are safe to log. Never: settings, secrets or a plugin's code; a value of the offer
// or a key in a reason (an address may hold a token); the entries a person writes (shared/model/provider-entries.ts checks those).

import type { ProviderOffer } from './host/protocol.ts';
import { endpointFor } from '../engines/http/common.ts';
import { cutText, oneLineName, UNSEEN } from '../models/one-line-name.ts';
import { entryConnection, entryProblem, type ProviderEntry, type ProviderModelEntry } from '../../shared/model/provider-entries.ts';

const NAME_MOST = 80;
/** The plugin's title inside the mark: room for the provider's own name stays. */
const TITLE_MOST = 40;
/** The longest list of a real service has 488 (OpenRouter, 22.12.2026). */
const MODELS_MOST = 500;
const MODELS_READ = 5000;
const URL_MOST = 500;
const KEY_MOST = 16 * 1024;
const DATE_MOST = 100;
/** A new key is asked for this long before the old one ends, */
const AHEAD = 5 * 60_000;
/** and never sooner after the last one than this. */
const SHORTEST = 30_000;

/** What stopped it, in words of this file: safe to log. */
export class Refused extends Error {}

export interface Wanted {
  /** What should stand in the file; the key comes later. */
  entry: ProviderEntry;
  /** Why it cannot be a connection. `entry` then names no address, so it equals none that stands and is never written. */
  problem?: string;
  /** More models were offered than an entry takes. */
  left?: { offered: number; kept: number };
}

// ------------------------------------------------------------------ names

const oneLine = (text: unknown): string => oneLineName(text, NAME_MOST);

function providerName(plugin: { id: string; title: string }, name: unknown): string {
  const title = oneLine(plugin.title) || oneLine(plugin.id) || 'Plugin';
  const own = oneLine(name);
  const mark = !own || own === title ? ' (plugin)' : ` (plugin ${cutText(title, TITLE_MOST)})`;
  return `${cutText(own || title, NAME_MOST - mark.length)}${mark}`;
}

// ------------------------------------------------------------------ models

function modelsOf(offered: unknown): { models: Array<string | ProviderModelEntry>; left?: Wanted['left'] } {
  if (offered === undefined || offered === null) return { models: [] };
  if (!Array.isArray(offered)) throw new Refused('models is no list');
  const kept = new Map<string, string | ProviderModelEntry>();
  let left = offered.length > MODELS_READ;
  for (const row of offered.slice(0, MODELS_READ) as unknown[]) {
    const given = (typeof row === 'object' && row !== null ? row : { id: row }) as { id?: unknown; name?: unknown; uses?: unknown };
    const id = given.id;
    if (typeof id !== 'string' || !id || id.length > 200) throw new Refused('a model needs an id: text of at most 200 characters');
    if (/[\s<>]/.test(id) || UNSEEN.test(id)) throw new Refused('the id of a model has a space, < or > or an invisible character in it');
    if (kept.has(id)) continue;
    if (kept.size === MODELS_MOST) { left = true; break; }
    const name = oneLine(given.name);
    const uses = Array.isArray(given.uses) ? [...new Set(given.uses)] : given.uses; // whether they are uses: entryProblem
    const about = { ...(name ? { name } : {}), ...(uses === undefined || uses === null || (Array.isArray(uses) && !uses.length) ? {} : { uses }) } as Omit<ProviderModelEntry, 'id'>;
    kept.set(id, Object.keys(about).length ? { id, ...about } : id);
  }
  return { models: [...kept.values()], ...(left ? { left: { offered: offered.length, kept: kept.size } } : {}) };
}

// ------------------------------------------------------------------ the address

function addressOf(given: unknown, protocol: ProviderEntry['protocol']): string {
  const text = typeof given === 'string' ? given.trim() : '';
  if (!text) throw new Refused('it names no url');
  if (text.length > URL_MOST) throw new Refused(`the url is longer than ${URL_MOST} characters`);
  if (/\s/.test(text) || UNSEEN.test(text)) throw new Refused('the url has a space or an invisible character in it');
  if (text.includes('\\')) throw new Refused('the url has a backslash in it');
  if (/[?#]/.test(text)) throw new Refused('the url has a ? or # in it; it is the address the paths are added to, and what key() returns is sent as the key');
  let url: URL;
  try { url = new URL(text); } catch { throw new Refused('the url is no web address'); }
  if (url.username || url.password) throw new Refused('the url has a user name or password in it; what key() returns is sent as the key');
  const connection = entryConnection('plugin', { protocol, url: url.href });
  if ('problem' in connection) throw new Refused('it names no url');
  return calledAt(connection);
}

function calledAt(connection: Parameters<typeof endpointFor>[0]): string {
  try { return endpointFor(connection); } catch { throw new Refused('the url has to be https, or http on this PC (127.0.0.1)'); }
}

// ------------------------------------------------------------------ the whole

/** The entry the plugin's offer asks for. Never throws: what cannot be a connection says why in `problem`. */
export function wantedEntry(plugin: { id: string; title: string }, offer: ProviderOffer): Wanted {
  const protocol = offer.protocol as ProviderEntry['protocol'];
  const name = providerName(plugin, offer.name);
  try {
    const url = addressOf(offer.url, protocol);
    const { models, left } = modelsOf(offer.models);
    const entry: ProviderEntry = { name, protocol, url, ...(models.length ? { models } : {}) };
    const problem = entryProblem('plugin', entry);
    if (problem) throw new Refused(problem);
    return { entry, ...(left ? { left } : {}) };
  } catch (error) {
    return { entry: { name, protocol, url: '' }, problem: error instanceof Refused ? error.message : 'it cannot be read' };
  }
}

/** Refuses an entry, its key's handle in it, that cannot be a connection. */
export function checkEntry(id: string, entry: ProviderEntry): void {
  const problem = entryProblem(id, entry);
  if (problem) throw new Refused(problem);
  const connection = entryConnection(id, entry);
  if ('problem' in connection) throw new Refused(connection.problem);
  // Ollama's, LM Studio's … own address reads as a free local server: the key would not be sent, and paid use not be asked about
  if (entry.key && connection.auth === 'local') throw new Refused('the url is the address of a local model server; a plugin\'s own server takes another port');
  calledAt(connection);
}

// ------------------------------------------------------------------ the key

/** When a key ends, in ms: a time in ms or seconds, or a date as text. */
function endOf(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  const time = typeof value === 'string' && value.length <= DATE_MOST ? Date.parse(value) : value;
  if (typeof time !== 'number' || !Number.isFinite(time)) throw new Refused('expiresAt is no time');
  return time < 1e11 ? time * 1000 : time;
}

/** What the plugin answered: a key and when to ask for the next one, if it named its end; nothing for a server without a key. */
export function readAnswer(answer: unknown, now: number): { value?: string; renewAt?: number } {
  const given = (typeof answer === 'object' && answer !== null ? answer : { value: answer }) as { value?: unknown; expiresAt?: unknown };
  if (given.value === undefined || given.value === null || given.value === '') return {};
  if (typeof given.value === 'string' && given.value.length > KEY_MOST) throw new Refused('the key is longer than 16 KB');
  const value = typeof given.value === 'string' ? given.value.trim() : '';
  if (!/^[\x21-\x7e]+$/.test(value)) throw new Refused('the key is no text without spaces');
  const end = endOf(given.expiresAt);
  if (end === undefined) return { value };
  const left = end - now;
  if (left <= 0) throw new Refused('the key has already ended');
  return { value, renewAt: now + Math.max(SHORTEST, left - Math.min(AHEAD, left / 2)) };
}

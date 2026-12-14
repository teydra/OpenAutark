// Which embedding model serves the use "embeddings" (settings.json routing.embeddings). Default "auto": this PC's own model that
// fits its RAM (vectors/local-catalog.ts) – words and meaning together, no setup. "large", "standard",
// "small" name one of this PC's models; "local" of older settings files reads as "auto"; "off": none –
// finding goes by words alone (knowledge/words.ts); a model id "<account or provider>:<model>", listed or not: that model, and only
// that (vectors of two models do not compare, so a choice that is unreachable says so instead of falling to another). Where this PC
// cannot run a model (no runtime, an isolated test profile) "auto" is none. Whether the model's files are already here is not this
// file's business: until they are, vectors/create.ts hands out no embedder and the words stand alone.
// 30.11.2026 (feedback 3EF84743): a chosen model on an account that costs money serves only while paid use is allowed
// (accounts/paid-lock.ts) – the choice is no consent to pay; finding goes by words then, and embeddingLocked says why.
// Owns: that rule. Never: embeds, stores or reads keys.

import os from 'node:os';
import type { RuntimeServices } from '../contracts.ts';
import { servesUse, useValue, USE_AUTO, USE_LOCAL, USE_OFF } from '../../shared/model/models-uses.ts';
import { autoEmbedding, embeddingReady, LOCAL_EMBEDDINGS, LOCAL_EMBEDDING_KEYS, type LocalEmbeddingKey } from '../vectors/local-catalog.ts';
import { DECISION_PROVIDER, type Account } from '../../shared/model/providers.ts';
import { endpointFor, LOCAL_PROVIDERS } from '../engines/http/common.ts';
import { PAID_SETTING, paidAllowed, withinPlan } from '../accounts/paid-lock.ts';

/** The name of a local choice's model. */
export const localName = (choice: { model: LocalEmbeddingKey }): string => LOCAL_EMBEDDINGS[choice.model].name;

/** The one place that words a local choice for people and agents: its name ("Auto: …" while the setting is auto) and, until its files are here, what that means. */
export function localState(dataDir: string | undefined, model: LocalEmbeddingKey, auto: boolean): { name: string; note?: string } {
  const spec = LOCAL_EMBEDDINGS[model];
  let here = false;
  try { here = dataDir !== undefined && embeddingReady(dataDir, spec); } catch { here = false; }
  const name = auto ? `Auto: ${spec.name}` : spec.name;
  if (here) return { name };
  return { name, note: model === 'large'
    ? 'Large needs enough free memory and disk space to download. Search uses words until it finishes downloading.'
    : 'The model is downloading – until it is here, finding goes by words' };
}

export type EmbeddingChoice =
  | { kind: 'local'; model: LocalEmbeddingKey }
  | { kind: 'http'; accountId: string; provider: string; baseUrl: string; model: string; local: boolean };


type Services = Pick<RuntimeServices, 'catalog' | 'accounts' | 'settings'> & Partial<Pick<RuntimeServices, 'clock'>>;

const usable = (account: Account): boolean => account.enabled && account.auth !== 'cli' && account.provider !== DECISION_PROVIDER && account.state !== 'needs_login' && account.state !== 'disabled';
const isLocal = (account: Account): boolean => account.auth === 'local' || LOCAL_PROVIDERS.has(account.provider);

function endpoint(account: Account): string | undefined {
  try { return endpointFor(account); } catch { return undefined; }
}

function viaAccount(account: Account, model: string): EmbeddingChoice | undefined {
  const baseUrl = endpoint(account);
  return baseUrl ? { kind: 'http', accountId: account.id, provider: account.provider, baseUrl, model, local: isLocal(account) } : undefined;
}

/** Embedding models the connections list, each with its account among `accounts`. */
function listed(s: Services, accounts: Account[]): Array<{ account: Account; model: string }> {
  let models: ReturnType<Services['catalog']['list']>;
  try { models = s.catalog.list(); } catch { models = []; }
  return models.filter((model) => model.available && servesUse(model, 'embeddings')).flatMap((model) => {
    const account = accounts.find((entry) => entry.provider === model.provider && (!model.accounts.length || model.accounts.includes(entry.id)));
    return account ? [{ account, model: model.model }] : [];
  });
}

/** What serves embeddings now: the model a person chose; undefined = nothing chosen, off, or the choice unreachable (also
 *  because it costs money and paid use is off). `localPossible`: this PC can run its own model. */
export function embeddingChoice(s: Services, localPossible: boolean, totalMb: number = Math.round(os.totalmem() / 1_048_576)): EmbeddingChoice | undefined {
  return resolve(s, localPossible, totalMb, (all) => withinPlan(s.settings, all, s.clock?.now() ?? Date.now()));
}

/** The words when the chosen model could serve only on an account that costs money while paid use is off; else undefined. */
export function embeddingLockNote(s: Services, localPossible: boolean, totalMb: number = Math.round(os.totalmem() / 1_048_576)): string | undefined {
  if (paidAllowed(s.settings) || embeddingChoice(s, localPossible, totalMb) || !resolve(s, localPossible, totalMb, (all) => all)) return undefined;
  return `The chosen embedding model costs money and paid use is off (${PAID_SETTING}), so these hits are ranked by their words alone.`;
}

/** The choice among the usable accounts that `allowed` keeps. */
function resolve(s: Services, localPossible: boolean, totalMb: number, allowed: (accounts: Account[]) => Account[]): EmbeddingChoice | undefined {
  let value: string;
  try { value = useValue(s.settings.get().routing, 'embeddings'); } catch { return undefined; }
  if (value === USE_OFF) return undefined;
  if (value === USE_AUTO || value === USE_LOCAL) return localPossible ? { kind: 'local', model: autoEmbedding(totalMb).key } : undefined;
  if ((LOCAL_EMBEDDING_KEYS as readonly string[]).includes(value)) return localPossible ? { kind: 'local', model: value as LocalEmbeddingKey } : undefined;
  const at = value.indexOf(':');
  const owner = at > 0 ? value.slice(0, at) : undefined; // an account the file names, or a provider
  const model = at > 0 ? value.slice(at + 1) : value;
  const accounts = allowed(s.accounts.list().filter(usable));
  const own = owner ? accounts.find((entry) => entry.id === owner) : undefined;
  if (own) return viaAccount(own, model);
  const known = listed(s, accounts).find((entry) => entry.model === model && (!owner || entry.account.provider === owner));
  if (known) return viaAccount(known.account, known.model);
  const account = owner ? accounts.find((entry) => entry.provider === owner) : undefined;
  return account ? viaAccount(account, model) : undefined;
}

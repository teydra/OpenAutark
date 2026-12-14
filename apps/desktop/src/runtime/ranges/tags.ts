// Tag bookkeeping: one name per thing. A tag the model writes is matched against the names and aliases that
// exist – also across spellings ("Copper Turntable", "copper-turntable", a plural) – before a new one is made; another spelling is
// kept as an alias. A private stretch never writes to the company's list: it gets rows of its own scope.
// Owns: the matching, the writing and the listing order. Never: the model's words (prompt.ts), SQL (store/ranges.ts).

import type { RangeScope, Tag, TagKind } from '../../shared/model/ranges.ts';
import type { RangeRepo } from '../store/ranges.ts';

/** How many tags one call shows the model, each with a line of its first piece. */
export const LISTED_TAGS = 80;
const MAX_ALIASES = 8;

/** Words that name a sort of thing, never one thing: as an alias they would pull unrelated pieces onto an entity. */
const GENERIC = new Set(['server', 'linux', 'windows', 'mac', 'android', 'ios', 'phone', 'handy', 'pc', 'computer', 'rechner', 'laptop',
  'notebook', 'box', 'machine', 'app', 'the app', 'the server', 'tool', 'browser', 'chat', 'agent', 'agents', 'user', 'company']);

/** A number names no matter: "#000000", "0.0.0.0". */
const NUMBER = /^[#\d\s.]+$/;

export function tagKey(name: string): string {
  return name.toLowerCase().replace(/[\s_\-./]+/g, ' ').trim();
}

const singular = (key: string): string => (key.length > 3 && key.endsWith('s') && !key.endsWith('ss') ? key.slice(0, -1) : key);

/** The tag `name` means, by its name or an alias; a tag of the own scope wins over the company's. */
export function findTag(tags: readonly Tag[], name: string): Tag | undefined {
  const wanted = singular(tagKey(name));
  const is = (one: string): boolean => singular(tagKey(one)) === wanted;
  const found = tags.filter((tag) => is(tag.name) || tag.aliases.some(is));
  return found.find((tag) => tag.scope !== 'company') ?? found[0];
}

/** The list one call shows: the tags the new lines name first, then the most used. */
export function listTags(tags: readonly Tag[], text: string, limit = LISTED_TAGS): Tag[] {
  const lower = ` ${tagKey(text)} `;
  const named = (tag: Tag): boolean => [tag.name, ...tag.aliases].some((one) => tagKey(one).length > 1 && lower.includes(tagKey(one)));
  const seen = new Set<string>();
  const unique = tags.filter((tag) => {
    const key = tagKey(tag.name);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return [...unique].sort((a, b) => Number(named(b)) - Number(named(a)) || b.uses - a.uses).slice(0, limit);
}

/** Only offer tags with an eligible gist from this session. */
export function candidates(repo: RangeRepo, scope: RangeScope, text: string): (Tag & { about?: string })[] {
  const first = repo.firstGists(scope);
  const key = (tag: Tag) => `${tag.scope}\n${tag.name}`;
  const eligible = repo.tags(scope).filter((tag) => first.has(key(tag)));
  return listTags(eligible, text).map((tag) => ({ ...tag, about: first.get(key(tag)) }));
}

/**
 * The tags of one range, written into `scope`: each wanted name becomes the existing tag's name or a new tag, its use
 * counted there. `drop`: names that say nothing on this stream (the agent whose log it is). Returns the canonical names.
 */
export function writeTags(repo: RangeRepo, scope: RangeScope, wanted: readonly { name: string; kind: TagKind }[], at: number, drop: readonly string[] = []): string[] {
  const names: string[] = [];
  const dropped = new Set(drop.map(tagKey));
  for (const one of wanted) {
    const key = tagKey(one.name);
    if (!key || key.length > 40 || NUMBER.test(key) || dropped.has(key)) continue;
    const found = findTag(repo.tags(scope), one.name);
    const name = found?.name ?? one.name.trim();
    if (names.includes(name)) continue;
    const own = repo.tag(scope, tagKey(name));
    repo.saveTag(tagKey(name), { name, kind: own?.kind ?? found?.kind ?? one.kind, aliases: own?.aliases ?? [], uses: (own?.uses ?? 0) + 1, scope }, at);
    names.push(name);
  }
  return names;
}

/** Keeps another spelling of a tag, in `scope` only: never a generic word, never the name of another tag. */
export function addAlias(repo: RangeRepo, scope: RangeScope, tag: string, alias: string, at: number): void {
  const spelled = alias.trim();
  const key = tagKey(spelled);
  if (key.length < 2 || key.length > 40 || GENERIC.has(key) || NUMBER.test(key)) return;
  const all = repo.tags(scope);
  const target = findTag(all, tag);
  if (!target || findTag(all, spelled)) return;
  const own = repo.tag(scope, tagKey(target.name));
  if (!own || own.aliases.length >= MAX_ALIASES) return; // the company's row is not a private stretch's to change
  repo.saveTag(tagKey(own.name), { ...own, aliases: [...own.aliases, spelled] }, at);
}

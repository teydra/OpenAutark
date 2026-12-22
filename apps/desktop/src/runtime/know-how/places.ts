// 2.1.113 (22.12.2026): the two lists of the outside search – places whose pages come first and places left out. Both stand
// in one page of the skill "skills" (resources/skills/skills/places.md), which an agent reads as well: it says who really
// knows a field. As a skill's page it comes with the signed texts feed (texts/feed-skills.ts), so a list changes without an
// app update, and a company that keeps its own copy of the skill has its own lists.
// Format: every `domain` or `domain/path` in backticks; under a heading that begins "Left out" it is left out, else it comes first.
// Owns: reading that page into lists and whether an address lies in one. Never: decides what an agent may open.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { RuntimeServices } from '../contracts.ts';
import { siteListed, siteOf } from '../../shared/model/security-settings.ts';

export interface Places { first: string[]; out: string[] }

const PLACE = /`((?:[a-z0-9-]+\.)+[a-z]{2,24}(?:\/[^`\s]*)?)`/gi;

export function parsePlaces(text: string): Places {
  const places: Places = { first: [], out: [] };
  let list = places.first;
  for (const line of text.split(/\r?\n/)) {
    if (/^#{1,6}\s/.test(line)) list = /^#{1,6}\s+left out\b/i.test(line) ? places.out : places.first;
    else list.push(...[...line.matchAll(PLACE)].map((match) => match[1].toLowerCase().replace(/\/+$/, '')));
  }
  return places;
}

/** The lists as the agent's copy of the page has them, else as the app ships them. */
export function placesOf(services: Pick<RuntimeServices, 'skills' | 'paths'>, agentId: string): Places {
  let own: string | undefined;
  try { own = services.skills.get('skills', agentId)?.info.path; } catch { own = undefined; }
  for (const dir of [own, path.join(services.paths.resources, 'skills', 'skills')]) {
    if (!dir) continue;
    try { return parsePlaces(readFileSync(path.join(dir, 'places.md'), 'utf8')); } catch { /* this copy has no such page */ }
  }
  return { first: [], out: [] };
}

/** Whether an address lies in a list: on the domain or below it and, where the entry names a path, under that path. */
export function placed(list: readonly string[], address: string): boolean {
  let url: URL;
  try { url = new URL(address); } catch { return false; }
  const at = url.pathname.toLowerCase();
  return list.some((entry) => {
    const [domain, ...rest] = entry.split('/');
    const under = rest.length ? `/${rest.join('/')}` : '';
    return siteListed([domain], siteOf(url.hostname)) && (!under || at === under || at.startsWith(`${under}/`));
  });
}

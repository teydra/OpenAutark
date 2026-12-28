// What to show before a person decides: a row from the list, or the files and questions of exactly one version.
// Owns: these two views. Never: decides who installs it, or sends anything from the person's form to another device.

import type { StoreLook, StorePlugin } from '../../../shared/api/methods-plugin-store.ts';
import { accessOf, needsTick, type PluginParts } from '../../../shared/model/plugin-access.ts';
import { asksIn, devicesIn, grown, sameKey } from './access.ts';
import { ownerOf, type StoreEntry } from './list.ts';
import type { StoreRecord } from './record.ts';

export const treeUrl = (at: Pick<StoreEntry, 'repo' | 'commit' | 'path'>): string =>
  `https://github.com/${at.repo}/tree/${at.commit}${at.path ? `/${at.path.split('/').map(encodeURIComponent).join('/')}` : ''}`;

type Here = { record: StoreRecord; folder: string; lost: number };

/** A change here may be a first install on another PC. Only the questions, never any answers. */
export function question(entry: StoreEntry, access: PluginParts, folder: string, here?: Here): StoreLook {
  const { id, hash: shown, title, files, bytes, since, repo } = entry;
  const devices = devicesIn(folder);
  const asks = asksIn(folder, here?.folder);
  const asksThere = here ? asksIn(folder) : [];
  const grew = here ? grown(access, here.record) : [];
  const keys = here && grew.includes('program') && sameKey(folder, here.folder);
  return {
    step: 'look', id, shown, title, owner: ownerOf(repo), url: treeUrl(entry), ...access, ...(devices ? { devices } : {}),
    access: accessOf(access), ask: needsTick(access), files, bytes, since,
    ...(asks.length ? { asks } : {}), ...(asksThere.length ? { asksThere } : {}),
    ...(here ? { update: { grew, changes: changesUrl(here.record, entry), changedHere: here.lost, ...(keys ? { keys: true as const } : {}) } } : {}),
  };
}

function changesUrl(before: StoreRecord, now: StoreEntry): string {
  return before.repo === now.repo ? `https://github.com/${now.repo}/compare/${before.commit}...${now.commit}` : treeUrl(now);
}

export function shownEntry(entry: StoreEntry, installed: string | undefined): StorePlugin {
  const { id, title, about, icon, dashboard, program, internet, listed, since, next, installs, stars, votes } = entry;
  return {
    id, title, ...(about ? { about } : {}), ...(icon ? { icon } : {}), owner: ownerOf(entry.repo), url: treeUrl(entry), dashboard, program, internet, listed, since,
    ...(next ? { next } : {}), installs, ...(stars === undefined ? {} : { stars }), votes, ...(installed === undefined ? {} : { installed }),
  };
}

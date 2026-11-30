// The side pane on this PC's phone (B-076, owner 05.11.2026): paneTabs / setPaneTabs (tabs.get, tabs.set) and
// announcePane (event tabs.changed) on every change of <data>/side-tabs.json, with or without a linked PC. Between a
// person's own PCs the spaces travel as units of the version-vector sync (kinds/tabs.ts), which hears 'tabs.changed'.
// Owns: the phone's view of the pane and its announcement. Never: logs what a tab shows.

import '../../../shared/api/methods-tabs.ts';
import type { PaneTabs } from '../../../shared/api/methods-tabs.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { readSideTabs, sideTabsFile, writeSideTabs } from '../../root/side-tabs.ts';
import { selfId } from './home.ts';
import { applyPhone, phoneSpaces } from './tabs-map.ts';

type Plain = Record<string, unknown>;
const errorText = (error: unknown) => String((error as Error)?.message ?? error);

/** This PC's side pane as its phone shows it. */
export function paneTabs(s: Pick<RuntimeServices, 'db' | 'paths'>): PaneTabs {
  const self = selfId(s.db);
  return { device: self, spaces: phoneSpaces(readSideTabs(sideTabsFile(s.paths.data)) ?? {}, self) };
}

/** The spaces the phone changed go into the file (main and the linked PCs follow from there). */
export function setPaneTabs(s: Pick<RuntimeServices, 'db' | 'paths'>, spaces: Plain, closed: readonly string[]): void {
  const file = sideTabsFile(s.paths.data);
  const current = readSideTabs(file);
  if (!current) throw new WorkforceError('conflict', 'side-tabs.json cannot be read right now.');
  const next = applyPhone(current, spaces, new Set(closed), selfId(s.db));
  if (JSON.stringify(next) !== JSON.stringify(current)) writeSideTabs(file, next);
}

/** Tells this PC's window, phones and sync what the side pane holds now (event tabs.changed). */
export function announcePane(s: Pick<RuntimeServices, 'db' | 'paths' | 'bus' | 'log'>): void {
  try { s.bus.emit('tabs.changed', paneTabs(s)); } catch (error) { s.log.warn('side pane not announced', { error: errorText(error) }); }
}

// Small answers a step on a Windows program needs: what a press is for this element, how a key is called here, and the one word for
// what went wrong. No state and no window of its own.
// Owns: those words. Never: reads the screen or does a step (moon-side.ts).

import { WorkforceError } from '../../shared/errors.ts';
import type { ElementAction } from './element-act.ts';
import { isLeaseRefusal } from './lease.ts';
import type { PcReading, PcRow } from './moon-pc-screen.ts';
import { isPresenceRefusal } from './presence.ts';
import type { UiNode } from './tree.ts';

/** What a step answers: whether it was done, else why not, and the screen after it. */
export interface Answer { done: boolean; why?: string; over?: string; changed?: boolean; screen: PcReading['screen'] | null }

export class Refused extends Error { readonly why: string; constructor(why: string) { super(why); this.why = why; } }

export const has = (node: UiNode, pattern: string): boolean => !!node.patterns?.includes(pattern);
export const breaks = (text: string): string => text.replace(/\r\n?/g, '\n');
export const held = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** A box or a round pick that is not set. */
export const isOff = (node: UiNode): boolean => (node.role === 'checkbox' && node.toggle === 'off') || (node.role === 'radiobutton' && !node.selected);

/** The step an element does by itself for a press, without mouse and focus. Undefined: it needs the pointer. */
export function quietPress(node: UiNode): ElementAction | undefined {
  if (has(node, 'expand') && (node.role === 'combobox' || node.role === 'menuitem' || !has(node, 'invoke'))) {
    if (node.role === 'treeitem' || node.role === 'listitem') return has(node, 'select') ? 'select' : undefined;
    return node.expand === 'expanded' ? 'collapse' : 'expand';
  }
  if (has(node, 'toggle')) return 'toggle';
  if (has(node, 'select')) return 'select';
  return has(node, 'invoke') ? 'invoke' : undefined;
}

export function need(row: PcRow | undefined): PcRow {
  if (!row) throw new Refused('gone');
  return row;
}

/** A worker names keys its own way: the names this PC's keyboard knows. */
export function keysOf(keys: string): string {
  const names: Record<string, string> = { strg: 'ctrl', umschalt: 'shift', entf: 'delete', return: 'enter', pgup: 'pageup', pgdn: 'pagedown', option: 'alt', command: 'win', ins: 'insert', bksp: 'backspace', spacebar: 'space' };
  return keys.trim().toLowerCase().split('+').map((key) => names[key.trim()] ?? key.trim()).join('+');
}

/** One word for the loop; undefined: nothing it could go on from. */
export function whyOf(error: unknown): string | undefined {
  if (isPresenceRefusal(error)) return 'person';
  if (isLeaseRefusal(error)) return 'agent';
  if (!(error instanceof WorkforceError)) return undefined;
  if (error.details?.covered === true) return 'over';
  switch (error.code) {
    case 'timeout': return 'late';
    case 'not_found': case 'conflict': return 'gone';
    case 'bad_request': return 'off';
    case 'forbidden': return 'forbidden';
    default: return undefined;
  }
}

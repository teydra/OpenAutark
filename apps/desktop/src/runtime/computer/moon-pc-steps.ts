// Small answers a step on a Windows program needs: what a press is for this element, how a key is called here, the one word for
// what went wrong, and how long a step waits. No state and no window of its own.
// Owns: those words. Never: reads the screen or does a step (moon-side.ts).

import { WorkforceError } from '../../shared/errors.ts';
import type { ElementAction } from './element-act.ts';
import { isLeaseRefusal } from './lease.ts';
import type { PcReading, PcRow } from './moon-pc-screen.ts';
import { plain } from './moon-windows.ts';
import { isPresenceRefusal } from './presence.ts';
import type { UiNode } from './tree.ts';

/** What a step answers: whether it was done, else why not, and the screen after it. */
export interface Answer { done: boolean; why?: string; over?: string; changed?: boolean; screen: PcReading['screen'] | null }

/** The reading's program name for Autark's own windows: no job works there. */
export const OWN = 'autark (its own window)';
const ASKS = new Set(['consent', 'credentialuibroker', 'logonui', 'lockapp']);
/** Windows' questions about rights and passwords: a job answers them in Trust AI. */
export const asksIn = (process: string): boolean => ASKS.has(plain(process).replaceAll(' ', ''));

export const STEP_MS = 120;
export const STILL_MS = 2500;
/** So long after a step showed what it did and then stood still, that reading is the screen: the next look takes it as it is. */
export const FRESH_MS = 300;
/** A look that took so long has waited out what a step sets going: when it shows a change, it needs no second one. */
export const LONG_LOOK_MS = 400;
/** A browser glides to where it scrolls and tells the new places late: two equal looks before that are the page from before. */
export const GLIDE_MS = 900;
/** So old may a glance be when the job begins: the words are heard to their end in that time. */
export const EARLY_MS = 1500;
/** A program that starts shows its window late, and its content later still. */
export const OPEN_MS = 12_000;
/** The person's hand on the mouse mostly rests again soon; a job waits so long before it says so. */
export const YIELD_MS = 10_000;
export const YIELD_STEP_MS = 500;
export const TYPE_MAX = 4000;
/** The helper clips a longer value: a piece of it can't be exchanged without losing the rest. */
export const WHOLE_VALUE = 3900;
export const KEPT = 4;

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

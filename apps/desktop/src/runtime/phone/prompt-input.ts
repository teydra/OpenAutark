// What an input recording becomes in Android's own unlock prompt when it goes in over ADB (prompt-over-adb.ts, 2.1.74, 22.12.2026).
// The prompt shows a pattern field, or a password box whose keypad is the phone's keyboard. A pattern is drawn in the field as it lies
// now; a PIN tapped on a keypad goes in as its digits, since the keyboard there is another one than at record time.
// Android 17.0 gives the pattern field no name; it is known there by what it is (withPatternField).
// Owns: reading the prompt's field and turning a plan into one entry. Never: talks to a phone, or puts a digit, a point or a count
// into a text – what comes back goes to the helper alone.

import { isPatternField } from '../secrets/input-place.ts';
import { labelKey, type Box, type InputValue, type PlannedStroke, type ScreenNow } from '../secrets/input-sequence.ts';
import type { PhoneNode } from './uiautomator.ts';

/** `field`: a live node's box; the phone checks right before the first touch that it still lies there. */
export type PromptInput = { op: 'draw'; field: Box; strokes: PlannedStroke[] } | { op: 'keys'; field: Box; digits: string };

type Node = ScreenNow['nodes'][number];
const isPassword = (node: Node): boolean => node.password === true || /:id\/lockPassword$/.test(node.id ?? '');
const digitOf = (label: string | undefined): string | undefined => /^\d$/.exec(labelKey(label))?.[0];

/** The digit keys of a keypad the prompt draws itself (a phone maker's own prompt); empty when it has none. */
function ownKeys(nodes: readonly Node[]): Node[] {
  const keys = nodes.filter((node) => node.clickable && digitOf(node.label) !== undefined);
  return new Set(keys.map((node) => digitOf(node.label))).size === 10 ? keys : [];
}

const CREDENTIAL_VIEW = /:id\/compose_credential_view$/;
/**
 * The prompt's nodes, its pattern field under a name. Android 17.0 (CE2A, emulator run 51204692228) draws the field as a bare view:
 * the one large square to touch in the credential view, with no name, no word and nothing inside. Two such views: none is named.
 */
export function withPatternField(nodes: PhoneNode[]): PhoneNode[] {
  if (nodes.some(isPatternField)) return nodes;
  const inside = (node: PhoneNode): boolean => {
    for (let at = node.parent, hops = 0; at >= 0 && nodes[at] && hops < 200; at = nodes[at].parent, hops++) if (CREDENTIAL_VIEW.test(nodes[at].id ?? '')) return true;
    return false;
  };
  const parents = new Set(nodes.map((node) => node.parent));
  const screen = nodes[0]?.bounds, short = screen ? Math.min(screen[2] - screen[0], screen[3] - screen[1]) : 0;
  const fields = nodes.filter((node, index) => {
    if (!node.clickable || !node.bounds || node.id || node.text || node.desc || node.password || parents.has(index)) return false;
    const w = node.bounds[2] - node.bounds[0], h = node.bounds[3] - node.bounds[1];
    return w >= 0.4 * short && Math.abs(w - h) <= 0.05 * w && inside(node);
  });
  return fields.length === 1 ? nodes.map((node) => (node === fields[0] ? { ...node, id: 'com.android.systemui:id/lockPattern' } : node)) : nodes;
}

/** The prompt shows a field a code goes into. */
export const promptField = (nodes: readonly Node[]): boolean => nodes.some((node) => isPatternField(node) || isPassword(node)) || ownKeys(nodes).length > 0;

/** With a fingerprint or face set up the prompt opens on that; this button brings the pattern or PIN. */
export const credentialButton = (nodes: readonly Node[]): Node | undefined => nodes.find((node) => node.clickable && /:id\/button_use_credential$/.test(node.id ?? ''));

/** A PIN's digits by the keys that were tapped (a last key without a digit is its Enter); undefined: it is no PIN. */
function digitsOf(value: Pick<InputValue, 'strokes' | 'elements'>): string | undefined {
  const labels = value.strokes.map((stroke) => (stroke.dots ? undefined : value.elements[stroke.p[0]?.[3] ?? -1]?.label));
  const digits = labels.map(digitOf);
  if (digits.length > 1 && digits.at(-1) === undefined && labels.at(-1)) digits.pop();
  return digits.length && digits.every((digit) => digit !== undefined) ? digits.join('') : undefined;
}

/** The one entry for the prompt as it shows now, `strokes` planned on it; undefined: it shows no field this recording goes into. */
export function promptInput(value: Pick<InputValue, 'strokes' | 'elements'>, now: Pick<ScreenNow, 'nodes'>, strokes: PlannedStroke[]): PromptInput | undefined {
  const digits = digitsOf(value);
  if (digits === undefined) {
    const pattern = now.nodes.find(isPatternField);
    return pattern && { op: 'draw', field: pattern.b, strokes };
  }
  const keys = ownKeys(now.nodes);
  const field = now.nodes.find(isPassword) ?? keys[0];
  if (!field) return undefined;
  return keys.length ? { op: 'draw', field: field.b, strokes } : { op: 'keys', field: field.b, digits };
}

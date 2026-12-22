// What agents read about an input recording (input-sequence.ts) in the catalog: where it was made, the field it covers and
// how it goes in. The field is the whole keypad, pattern or drawing area (input-place.ts fieldOf), so an agent can move the
// recording to another place without knowing where in the field the touches lie.
// Owns: these words. Never: names a point, a label, an order or a count of touches.

import { areaWords, fieldOf } from './input-place.ts';
import { px, type Box, type InputValue } from './input-sequence.ts';

/** The layout in words: how many clickable areas, where, and a grid when most share one size. No labels, no counts of touches. */
export function layoutWords(value: Pick<InputValue, 'fingerprint'>): string {
  const boxes = value.fingerprint;
  if (!boxes.length) return 'The layout was not readable at record time.';
  const pct = (n: number) => Math.round(n * 100);
  const left = Math.min(...boxes.map((b) => b[0])), right = Math.max(...boxes.map((b) => b[2]));
  const top = Math.min(...boxes.map((b) => b[1])), bottom = Math.max(...boxes.map((b) => b[3]));
  const sizeKey = (b: Box) => `${Math.round((b[2] - b[0]) * 50)}x${Math.round((b[3] - b[1]) * 50)}`;
  const bySize = new Map<string, Box[]>();
  for (const b of boxes) bySize.set(sizeKey(b), [...(bySize.get(sizeKey(b)) ?? []), b]);
  const common = [...bySize.values()].sort((a, b) => b.length - a.length)[0];
  let grid = '';
  if (common.length >= 4) {
    const distinct = (values: number[]) => values.sort((a, b) => a - b).filter((v, i, all) => i === 0 || v - all[i - 1] > 0.02).length;
    const cols = distinct(common.map((b) => (b[0] + b[2]) / 2)), rows = distinct(common.map((b) => (b[1] + b[3]) / 2));
    if (cols * rows >= common.length && cols > 1 && rows > 1) grid = `; ${common.length} of them the same size, in ${cols} columns × ${rows} rows`;
  }
  return `${boxes.length} clickable area${boxes.length === 1 ? '' : 's'} at record time, within ${pct(left)}–${pct(right)} % across and ${pct(top)}–${pct(bottom)} % down${grid}.`;
}

/** Where Autark's part of a description begins; the agent's own words stand before it. */
const FACTS = 'Autark: an input recording ';

/** The secret's description: the agent's own words first, then Autark's facts. Given an earlier description, its facts are written anew. */
export function describeInput(agentText: string, value: InputValue, deviceName: string): string {
  const phone = value.surface === 'android', { w, h } = value.screen;
  const where = phone
    ? `made on ${deviceName}${value.model && value.model !== deviceName ? ` (${value.model})` : ''}, ${value.locked ? 'the lock screen' : `app ${value.app}`}`
    : `made on ${deviceName}, a window of ${value.app}`;
  const pattern = value.strokes.some((stroke) => stroke.dots)
    ? ' It holds a lock pattern, stored as its dots and drawn on the pattern field that shows.'
    : '';
  const after = value.changes ? 'The screen changed after it (unlocked or moved on).' : 'The screen stayed the same after it (a drawing or a step before a confirm button).';
  const at = agentText.indexOf(FACTS);
  return [
    (at < 0 ? agentText : agentText.slice(0, at)).trim(),
    `${FACTS}${where}. Its field: ${areaWords(px(fieldOf(value), w, h))} on a ${phone ? 'screen' : 'window'} of ${w}×${h}. ${layoutWords(value)} ${after}${pattern} ${phone ? 'phone.act' : 'computer.act'} (type, this handle as value) enters it on any screen; box puts it into another place.`,
  ].filter(Boolean).join('\n\n').slice(0, 4000);
}

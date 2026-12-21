// The phone's answer to op 'record' (apps/android phoneuse/RecordSession), shape-checked before input-sequence.ts
// buildValue checks the rest. Split out of app-driver.ts (owner 21.12.2026, task 2.1.74: a recorded lock pattern
// replayed its first move sideways; the pattern is stored as dots and replayed through the live dot centres once the
// screen is still): a tap comes as one point on its element; a lock pattern as its dots (cells 1–9 in drawing order),
// the pattern view's element (host) and its dot grid, and the answer says where the dots came from (dotsFrom: the view's
// cells, its announcements, or 'touch' – the finger's path over Autark's pad, mapped onto the view's grid, where the view
// exposes no dots, as on Samsung One UI).
// Owns: that shape check. Never: logs or returns anything of a recording to an agent.

import { MAX_CLICKABLES, MAX_ELEMENTS, MAX_POINTS, MAX_STROKES, dotsFromOf, type Box, type RawRecording } from '../secrets/input-sequence.ts';

/** Text cut to `max`; a pair half left at the end goes. */
const str = (value: unknown, max = 300) => (typeof value === 'string' ? value.slice(0, max).replace(/[\uD800-\uDBFF]$/, '') || undefined : undefined);
const boxOf = (value: unknown): Box | undefined => (Array.isArray(value) && value.length === 4 && value.every((n) => typeof n === 'number' && Number.isFinite(n)) ? [value[0], value[1], value[2], value[3]] as Box : undefined);
const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0);

/** A stroke's points: the phone's flat list [x, y, ms, element, x, y, …], or pairs [[x, y, ms, element], …]. */
function pointsOf(value: unknown): Array<[number, number, number, number]> {
  const list = Array.isArray(value) ? value : [];
  const p: Array<[number, number, number, number]> = [];
  if (list.length && Array.isArray(list[0])) {
    for (const point of list.slice(0, MAX_POINTS)) if (Array.isArray(point) && point.length >= 4) p.push([Number(point[0]), Number(point[1]), Number(point[2]), Number(point[3])]);
    return p;
  }
  for (let i = 0; i + 3 < list.length && p.length < MAX_POINTS; i += 4) p.push([Number(list[i]), Number(list[i + 1]), Number(list[i + 2]), Number(list[i + 3])]);
  return p;
}

/** The phone's recording answer, shape-checked (input-sequence.ts buildValue checks dots, host and grid). */
export function recordingOf(raw: Record<string, unknown> | undefined): RawRecording {
  const screen = (raw?.screen ?? {}) as Record<string, unknown>;
  const elements = (Array.isArray(raw?.elements) ? raw.elements.slice(0, MAX_ELEMENTS) : []).map((value) => {
    const element = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
    return { b: boxOf(element.b) ?? [0, 0, 1, 1] as Box, ...(str(element.cls, 80) ? { cls: str(element.cls, 80) } : {}), ...(str(element.id, 200) ? { id: str(element.id, 200) } : {}), ...(str(element.label, 120) ? { label: str(element.label, 120) } : {}) };
  });
  const strokes = (Array.isArray(raw?.strokes) ? raw.strokes.slice(0, MAX_STROKES + 1) : []).map((value) => {
    const stroke = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
    // A pattern's parts pass as they came (only bounded in length); buildValue refuses a pattern that is not sound.
    const pattern = stroke.dots === undefined || stroke.dots === null ? {} : {
      dots: (Array.isArray(stroke.dots) ? stroke.dots.slice(0, 10) : stroke.dots) as number[],
      host: stroke.host as number,
      ...(Array.isArray(stroke.grid) ? { grid: stroke.grid.slice(0, 19) as number[] } : {}),
    };
    return { t: Number(stroke.t) || 0, d: Number(stroke.d) || 0, p: pointsOf(stroke.p), ...pattern };
  });
  const dotsFrom = dotsFromOf(raw?.dotsFrom);
  return {
    screen: { w: num(screen.width), h: num(screen.height), ...(Number.isInteger(screen.rotation) ? { rotation: screen.rotation as number } : {}), ...(num(screen.density) ? { density: num(screen.density) } : {}) },
    app: str(raw?.pkg, 200) ?? '', locked: raw?.locked === true, elements, strokes,
    clickables: (Array.isArray(raw?.clickables) ? raw.clickables.slice(0, MAX_CLICKABLES) : []).map(boxOf).filter((b): b is Box => Boolean(b)), changed: raw?.changed === true,
    ...(dotsFrom ? { dotsFrom } : {}),
  };
}

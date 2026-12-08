// The anonymous usage count (owner 25.11.2026): what one count is, as pure functions. One count = one Firestore
// REST commit that raises `n` of the document use/<UTC day>-<platform>-<UTC hour> by 1 and, on the first count of a UTC
// day, `dev` by 1 and exactly one of `d1` … `d7` by 1 – nothing else. The number after the d says on how many of the
// last 7 UTC days (today included) this install was used (owner 08.12.2026: "nicht die Eins … sondern diese Zahl …
// begrenzt auf sieben Tage … muss extrem anonym sein"). The days themselves never leave the PC. The rules
// (resources/feedback/firestore.rules) accept no other field, no value but +1 and no other day or hour than the one the
// request arrives in. The interface is written down in README › What Autark counts; this file is the whole of what is
// built into a request.
// Owns: the hour key, the platform word, the days used, the stored line, the request body. Never: reads settings, files
// or the network.

/** The platforms the rules know; a build on another one (a BSD, a server) counts nothing. */
export type CountPlatform = 'windows' | 'mac' | 'linux';

/** The days looked back on, today included: the highest number a count can say, and the most days that are kept. */
export const WINDOW = 7;

export function platformOf(platform: string): CountPlatform | undefined {
  if (platform === 'win32') return 'windows';
  if (platform === 'darwin') return 'mac';
  if (platform === 'linux') return 'linux';
  return undefined;
}

/** The UTC hour of a time as 'YYYY-MM-DDTHH' (its first ten characters are the day). */
export function hourKey(at: number): string {
  return new Date(at).toISOString().slice(0, 13);
}

/** The Firestore document of a count: 'use/<day>-<platform>-<HH>'. */
export function documentId(hour: string, platform: CountPlatform): string {
  return `${hour.slice(0, 10)}-${platform}-${hour.slice(11, 13)}`;
}

/** Whether `hour` is the first count of its UTC day on this install, given the last hour that was counted. */
export function firstOfDay(hour: string, lastHour: string | undefined): boolean {
  return lastHour === undefined || lastHour.slice(0, 10) !== hour.slice(0, 10);
}

/** What is kept on the PC: the last hour counted, and the earlier UTC days ('YYYY-MM-DD') that had a count. */
export interface Counted { hour: string; earlier: string[] }

/**
 * The stored line '<hour>[ <day>]…', e.g. '2026-12-08T11 2026-12-07 2026-12-05'; a file of an older Autark is the hour
 * alone. Anything else is damaged and counts as "nothing counted yet".
 */
export function readState(text: string): Counted | undefined {
  const line = text.trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}( \d{4}-\d{2}-\d{2})*$/.test(line)) return undefined;
  const [hour, ...earlier] = line.split(' ');
  return { hour, earlier };
}

/**
 * The UTC days of the last WINDOW on which this install was used, today (`hour`'s day) first. Older days and days after
 * today (a clock set back) are left out, so the length is always 1 … WINDOW.
 */
export function daysUsed(hour: string, last: Counted | undefined): string[] {
  const today = Date.parse(`${hour.slice(0, 10)}T00:00:00Z`);
  const known = new Set(last ? [last.hour.slice(0, 10), ...last.earlier] : []);
  const window = Array.from({ length: WINDOW }, (_, back) => new Date(today - back * 86_400_000).toISOString().slice(0, 10));
  return window.filter((day, back) => back === 0 || known.has(day));
}

/** The line to keep after a count of `hour`: `days` is daysUsed of it, whose first entry the hour already says. */
export function stateLine(hour: string, days: string[]): string {
  return [hour, ...days.slice(1)].join(' ');
}

/**
 * The Firestore commit body: the increment of `n`; on the first count of a day (`used` given: the number of days used of
 * the last WINDOW) also of `dev` and of `d<used>`. These fields are all there is.
 */
export function commitBody(project: string, hour: string, platform: CountPlatform, used?: number): string {
  const fields = used === undefined ? ['n'] : ['n', 'dev', `d${used}`];
  return JSON.stringify({ writes: [{ transform: {
    document: `projects/${project}/databases/(default)/documents/use/${documentId(hour, platform)}`,
    fieldTransforms: fields.map((fieldPath) => ({ fieldPath, increment: { integerValue: '1' } })),
  } }] });
}

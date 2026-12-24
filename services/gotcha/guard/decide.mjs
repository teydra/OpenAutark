// The brake: when does the program of GOTCHA rest? Count calls and database rows by UTC day.
// The decision uses the counts alone. Applying it also respects a hold left by a previous run.

export const LIMITS = {
  close: 30_000, // calls of this place today: searching and writing rest
  accountClose: 70_000, // calls of all programs together, whoever caused them
  rowsRead: 3_000_000, // all D1 databases together, leaving headroom for other work
  rowsWritten: 60_000,
  ahead: 5, // minutes we look ahead with the speed of the busiest of the last ten minutes
  ceiling: 60_000, // where all programs together may not get within these minutes
  surge: 500, // calls in one minute: slower than this is no surge, the two limits above come in time for it
  near: 10, // minutes ahead in which a limit is near: twice the time between two runs, because a flood still grows
};

const nextMidnight = (now) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString();

/**
 * @param calls  calls of this place today, @param total calls of all programs today
 * @param speed  most calls of this place in one of the last ten minutes
 * @param rowsRead, rowsWritten  rows across the account today
 * @returns { open, why, until } `open` false: the program rests. `until` null: until the numbers are good again.
 */
export function decide({ calls, total, speed = 0, rowsRead, rowsWritten, now = new Date() }, limits = LIMITS) {
  const midnight = nextMidnight(now);
  if (calls >= limits.close) return { open: false, why: `${calls} calls today, the limit is ${limits.close}`, until: midnight };
  if (total >= limits.accountClose) return { open: false, why: `all programs together: ${total} calls today, the limit is ${limits.accountClose}`, until: midnight };
  if (rowsRead >= limits.rowsRead) return { open: false, why: 'daily database read limit reached', until: midnight };
  if (rowsWritten >= limits.rowsWritten) return { open: false, why: 'daily database write limit reached', until: midnight };
  const soon = total + speed * limits.ahead;
  if (speed >= limits.surge && soon >= limits.ceiling) return { open: false, why: `${speed} calls in one minute: ${soon} within ${limits.ahead} minutes`, until: null };
  return { open: true, why: `${calls} calls today, ${total} of all programs`, until: null };
}

/** Would the place have to close soon if it went on like this? Then the timer of stage 1 looks again before its next run. */
export function near(numbers, limits = LIMITS) {
  const more = (numbers.speed ?? 0) * limits.near;
  return decide(numbers, limits).open && !decide({ ...numbers, calls: numbers.calls + more, total: numbers.total + more }, limits).open;
}

const QUERY = `query ($account: string!, $script: string!, $day: Date!, $from: Time!) { viewer { accounts(filter: { accountTag: $account }) {
  day: workersInvocationsAdaptive(limit: 1000, filter: { date: $day }) { dimensions { scriptName } sum { requests } }
  minutes: workersInvocationsAdaptive(limit: 100, filter: { scriptName: $script, datetime_geq: $from }) { dimensions { datetimeMinute } sum { requests } }
} } }`;

const ROWS = `query ($account: string!, $day: Date!) { viewer { accounts(filter: { accountTag: $account }) {
  rows: d1AnalyticsAdaptiveGroups(limit: 1, filter: { date: $day }) { sum { rowsRead rowsWritten } }
} } }`;

const early = (now) => now.getUTCHours() === 0 && now.getUTCMinutes() <= 30;
const count = (n) => Number.isSafeInteger(n) && n >= 0;

/** Worker calls. A missing count is never zero. */
export async function readCalls(graphql, { account, script, now = new Date() }) {
  const day = now.toISOString().slice(0, 10);
  const from = new Date(now.getTime() - 10 * 60_000).toISOString().slice(0, 19) + 'Z';
  const accounts = (await graphql(QUERY, { account, script, day, from }))?.viewer?.accounts;
  const place = accounts?.[0];
  if (accounts?.length !== 1 || !Array.isArray(place?.day) || !Array.isArray(place?.minutes)) throw new Error('statistics: no numbers in the answer');
  if (place.day.some((r) => !r?.dimensions?.scriptName || !count(r?.sum?.requests)) ||
      place.minutes.some((r) => !count(r?.sum?.requests))) throw new Error('statistics: invalid call count');
  const sum = (rows) => rows.reduce((n, r) => n + r.sum.requests, 0);
  const total = sum(place.day);
  // Our own timers alone make calls all the time. An empty day later than half past midnight is a gap, not a quiet day.
  if (total === 0 && !early(now)) throw new Error('statistics: empty, although our own timers run');
  return { calls: sum(place.day.filter((r) => r.dimensions.scriptName === script)), total, speed: Math.max(0, ...place.minutes.map((r) => r.sum.requests)), now };
}

/** No dimensions: one sum for all databases, not just GOTCHA's. An empty list is not an explicit zero. */
async function readRows(graphql, { account, now }) {
  const day = now.toISOString().slice(0, 10);
  const accounts = (await graphql(ROWS, { account, day }))?.viewer?.accounts;
  const rows = accounts?.[0]?.rows;
  if (accounts?.length !== 1 || !Array.isArray(rows)) throw new Error('statistics: missing database counts');
  if (rows.length === 0 && early(now)) return null;
  if (rows.length !== 1) throw new Error('statistics: expected one database total');
  const { rowsRead, rowsWritten } = rows[0]?.sum ?? {};
  // Keep each good count: it may already be high enough to close, even if its neighbour is missing.
  return { rowsRead: count(rowsRead) ? rowsRead : undefined, rowsWritten: count(rowsWritten) ? rowsWritten : undefined };
}

/** Either source can close the place on its own. Only two good answers can open it. */
export async function readDecision(graphql, { account, script, now = new Date() }) {
  const [calls, rows] = await Promise.allSettled([readCalls(graphql, { account, script, now }), readRows(graphql, { account, now })]);
  const numbers = { ...calls.value, ...rows.value, now };
  const want = decide(numbers);
  if (!want.open) return want;
  if (calls.status === 'rejected') throw calls.reason;
  if (rows.status === 'rejected') throw rows.reason;
  if (rows.value && (numbers.rowsRead === undefined || numbers.rowsWritten === undefined)) throw new Error('statistics: invalid database counts');
  // Just after midnight, today's statistics may not have appeared yet. Leave both the switch and its note alone.
  if (!numbers.total || !rows.value) return { waiting: true, why: 'waiting for today’s first counts' };
  return { ...want, near: near(numbers) };
}

/** The public note /a/brake.json: only whether it rests and until when, never how close we are to a limit. */
export const note = (want, now = new Date(), held = null) => JSON.stringify({ open: want.open, since: held?.open === want.open ? held.since : now.toISOString(), until: want.until });

/** Also write when only the end differs: a surge has no end, and later the same day may be full. */
export function noteDiffers(held, want) {
  if ((held?.open ?? true) !== want.open) return true;
  if (want.open) return false;
  return held.until !== want.until;
}
export const NOTE = 'a/brake.json';
export const NOTE_META = { httpMetadata: { contentType: 'application/json; charset=utf-8', cacheControl: 'public, max-age=60' } };
/** The sign of life of either timer. A timer that stopped cannot tell us so itself. */
export const ALIVE = 'a/brake-alive.json';

/** A closed switch without a matching note may be the only trace of a daily limit. */
function holdUntil(last, closed, now, blind) {
  if (last?.open !== false) return closed ? nextMidnight(now) : null;
  return last.until && (blind || now < new Date(last.until)) ? last.until : null;
}

/** Close before touching the bucket. Open only after checking both the switch and its note. */
export async function applyBrake(bucket, { want, now, closed, release }, setOpen) {
  const read = async () => (await bucket.get(NOTE))?.json() ?? null;
  const save = async (last, next) => {
    if (noteDiffers(last, next)) await bucket.put(NOTE, note(next, now, last), NOTE_META);
  };
  let last;
  if (want.open) {
    try { last = await read(); }
    catch (error) {
      if (closed && !release) await setOpen(false); // finish a partial closure even if the note is still down
      throw error;
    }
    if (release || !holdUntil(last, closed, now)) {
      const changed = await setOpen(true);
      await save(last, want);
      return { ...want, changed };
    }
  }

  // Attempt both parts even when one fails. A durable hold retries a refused switch on the next look.
  let changed, failure;
  try { changed = await setOpen(false); }
  catch (error) { failure = error; }
  if (!want.open) {
    try { last = await read(); }
    catch (error) {
      if (want.until) await save(null, want); // a known full day is enough, even without the old note
      throw error;
    }
  }
  const next = { ...want, open: false, until: want.until ?? holdUntil(last, closed, now, want.blind) };
  await save(last, next);
  if (failure) throw failure;
  if (want.open && last?.open !== false) throw new Error(`closed switch without a matching note: no release on the same day, so it rests until ${next.until}`);
  if (want.open) throw new Error(`statistics: fewer calls than before or lower database counts on the same day, so it rests until ${next.until}`);
  return { ...next, changed };
}

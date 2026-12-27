// Installs and stars: reads the signed rows that Autarks write to the create-only Firestore collection `libsig` and
// counts those that name a plugin of the store. The library's own intake (services/library/intake.mjs) reads the same
// rows, but it drops every entry its index does not know, so this has its own place in the collection (`cursor`).
// The rules are the library's: the signed text is autark-library/1\n<t>\n<entry>\n<stars or 0>\n<sha256hex(note or '')>\n<ts>
// (services/library/test/fixtures/signal.json holds a worked example), of each key the newest rating counts, a key has
// at most 30 ratings a UTC day by the row's server time. Installs are the number of different keys with a `use` row.
// Anybody can make keys for free, so these numbers are shown as "not checked" and decide nothing. What one run takes in
// of new keys for one plugin has a cap (NEW_KEYS), so that made-up ones cannot swell the state file.
// The project and its public web key come from apps/desktop/resources/feedback/receiver.json; no secret is involved.
// Owns: that reading and the two numbers. Never: writes to Firestore, counts a row it could not verify, or keeps a note.

import { createPublicKey, verify } from 'node:crypto';
import { sha256 } from './file-list.mjs';
import { PLUGIN_ID } from './rules.mjs';

const FIRESTORE = 'https://firestore.googleapis.com/v1';
const PAGE = 500;
export const MAX_ROWS = 20_000;
export const RATINGS_A_DAY = 30;
export const NEW_KEYS = 1000;
const whole = (value) => Number.isSafeInteger(value);

/** The first 16 hex of the sha256 of the row's key, when `sig` is its signature over the row's text; else undefined. */
export function signedBy(row) {
  const shape = row.v === 1 && ['rate', 'use'].includes(row.t) && typeof row.entry === 'string' && whole(row.ts) && typeof row.pub === 'string' && typeof row.sig === 'string'
    && (row.t === 'use' ? row.stars === undefined && row.note === undefined : whole(row.stars) && row.stars >= 1 && row.stars <= 5 && (row.note === undefined || (typeof row.note === 'string' && row.note.length <= 300)));
  if (!shape) return undefined;
  const key = Buffer.from(row.pub, 'base64');
  const signature = Buffer.from(row.sig, 'base64');
  if (key.length !== 32 || key.toString('base64') !== row.pub || signature.length !== 64 || signature.toString('base64') !== row.sig) return undefined;
  const text = `autark-library/1\n${row.t}\n${row.entry}\n${row.stars ?? 0}\n${sha256(row.note ?? '')}\n${row.ts}`;
  try {
    const publicKey = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: key.toString('base64url') }, format: 'jwk' });
    return verify(null, Buffer.from(text, 'utf8'), publicKey, signature) ? sha256(key).slice(0, 16) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Counts `rows` (in the order of their server time) into `signals`; `known(id)`: whether the store has that plugin. Of
 * new keys it takes `most` for each plugin's installs and as many for its ratings; the ones above are not made up later.
 */
export function count(signals, rows, known, now, most = NEW_KEYS) {
  const seen = new Map(); // id -> its install keys as a Set, since an array gets slow to search
  const added = {}; // how many new ones this run took
  const room = (what) => { added[what] = (added[what] ?? 0) + 1; return added[what] <= most; };
  for (const row of rows) {
    if (typeof row.entry !== 'string' || !PLUGIN_ID.test(row.entry) || !known(row.entry)) continue;
    const key = signedBy(row);
    if (!key) continue;
    if (row.t === 'use') {
      if (!seen.has(row.entry)) seen.set(row.entry, new Set(signals.uses[row.entry]));
      const keys = seen.get(row.entry);
      if (!keys.has(key) && room(`use ${row.entry}`)) { keys.add(key); (signals.uses[row.entry] ??= []).push(key); }
      continue;
    }
    if (signals.ratings[row.entry]?.[key]?.ts >= row.ts) continue;
    const day = (signals.days[String(row.at).slice(0, 10)] ??= {});
    if ((day[key] ?? 0) >= RATINGS_A_DAY) continue;
    if (!signals.ratings[row.entry]?.[key] && !room(`rate ${row.entry}`)) continue;
    day[key] = (day[key] ?? 0) + 1;
    (signals.ratings[row.entry] ??= {})[key] = { stars: row.stars, ts: row.ts };
  }
  const last = rows.at(-1);
  if (last) signals.cursor = { at: last.at, doc: last.doc };
  const yesterday = new Date(now - 86_400_000).toISOString().slice(0, 10);
  for (const day of Object.keys(signals.days)) if (day < yesterday) delete signals.days[day];
}

/** {installs, votes, stars?} of one plugin, as plugins.json says it. */
export function numbersOf(signals, id) {
  const stars = Object.values(signals.ratings[id] ?? {}).map((rating) => rating.stars);
  const mean = stars.reduce((sum, one) => sum + one, 0) / stars.length;
  return { installs: signals.uses[id]?.length ?? 0, ...(stars.length ? { stars: Math.round(mean * 10) / 10 } : {}), votes: stars.length };
}

function plain(value) {
  if ('integerValue' in value) return Number(value.integerValue);
  if ('nullValue' in value) return null;
  return value.stringValue ?? value.doubleValue ?? value.booleanValue ?? value.timestampValue;
}

/** The rows after `cursor`, oldest first, at most MAX_ROWS; the rest waits for the next run. */
export async function readRows({ project, apiKey }, cursor, fetchImpl = fetch) {
  const address = `${FIRESTORE}/projects/${encodeURIComponent(project)}/databases/(default)/documents:runQuery?key=${encodeURIComponent(apiKey)}`;
  const rows = [];
  let after = cursor;
  while (rows.length < MAX_ROWS) {
    const structuredQuery = {
      from: [{ collectionId: 'libsig' }],
      orderBy: [{ field: { fieldPath: 'at' }, direction: 'ASCENDING' }, { field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
      ...(after ? { startAt: { values: [{ timestampValue: after.at }, { referenceValue: after.doc }], before: false } } : {}),
      limit: PAGE,
    };
    const answer = await fetchImpl(address, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ structuredQuery }), signal: AbortSignal.timeout(60_000) });
    if (!answer.ok) throw new Error(`the ratings answered ${answer.status}`);
    const page = (await answer.json()).filter((item) => item.document)
      .map(({ document }) => ({ ...Object.fromEntries(Object.entries(document.fields ?? {}).map(([key, value]) => [key, plain(value)])), doc: document.name }));
    rows.push(...page);
    if (page.length < PAGE) break;
    after = { at: page.at(-1).at, doc: page.at(-1).doc };
  }
  return rows;
}

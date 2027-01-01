// The intake of the public library's index (DESIGN-2 04.12.2026 section 4; owner: "I don't want a library server"): reads
// what Autarks sent to the two create-only Firestore collections since the last run – libsig (a rating or a use of an
// entry) and libshare (an entry a team shares) –, checks each row's Ed25519 signature and applies it to a checkout of the
// branch library-index: ratings and uses into state/signals.json, shares into shared/<kind>/<id>/. The daily Action
// .github/workflows/library.yml runs it first and commits what it wrote before the crawl and the build.
// The rules it applies:
//   - the signed text (the one contract with the app; test/fixtures/signal.json holds a worked example) is
//     autark-library/1\n<t>\n<entry>\n<stars or 0>\n<sha256hex(note or '')>\n<ts> for a rating or use and
//     autark-library/1\nshare\n<kind>\n<name>\n<sha256hex(JSON.stringify([description, body, sorted file entries]))>\n<ts>
//     for a share; `pub` is the base64 of the 32 raw key bytes, key16 the first 16 hex of their sha256;
//   - per (entry, key) the row with the highest signed ts counts, so a replayed row changes nothing;
//   - one key counts at most 20 shares and 30 ratings a UTC day (by the row's server time `at`); the rest is not counted;
//   - a name belongs to the key that shared it first, another key gets <name>--<key8>, only the owner's key updates it;
//   - a share or note with something like a key in it (apps/desktop/src/shared/text/key-patterns.ts, the list the app
//     checks before it sends – Node runs the .ts file as it is) is skipped and named in the report; hidden characters are
//     taken out before anything is written (index-store.mjs cleanText, the app's stripInvisible);
//   - a rating or use counts only for an entry the index knows;
//   - what was taken out (state/taken-out.json, takeout.mjs) stays out: its key's shares under that name are not taken.
// The project and its public web API key come from apps/desktop/resources/feedback/receiver.json; the Firestore rules let
// anyone read these rows, so this needs no key or secret of any kind.
// usage: node intake.mjs --index <checkout of library-index> [--receiver <receiver.json>]
// Never: writes to Firestore, counts a row it could not verify, or prints a row's text.
// 04.12.2026: first version – replaces the Worker's POST /share and POST /rate.
// 04.12.2026 (owner asked about 100,000 skills): the Action runs once a day, not hourly; nothing here changed.

import { createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findKeyPattern } from '../../apps/desktop/src/shared/text/key-patterns.ts';
import { cleanText as clean, crawledIds, flagsOf, hasHidden, oneLine, PLAIN_FILE, readShared, readSignals, readTakenOut, sha256, shareMark, writeShared, writeSignals } from './index-store.mjs';

export const COLLECTIONS = ['libsig', 'libshare'];
export const LIMITS = { share: 20, rate: 30 };
const SIGNED = 'autark-library/1';
const ENTRY = /^[A-Za-z0-9._-]{1,80}$/;
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_BODY = 60_000;
const MAX_FILES = 30;
const MAX_FILES_CHARS = 200_000;
const MAX_NOTE = 300;
/** Rows read per call (a share may be large) and per run (the rest comes next hour). */
const PAGE = { libsig: 500, libshare: 20 };
const MAX_ROWS = 5000;
const REPORT_LINES = 60;
const FIRESTORE = 'https://firestore.googleapis.com/v1';

const sortedEntries = (files) => Object.entries(files ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
const isWhole = (value) => Number.isSafeInteger(value);

// ---------------------------------------------------------------------------------------------------------------------
// The signature

/** The text a rating or use row signs. */
export const signalText = (row) => `${SIGNED}\n${row.t}\n${row.entry}\n${row.stars ?? 0}\n${sha256(row.note ?? '')}\n${row.ts}`;

/** The text a share row signs. */
export const shareText = (row) => `${SIGNED}\nshare\n${row.kind}\n${row.name}\n${sha256(JSON.stringify([row.description, row.body, sortedEntries(row.files)]))}\n${row.ts}`;

/** The key of a `pub` (base64 of exactly 32 bytes, written the one canonical way): {raw, key16}, else undefined. */
export function keyOf(pub) {
  if (typeof pub !== 'string') return undefined;
  const raw = Buffer.from(pub, 'base64');
  if (raw.length !== 32 || raw.toString('base64') !== pub) return undefined;
  return { raw, key16: sha256(raw).slice(0, 16) };
}

/** The key16 of the row's key when `sig` is its Ed25519 signature over `text`, else undefined. */
export function verifyRow(row, text) {
  const key = keyOf(row.pub);
  if (!key || typeof row.sig !== 'string') return undefined;
  const sig = Buffer.from(row.sig, 'base64');
  if (sig.length !== 64 || sig.toString('base64') !== row.sig) return undefined;
  try {
    const publicKey = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: key.raw.toString('base64url') }, format: 'jwk' });
    return verify(null, Buffer.from(text, 'utf8'), publicKey, sig) ? key.key16 : undefined;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Rows

/** What is wrong with a rating or use row ('' when nothing): the shape the rules already demand, checked once more. */
function signalProblem(row) {
  if (row.v !== 1 || !['rate', 'use'].includes(row.t)) return 'not a rating or use';
  if (typeof row.entry !== 'string' || !ENTRY.test(row.entry)) return 'entry';
  if (!isWhole(row.ts)) return 'ts';
  if (row.t === 'use') return row.stars === undefined && row.note === undefined ? '' : 'a use carries no stars or note';
  if (!isWhole(row.stars) || row.stars < 1 || row.stars > 5) return 'stars';
  if (row.note !== undefined && (typeof row.note !== 'string' || row.note.length > MAX_NOTE)) return 'note';
  return '';
}

/** What is wrong with a share row ('' when nothing). */
function shareProblem(row) {
  if (row.v !== 1 || !['skill', 'note'].includes(row.kind)) return 'kind';
  if (typeof row.name !== 'string' || !NAME.test(row.name)) return 'name';
  if (typeof row.description !== 'string' || row.description.length > 1000) return 'description';
  if (typeof row.body !== 'string' || row.body.length < 20 || row.body.length > MAX_BODY) return 'body';
  if (!isWhole(row.ts)) return 'ts';
  if (row.files === undefined) return '';
  if (!row.files || typeof row.files !== 'object' || Array.isArray(row.files)) return 'files';
  const files = Object.entries(row.files);
  if (files.length > MAX_FILES) return 'files';
  if (files.some(([file, text]) => typeof text !== 'string' || !PLAIN_FILE.test(file) || /^skill\.md$/i.test(file))) return 'files';
  if (files.reduce((sum, [, text]) => sum + text.length, 0) > MAX_FILES_CHARS) return 'files';
  return '';
}

export function newReport() {
  return {
    rows: 0, ratings: 0, uses: 0, shared: 0, updated: 0,
    skipped: { invalid: 0, signature: 0, unknown: 0, stale: 0, limit: 0, keys: 0, name: 0, 'taken out': 0 },
    lines: [],
  };
}

/** The report as the commit message: a summary line, the skipped counts, then one line per share. */
export function formatReport(report) {
  const skipped = Object.entries(report.skipped).filter(([, n]) => n).map(([why, n]) => `${why} ${n}`).join(', ');
  const lines = report.lines.length > REPORT_LINES ? [...report.lines.slice(0, REPORT_LINES), `… and ${report.lines.length - REPORT_LINES} more`] : report.lines;
  return [
    `library intake: ${report.ratings} ratings, ${report.uses} uses, ${report.shared} shared, ${report.updated} updated (${report.rows} rows read)`,
    skipped ? `\nnot counted: ${skipped}` : '',
    lines.length ? `\n${lines.join('\n')}` : '',
  ].join('').trim();
}

/**
 * Applies the rows read (per collection, in the order of their server time) to the checkout `dir`: shares first, so an
 * entry shared in this batch can be rated in it, then ratings and uses; moves each collection's cursor to its last row and
 * writes state/signals.json. Returns the report.
 */
export function intake(dir, rows, { now = Date.now() } = {}) {
  const signals = readSignals(dir);
  const report = newReport();
  const crawled = crawledIds(dir);
  const takenOut = readTakenOut(dir);
  const shared = new Map(readShared(dir).map((entry) => [entry.id, entry]));
  const known = (id) => crawled.has(id) || shared.has(id);
  /** Takes one of the key's shares or ratings of the row's UTC day; false when the day's limit is reached. */
  const take = (key16, row, what) => {
    const day = String(row.at).slice(0, 10);
    const counts = ((signals.days[day] ??= {})[key16] ??= { share: 0, rate: 0 });
    if (counts[what] >= LIMITS[what]) return false;
    counts[what] += 1;
    return true;
  };

  for (const row of rows.libshare ?? []) {
    report.rows += 1;
    if (shareProblem(row)) { report.skipped.invalid += 1; continue; }
    const key16 = verifyRow(row, shareText(row));
    if (!key16) { report.skipped.signature += 1; continue; }
    if (Object.hasOwn(takenOut.shares, shareMark(key16, row.name))) { report.skipped['taken out'] += 1; continue; }
    const description = oneLine(clean(row.description));
    const body = clean(row.body).trim();
    const files = Object.fromEntries(sortedEntries(row.files).map(([file, text]) => [file, clean(text)]));
    if (!description || body.length < 20) { report.skipped.invalid += 1; continue; }
    const found = findKeyPattern([description, body, ...Object.values(files)].join('\n'));
    if (found) {
      report.skipped.keys += 1;
      report.lines.push(`not shared: ${row.kind} ${row.name} of key ${key16} holds something like ${found}`);
      continue;
    }
    // the name is mine when nobody holds it or I do; else my own <name>--<key8>
    const id = [row.name, `${row.name}--${key16.slice(0, 8)}`].find((candidate) => !crawled.has(candidate) && !Object.hasOwn(takenOut.entries, candidate) && (!shared.has(candidate) || shared.get(candidate).owner === key16));
    if (!id) { report.skipped.name += 1; report.lines.push(`not shared: ${row.kind} ${row.name} of key ${key16} – both its names are held by others`); continue; }
    const held = shared.get(id);
    if (held && held.updated >= row.ts) { report.skipped.stale += 1; continue; }
    if (!take(key16, row, 'share')) { report.skipped.limit += 1; continue; }
    const flags = flagsOf(hasHidden(row.description, row.body, ...Object.values(row.files ?? {})), Object.keys(files));
    writeShared(dir, { kind: row.kind, id, name: row.name, description, body, files, owner: key16, updated: row.ts, flags });
    shared.set(id, { id, kind: row.kind, owner: key16, updated: row.ts });
    report[held ? 'updated' : 'shared'] += 1;
    report.lines.push(`${held ? 'updated' : 'shared'}: ${row.kind} ${id}`);
  }

  for (const row of rows.libsig ?? []) {
    report.rows += 1;
    if (signalProblem(row)) { report.skipped.invalid += 1; continue; }
    const key16 = verifyRow(row, signalText(row));
    if (!key16) { report.skipped.signature += 1; continue; }
    if (!known(row.entry)) { report.skipped.unknown += 1; continue; }
    if (row.t === 'use') {
      const keys = (signals.uses[row.entry] ??= []);
      if (!keys.includes(key16)) { keys.push(key16); keys.sort(); report.uses += 1; }
      continue;
    }
    const note = oneLine(clean(row.note ?? ''));
    const found = note ? findKeyPattern(note) : undefined;
    if (found) { report.skipped.keys += 1; report.lines.push(`not counted: a rating of ${row.entry} by key ${key16} – its note holds something like ${found}`); continue; }
    const old = signals.ratings[row.entry]?.[key16];
    if (old && old.ts >= row.ts) { report.skipped.stale += 1; continue; }
    if (!take(key16, row, 'rate')) { report.skipped.limit += 1; continue; }
    (signals.ratings[row.entry] ??= {})[key16] = { stars: row.stars, note, ts: row.ts };
    report.ratings += 1;
  }

  for (const collection of COLLECTIONS) {
    const last = rows[collection]?.at(-1);
    if (last) signals.cursor[collection] = { at: last.at, doc: last.doc };
  }
  // the limits count per UTC day: today's and yesterday's counts are all a later row can still need
  const yesterday = new Date(now - 86_400_000).toISOString().slice(0, 10);
  for (const day of Object.keys(signals.days)) if (day < yesterday) delete signals.days[day];
  writeSignals(dir, signals);
  return report;
}

// ---------------------------------------------------------------------------------------------------------------------
// Firestore (REST, the public web API key; the rules allow get and list on both collections)

function plain(value) {
  if ('stringValue' in value) return value.stringValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return value.doubleValue;
  if ('booleanValue' in value) return value.booleanValue;
  if ('timestampValue' in value) return value.timestampValue;
  if ('nullValue' in value) return null;
  if ('mapValue' in value) return Object.fromEntries(Object.entries(value.mapValue.fields ?? {}).map(([key, item]) => [key, plain(item)]));
  return undefined;
}

/** A Firestore document as a row: its fields as plain values, `at` as Firestore wrote it, `doc` = the document's name. */
export const fromDocument = (doc) => ({ ...Object.fromEntries(Object.entries(doc.fields ?? {}).map(([key, value]) => [key, plain(value)])), doc: doc.name });

/** The rows of `collection` after `cursor` ({at, doc} of the last row read), oldest first, at most MAX_ROWS. */
export async function readCollection({ project, apiKey, fetchImpl = fetch }, collection, cursor) {
  const url = `${FIRESTORE}/projects/${encodeURIComponent(project)}/databases/(default)/documents:runQuery?key=${encodeURIComponent(apiKey)}`;
  const out = [];
  let after = cursor?.at && cursor?.doc ? cursor : undefined;
  while (out.length < MAX_ROWS) {
    const structuredQuery = {
      from: [{ collectionId: collection }],
      orderBy: [{ field: { fieldPath: 'at' }, direction: 'ASCENDING' }, { field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
      ...(after ? { startAt: { values: [{ timestampValue: after.at }, { referenceValue: after.doc }], before: false } } : {}),
      limit: PAGE[collection],
    };
    const response = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ structuredQuery }), signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(`Firestore answered ${response.status} for ${collection}`);
    const page = (await response.json()).filter((item) => item.document).map((item) => fromDocument(item.document));
    out.push(...page);
    if (page.length < PAGE[collection]) break;
    after = { at: page.at(-1).at, doc: page.at(-1).doc };
  }
  return out;
}

export async function main(argv, fetchImpl = fetch) {
  const value = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const index = value('--index');
  if (!index) throw new Error('--index <checkout of library-index> is missing.');
  const dir = path.resolve(index);
  const receiver = JSON.parse(readFileSync(value('--receiver') ?? new URL('../../apps/desktop/resources/feedback/receiver.json', import.meta.url), 'utf8'));
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(receiver.project ?? '') || !/^[A-Za-z0-9_-]{20,100}$/.test(receiver.apiKey ?? '')) throw new Error('receiver.json has no Firebase project and web API key.');
  const { cursor } = readSignals(dir);
  const rows = {};
  for (const collection of COLLECTIONS) rows[collection] = await readCollection({ project: receiver.project, apiKey: receiver.apiKey, fetchImpl }, collection, cursor[collection]);
  console.log(formatReport(intake(dir, rows)));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exitCode = 1; });
}

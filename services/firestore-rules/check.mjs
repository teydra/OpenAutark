// Runs the Firestore rules of the feedback project (apps/desktop/resources/feedback/firestore.rules) against the
// Firestore emulator: the feedback mailbox must behave as before and the anonymous counters (dl/, use/) must accept
// exactly "+1 on a field named in the rules, for today and – for use/ – the current UTC hour" and nothing else.
// 04.12.2026 (DESIGN-2): the library's two collections libsig/ and libshare/ – a signed row is created (with the server's
// time as `at`), never read, listed, changed or deleted through the rules, by the owner neither; a wrong or extra field, a time out of range, a client's
// own `at`, a short id or a signed-in writer is refused. The rows carry the shapes of services/library/test/fixtures/signal.json.
// Needs Java 21+ and the Firebase CLI; run it through `node services/firestore-rules/run.mjs`.
// Prints one PASS/FAIL line per case.
import { readFileSync } from 'node:fs';

const PORT = process.env.FIRESTORE_EMULATOR_PORT || '18080';
const project = process.env.GCLOUD_PROJECT || 'demo-autark';
const docs = `projects/${project}/databases/(default)/documents`;
const base = `http://127.0.0.1:${PORT}/v1/${docs}`;
const json = { 'content-type': 'application/json' };
const str = (value) => ({ stringValue: value });
const report = (over = {}) => ({ text: str('It broke'), at: { integerValue: String(Date.now()) }, ...over });
const unsigned = (claims) => `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify({ iss: 'x', aud: project, user_id: 'u1', sub: 'u1', ...claims })).toString('base64url')}.`;
const OWNER = 'owner@example.test';
const ownerToken = unsigned({ email: OWNER, email_verified: true });

const now = new Date();
const pad = (n) => String(n).padStart(2, '0');
const dayOf = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const today = dayOf(now);
const yesterday = dayOf(new Date(now.getTime() - 864e5));
const hour = now.getUTCHours();
const HH = pad(hour);
const otherHH = pad((hour + 1) % 24);

// One write: add `by` to each field of the document (what the site and the app send).
const addEach = async (path, byField, headers = {}) => {
  const res = await fetch(`${base}:commit`, {
    method: 'POST', headers: { ...json, ...headers },
    body: JSON.stringify({ writes: [{ transform: { document: `${docs}/${path}`, fieldTransforms: Object.entries(byField).map(([f, by]) => ({ fieldPath: f, increment: { integerValue: String(by) } })) } }] }),
  });
  return res.status;
};
const add = (path, fields, by = 1, headers = {}) => addEach(path, Object.fromEntries(fields.map((f) => [f, by])), headers);
const get = async (path, headers = {}) => (await fetch(`${base}/${path}`, { headers })).status;
// The emulator accepts "Bearer owner" as its admin, which bypasses the rules: used only to read back values and to start a counter high (seedUse).
const value = async (path, field) => {
  const res = await fetch(`${base}/${path}`, { headers: { authorization: 'Bearer owner' } });
  const j = await res.json();
  return Number(j.fields?.[field]?.integerValue ?? 0);
};
const seedUse = async (path, fields) => (await fetch(`${base}/${path}`, { method: 'PATCH', headers: { ...json, authorization: 'Bearer owner' }, body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([name, n]) => [name, { integerValue: String(n) }])) }) })).status;
const create = async (id, fields) => (await fetch(`${base}/feedback?documentId=${encodeURIComponent(id)}&mask.fieldPaths=at`, { method: 'POST', headers: json, body: JSON.stringify({ fields }) })).status;
const patch = async (path, fields, headers = {}) => (await fetch(`${base}/${path}?${Object.keys(fields).map((f) => `updateMask.fieldPaths=${f}`).join('&')}`, { method: 'PATCH', headers: { ...json, ...headers }, body: JSON.stringify({ fields }) })).status;
const del = async (path) => (await fetch(`${base}/${path}`, { method: 'DELETE' })).status;

const dl = (platform, day = today) => `dl/${day}_${platform}`;
const use = (platform, hh = HH, day = today) => `use/${day}-${platform}-${hh}`;
const as = (claims) => ({ authorization: `Bearer ${unsigned(claims)}` });

// The library's rows: written as the app writes them – one commit that creates the document (it must not exist yet) and sets
// `at` to the server's time. `serverAt: false` leaves the transform out (the row then carries `at` itself, or none).
const fixture = JSON.parse(readFileSync(new URL('../library/test/fixtures/signal.json', import.meta.url), 'utf8'));
const toValue = (value) => (typeof value === 'number' ? (Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value })
  : typeof value === 'string' ? { stringValue: value }
    : value instanceof Date ? { timestampValue: value.toISOString() }
      : { mapValue: { fields: Object.fromEntries(Object.entries(value).map(([key, item]) => [key, toValue(item)])) } });
const libWrite = async (path, row, { serverAt = true, create = true, headers = {} } = {}) => (await fetch(`${base}:commit`, {
  method: 'POST', headers: { ...json, ...headers },
  body: JSON.stringify({ writes: [{
    update: { name: `${docs}/${path}`, fields: Object.fromEntries(Object.entries(row).map(([key, value]) => [key, toValue(value)])) },
    ...(serverAt ? { updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }] } : {}),
    ...(create ? { currentDocument: { exists: false } } : {}),
  }] }),
})).status;
let rows = 0;
const rowId = () => `libraryrow${String(++rows).padStart(8, '0')}`;
const rateRow = (over = {}) => ({ v: 1, t: 'rate', entry: 'pdf', stars: 4, note: 'Fine.', pub: fixture.pub, sig: fixture.rate.row.sig, ts: Date.now(), ...over });
const useRow = (over = {}) => ({ v: 1, t: 'use', entry: 'pdf', pub: fixture.pub, sig: fixture.use.row.sig, ts: Date.now(), ...over });
const shareRow = (over = {}) => ({ v: 1, kind: 'skill', name: 'csv-cleanup', description: fixture.share.row.description, body: fixture.share.row.body, files: fixture.share.row.files, pub: fixture.pub, sig: fixture.share.row.sig, ts: Date.now(), ...over });
const without = (row, field) => Object.fromEntries(Object.entries(row).filter(([key]) => key !== field));
const SIG_ROW = 'libraryrow-sig-kept-1';
const SHARE_ROW = 'libraryrow-share-kept-1';

// The owner list the rules read (admin/owners); in the live project the service account writes it.
const seed = await fetch(`${base}/admin/owners?updateMask.fieldPaths=emails`, { method: 'PATCH', headers: { ...json, authorization: 'Bearer owner' }, body: JSON.stringify({ fields: { emails: { arrayValue: { values: [{ stringValue: OWNER }] } } } }) });
if (!seed.ok) { console.log(`FAIL could not seed admin/owners: ${seed.status}`); process.exit(1); }

const cases = [
  // ── feedback mailbox: anyone may write ONE new row (create); nobody reads, updates or deletes ──
  ['feedback: text + at', () => create('11111111-1111-4111-8111-111111111111', report()), 200],
  ['feedback: with screenshot and origin', () => create('22222222-2222-4222-8222-222222222222', report({ image: str('data:image/jpeg;base64,' + 'A'.repeat(900000)), appVersion: str('0.3.30'), device: str('Windows'), company: str('Acme') })), 200],
  ['feedback: no text', () => create('33333333-3333-4333-8333-333333333333', { at: { integerValue: '1' } }), 403],
  ['feedback: empty text', () => create('44444444-4444-4444-8444-444444444444', report({ text: str('') })), 403],
  ['feedback: text too long', () => create('55555555-5555-4555-8555-555555555555', report({ text: str('x'.repeat(20001)) })), 403],
  ['feedback: extra field', () => create('66666666-6666-4666-8666-666666666666', report({ note: str('x') })), 403],
  ['feedback: screenshot too large', () => create('77777777-7777-4777-8777-777777777777', report({ image: str('A'.repeat(950001)) })), 403],
  ['feedback: id with a dot', () => create('bad.id', report()), 403],
  ['feedback: public list', () => get('feedback'), 403],
  ['feedback: public get', () => get('feedback/11111111-1111-4111-8111-111111111111'), 403],
  ['feedback: public delete', () => del('feedback/11111111-1111-4111-8111-111111111111'), 403],
  ['feedback: public patch of an existing row is an update, refused', () => patch('feedback/11111111-1111-4111-8111-111111111111', { text: str('changed') }), 403],
  ['feedback: public overwrite', () => patch('feedback/11111111-1111-4111-8111-111111111111', report()), 403],
  ['feedback: the owner cannot read either', () => get('feedback', { authorization: `Bearer ${ownerToken}` }), 403],

  // ── download counters ──
  ['dl: first click today creates n = 1', () => add(dl('windows'), ['n']), 200],
  ['dl: n is 1', () => value(dl('windows'), 'n'), 1],
  ['dl: second click adds 1', () => add(dl('windows'), ['n']), 200],
  ['dl: n is 2', () => value(dl('windows'), 'n'), 2],
  ['dl: +2 is refused', () => add(dl('windows'), ['n'], 2), 403],
  ['dl: -1 is refused', () => add(dl('windows'), ['n'], -1), 403],
  ['dl: a new counter may not start at 5', () => add(dl('linux'), ['n'], 5), 403],
  ['dl: another field is refused', () => add(dl('mac'), ['m']), 403],
  ['dl: a second field next to n is refused', () => add(dl('mac'), ['n', 'm']), 403],
  ['dl: yesterday is refused', () => add(dl('windows', yesterday), ['n']), 403],
  ['dl: another platform name is refused', () => add(dl('ios'), ['n']), 403],
  ['dl: android, android-full, mac, mac-zip, linux are accepted', async () => [await add(dl('android'), ['n']), await add(dl('android-full'), ['n']), await add(dl('mac'), ['n']), await add(dl('mac-zip'), ['n']), await add(dl('linux'), ['n'])].join(','), '200,200,200,200,200'],
  ['dl: a path outside the pattern is refused', () => add(`dl/${today}_windows_x`, ['n']), 403],
  ['dl: overwrite with a smaller number is refused', () => patch(dl('windows'), { n: { integerValue: '1' } }), 403],
  ['dl: overwrite with a bigger number is refused', () => patch(dl('windows'), { n: { integerValue: '9' } }), 403],
  ['dl: delete is refused', () => del(dl('windows')), 403],
  ['dl: anonymous get is refused', () => get(dl('windows')), 403],
  ['dl: anonymous list is refused', () => get('dl'), 403],
  ['dl: a signed-in stranger cannot read', () => get(dl('windows'), as({ email: 'someone@example.com', email_verified: true })), 403],
  ['dl: an unverified owner address cannot read', () => get(dl('windows'), as({ email: OWNER, email_verified: false })), 403],
  ['dl: the owner reads one counter', () => get(dl('windows'), { authorization: `Bearer ${ownerToken}` }), 200],
  ['dl: the owner lists the counters', () => get('dl', { authorization: `Bearer ${ownerToken}` }), 200],

  // ── usage counters ──
  ['use: first ping of this hour (n + dev) creates both', () => add(use('windows'), ['n', 'dev']), 200],
  ['use: n = 1, dev = 1', async () => `${await value(use('windows'), 'n')},${await value(use('windows'), 'dev')}`, '1,1'],
  ['use: a later ping adds only n', () => add(use('windows'), ['n']), 200],
  ['use: n = 2, dev = 1', async () => `${await value(use('windows'), 'n')},${await value(use('windows'), 'dev')}`, '2,1'],
  ['use: dev +2 is refused', () => addEach(use('windows'), { n: 1, dev: 2 }), 403],
  ['use: n +2 is refused', () => add(use('windows'), ['n'], 2), 403],
  ['use: dev without n is refused', () => add(use('windows'), ['dev']), 403],
  ['use: -1 is refused', () => add(use('windows'), ['n'], -1), 403],
  ['use: another hour is refused', () => add(use('windows', otherHH), ['n']), 403],
  ['use: yesterday is refused', () => add(use('windows', HH, yesterday), ['n']), 403],
  ['use: unknown platform is refused', () => add(use('bsd'), ['n']), 403],
  ['use: a third field is refused', () => add(use('android'), ['n', 'v']), 403],
  ['use: android, mac, linux, ios are accepted', async () => [await add(use('android'), ['n']), await add(use('mac'), ['n', 'dev']), await add(use('linux'), ['n']), await add(use('ios'), ['n'])].join(','), '200,200,200,200'],
  // 08.12.2026: days used of the last 7 – one of d1 … d7, only together with dev. 'windows' stands at n 2, dev 1 (old shape).
  ['use: first count of the day with its number (n, dev, d3)', () => add(use('windows'), ['n', 'dev', 'd3']), 200],
  ['use: the same number from the next device (d3 grows again)', () => add(use('windows'), ['n', 'dev', 'd3']), 200],
  ['use: d1 and d7 create their fields', async () => [await add(use('windows'), ['n', 'dev', 'd1']), await add(use('windows'), ['n', 'dev', 'd7'])].join(','), '200,200'],
  ['use: n = 6, dev = 5, d1 = 1, d3 = 2, d7 = 1', async () => (await Promise.all(['n', 'dev', 'd1', 'd3', 'd7'].map((f) => value(use('windows'), f)))).join(','), '6,5,1,2,1'],
  ['use: a later count adds only n and keeps the numbers', () => add(use('windows'), ['n']), 200],
  ['use: an old app (n, dev) still counts in a document with numbers', () => add(use('windows'), ['n', 'dev']), 200],
  ['use: a number without dev is refused', () => add(use('windows'), ['n', 'd3']), 403],
  ['use: a new number field without dev is refused', () => add(use('windows'), ['n', 'd5']), 403],
  ['use: two numbers at once are refused', () => add(use('windows'), ['n', 'dev', 'd2', 'd3']), 403],
  ['use: a number +2 is refused', () => addEach(use('windows'), { n: 1, dev: 1, d3: 2 }), 403],
  ['use: a number -1 is refused', () => addEach(use('windows'), { n: 1, dev: 1, d3: -1 }), 403],
  ['use: one number down and another up is refused', () => addEach(use('windows'), { n: 1, dev: 1, d3: -1, d4: 1, d5: 1 }), 403],
  ['use: d8 is refused', () => add(use('windows'), ['n', 'dev', 'd8']), 403],
  ['use: d0 is refused', () => add(use('windows'), ['n', 'dev', 'd0']), 403],
  ['use: another platform takes its own number', () => add(use('mac'), ['n', 'dev', 'd2']), 200],
  ['use: a number without dev on another platform is refused', () => add(use('ios'), ['n', 'd2']), 403],
  ['use: setting a number to 40 is refused, even with a correct n', () => patch(use('windows'), { n: { integerValue: '9' }, d3: { integerValue: '40' } }), 403],
  // 01.01.2027: 25 counts an hour from devices already counted that day, then only first ones. 'ios' starts here at n 64, dev 40.
  ['use: many first counts take no room from later ones (the 25th is accepted)', async () => [await seedUse(use('ios'), { n: 64, dev: 40 }), await add(use('ios'), ['n'])].join(','), '200,200'],
  ['use: the 26th later count is refused', () => add(use('ios'), ['n']), 403],
  ['use: a first count of the day still gets in, old and new shape', async () => [await add(use('ios'), ['n', 'dev']), await add(use('ios'), ['n', 'dev', 'd3'])].join(','), '200,200'],
  ['use: and makes no room for a later one', () => add(use('ios'), ['n']), 403],
  ['use: n = 67, dev = 42', async () => `${await value(use('ios'), 'n')},${await value(use('ios'), 'dev')}`, '67,42'],
  ['use: another platform still has room', () => add(use('mac'), ['n']), 200],
  ['feedback: an error report gets in meanwhile', () => create('88888888-8888-4888-8888-888888888888', report()), 200],
  ['use: overwrite is refused', () => patch(use('windows'), { n: { integerValue: '50' } }), 403],
  ['use: delete is refused', () => del(use('windows')), 403],
  ['use: anonymous get is refused', () => get(use('windows')), 403],
  ['use: anonymous list is refused', () => get('use'), 403],
  ['use: the owner lists the counters', () => get('use', { authorization: `Bearer ${ownerToken}` }), 200],

  // ── the owner list itself ──
  ['admin: the owner cannot read the list', () => get('admin/owners', { authorization: `Bearer ${ownerToken}` }), 403],
  ['admin: the owner cannot change the list', () => patch('admin/owners', { emails: { arrayValue: { values: [{ stringValue: 'x@example.test' }] } } }, { authorization: `Bearer ${ownerToken}` }), 403],
  ['admin: anonymous cannot read the list', () => get('admin/owners'), 403],

  // ── library: ratings and uses (create only, nobody reads) ──
  ['libsig: a rating is created', () => libWrite(`libsig/${SIG_ROW}`, rateRow()), 200],
  ['libsig: a rating without a note', () => libWrite(`libsig/${rowId()}`, without(rateRow(), 'note')), 200],
  ['libsig: a use is created', () => libWrite(`libsig/${rowId()}`, useRow()), 200],
  ['libsig: nobody reads a row without a sign-in', () => get(`libsig/${SIG_ROW}`), 403],
  ['libsig: nobody lists the rows without a sign-in', () => get('libsig'), 403],
  ['libsig: a signed-in stranger cannot list', () => get('libsig', as({ email: 'someone@example.com', email_verified: true })), 403],
  ['libsig: the owner cannot list either', () => get('libsig', { authorization: `Bearer ${ownerToken}` }), 403],
  ['libsig: a row is never changed', () => libWrite(`libsig/${SIG_ROW}`, rateRow({ stars: 1 }), { create: false }), 403],
  ['libsig: a row is never deleted', () => del(`libsig/${SIG_ROW}`), 403],
  ['libsig: an extra field is refused', () => libWrite(`libsig/${rowId()}`, rateRow({ place: 'x' })), 403],
  ['libsig: stars 6 are refused', () => libWrite(`libsig/${rowId()}`, rateRow({ stars: 6 })), 403],
  ['libsig: a rating without stars is refused', () => libWrite(`libsig/${rowId()}`, without(rateRow(), 'stars')), 403],
  ['libsig: a use with stars is refused', () => libWrite(`libsig/${rowId()}`, useRow({ stars: 3 })), 403],
  ['libsig: another t is refused', () => libWrite(`libsig/${rowId()}`, useRow({ t: 'vote' })), 403],
  ['libsig: a note of 301 characters is refused', () => libWrite(`libsig/${rowId()}`, rateRow({ note: 'x'.repeat(301) })), 403],
  ['libsig: an entry with a slash is refused', () => libWrite(`libsig/${rowId()}`, rateRow({ entry: 'a/b' })), 403],
  ['libsig: a key of 43 characters is refused', () => libWrite(`libsig/${rowId()}`, rateRow({ pub: fixture.pub.slice(1) })), 403],
  ['libsig: a short signature is refused', () => libWrite(`libsig/${rowId()}`, rateRow({ sig: fixture.pub })), 403],
  ['libsig: ts 20 minutes ahead is refused', () => libWrite(`libsig/${rowId()}`, rateRow({ ts: Date.now() + 20 * 60_000 })), 403],
  ['libsig: ts 2 days behind is refused', () => libWrite(`libsig/${rowId()}`, rateRow({ ts: Date.now() - 2 * 864e5 })), 403],
  ['libsig: an `at` of the client is refused', () => libWrite(`libsig/${rowId()}`, { ...rateRow(), at: new Date() }, { serverAt: false }), 403],
  ['libsig: a row without `at` is refused', () => libWrite(`libsig/${rowId()}`, rateRow(), { serverAt: false }), 403],
  ['libsig: an id of 8 characters is refused', () => libWrite('libsig/short-id', rateRow()), 403],
  ['libsig: a signed-in writer is refused', () => libWrite(`libsig/${rowId()}`, rateRow(), { headers: as({ email: 'someone@example.com', email_verified: true }) }), 403],

  // ── library: shared entries (create only, nobody reads) ──
  ['libshare: an entry is created', () => libWrite(`libshare/${SHARE_ROW}`, shareRow()), 200],
  ['libshare: an entry without files', () => libWrite(`libshare/${rowId()}`, without(shareRow(), 'files')), 200],
  ['libshare: nobody reads a row without a sign-in', () => get(`libshare/${SHARE_ROW}`), 403],
  ['libshare: nobody lists the rows without a sign-in', () => get('libshare'), 403],
  ['libshare: a signed-in stranger cannot read a row', () => get(`libshare/${SHARE_ROW}`, as({ email: 'someone@example.com', email_verified: true })), 403],
  ['libshare: the owner cannot list either', () => get('libshare', { authorization: `Bearer ${ownerToken}` }), 403],
  ['libshare: a row is never changed', () => libWrite(`libshare/${SHARE_ROW}`, shareRow({ body: 'x'.repeat(40) }), { create: false }), 403],
  ['libshare: a row is never deleted', () => del(`libshare/${SHARE_ROW}`), 403],
  ['libshare: an extra field is refused', () => libWrite(`libshare/${rowId()}`, shareRow({ license: 'MIT' })), 403],
  ['libshare: a name with capitals is refused', () => libWrite(`libshare/${rowId()}`, shareRow({ name: 'CSV-cleanup' })), 403],
  ['libshare: another kind is refused', () => libWrite(`libshare/${rowId()}`, shareRow({ kind: 'tool' })), 403],
  ['libshare: a body of 19 characters is refused', () => libWrite(`libshare/${rowId()}`, shareRow({ body: 'x'.repeat(19) })), 403],
  ['libshare: a description of 1001 characters is refused', () => libWrite(`libshare/${rowId()}`, shareRow({ description: 'x'.repeat(1001) })), 403],
  ['libshare: 31 files are refused', () => libWrite(`libshare/${rowId()}`, shareRow({ files: Object.fromEntries(Array.from({ length: 31 }, (_, i) => [`f${i}.md`, 'x'])) })), 403],
  ['libshare: ts 2 days behind is refused', () => libWrite(`libshare/${rowId()}`, shareRow({ ts: Date.now() - 2 * 864e5 })), 403],
  ['libshare: an `at` of the client is refused', () => libWrite(`libshare/${rowId()}`, { ...shareRow(), at: new Date() }, { serverAt: false }), 403],

  // ── nothing else ──
  ['other collection: write is refused', () => add('other/x', ['n']), 403],
  ['other collection: the owner cannot read', () => get('other', { authorization: `Bearer ${ownerToken}` }), 403],
];

let failed = 0;
for (const [name, run, want] of cases) {
  const got = await run();
  const ok = String(got) === String(want);
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${got} (want ${want})`);
}
if (new Date().getUTCHours() !== hour) console.log('NOTE: the UTC hour changed during the run; run it again.');
console.log(failed ? `${failed} FAILED` : `ALL ${cases.length} PASS`);
process.exitCode = failed ? 1 : 0;

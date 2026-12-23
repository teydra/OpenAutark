// THROWAWAY: does the reader's door (reader.ts) let only our own job in? With a key made here in place of GitHub's.
//   node probe/reader-check.ts                    the door alone, nothing leaves this PC
//   node probe/reader-check.ts --live <16k.wav> <codex home>   also one real reading and one real hearing through it
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { askOf, atWritten, door, patient, githubKeys, ISSUER, MAX_ASK, MAX_WAV, planServices, REPOSITORY, WORKFLOW, type Note, type Rules, type Services } from './reader.ts';

const ours = generateKeyPairSync('rsa', { modulusLength: 2048 }), theirs = generateKeyPairSync('rsa', { modulusLength: 2048 });
const ref = 'refs/heads/ci/hey-listen-again-1', audience = 'autark-spoken-check';
const rules: Rules = { audience, ref, keys: async (kid) => (kid === 'k1' ? ours.publicKey.export({ format: 'jwk' }) : undefined) };
const now = Math.floor(Date.now() / 1000);
const right = { iss: ISSUER, aud: audience, exp: now + 300, nbf: now - 10, repository: REPOSITORY, ref, event_name: 'push', workflow_ref: `${REPOSITORY}/${WORKFLOW}@${ref}` };
const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function token(claims: object = {}, head: object = {}, key: KeyObject = ours.privateKey): string {
  const text = `${part({ alg: 'RS256', typ: 'JWT', kid: 'k1', ...head })}.${part({ ...right, ...claims })}`;
  return `${text}.${sign('RSA-SHA256', Buffer.from(text), key).toString('base64url')}`;
}
function wav(seconds: number, rate = 16_000): Buffer {
  const data = Buffer.alloc(Math.round(seconds * rate) * 2), head = Buffer.alloc(44);
  head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8, 'latin1'); head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36, 'latin1'); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}
const question = { words: 'Ruf bitte Thomas an.', final: false, places: [{ kind: 'chat', id: 'thomas', name: 'Thomas', label: 'Thomas (1:1, sales and offers)' }, { kind: 'chat', id: 'clara', name: 'Clara', label: 'Clara (1:1, social media and videos)' }], now: Date.UTC(2026, 11, 22, 20, 40), zone: 'Europe/Vienna' };

let asked = 0, bad = 0, soon: boolean | undefined, sure: number | undefined = 0.9;
const names: string[] = [], afters: string[][] = [];
const fake: Services = { after: async (line, words) => { afters.push([line, words]); return sure; }, name: async (words) => { names.push(words); return sure; }, hear: async (_wav, _language, _note, now) => { asked++; soon = now; return { text: 'heard', hint: 'de' }; }, read: async (_, note) => { asked++; note.wrote = '2026-12-22T09:00'; return { want: 'call', sure: 1 }; } };
const lines: string[] = [];
async function stand(services: Services, limits = { requests: 100, atOnce: 4 }, use = rules) {
  const server = door(use, services, limits, (line) => lines.push(line));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const go = async (where: string, auth: string | undefined, body: BodyInit | undefined, method = 'POST') => {
    const reply = await fetch(at + where, { method, body, headers: auth === undefined ? {} : { Authorization: auth } });
    return { status: reply.status, body: await reply.json() as Record<string, unknown> };
  };
  return { server, go };
}
function same(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'BAD '} ${name}${ok ? '' : `: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`}`);
}

const { server, go } = await stand(fake);
const body = JSON.stringify(question);
for (const [name, auth, why] of [
  ['no token', undefined, 'no token'],
  ['not a token', 'Bearer hello', 'no token'],
  ['a password instead', 'Basic aGVsbG86aGVsbG8=', 'no token'],
  ['three parts of nonsense', 'Bearer aaaa.bbbb.cccc', 'malformed'],
  ['signed with another key', `Bearer ${token({}, {}, theirs.privateKey)}`, 'signature'],
  ['a key id nobody knows', `Bearer ${token({}, { kid: 'k2' })}`, 'unknown key'],
  ['no signature at all (alg none)', `Bearer ${token({}, { alg: 'none' })}`, 'algorithm'],
  ['signed with the public key as a password (HS256)', `Bearer ${token({}, { alg: 'HS256' })}`, 'algorithm'],
  ['claims changed after signing', (() => { const [h, , s] = token().split('.'); return `Bearer ${h}.${part({ ...right, exp: now + 9_999 })}.${s}`; })(), 'signature'],
  ['another issuer', `Bearer ${token({ iss: 'https://example.com' })}`, 'issuer'],
  ['another audience', `Bearer ${token({ aud: 'https://github.com/teydra' })}`, 'audience'],
  ['a list of audiences', `Bearer ${token({ aud: [audience] })}`, 'audience'],
  ['run out', `Bearer ${token({ exp: now - 1 })}`, 'expired'],
  ['no end named', `Bearer ${token({ exp: undefined })}`, 'expired'],
  ['not valid yet', `Bearer ${token({ nbf: now + 600 })}`, 'not valid yet'],
  ['another repository', `Bearer ${token({ repository: 'somebody/OpenAutark' })}`, 'repository'],
  ['another branch', `Bearer ${token({ ref: 'refs/heads/main' })}`, 'ref'],
  ['a pull request', `Bearer ${token({ event_name: 'pull_request' })}`, 'event'],
  ['another workflow', `Bearer ${token({ workflow_ref: `${REPOSITORY}/.github/workflows/ci.yml@${ref}` })}`, 'workflow'],
] as const) {
  const { status, body: said } = await go('/read', auth, body);
  same(`refused, ${name}`, [status, said, lines.at(-1)], [401, { error: 'refused' }, `refused: ${why}`]);
}
same('a stranger learns nothing about what is here', (await go('/anything', undefined, body)).status, 401);
same('nothing reached the plan so far', asked, 0);

const good = `Bearer ${token()}`;
same('and only a time does', ['{"at":"2026-12-23T09:00"}', '{"at":""}', '{"at":"tomorrow"}', '{}', 'x'].map(atWritten), ['2026-12-23T09:00', '', 'not a time', 'none', 'not the form']);
const no = (times: number, words = 'HTTP 429') => { let n = 0; return async () => { if (n++ < times) throw new Error(words); return 'yes'; }; };
const tried = async (once: () => Promise<string>, time: number) => { const note: Note = {}; return [await patient(once, Date.now() + time, note, [10, 10]).catch((error) => error.message), note]; };
same('refused twice, then answered', await tried(no(2), 5_000), ['yes', { refused: 2, waited: 20 }]);
same('refused for good', await tried(no(9), 5_000), ['HTTP 429', { refused: 3, waited: 20 }]);
same('no time left to ask again', await tried(no(1), 500), ['HTTP 429', { refused: 1 }]);
same('another failure is not asked again', await tried(no(1, 'HTTP 500'), 5_000), ['HTTP 500', {}]);
const own = (await go('/read', good, body)).body;
same('our own job reads', own.reading, { want: 'call', sure: 1 });
same('the time as the model wrote it comes along', own.wrote, '2026-12-22T09:00');
same('our own job hears', (await go('/hear?lang=de', good, wav(2))).body.text, 'heard');
same('both reached the plan', asked, 2);
same('a piece may be asked again for long', soon, false);
for (const [name, where, sent, status] of [
  ['another place', '/v1/responses', body, 404], ['a system text of its own is no question', '/read', JSON.stringify({ system: 'x', input: 'y' }), 400], ['not JSON', '/read', 'hello', 400],
  ['too many places', '/read', JSON.stringify({ ...question, places: Array(61).fill(question.places[0]) }), 400], ['words too long', '/read', JSON.stringify({ ...question, words: 'a'.repeat(1_601) }), 400],
  ['a question too large', '/read', 'x'.repeat(MAX_ASK + 1), 413], ['no language', '/hear', wav(1), 400], ['no recording', '/hear?lang=de', 'hello', 400], ['a recording too long', '/hear?lang=de', wav(40.02), 400],
  ['a name question that is none', '/name', body.slice(1), 400], ['no words for the name', '/name', '{"words":""}', 400], ['more words than the app asks about', '/name', JSON.stringify({ words: 'a'.repeat(201) }), 400],
  ['a line without words', '/after', '{"line":"Das habe ich nicht verstanden."}', 400], ['words without a line', '/after', '{"words":"Ruf Thomas an."}', 400],
  ['a line longer than any the phone says', '/after', JSON.stringify({ line: 'a'.repeat(201), words: 'x' }), 400], ['more words after it than the app asks about', '/after', JSON.stringify({ line: 'x', words: 'a'.repeat(201) }), 400],
  ['a file too large', '/hear?lang=de', Buffer.alloc(MAX_WAV + 1), 413], ['another rate', '/hear?lang=de', wav(1, 48_000), 400],
] as const) {
  let got: number;
  try { got = (await go(where, good, sent as BodyInit)).status; } catch { got = 413; } // the connection closed on what was too large
  same(`turned away, ${name}`, got, status);
}
same('GET is nothing', (await go('/read', good, undefined, 'GET')).status, 404);
same('still only two reached the plan', [asked, names.length, afters.length], [2, 0, 0]);
{
  const { status, body: said } = await go('/after', good, JSON.stringify({ line: 'Das habe ich nicht verstanden.', words: 'Ruf Thomas an.', system: 'x' }));
  same('the question for what comes after a line', [status, said.sure, typeof said.ms, afters], [200, 0.9, 'number', [['Das habe ich nicht verstanden.', 'Ruf Thomas an.']]]);
  same('and no stranger asks it', [(await go('/after', undefined, '{"line":"x","words":"x"}')).status, afters.length], [401, 1]);
}
const asks = async () => { const { status, body: said } = await go('/name', good, JSON.stringify({ words: 'Hey Autarkie, ruf Thomas an.', system: 'x' })); return [status, said.sure, typeof said.ms]; };
same('the question for the name', [await asks(), names], [[200, 0.9, 'number'], ['Hey Autarkie, ruf Thomas an.']]);
sure = 0;
same('sure that it is not', await asks(), [200, 0, 'number']);
sure = undefined;
same('an answer that is not in the form', await asks(), [200, null, 'number']);
same('and a stranger asks nothing', [(await go('/name', undefined, '{"words":"x"}')).status, names.length], [401, 3]);
await go('/hear?lang=de&soon=1', good, wav(1));
same('the name alone is wanted at once', soon, true);
same('what else stands in a question is left out', askOf(JSON.stringify({ ...question, system: 'x', effort: 'high' })), question);
server.close();

const few = await stand(fake, { requests: 1, atOnce: 4 });
same('the run has a limit', [(await few.go('/read', good, body)).status, (await few.go('/read', good, body)).status], [200, 429]);
few.server.close();
const slow = await stand({ ...fake, read: () => new Promise((resolve) => setTimeout(() => resolve({ want: 'call', sure: 1 }), 400)) }, { requests: 9, atOnce: 1 });
same('only so many at once', (await Promise.all([slow.go('/read', good, body), new Promise((resolve) => setTimeout(resolve, 100)).then(() => slow.go('/read', good, body))])).map((one) => one.status), [200, 503]);
slow.server.close();
const broken = await stand({ ...fake, read: async () => { throw new Error('Bearer eyJabc.def.ghi was not accepted'); } });
same('an error tells nothing', (await broken.go('/read', good, body)).body, { error: 'failed' });
broken.server.close();
const github = await stand(fake, undefined, { audience, ref, keys: githubKeys() });
same("GitHub's own keys do not know ours", [(await github.go('/read', good, body)).status, lines.at(-1)], [401, 'refused: unknown key']);
github.server.close();
same('no token stands in the log', lines.some((one) => /eyJ|Bearer/.test(one)), false);

const live = process.argv.indexOf('--live');
if (live > 0) {
  const real = await stand(planServices(process.argv[live + 2] ?? path.join(homedir(), '.codex')));
  const { status, body: read } = await real.go('/read', good, body);
  console.log('real reading:', status, JSON.stringify(read));
  const heard = await real.go('/hear?lang=de', good, readFileSync(process.argv[live + 1]));
  console.log('real hearing:', heard.status, JSON.stringify(heard.body));
  const quick = await real.go('/hear?lang=de&soon=1', good, readFileSync(process.argv[live + 1]));
  console.log('real hearing, at once:', quick.status, JSON.stringify(quick.body));
  for (const words of ['Hey Otark, ruf bitte Thomas an.', 'Heute Abend rufe ich Thomas an.']) console.log('real name question:', words, JSON.stringify((await real.go('/name', good, JSON.stringify({ words }))).body));
  console.log(lines.slice(-5).join('\n'));
  real.server.close();
}
console.log(bad ? `${bad} BAD` : 'the door holds');
process.exit(bad ? 1 : 0);

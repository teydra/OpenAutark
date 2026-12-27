// THROWAWAY: does the PC's side of the rig (server.mjs) stand on its own? A made-up GitHub that signs with a key made here, the real door
// (reader.ts) in front of made-up services, and a made-up phone on the socket. No emulator, nothing leaves this PC.
//   node --no-warnings probe/server-check.mjs                       with a made-up model and hearing
//   node --no-warnings probe/server-check.mjs --live <codex home> [set.json]   the sentences of a set (default: smoke) through the real reading,
//                                                                               those said after "I did not understand that." with that line
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { door, ISSUER, planServices, REPOSITORY, WORKFLOW } from './reader.ts';

const live = process.argv.indexOf('--live');
const out = mkdtempSync(path.join(tmpdir(), 'vb-server-'));
const ours = generateKeyPairSync('rsa', { modulusLength: 2048 });
const ref = 'refs/heads/ci/hey-listen-again-1', audience = 'autark-server-check';
const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const stand = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
let bad = 0;
const same = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'BAD '} ${name}${ok ? '' : `: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`}`);
};

// a GitHub whose tokens live 61 s: the second request after a second needs a new one
let signed = 0;
const github = http.createServer((request, response) => {
  const url = new URL(request.url, 'http://x');
  if (request.headers.authorization !== 'bearer asked-by-the-job') { response.writeHead(401).end(); return; }
  signed++;
  const now = Math.floor(Date.now() / 1000);
  const text = `${part({ alg: 'RS256', typ: 'JWT', kid: 'k1' })}.${part({ iss: ISSUER, aud: url.searchParams.get('audience'), exp: now + 61, nbf: now - 10, repository: REPOSITORY, ref, event_name: 'push', workflow_ref: `${REPOSITORY}/${WORKFLOW}@${ref}` })}`;
  response.end(JSON.stringify({ value: `${text}.${sign('RSA-SHA256', Buffer.from(text), ours.privateKey).toString('base64url')}` }));
});
const asks = [];
let lose = 0, slow = 0, reads, sure = 0.9, goesOn = 0.95;
const heard = [], names = [], afters = [];
const made = {
  hear: async (wav, language, _note, soon) => { heard.push(soon); if (slow) await new Promise((resolve) => setTimeout(resolve, slow)); return { text: `heard ${wav.length}`, hint: language }; },
  name: async (words) => { names.push(words); if (slow) await new Promise((resolve) => setTimeout(resolve, slow)); return sure; },
  after: async (line, words) => { afters.push([line, words]); if (slow) await new Promise((resolve) => setTimeout(resolve, slow)); return goesOn; },
  read: async (ask) => { asks.push(ask); if (slow) await new Promise((resolve) => setTimeout(resolve, slow)); return reads; },
  closing: async () => undefined, // the second look at how a sentence ends: nothing to add
};
const doorLog = [];
const reader = door({ audience, ref, keys: async () => ours.publicKey.export({ format: 'jwk' }) }, live > 0 ? planServices(process.argv[live + 1]) : made, { requests: 600, atOnce: 12 }, (line) => doorLog.push(line));
// the tunnel in front of it, which can lose a request
const tunnel = http.createServer((request, response) => {
  if (lose > 0) { lose--; request.resume(); response.writeHead(530, { 'Content-Type': 'text/html' }).end('<html>tunnel</html>'); return; }
  request.pipe(http.request({ host: '127.0.0.1', port: reader.address().port, path: request.url, method: request.method, headers: request.headers }, (reply) => { response.writeHead(reply.statusCode, reply.headers); reply.pipe(response); }));
});
const githubPort = await stand(github);
await stand(reader);
writeFileSync(path.join(out, 'run.json'), JSON.stringify({ address: `http://127.0.0.1:${await stand(tunnel)}`, audience }));

const child = spawn(process.execPath, ['--no-warnings', 'probe/server.mjs', 'de', out, path.join(out, 'run.json')], {
  env: { ...process.env, ACTIONS_ID_TOKEN_REQUEST_URL: `http://127.0.0.1:${githubPort}/token?x=1`, ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'asked-by-the-job' }, stdio: ['ignore', 'pipe', 'inherit'],
});
await new Promise((resolve, reject) => { child.stdout.on('data', (some) => { if (String(some).includes('server up')) resolve(); }); child.on('exit', (code) => reject(new Error(`the server ended: ${code}`))); });
const log = () => readFileSync(path.join(out, 'calls.txt'), 'utf8').split('\n').map((line) => line.replace(/^\d+ /, ''));

process.on('exit', () => child.kill()); // also when this check breaks
await new Promise((resolve) => setTimeout(resolve, 500)); // the port opens a moment after the line
const socket = net.connect(8123, '127.0.0.1');
const waiting = new Map();
let rest = '', id = 0;
socket.setEncoding('utf8');
socket.on('data', (some) => {
  rest += some;
  for (let end; (end = rest.indexOf('\n')) >= 0; ) { const said = JSON.parse(rest.slice(0, end)); rest = rest.slice(end + 1); waiting.get(said.id)?.(said); }
});
const ask = (method, params) => new Promise((resolve) => { const mine = ++id; waiting.set(mine, (said) => resolve(said.error ? { error: said.error } : said.result)); socket.write(JSON.stringify({ id: mine, method, params }) + '\n'); });
const said = (words, more = {}) => ask('calls.said', { words, final: false, places: true, ...more });

if (live > 0) {
  const rows = JSON.parse(readFileSync(process.argv[live + 2] ?? new URL('sets/smoke.json', import.meta.url), 'utf8')).filter((row) => row.words);
  for (const { words, kind, lang, want, to, amid } of rows) {
    const from = log().length - 1, start = Date.now(), got = await said(words, kind ? { after: lang === 'de' ? 'Das habe ich nicht verstanden.' : 'I did not understand that.' } : amid ? { amid: true } : {}), ms = Date.now() - start;
    for (let i = 0; kind && i < 50 && !log().slice(from).some((line) => line.startsWith('AFTER ')); i++) await new Promise((resolve) => setTimeout(resolve, 100)); // the line waits for both answers
    const gate = log().slice(from).filter((line) => line.startsWith('AFTER ')).map((line) => JSON.parse(line.slice(6))).map((one) => `${one.after} ${one.known ? 'names ' + one.known : one.place ? `(${one.place.id} ${one.place.sure})` : ''} ${one.sures.map((s) => s.sure).join('/')} ${one.ms}`);
    const odd = kind === 'request' ? got.kind === 'other' : kind === 'others' ? got.kind !== 'other' : false;
    console.log(`${odd ? '!! ' : '   '}${lang} ${kind ?? ''} [${[want].flat().join('/')}${to ? ' ' + to : ''}] ${words}\n       ${ms} ms, after ${gate.join(' ') || '-'} -> ${JSON.stringify(got)}`);
  }
  console.log(log().filter((line) => /^(MODEL|RIG|WARN)/.test(line)).join('\n'));
} else {
  same('an exact name rings without the model', await said('Ruf Thomas an.'), { kind: 'call', conversationId: 'thomas', chatRef: 'proof:thomas', name: 'Thomas' });
  same('and nobody was asked', asks.length, 0);
  reads = { want: 'call', place: undefined, sure: 0.9 };
  await said('Kannst du mir den ans Telefon holen, der die Angebote macht?');
  const first = asks.at(-1);
  same('the model sees every place of the world', first.places.map((one) => `${one.kind} ${one.id}`).sort(), ['chat builder', 'chat clara', 'chat devs', 'chat maier', 'chat meyer', 'chat monday', 'chat thomas', 'task phone', 'task site', 'task tax']);
  same('on the evening of the eval', [new Date(first.now).toISOString(), first.zone], ['2026-12-22T20:40:00.000Z', 'Europe/Vienna']);
  console.log('     ' + first.places.map((one) => `${one.name} = ${one.label}`).join('\n     '));
  reads = { want: 'tell', place: first.places.find((one) => one.id === 'clara'), sure: 0.95 };
  same('a message knows its place', await said('Sag der Clara, das Video ist fertig.'), { kind: 'note', text: 'Sag der Clara, das Video ist fertig.', to: { kind: 'chat', id: 'clara', name: 'Clara', chatRef: 'proof:clara' } });
  same('and the phone may send it there', await ask('session.info', {}), { chatRefs: true, taskRefs: true });
  reads = { want: 'call', place: first.places.find((one) => one.id === 'maier'), sure: 0.99 };
  const asked = await said('Ruf die Anna Maier an.');
  same('two that sound alike are asked back', [asked.kind, asked.among?.map((one) => one.conversationId).sort()], ['ask', ['maier', 'meyer']]);
  reads = { want: 'add', place: first.places.find((one) => one.id === 'phone'), sure: 0.95 };
  same('a task only the owner and agents read may take words from a locked phone', (await said('Schreib zum schwarzen Sperrbildschirm dazu: auch am Tablet.')).to, { kind: 'task', id: 'phone', name: 'Lock screen of the phone app stays black' });
  const long = 'Ich brauche bis Freitag eine Übersicht über alle Angebote vom Dezember, bitte nach Kunden sortiert, mit Summe und Datum, und die alten aus dem November lässt du dabei bitte ganz weg. Lass gut sein.';
  reads = { want: 'stop', sure: 0.99 };
  same('a stop only the model heard after a longer dictation brings the words back', await said(long), { kind: 'stop', text: long });
  slow = 20_000; const asked9 = Date.now();
  same('a reading that never comes is none', (await said('Irgendwas mit übermorgen.')).kind, 'more');
  same('and the phone has its answer within 9 s and a bit', Date.now() - asked9 < 9_600, true);
  slow = 0;
  same('which stands in the log as the rig\'s loss', log().filter((line) => line.startsWith('RIG')), ['RIG /read TimeoutError']);
  reads = undefined; // the answer was not the form: production would ask the decisions' model now, the rig has none
  same('no reading, kept as words', (await said('Irgendwas mit morgen.')).kind, 'more');
  const { file } = await ask('files.upload', { name: 'a.wav', dataBase64: wav(1.5).toString('base64') });
  same('a recording is heard, by the language it came with', await ask('voice.transcribe', { fileId: file.id, language: 'pl' }), { text: 'heard 48044' });
  same('the moment the phone has sent it is in the log', log().filter((line) => line.startsWith('SOUND')).map((line) => JSON.parse(line.slice(6))), [{ fileId: file.id, seconds: 1.5 }]);
  same('and it is kept to listen to', readFileSync(path.join(out, 'sound', file.id + '.wav')).length, 48044);
  same('the log names it', log().filter((line) => line.startsWith('HEARD')).map((line) => { const { ms, ...more } = JSON.parse(line.slice(6)); return typeof ms === 'number' && more; }), [{ fileId: file.id, seconds: 1.5, hint: 'pl', text: 'heard 48044' }]);
  // two looks side by side, the second answered first: every line says whose it is
  const from = log().length - 1; // behind the last line break
  reads = { want: 'stop', sure: 0.99 }; slow = 1_500;
  const older = said('Lass das jetzt lieber sein.');
  await new Promise((resolve) => setTimeout(resolve, 600)); slow = 0;
  await said('Lass das jetzt lieber sein, bitte.'); await older;
  const both = log().slice(from).map((line) => /^(CALL calls\.said|MODEL|READ) (.*)/.exec(line)).filter(Boolean).map((line) => [line[1].slice(0, 4), JSON.parse(line[2]).look]);
  same('looks side by side can be told apart', both, [['CALL', id - 1], ['CALL', id], ['MODE', id], ['READ', id], ['MODE', id - 1], ['READ', id - 1]]);
  reads = { want: 'stop', sure: 0.99 }; lose = 1;
  same('one lost request is asked again', (await said('Ach vergiss das wieder.')).kind, 'stop');
  same('and stands in the log', log().filter((line) => line.startsWith('RIG')).slice(1), ['RIG /read 530 from the tunnel, once more']);
  lose = 2;
  same('two lost ones are no reading', (await said('Ach vergiss das bitte wieder.')).kind, 'more');
  same('and the log says so', log().filter((line) => line.startsWith('RIG')).length, 4);
  await new Promise((resolve) => setTimeout(resolve, 1_200));
  const before = signed; reads = { want: 'stop', sure: 0.99 };
  await said('Lass es doch bleiben.');
  same('a token about to run out is renewed', signed > before, true);
  await ask('tasks.addLine', { text: 'x', slotAt: Date.UTC(2026, 11, 23, 8) });
  same('a time stands in the log as Vienna reads it', log().filter((line) => line.startsWith('AT')), ['AT 2026-12-23T09:00']);
  await again();
  await plan();
  same('nothing was refused at the door', doorLog.filter((line) => line.startsWith('refused')), []);
}
same('no token stands in the log', /eyJ|asked-by-the-job/.test(readFileSync(path.join(out, 'calls.txt'), 'utf8')), false);
child.removeAllListeners('exit'); child.kill(); socket.destroy();
await new Promise((resolve) => setTimeout(resolve, 300));
rmSync(out, { recursive: true, force: true });
console.log(bad ? `${bad} BAD` : 'the server stands');
process.exit(bad ? 1 : 0);

/** After "I did not understand that." (C27): the same reading, and side by side the question whether the words are for the phone. */
async function again() {
  const line = 'Das habe ich nicht verstanden.', from = log().length - 1, gate = () => log().slice(from).filter((one) => one.startsWith('AFTER ')).map((one) => JSON.parse(one.slice(6)));
  same('words that go on with the line are read as ever', await said('Ruf Thomas an.', { after: line }), { kind: 'call', conversationId: 'thomas', chatRef: 'proof:thomas', name: 'Thomas' });
  same('two were asked, with the line', afters, [[line, 'Ruf Thomas an.'], [line, 'Ruf Thomas an.']]);
  same('and it stands in the log', gate().map(({ after, line, words, sures }) => [after, line, words, sures.map((one) => one.sure)]), [[true, line, 'Ruf Thomas an.', [0.95, 0.95]]]);
  goesOn = 0.5;
  same('words that do not are none of its business', await said('Ruf Thomas an.', { after: line }), { kind: 'other' });
  goesOn = undefined;
  same('nor are they without an answer in the form', await said('Ruf Thomas an.', { after: line }), { kind: 'other' });
  goesOn = 0.95; slow = 9_000; const start = Date.now();
  same('nor when the answer never comes', await said('Ruf Thomas an.', { after: line }), { kind: 'other' });
  same('and the phone has it within 5 s', Date.now() - start < 5_000, true);
  slow = 0; const count = afters.length;
  same('without the line nobody asks', [(await said('Ruf Thomas an.')).kind, afters.length], ['call', count]);
  same('every question stands in the log', gate().map((one) => one.after), [true, false, false, false]);
  // a chat or task the reading is sure of lets them through, whatever the question says
  const clara = { kind: 'chat', id: 'clara', name: 'Clara', label: 'Clara' }, tell = 'Clara soll wissen, dass das Video fertig ist.';
  const now = async (words, reading, more) => { const start = log().length - 1; reads = reading; const got = await said(words, { after: line, ...more }); await new Promise((resolve) => setTimeout(resolve, 100)); return [got.kind, log().slice(start).filter((one) => one.startsWith('AFTER ')).map((one) => JSON.parse(one.slice(6))).map((one) => [one.after, one.gate, one.known])]; };
  goesOn = 0;
  same('a chat it names surely', await now(tell, { want: 'tell', place: clara, sure: 0.95 }), ['note', [[true, false, 'clara']]]);
  same('a doubt about it', await now(tell, { want: 'tell', place: clara, sure: 0.94 }), ['other', [[false, false, undefined]]]);
  same('nobody named', await now('Jemand soll Papier bestellen.', { want: 'task', sure: 1 }), ['other', [[false, false, undefined]]]);
  goesOn = 0.95;
  same('nobody named, but the question is sure', await now('Jemand soll Papier bestellen.', { want: 'task', sure: 1 }), ['note', [[true, true, undefined]]]);
}

/** The phone's own way to the plan (PlanHearing), and the question whether a take begins with the name. */
async function plan() {
  const at = () => log().length - 1, since = (from) => log().slice(from).filter(Boolean);
  const names2 = (from) => since(from).map((line) => line.split(' ').slice(0, line.startsWith('CALL') ? 2 : 1).join(' '));
  const read = (from, kind) => since(from).filter((line) => line.startsWith(kind + ' ')).map((line) => { const { ms, own, ...more } = JSON.parse(line.slice(kind.length + 1)); return more; });
  let from = at();
  const login = await ask('voice.planLogin', { language: 'pl', at: 1, proof: 'signed' });
  same('the phone gets a login that is nobody\'s', [login.accountId, login.language, login.expiresAt > Date.now() + 86_400_000], ['nobody', 'pl', true]);
  same('of which the log says only the language', since(from), ['CALL voice.planLogin {"language":"pl"}']);
  // PlanHearing.multipart, byte for byte
  const form = (sound, name, language) => Buffer.concat([Buffer.from(`--autark1f2e3d4c5b6a\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: audio/wav\r\n\r\n`), sound, Buffer.from('\r\n'),
    Buffer.from(language ? `--autark1f2e3d4c5b6a\r\nContent-Disposition: form-data; name="language"\r\n\r\n${language}\r\n` : ''), Buffer.from('--autark1f2e3d4c5b6a--\r\n')]);
  const send = async (body, token = login.token) => {
    const reply = await fetch('http://127.0.0.1:8125/transcribe', { method: 'POST', body, headers: { Authorization: `Bearer ${token}`, 'ChatGPT-Account-Id': 'nobody', 'Content-Type': 'multipart/form-data; boundary=autark1f2e3d4c5b6a' } });
    return [reply.status, (await reply.json()).text];
  };
  // a sound that holds line ends and dashes, like a form's own
  const sound = wav(1.5); sound.write('\r\n\r\n--autark\r\n', 400, 'latin1');
  from = at();
  same('a whole piece is heard at the plan', await send(form(sound, 'dictation.wav', 'pl')), [200, 'heard 48044']);
  same('and stands in the log like one that went through the PC', names2(from), ['SOUND', 'CALL voice.transcribe', 'HEARD']);
  same('in its language', read(from, 'HEARD').map((one) => [one.hint, one.seconds, one.text]), [['pl', 1.5, 'heard 48044']]);
  same('without one, in the profile\'s', [await send(form(sound, 'dictation.wav')), read(from, 'HEARD').at(-1).hint], [[200, 'heard 48044'], 'de']);
  same('the sound arrived whole', readFileSync(path.join(out, 'sound', read(from, 'SOUND')[0].fileId + '.wav')).equals(sound), true);
  from = at();
  same('the name alone is heard', await send(form(wav(1.05), 'name.wav', 'pl')), [200, 'heard 33644']);
  same('at once', heard, [false, false, false, true]);
  same('and is no hearing of the sentence', names2(from), ['ALONE']);
  same('its line', read(from, 'ALONE').map(({ fileId, ...more }) => more), [{ seconds: 1.05, text: 'heard 33644' }]);
  slow = 5_000; from = at(); let start = Date.now();
  same('one that takes longer than the phone waits is none', (await send(form(wav(1), 'name.wav', 'pl')))[0], 502);
  same('and is over in two seconds and a bit', Date.now() - start < 2_600, true);
  same('which the log says', since(from), ['RIG /alone TimeoutError']);
  slow = 0; from = at();
  same('another login is refused', (await send(form(sound, 'dictation.wav', 'pl'), 'another'))[0], 401);
  same('and what is no form', (await send('hello'))[0], 400);
  same('both stand in the log', since(from), ['REFUSED plan login', 'REFUSED plan form']);
  from = at(); sure = 0.9;
  same('the name, bent', await said('Hey Autarkie, ruf Thomas an.', { unsure: true }), { kind: 'named', named: true });
  same('is no look at the sentence', names2(from), ['CALL calls.named', 'NAMED']);
  same('two were asked', [names.length, read(from, 'NAMED')[0].sures.map((one) => one.sure)], [2, [0.9, 0.9]]);
  sure = 0.1;
  same('another sentence is not the name', (await said('Heute Abend rufe ich Thomas an.', { unsure: true })).named, false);
  sure = undefined;
  same('nor is an answer without its form', (await said('Heute Abend rufe ich Thomas an.', { unsure: true })).named, false);
  slow = 9_000; sure = 0.9; from = at(); start = Date.now();
  same('nor one that never comes', (await said('Hey Autarkie, ruf Thomas an.', { unsure: true })).named, false);
  same('and the phone has it within its five seconds', Date.now() - start < 5_000, true);
  same('which the log says too', since(from).filter((line) => line.startsWith('RIG')), ['RIG /name TimeoutError', 'RIG /name TimeoutError']);
  slow = 0;
  same('the made-up login stands nowhere in the log', readFileSync(path.join(out, 'calls.txt'), 'utf8').includes(login.token), false);
}

function wav(seconds) {
  const data = Buffer.alloc(Math.round(seconds * 16_000) * 2), head = Buffer.alloc(44);
  head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8, 'latin1'); head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(16_000, 24); head.writeUInt32LE(32_000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36, 'latin1'); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

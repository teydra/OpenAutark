// THROWAWAY: the PC's side of the spoken-sentence proof (task 2.1.169). The words are read by the shipped
// apps/desktop/src/runtime/calls/spoken-command.ts with the world of test/live/spoken-reading-eval.ts around it: the same chats, room and
// open tasks under the same ids, and the same evening, 22.12.2026 21:40 in Vienna. All people are made up, a call is a loopback in the
// app's test page, a line sent is a line in out/calls.txt. Hearing and reading are real: probe/reader.ts on the PC that has the login
// answers both behind a tunnel, and lets in only this job, by the token GitHub signs for it. That token is never written anywhere.
// The phone hears by itself, as with a real plan login: the one it gets here is made up, and its plan is the door on 8125 (task 8.1.5).
//
//   node probe/server.mjs <language of the profile> <out> [run.json]      – run.json: { address, audience }
import net from 'node:net';
import http from 'node:http';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spokenCommand } from '../apps/desktop/src/runtime/calls/spoken-command.ts';
import { AFTER_SURE, PLACE_SURE, saidAfter } from '../apps/desktop/src/runtime/calls/spoken-after.ts';
import { isNamed, NAME_CHARS } from '../apps/desktop/src/runtime/calls/spoken-name.ts';
import { TOTAL_MS } from '../apps/desktop/src/runtime/calls/spoken-model.ts';
import { HUMAN_ID } from '../apps/desktop/src/shared/ids.ts';
import { wallOf, wallTime } from '../apps/desktop/src/shared/text/when.ts';

let lang = process.argv[2] ?? 'de'; // the driver changes it (cmd lang)
const out = process.argv[3] ?? 'out';
const { address, audience } = JSON.parse(readFileSync(process.argv[4] ?? new URL('run.json', import.meta.url), 'utf8'));
const ZONE = 'Europe/Vienna';
const NOW = wallTime('2026-12-22', 21 * 60 + 40, ZONE);
const local = (at) => { const wall = wallOf(at, ZONE); return `${wall.date}T${String(Math.floor(wall.minutes / 60)).padStart(2, '0')}:${String(wall.minutes % 60).padStart(2, '0')}`; };

const began = Date.now();
let proposalEvents;
function log(line) {
  if (proposalEvents && /^(?:MODEL|STANDIN|CLOSING|RIG) /.test(line)) proposalEvents.push(line);
  const text = `${((Date.now() - began) / 1000).toFixed(2)} ${line}`;
  console.log(text);
  appendFileSync(out + '/calls.txt', `${Date.now()} ${line}\n`);
}

// ---------------------------------------------------------------- the world of the eval
const agents = {
  thomas: { name: 'Thomas', role: 'sales and offers' }, builder: { name: 'Builder', role: 'builds the phone app' },
  clara: { name: 'Clara', role: 'social media and videos' }, meyer: { name: 'Anna Meyer', role: 'bookkeeping' },
  maier: { name: 'Anna Maier', role: 'travel' }, tester: { name: 'Tester', role: 'tests the phone app' },
};
const chat = (id, title, members, extra = {}) => ({
  id, chatRef: 'proof:' + id, settings: {}, title, displayTitle: title, unread: 0, openTasks: 0, updatedAt: 1, lastMessageAt: 1, kind: 'direct',
  members: [{ memberId: 'human', kind: 'human' }, ...members.map((memberId) => ({ memberId: 'ag_' + memberId, kind: 'agent' }))], ...extra,
});
const chats = [
  ...['thomas', 'builder', 'clara', 'meyer', 'maier'].map((id) => chat(id, agents[id].name, [id])),
  chat('devs', 'Programmers', ['builder', 'tester'], { kind: 'group' }),
  chat('monday', 'Monday round', [], { kind: 'group', settings: { room: true } }),
];
const tasks = [
  { id: 'phone', title: 'Lock screen of the phone app stays black' },
  { id: 'site', title: 'New website: texts for the start page' },
  { id: 'tax', title: 'Collect the tax papers for 2026' },
].map((one, n) => ({ ...one, status: 'open', assigneeKind: 'agent', assigneeId: 'ag_builder', createdBy: HUMAN_ID, updatedAt: 9 - n }));
const services = {
  // only the owner and an agent in every task's room, no colleague made or has one: the shipped check (othersRead) lets a locked phone write there
  // (the database has no rows: the three tasks come from tasks.list, as in the eval)
  db: { all: () => [], get: () => undefined }, chats: { members: () => [{ memberId: HUMAN_ID, kind: 'human' }, { memberId: 'ag_builder', kind: 'agent' }] },
  decisions: { available: () => false },
  org: { get: (id) => { const one = agents[String(id).replace(/^ag_/, '')]; return one && { id, ...one }; } },
  tasks: { list: () => [...tasks], todos: () => [], get: (id) => tasks.find((one) => one.id === id) },
  clock: { now: () => NOW },
  settings: { get: () => ({ profile: { name: 'Alex', timezone: ZONE } }) },
  log: { warn: (line, more) => log(`WARN ${line} ${JSON.stringify(more ?? {})}`) },
};

// ---------------------------------------------------------------- the real hearing and reading
let token = '', until = 0, asking;
/** This job's token for the reader, a new one before the old one runs out. */
async function mine() {
  if (Date.now() < until - 60_000) return token;
  asking ??= (async () => {
    const reply = await fetch(`${process.env.ACTIONS_ID_TOKEN_REQUEST_URL}&audience=${encodeURIComponent(audience)}`, {
      headers: { Authorization: `bearer ${process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` }, signal: AbortSignal.timeout(10_000),
    });
    if (!reply.ok) throw Object.assign(new Error('no token'), { name: `GitHub gives no token, HTTP ${reply.status}` });
    token = (await reply.json()).value;
    until = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')).exp * 1000;
  })().finally(() => { asking = undefined; });
  await asking;
  return token;
}

/** One request to the reader. What the tunnel loses is the rig's fault, not the app's: asked once more, and every loss is a RIG line. */
async function reader(path, body, type, patience, by = Infinity) {
  for (let turn = 1; ; turn++) {
    let why, final = turn === 2;
    try {
      const reply = await fetch(address + path, {
        method: 'POST', body, headers: { Authorization: `Bearer ${await mine()}`, 'Content-Type': type }, signal: AbortSignal.timeout(Math.max(1, Math.min(patience, by - Date.now()))),
      });
      const text = await reply.text();
      let said;
      try { said = JSON.parse(text); } catch { /* the tunnel's own page */ }
      if (reply.ok && said) return said;
      why = said?.error ? `${reply.status} ${said.error}` : `${reply.status} from the tunnel`;
      if (said && reply.status !== 503) final = true; // the reader itself said no: asking again changes nothing
    } catch (error) { why = String(error.cause?.code ?? error.name); }
    if (by - Date.now() < 1_000) final = true; // the phone gets its answer in time, also without a reading
    log(`RIG ${path.includes('soon=1') ? '/alone' : path.split('?')[0]} ${why}${final ? '' : ', once more'}`);
    if (final) throw new Error(why);
  }
}

/** The chat or task a reading names, as this PC's own list holds it: the reader builds the question anew and knows no chatRef, without which the phone sends nothing. */
const own = (place, places) => place && (places.find((one) => one.kind === place.kind && one.id === place.id) ?? place);

/** The model behind one request of the phone, which has until `by` (real time: the world's clock stands still, so the ask's own `by` says nothing). */
const modelBy = (by, look) => async (ask) => {
  // the reading the driver wants for these words (standin { tell, has }): a message to that chat. The answer to a question back is still the model's.
  const place = standin?.tell && !ask.question && !ask.doubt && new RegExp(standin.has, 'i').test(ask.words) ? ask.places.find((one) => one.id === standin.tell) : undefined;
  if (place) {
    log('STANDIN ' + JSON.stringify({ tell: place.id, words: ask.words, final: ask.final, amid: ask.amid, locked: ask.locked, look }));
    return { want: 'tell', place, sure: 0.97, done: true, ...(ask.locked ? { risk: 'none' } : {}) };
  }
  try {
    const { reading, wrote, refused, waited, ms } = await reader('/read', JSON.stringify(ask), 'application/json', TOTAL_MS, by);
    log('MODEL ' + JSON.stringify(reading
      ? { want: reading.want, place: reading.place?.id, second: reading.second?.id, at: reading.at === undefined ? undefined : local(reading.at), wrote, sure: reading.sure, risk: reading.risk, meant: reading.meant, called: reading.called, back: reading.back?.map((one) => one.text.trim()), done: reading.done, locked: ask.locked, doubt: ask.doubt, amid: ask.amid, bent: ask.called, ms, refused, waited, final: ask.final, look }
      : { want: null, wrote, ms, refused, waited, look }));
    return reading ? { ...reading, ...(reading.place ? { place: own(reading.place, ask.places) } : {}), ...(reading.second ? { second: own(reading.second, ask.places) } : {}) } : undefined;
  } catch { return undefined; } // the RIG line says why
};

/** The same optional second look as calls-said. The test clock is fixed; the wait is real. */
const closingBy = (by, look) => async (ask) => {
  const request = { words: ask.words, places: ask.chats, now: NOW, zone: ZONE, final: true };
  log('CLOSING ' + JSON.stringify({ look, asked: true, words: ask.words }));
  try {
    const { closing, ms, refused } = await reader('/read?closing=1' + (ask.draft ? '&draft=1' : ''), JSON.stringify(request), 'application/json', TOTAL_MS, by);
    log('CLOSING ' + JSON.stringify({ look, order: closing?.order ?? null, late: Date.now() >= by, place: closing?.place?.id, words: closing?.words, sure: closing?.sure, ms, refused }));
    return Date.now() < by && closing ? { ...closing, ...(closing.place ? { place: own(closing.place, ask.chats) } : {}) } : undefined;
  } catch {
    log('CLOSING ' + JSON.stringify({ look, failed: true }));
    return undefined;
  }
};

/** Whether a take begins with the name, asked as calls.ts asks it: two answers side by side. The phone waits five seconds for it. */
async function named(words, look) {
  const start = Date.now(), by = start + 4_700, sures = [];
  const said = await isNamed(words, async () => {
    try {
      const { sure, ms, refused, waited } = await reader('/name', JSON.stringify({ words: words.trim().slice(0, NAME_CHARS) }), 'application/json', 4_700, by);
      sures.push({ sure, ms, refused, waited });
      return sure ?? undefined;
    } catch { return undefined; } // the RIG line says why
  });
  log('NAMED ' + JSON.stringify({ named: said, words, ms: Date.now() - start, refused: sures.reduce((sum, one) => sum + (one.refused ?? 0), 0), sures, look }));
  return said;
}

/** What the words after the line the phone said last ask for, answered as calls.ts answers it (C27): the reading, and side by side
 *  two answers to whether they go on with that line. A place the reading is sure of lets them through before those two are there, so
 *  the line in the log waits for them: `after` is what the phone got, `gate` what the two alone would have said. */
async function afterwards(line, words, look, read) {
  const start = Date.now(), by = start + 4_700, sures = [], asked = [], model = modelBy(start + TOTAL_MS, look);
  let place;
  const ask = async () => {
    try {
      const { sure, ms, refused, waited } = await reader('/after', JSON.stringify({ line, words: words.trim().slice(0, NAME_CHARS) }), 'application/json', 4_700, by);
      sures.push({ sure, ms, refused, waited });
      return sure ?? undefined;
    } catch { return undefined; } // the RIG line says why
  };
  const said = await saidAfter(line, words, () => { const one = ask(); asked.push(one); return one; }, async (one) => {
    const reading = await model(one);
    place = reading?.place && { id: reading.place.id, sure: reading.sure };
    return reading;
  }, read);
  const ms = Date.now() - start;
  void Promise.all(asked).then((two) => log('AFTER ' + JSON.stringify({ after: said.kind !== 'other', gate: two.length === 2 && two.every((one) => (one ?? 0) >= AFTER_SURE), known: place && place.sure >= PLACE_SURE ? place.id : undefined,
    place, line, words, ms, refused: sures.reduce((sum, one) => sum + (one.refused ?? 0), 0), sures, look })));
  return said;
}

/** THROWAWAY: the mishearing this proof is about, made by the rig on demand (driver: garble) – the real hearing knows the test voices'
 *  name too often. What stands before the request's first word becomes `as`, and the name heard alone becomes `as`: what the hearing
 *  really did with 18 of 40 lost calls ("Hey, would you fancy ..."). Everything behind it stays as it was heard, and each one is a GARBLE line. */
let garble; // { as, first }
/** Humming: what the hearing wrote of it in the run of 23.12. ("Hier o.", "Hey, au."), one after the other, whatever it hears here (driver: scraps). */
let scraps = [], scrap = 0;
/** The PC's answers to words in doubt, given by the rig (driver: standin { more, final }); the final one's text "=" is the words themselves. */
let standin;

// Exact synthetic calls.said requests from the failed takes, even if a new hearing differs.
// No phone and no transport of commands: record proposals, separately from the emulator's deeds.
if (lang === 'replay') {
  mkdirSync(out, { recursive: true });
  const cases = JSON.parse(readFileSync(new URL('replay.json', import.meta.url), 'utf8'));
  const results = [];
  for (const { job, look, forced, ...ask } of cases) {
    if (Number(process.env.JOB) !== job) continue;
    standin = forced ? { tell: 'thomas', has: 'Montag' } : undefined;
    proposalEvents = [];
    const called = [], by = Date.now() + TOTAL_MS;
    const track = (read) => (a) => { const p = read(a); called.push(p); return p; };
    const proposed = await spokenCommand(services, ask, chats, new Set(), track(modelBy(by, look)), track(closingBy(by, look)));
    await Promise.allSettled(called);
    log('PROPOSAL ' + JSON.stringify({ look, proposed }));
    const trace = proposalEvents;
    proposalEvents = undefined;
    const read = (key) => trace.filter((line) => line.startsWith(key + ' ')).map((line) => JSON.parse(line.slice(key.length + 1)));
    const injected = read('STANDIN'), live = read('MODEL'), closing = read('CLOSING');
    const issues = [];
    if (!!forced !== !!injected.length) issues.push('stand-in mismatch');
    if (trace.some((line) => line.startsWith('RIG ')) || live.some((r) => !r.want)) issues.push('live reader incomplete');
    if (closing.some((r) => r.failed || r.late)) issues.push('closing reader incomplete');
    if (!called.length) issues.push('no read requested');
    results.push({ look, forced: !!forced, injected, live, closing, issues, ask, proposed });
  }
  writeFileSync(out + '/choices.json', JSON.stringify(results, null, 2));
  process.exit(results.length ? 0 : 1);
}
function bent(text, alone) {
  if (scraps.length) { const to = scraps[scrap++ % scraps.length]; log('GARBLE ' + JSON.stringify({ alone, from: text, to })); return to; }
  if (!garble || !text.trim()) return text;
  let to = text;
  if (alone) to = garble.as;
  else {
    const at = text.toLowerCase().indexOf(garble.first.toLowerCase());
    if (at >= 0 && at <= 30) to = `${garble.as} ${text.slice(at)}`;
    else if (/^\W*(hey|hi|hei|hej|he|hé|ey|ei|hallo|hello)\b/i.test(text)) to = `${garble.as} ${text.replace(/^\s*\S+\s*\S*\s*/, '')}`;
  }
  to = to.trim();
  if (to !== text) log('GARBLE ' + JSON.stringify({ alone, from: text, to }));
  return to;
}

const seconds = (wav, digits = 1) => +((wav.length - 44) / 32000).toFixed(digits);
let next = 0;
/** made-up voices: what the phone sent, to listen to when a take is in doubt */
function keep(id, wav) {
  mkdirSync(out + '/sound', { recursive: true });
  writeFileSync(out + '/sound/' + id + '.wav', wav);
}
function sounds(wav) {
  const id = 'file_' + ++next;
  log('SOUND ' + JSON.stringify({ fileId: id, seconds: seconds(wav) }));
  keep(id, wav);
  return id;
}
/** One piece heard. The log says the same of it whether it came through the PC or straight from the phone. */
async function hears(wav, fileId, language) {
  const heard = await reader('/hear?lang=' + language, wav, 'audio/wav', 25_000);
  log(`HEARD ${JSON.stringify({ fileId, seconds: seconds(wav), hint: heard.hint, text: heard.text, ms: heard.ms, refused: heard.refused, waited: heard.waited })}`);
  return bent(heard.text, false);
}

// ---------------------------------------------------------------- the plan's own hearing, as the phone asks it (PlanHearing)
const TOKEN = 'made-up-for-the-test'; // nobody's login: the door below asks for exactly this
/** PlanHearing.multipart's form: { file, name, language }; undefined for anything else. */
function formOf(body, type) {
  const boundary = /^multipart\/form-data; boundary=(\w{8,80})$/.exec(type ?? '')?.[1];
  if (!boundary) return undefined;
  const got = {}, edge = Buffer.from(`--${boundary}`);
  for (let at = body.indexOf(edge); at >= 0; ) {
    const from = at + edge.length + 2, head = body.indexOf('\r\n\r\n', from), until = body.indexOf(edge, from);
    if (until < 0 || head < 0 || head > until) break;
    const says = body.toString('utf8', from, head), value = body.subarray(head + 4, until - 2), name = /; name="(\w+)"/.exec(says)?.[1];
    if (name === 'file') { got.file = value; got.name = /filename="([\w.]+)"/.exec(says)?.[1]; }
    if (name === 'language') got.language = value.toString('utf8');
    at = until;
  }
  return got.file && got.name ? got : undefined;
}
// whole pieces, and the name alone (name.wav): that is no hearing of the sentence and has a kind of line of its own
http.createServer(async (request, response) => {
  const end = (status, body) => { const text = JSON.stringify(body); response.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) }); response.end(text); };
  try {
    const parts = [];
    for await (const part of request) parts.push(part);
    const form = formOf(Buffer.concat(parts), request.headers['content-type']);
    if (!form || request.headers.authorization !== `Bearer ${TOKEN}`) { log(`REFUSED plan ${form ? 'login' : 'form'}`); end(form ? 401 : 400, {}); return; }
    if (deaf === 'transcribe') { end(503, {}); return; }
    const language = /^[a-z]{2}/.exec(form.language ?? '')?.[0] ?? lang;
    if (form.name === 'name.wav') {
      const id = 'name_' + ++next, start = Date.now();
      keep(id, form.file);
      const heard = await reader(`/hear?lang=${language}&soon=1`, form.file, 'audio/wav', 2_000, start + 2_000);
      log('ALONE ' + JSON.stringify({ fileId: id, seconds: seconds(form.file, 2), text: heard.text, ms: Date.now() - start, own: heard.ms }));
      end(200, { text: bent(heard.text, true) });
      return;
    }
    const id = sounds(form.file);
    log('CALL voice.transcribe ' + JSON.stringify({ fileId: id, direct: true }));
    end(200, { text: await hears(form.file, id, language) });
  } catch { if (!response.headersSent) end(502, {}); } // the RIG line says why; the phone goes the PC's way
}).listen(8125, '0.0.0.0');

// ---------------------------------------------------------------- what the phone asks its PC
const files = new Map();
let deaf = '', away = 0; // what the PC cannot do now (driver)
let phone, draft = { store: 'probe', rev: 0, text: '', attachments: [] };

async function answer(method, params, look) {
  switch (method) {
    case 'todos.speechLanguage': return { language: lang };
    case 'ui.state': return { lastChatId: 'builder' };
    case 'chats.list': return chats;
    case 'chats.get': { const one = chats.find((c) => c.id === params.id); if (!one) throw new Error('No such chat'); return one; }
    case 'chats.thread': return { id: params.taskId };
    case 'messages.list': return { messages: [], hasMore: false };
    case 'tasks.now': return { rows: [], tasks: [] };
    case 'agents.get': { const one = services.org.get(params.id); if (!one) throw new Error('No such agent'); return one; }
    case 'calls.live': return [];
    case 'tasks.draft': return draft;
    case 'tasks.saveDraft': // like runtime/tasks/draft.ts: saved from the state it was made from, else the line as it is
      if (params.store !== draft.store || params.rev !== draft.rev) return { ...draft, saved: false };
      draft = { store: draft.store, rev: draft.rev + 1, text: params.text, attachments: params.attachments, save: params.save };
      return { saved: true, store: draft.store, rev: draft.rev };
    case 'voice.planLogin': return { token: TOKEN, accountId: 'nobody', expiresAt: Date.now() + 30 * 24 * 3_600_000, language: /^[a-z]{2}/.exec(params.language ?? '')?.[0] ?? lang };
    case 'files.upload': {
      const wav = Buffer.from(params.dataBase64, 'base64'), id = sounds(wav);
      files.set(id, wav);
      return { file: { id } };
    }
    case 'files.uploadChunk': return params.final ? { received: params.index + 1, file: { id: 'file_' + ++next } } : { received: params.index + 1 }; // the picture that goes along with a tap on Send
    case 'voice.transcribe': {
      if (deaf === 'transcribe') throw new Error('no hearing now');
      const wav = files.get(params.fileId);
      if (!wav) throw new Error('No such file');
      return { text: await hears(wav, params.fileId, /^[a-z]{2}/.exec(params.language ?? '')?.[0] ?? lang) };
    }
    case 'calls.said':
      if (deaf === 'said') throw new Error('no reading now');
      if (deaf === 'late') return new Promise(() => {});
      if (standin?.final && params.doubt === true && params.unsure !== true) {
        const read = params.final === true ? standin.final : standin.more, given = read.text === '=' ? { ...read, text: String(params.words ?? '') } : read;
        log('STANDIN ' + JSON.stringify({ final: params.final === true, words: params.words, read: given, look }));
        return given;
      }
      if (params.unsure === true && standin?.named === false) { log('STANDIN ' + JSON.stringify({ named: false, words: params.words, look })); return { kind: 'named', named: false }; }
      if (params.unsure === true) return { kind: 'named', named: await named(String(params.words ?? ''), look) };
      { // as in rpc/handlers/calls.ts
        const after = String(params.after ?? ''), by = Date.now() + TOTAL_MS;
        const read = (model) => spokenCommand(services, params, chats, new Set(), model, closingBy(by, look));
        return after ? afterwards(after, String(params.words ?? ''), look, read) : read(modelBy(by, look));
      }
    case 'session.info': return { chatRefs: true, taskRefs: true }; // the outbox asks before every message to a chat
    case 'messages.send': return { id: 'msg_' + ++next, message: { id: 'msg_' + next } };
    case 'tasks.addLine': return { ok: true, tasks: [{ id: 'task_' + ++next, title: 'x' }] };
    default: return {};
  }
}

net.createServer((socket) => {
  if (Date.now() < away) { socket.destroy(); return; }
  phone = socket;
  socket.write('{"hello":true}\n');
  log('PHONE connected');
  socket.setKeepAlive(true);
  let rest = '';
  socket.setEncoding('utf8');
  socket.on('data', (some) => {
    rest += some;
    for (let end; (end = rest.indexOf('\n')) >= 0; ) {
      const line = rest.slice(0, end); rest = rest.slice(end + 1);
      if (!line.trim()) continue;
      const said = JSON.parse(line);
      if (said.log !== undefined) { log('PHONE ' + said.log); continue; }
      const params = said.params ?? {};
      if (typeof params.slotAt === 'number') log('AT ' + local(params.slotAt)); // before the line it belongs to
      // looks run side by side since 23.12.: the request's number ties its CALL, MODEL and READ lines together
      // the question for the name is no look at the sentence: it has a kind of line of its own
      const name = said.method === 'calls.said' && params.unsure === true, reads = said.method === 'calls.said' && !name;
      const shown = name || reads ? { ...params, look: said.id } : said.method === 'voice.planLogin' ? { language: params.language } : params;
      if (said.method !== 'files.upload') log(`CALL ${name ? 'calls.named' : said.method} ${JSON.stringify(shown)}`);
      answer(said.method, params, said.id).then(
        (result) => { if (reads) log('READ ' + JSON.stringify({ ...result, look: said.id })); socket.write(JSON.stringify({ id: said.id, result }) + '\n'); },
        (error) => { log(`REFUSED ${said.method} ${error.message}`); socket.write(JSON.stringify({ id: said.id, error: error.message }) + '\n'); });
    }
  });
  socket.on('close', () => log('PHONE gone'));
  socket.on('error', () => {});
}).listen(8123, '0.0.0.0');

// the driver's commands to the phone: POST {cmd, …}
http.createServer((request, response) => {
  let body = '';
  request.on('data', (some) => { body += some; });
  request.on('end', () => {
    const cmd = JSON.parse(body);
    if (cmd.cmd === 'row') { reader('/row', JSON.stringify(cmd.row), 'application/json', 10_000).catch(() => {}); response.end('ok'); return; }
    if (cmd.cmd === 'lang') { lang = cmd.lang; log('DRIVER ' + body.trim()); response.end('ok'); return; }
    if (cmd.cmd === 'garble') { garble = cmd.first ? { as: cmd.as, first: cmd.first } : undefined; log('DRIVER ' + body.trim()); response.end('ok'); return; }
    if (cmd.cmd === 'scraps') { scraps = cmd.list ?? []; scrap = 0; log('DRIVER ' + body.trim()); response.end('ok'); return; }
    if (cmd.cmd === 'standin') { standin = cmd.final || cmd.named === false || cmd.tell ? { more: cmd.more, final: cmd.final, named: cmd.named, tell: cmd.tell, has: cmd.has } : undefined; log('DRIVER ' + body.trim()); response.end('ok'); return; }
    if (cmd.cmd === 'deaf') { deaf = cmd.what; log('DRIVER ' + body.trim()); response.end('ok'); return; }
    if (cmd.cmd === 'away') { away = Date.now() + cmd.seconds * 1000; phone?.destroy(); log('DRIVER ' + body.trim()); response.end('ok'); return; }
    phone?.write(body.trim() + '\n'); log('DRIVER ' + body.trim()); response.end('ok'); });
}).listen(8124, '127.0.0.1');
log('server up, ' + lang);

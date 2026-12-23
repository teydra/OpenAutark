// THROWAWAY: the PC's side of the spoken-sentence proof (task 2.1.169). The words are read by the shipped
// apps/desktop/src/runtime/calls/spoken-command.ts with the world of test/live/spoken-reading-eval.ts around it: the same chats, room and
// open tasks under the same ids, and the same evening, 22.12.2026 21:40 in Vienna. All people are made up, a call is a loopback in the
// app's test page, a line sent is a line in out/calls.txt. Hearing and reading are real: probe/reader.ts on the PC that has the login
// answers both behind a tunnel, and lets in only this job, by the token GitHub signs for it. That token is never written anywhere.
//
//   node probe/server.mjs <language of the profile> <out> [run.json]      – run.json: { address, audience }
import net from 'node:net';
import http from 'node:http';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spokenCommand } from '../apps/desktop/src/runtime/calls/spoken-command.ts';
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
function log(line) {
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
  id, title, displayTitle: title, unread: 0, openTasks: 0, updatedAt: 1, lastMessageAt: 1, kind: 'direct',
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
    log(`RIG ${path.split('?')[0]} ${why}${final ? '' : ', once more'}`);
    if (final) throw new Error(why);
  }
}

/** The model behind one request of the phone, which has until `by` (real time: the world's clock stands still, so the ask's own `by` says nothing). */
const modelBy = (by, look) => async (ask) => {
  try {
    const { reading, wrote, refused, waited, ms } = await reader('/read', JSON.stringify(ask), 'application/json', TOTAL_MS, by);
    log('MODEL ' + JSON.stringify(reading
      ? { want: reading.want, place: reading.place?.id, second: reading.second?.id, at: reading.at === undefined ? undefined : local(reading.at), wrote, sure: reading.sure, ms, refused, waited, final: ask.final, look }
      : { want: null, wrote, ms, refused, waited, look }));
    return reading ?? undefined;
  } catch { return undefined; } // the RIG line says why
};

// ---------------------------------------------------------------- what the phone asks its PC
const files = new Map();
let deaf = '', away = 0; // what the PC cannot do now (driver)
let phone, next = 0, draft = { store: 'probe', rev: 0, text: '', attachments: [] };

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
    case 'voice.planLogin': throw new Error('no plan login in the test');
    case 'files.upload': {
      const id = 'file_' + ++next, wav = Buffer.from(params.dataBase64, 'base64');
      files.set(id, wav);
      log('SOUND ' + JSON.stringify({ fileId: id, seconds: +((wav.length - 44) / 32000).toFixed(1) }));
      mkdirSync(out + '/sound', { recursive: true });
      writeFileSync(out + '/sound/' + id + '.wav', wav); // made-up voices: what the phone sent, to listen to when a take is in doubt
      return { file: { id } };
    }
    case 'voice.transcribe': {
      if (deaf === 'transcribe') throw new Error('no hearing now');
      const wav = files.get(params.fileId);
      if (!wav) throw new Error('No such file');
      const heard = await reader('/hear?lang=' + (/^[a-z]{2}/.exec(params.language ?? '')?.[0] ?? lang), wav, 'audio/wav', 25_000);
      log(`HEARD ${JSON.stringify({ fileId: params.fileId, seconds: +((wav.length - 44) / 32000).toFixed(1), hint: heard.hint, text: heard.text, ms: heard.ms, refused: heard.refused, waited: heard.waited })}`);
      return { text: heard.text };
    }
    case 'calls.said':
      if (deaf === 'said') throw new Error('no reading now');
      if (deaf === 'late') return new Promise(() => {});
      return spokenCommand(services, params, chats, new Set(), modelBy(Date.now() + TOTAL_MS, look));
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
      if (said.method !== 'files.upload') log(`CALL ${said.method} ${JSON.stringify(said.method === 'calls.said' ? { ...params, look: said.id } : params)}`);
      answer(said.method, params, said.id).then(
        (result) => { if (said.method === 'calls.said') log('READ ' + JSON.stringify({ ...result, look: said.id })); socket.write(JSON.stringify({ id: said.id, result }) + '\n'); },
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
    if (cmd.cmd === 'lang') { lang = cmd.lang; log('DRIVER ' + body.trim()); response.end('ok'); return; }
    if (cmd.cmd === 'deaf') { deaf = cmd.what; log('DRIVER ' + body.trim()); response.end('ok'); return; }
    if (cmd.cmd === 'away') { away = Date.now() + cmd.seconds * 1000; phone?.destroy(); log('DRIVER ' + body.trim()); response.end('ok'); return; }
    phone?.write(body.trim() + '\n'); log('DRIVER ' + body.trim()); response.end('ok'); });
}).listen(8124, '127.0.0.1');
log('server up, ' + lang);

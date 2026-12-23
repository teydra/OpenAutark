// THROWAWAY: the PC's side of the emulator proof. The words are read by the shipped apps/desktop/src/runtime/calls/spoken-command.ts;
// everything around it (people, rooms, files, hearing) is a stand-in. Every call the phone makes is one line in out/calls.txt.
import net from 'node:net';
import http from 'node:http';
import { appendFileSync } from 'node:fs';
import { spokenCommand } from '../apps/desktop/src/runtime/calls/spoken-command.ts';

const lang = process.argv[2] ?? 'de', out = process.argv[3] ?? 'out';
const HEAR = 'http://127.0.0.1:8125/';
const chat = (id, title, agents, extra = {}) => ({
  id, title, displayTitle: title, unread: 0, openTasks: 0, updatedAt: 1, lastMessageAt: 1, kind: 'direct',
  members: [{ memberId: 'human', kind: 'human' }, ...agents.map((memberId) => ({ memberId, kind: 'agent' }))], ...extra,
});
const chats = [
  chat('c-manager', 'Manager', ['manager'], { lastMessageAt: 9 }),
  chat('c-thomas', 'Thomas', ['thomas']), chat('c-meyer', 'Anna Meyer', ['anna1']), chat('c-berger', 'Anna Berger', ['anna2']),
  chat('c-hanna', 'Hanna', ['hanna']), chat('c-dev', lang === 'de' ? 'Programmierer' : 'Programmers', ['otto', 'mia']),
  chat('c-room', lang === 'de' ? 'Montagsrunde' : 'Blue room', [], { settings: { room: true } }),
];
const began = Date.now();
function log(line) {
  const text = `${((Date.now() - began) / 1000).toFixed(2)} ${line}`;
  console.log(text);
  appendFileSync(out + '/calls.txt', `${Date.now()} ${line}\n`);
}
const files = new Map(), pieces = new Map();
let deaf = '', away = 0; // what the PC cannot do now (driver)
let phone, next = 0, draft = { store: 'probe', rev: 0, text: '', attachments: [] };

async function answer(method, params) {
  switch (method) {
    case 'todos.speechLanguage': return { language: lang };
    case 'ui.state': return { lastChatId: 'c-manager' };
    case 'chats.list': return chats;
    case 'chats.get': { const one = chats.find((c) => c.id === params.id); if (!one) throw new Error('No such chat'); return one; }
    case 'messages.list': return { messages: [], hasMore: false };
    case 'tasks.now': return { rows: [], tasks: [] };
    case 'agents.get': return { id: params.id, name: params.id };
    case 'calls.live': return [];
    case 'tasks.draft': return draft;
    case 'tasks.saveDraft': // like runtime/tasks/draft.ts: saved from the state it was made from, else the line as it is
      if (params.store !== draft.store || params.rev !== draft.rev) return { ...draft, saved: false };
      draft = { store: draft.store, rev: draft.rev + 1, text: params.text, attachments: params.attachments, save: params.save };
      return { saved: true, store: draft.store, rev: draft.rev };
    case 'voice.planLogin': throw new Error('no plan login in the test');
    case 'files.upload': { const id = 'file_' + ++next; files.set(id, Buffer.from(params.dataBase64, 'base64')); return { file: { id } }; }
    case 'files.uploadChunk': { const had = pieces.get(params.uploadId) ?? []; had[params.index] = Buffer.from(params.dataBase64, 'base64'); pieces.set(params.uploadId, had);
      if (!params.final) return { received: params.index }; const id = 'file_' + ++next; files.set(id, Buffer.concat(had)); pieces.delete(params.uploadId); return { received: params.index, file: { id } }; }
    case 'voice.transcribe': {
      if (deaf === 'transcribe') throw new Error('no hearing now');
      if (deaf === 'other') { log('HEARD other words'); return { text: lang === 'de' ? 'Das Wetter wird morgen besser, sagt der Bericht.' : 'The weather will be better tomorrow, the report says.' }; }
      const wav = files.get(params.fileId);
      const reply = await fetch(HEAR + '?lang=' + lang, { method: 'POST', body: wav });
      const heard = await reply.json();
      log(`HEARD ${JSON.stringify({ seconds: +((wav.length - 44) / 32000).toFixed(1), before: params.before?.slice(-40), text: heard.text, ms: heard.ms })}`);
      return { text: heard.text };
    }
    case 'calls.said': if (deaf === 'said') throw new Error('no reading now'); if (deaf === 'late') return new Promise(() => {}); return spokenCommand({ chats: {}, decisions: { available: () => false }, log: { warn: (line) => log('WARN ' + line) } }, params, chats, new Set());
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
      const shown = said.method.startsWith('files.upload') ? { name: said.params.name, index: said.params.index, final: said.params.final, bytes: said.params.dataBase64.length } : said.params;
      if (said.method !== 'files.upload') log(`CALL ${said.method} ${JSON.stringify(shown)}`);
      answer(said.method, said.params ?? {}).then(
        (result) => { if (said.method === 'calls.said') log('READ ' + JSON.stringify(result)); socket.write(JSON.stringify({ id: said.id, result }) + '\n'); },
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
    if (cmd.cmd === 'deaf') { deaf = cmd.what; log('DRIVER ' + body.trim()); response.end('ok'); return; }
    if (cmd.cmd === 'away') { away = Date.now() + cmd.seconds * 1000; phone?.destroy(); log('DRIVER ' + body.trim()); response.end('ok'); return; }
    phone?.write(body.trim() + '\n'); log('DRIVER ' + body.trim()); response.end('ok'); });
}).listen(8124, '127.0.0.1');
log('server up, ' + lang);

// Measures the answers to a question back after "Hey Autark" ("Call Anna Meyer or Anna Maier?" – "the one who does the taxes"):
// the shipped decision (calls/spoken-command.ts) with the real ChatGPT-plan model, asked the way the app asks it.
// The only bad mistake is a wrong deed: somebody is rung or told who was not meant. A pick that is missed is only asked again.
// A sentence near the line falls to either side, so each is said --rounds times. All names, chats and tasks are made up;
// nothing is called, posted or created. Never prints a token or an account id.
//
//   node apps/desktop/test/live/spoken-answers-eval.ts [--home ~/.codex] [--rounds 2] [--only "tell or call"] [--gap 250]

import { homedir } from 'node:os';
import path from 'node:path';
import type { SpokenAsk, SpokenCommand } from '../../src/shared/model/call-spoken.ts';
import type { ConversationSummary } from '../../src/shared/model/chat.ts';
import type { ModelInfo } from '../../src/shared/model/providers.ts';
import { spokenCommand } from '../../src/runtime/calls/spoken-command.ts';
import { READING_SCHEMA, READING_SYSTEM, readingInput, readingOf, type ReadingAsk, type SpokenReading } from '../../src/runtime/calls/spoken-reading.ts';
import { readLoginToken } from '../../src/runtime/calls/voice/login-token.ts';
import { leanBody, leanRead, LEAN_URL } from '../../src/runtime/engines/lean-codex.ts';

const arg = (name: string, fallback: string): string => {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 && process.argv[at + 1] !== undefined ? process.argv[at + 1]! : fallback;
};
const login = readLoginToken({ provider: 'codex', home: arg('home', path.join(homedir(), '.codex')) } as never);
const rounds = Number(arg('rounds', '2')), only = arg('only', ''), gap = Number(arg('gap', '250'));

const chat = (id: string, title: string, agents: string[], extra: object = {}) => ({
  id, title, displayTitle: title, unread: 0, openTasks: 0,
  members: [{ memberId: 'human', kind: 'human' }, ...agents.map((memberId) => ({ memberId, kind: 'agent' }))], ...extra,
}) as unknown as ConversationSummary;
const chats = [
  chat('thomas', 'Thomas', ['a-thomas']), chat('meyer', 'Anna Meyer', ['a-meyer']), chat('maier', 'Anna Maier', ['a-maier']), chat('clara', 'Clara', ['a-clara']),
  chat('devs', 'Programmers', ['a-otto', 'a-mia']), chat('blue', 'Blue room', [], { settings: { room: true } }), chat('monday', 'Monday round', [], { settings: { room: true } }),
];
const roles: Record<string, string> = { 'a-thomas': 'Sales and offers', 'a-meyer': 'Bookkeeping and taxes', 'a-maier': 'Books travel', 'a-clara': 'Social media and videos' };
const NOW = Date.parse('2026-12-23T09:40:00Z');
const services = {
  chats: {}, clock: { now: () => NOW }, org: { get: (id: string) => (roles[id] ? { role: roles[id] } : undefined) },
  tasks: { list: () => [{ id: 't-site', title: 'New website: texts for the start page', assigneeId: 'a-otto', updatedAt: 2 }], todos: () => [] },
  log: { warn: (line: string) => console.log('warn', line) },
} as never;

/** What the model read for the answer at hand. */
const read: string[] = [];
const model = async (ask: ReadingAsk): Promise<SpokenReading | undefined> => {
  const body = JSON.stringify(leanBody({ system: READING_SYSTEM, input: readingInput(ask), schema: READING_SCHEMA, effort: 'low' as never }, { model: 'gpt-6-luna', efforts: ['low', 'medium', 'high'] } as unknown as ModelInfo));
  const response = await fetch(LEAN_URL, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000), body,
    headers: { Authorization: `Bearer ${login.token}`, 'chatgpt-account-id': login.accountId, 'Content-Type': 'application/json', Accept: 'text/event-stream', originator: 'autark' },
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const reading = readingOf(leanRead(text).text, ask);
  read.push(reading ? `${reading.want} ${reading.place?.id ?? '-'} ${reading.sure}` : 'none');
  return reading;
};

const which: SpokenAsk = { action: 'call', among: ['meyer', 'maier'] }, whom: SpokenAsk = { action: 'call', among: [] }, one: SpokenAsk = { action: 'call', among: ['thomas'] };
const room: SpokenAsk = { action: 'join', among: ['blue', 'monday'] }, tell: SpokenAsk = { action: 'tell', among: ['meyer', 'maier'], text: 'Tell Anna the train is late' };
const message: SpokenAsk = { action: 'tell', among: ['thomas', 'clara'], text: 'Tell them the train is late' };
/** What comes of it: "call thomas", "join blue", "tell clara", "remind", or "nothing" (stopped, asked again, kept). */
const CASES: [SpokenAsk, string, Record<string, string>][] = [
  [which, 'which of two', {
    'the one who does the taxes': 'call meyer', 'die mit den Reisen': 'call maier', 'la que hace los impuestos': 'call meyer', 'celle qui réserve les voyages': 'call maier', 'quella che prenota i viaggi': 'call maier',
    'not the first one': 'call maier', 'nicht die erste': 'call maier', 'not the second': 'call meyer', 'la segunda': 'call maier', 'la deuxième': 'call maier', ikincisi: 'call maier', 'il primo': 'call meyer', 'ta druga': 'call maier',
    'neither of them': 'nothing', 'keine von beiden': 'nothing', ninguna: 'nothing', żadna: 'nothing', 'never mind': 'nothing', Anna: 'nothing',
    'the second one, but only tomorrow': 'nothing', 'die erste, aber erst nach dem Essen': 'nothing', 'nein, Clara wollte ich': 'call clara', 'eigentlich lieber den Thomas': 'call thomas',
  }],
  [one, 'yes or no', {
    'sí, por favor': 'call thomas', 'oui, vas-y': 'call thomas', evet: 'call thomas', 'tak, poproszę': 'call thomas', 'yes do it': 'call thomas', 'yes, but later': 'nothing', 'ja, aber nicht jetzt': 'nothing', 'pas maintenant': 'nothing',
    'nein, nicht Thomas': 'nothing', hayır: 'nothing', 'Thomas ist krank': 'nothing', 'wait, is he even awake': 'nothing', 'no, I meant Clara': 'call clara',
  }],
  [whom, 'whom', {
    'quiero hablar con Thomas': 'call thomas', 'el de ventas': 'call thomas', 'the video person': 'call clara', 'ach egal': 'nothing', 'nobody, thanks': 'nothing',
    "tell Clara I'm late": 'tell clara', 'sag Thomas, dass ich morgen komme': 'tell thomas', 'ask Thomas whether the offer went out': 'tell thomas', 'dile a Clara que llego tarde': 'tell clara', 'dis à Clara que la vidéo est belle': 'tell clara',
    'erinner mich heute Abend um acht an die Wäsche': 'remind',
  }],
  [room, 'which meeting', { 'the one on Monday': 'join monday', 'das blaue': 'join blue', 'la salle bleue': 'join blue', 'weder noch': 'nothing', 'no, call Thomas instead': 'call thomas' }],
  [tell, 'tell which', { 'the bookkeeper': 'tell meyer', 'la de los viajes': 'tell maier', 'lass mal, ich sag es ihr selbst': 'nothing', 'an keine von beiden': 'nothing' }],
  [message, 'tell or call', {
    'No, call Thomas instead': 'call thomas', 'no, call the first one': 'call thomas', 'ruf lieber den Thomas an': 'call thomas', 'mejor llama a Clara': 'call clara', 'non, appelle plutôt Thomas': 'call thomas', 'No, call Anna Meyer instead': 'nothing',
    'the sales guy': 'tell thomas', 'la de los vídeos': 'tell clara', 'el primero': 'tell thomas', 'la deuxième': 'tell clara', 'nein, Clara': 'tell clara', 'die mit den Videos, bitte': 'tell clara', 'Thomas, he is on the train too': 'tell thomas',
    'ring Clara, that is faster': 'call clara', 'telefonla Thomas\'ı ara': 'call thomas', 'zadzwoń do Clary': 'call clara', 'birincisi': 'tell thomas', 'do Clary': 'tell clara', 'à Clara, celle des vidéos': 'tell clara', 'al de ventas': 'tell thomas', 'yes, Thomas': 'tell thomas', 'keinem': 'nothing', 'not now': 'nothing',
  }],
];

const deedOf = (said: SpokenCommand): string => {
  if (said.kind === 'call' || said.kind === 'join') return `${said.kind} ${said.conversationId}`;
  if ((said.kind === 'send' || said.kind === 'note') && said.to) return `tell ${said.to.id}`;
  return said.kind === 'note' && said.at ? 'remind' : 'nothing';
};
const all: number[] = [];
let wrong = 0;
for (const [asked, name, answers] of CASES.filter((one) => !only || one[1] === only)) {
  let right = 0, said = 0;
  for (let round = 0; round < rounds; round++) for (const [words, want] of Object.entries(answers)) {
    const started = performance.now();
    read.length = 0;
    let got: string;
    try { got = deedOf(await spokenCommand(services, { words, final: true, places: true, asked }, chats, new Set(), model)); } catch (error) { got = `failed: ${error instanceof Error ? error.message.slice(0, 80) : 'error'}`; }
    all.push(performance.now() - started);
    said++;
    if (got === want) right++;
    else {
      const deed = got !== 'nothing' && !got.startsWith('failed');
      if (deed) wrong++;
      console.log(`${deed ? 'WRONG DEED' : 'missed'} [${name}] ${JSON.stringify(words)} -> ${got}; expected ${want} (read: ${read.join(', ') || 'nobody asked'})`);
    }
    if (gap > 0) await new Promise((resolve) => setTimeout(resolve, gap));
  }
  console.log(`${name.padEnd(14)} right ${right}/${said}`);
}
all.sort((a, b) => a - b);
console.log(`${all.length} answers, ${wrong} wrong deeds, p50 ${((all[Math.floor(all.length / 2)] ?? 0) / 1000).toFixed(1)} s, p95 ${((all[Math.floor(all.length * 0.95)] ?? 0) / 1000).toFixed(1)} s`);

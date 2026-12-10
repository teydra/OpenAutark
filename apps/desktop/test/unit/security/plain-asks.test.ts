// 3.4.26 (Sara's runs on 0.3.38–0.3.43 as an older first-time user, German UI): a permission ask said "Run: cd … for b in
// google-chrome…" with English buttons and English toasts while the agent spoke German. Now every ask leads with ONE plain
// sentence in the person's language – the agent's own first-person purpose when it gave one in that language, else the app's
// own by the step's switch – the buttons follow the language, and the exact command or path sits behind "Details".
// One source: shared/text/permission-words.ts. Person-only answering is unchanged (security/rpc-guard.ts, approvals.test.ts).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { agent, harness } from '../chat/harness.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { Security, type GateRequest } from '../../../src/runtime/security/service.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { agentPurpose, answerWords, permissionLang, plainSentence, secureNoticeWords } from '../../../src/shared/text/permission-words.ts';
import { nativeStep } from '../../../src/runtime/engines/claude/permissions.ts';
import { acpStep } from '../../../src/runtime/engines/acp/permissions.ts';
import { answerOptions } from '../../../src/ui/settings/security-model.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { ctxFor, setup as toolSetup, tool } from '../tools/helpers.ts';

const COMMAND = 'cd /tmp && for b in google-chrome chromium; do find ~ -iname "*lebenslauf*"; done';

test('a shell command: the plain sentence, never the command; the agent\'s own first-person purpose in the person\'s language wins', () => {
  assert.equal(plainSentence({ capability: 'commands', detail: COMMAND }, 'de'), 'Ich möchte einen Befehl auf diesem PC ausführen.');
  assert.equal(plainSentence({ capability: 'commands', detail: COMMAND }, 'en'), 'I want to run a command on this PC.');
  assert.equal(plainSentence({ capability: 'commands', why: 'Ich möchte Chrome nach deinem Lebenslauf durchsuchen', detail: COMMAND }, 'de'), 'Ich möchte Chrome nach deinem Lebenslauf durchsuchen.');
  assert.equal(plainSentence({ capability: 'commands', why: 'I want to look for your CV in Chrome.', detail: COMMAND }, 'en'), 'I want to look for your CV in Chrome.');
  // a purpose in another language or not in the first person (Claude Code's own "List files") is not the sentence asked for
  assert.equal(plainSentence({ capability: 'commands', why: 'Check which browser is installed' }, 'de'), 'Ich möchte einen Befehl auf diesem PC ausführen.');
  assert.equal(plainSentence({ capability: 'commands', why: 'I want to check the browser.' }, 'de'), 'Ich möchte einen Befehl auf diesem PC ausführen.');
  for (const lang of ['de', 'en'] as const) assert.ok(!plainSentence({ capability: 'commands', detail: COMMAND }, lang).includes('google-chrome'));
});

test('a file write and a delete name the file by its last name, not its folder', () => {
  assert.equal(plainSentence({ capability: 'write', name: 'Brief an Huber.pdf' }, 'de'), 'Ich möchte die Datei „Brief an Huber.pdf“ ändern.');
  assert.equal(plainSentence({ capability: 'write', name: 'Brief an Huber.pdf' }, 'en'), 'I want to change the file “Brief an Huber.pdf”.');
  assert.equal(plainSentence({ capability: 'write', name: 'Rechnungen', folder: true }, 'de'), 'Ich möchte Dateien im Ordner „Rechnungen“ ändern.');
  assert.equal(plainSentence({ capability: 'write', verb: 'delete', name: 'alt.txt', more: 2 }, 'de'), 'Ich möchte „alt.txt“ und 2 weitere löschen.');
  assert.equal(plainSentence({ capability: 'write' }, 'de'), 'Ich möchte Dateien auf diesem PC ändern.');
});

test('a file search and a web search say what they look for', () => {
  assert.equal(plainSentence({ capability: 'read', verb: 'search', text: 'Mietvertrag' }, 'de'), 'Ich möchte deine Dateien nach „Mietvertrag“ durchsuchen.');
  assert.equal(plainSentence({ capability: 'web', web: 'search', text: 'Heizung kaputt Mietrecht' }, 'de'), 'Ich möchte im Internet nach „Heizung kaputt Mietrecht“ suchen.');
  assert.equal(plainSentence({ capability: 'read', name: 'Mietvertrag.pdf' }, 'en'), 'I want to read the file “Mietvertrag.pdf”.');
});

test('every switch has a sentence in both languages, never "undefined"', () => {
  for (const capability of ['read', 'write', 'commands', 'web', 'computer', 'phone', 'message', 'publish', 'accounts', 'setup', 'team', 'money', 'otherPcs', 'feedback'] as const) {
    for (const lang of ['de', 'en'] as const) {
      const text = plainSentence({ capability }, lang);
      assert.ok(text.startsWith(lang === 'de' ? 'Ich möchte ' : 'I want to ') && text.endsWith('.') && !text.includes('undefined'), text);
    }
  }
});

test('the agent\'s purpose: one line, no Markdown, not endless', () => {
  const long = agentPurpose(`Ich möchte\n  **${'sehr '.repeat(80)}** suchen`, 'de')!;
  assert.ok(long.startsWith('Ich möchte sehr sehr') && !long.includes('\n') && !long.includes('*') && long.length <= 201, long);
  assert.equal(agentPurpose('   ', 'de'), undefined);
});

test('the language is the profile language: German for de and de-AT, English for every other', () => {
  assert.equal(permissionLang('de'), 'de');
  assert.equal(permissionLang('de-AT'), 'de');
  assert.equal(permissionLang('en-GB'), 'en');
  assert.equal(permissionLang(undefined), 'en');
});

test('the buttons in both languages, the same on the to-do and in Settings › Security; answers unchanged', () => {
  const request = { capability: 'read' as const, place: { kind: 'folder' as const, value: '/home/anna/Dokumente/' } };
  assert.deepEqual(answerOptions(request, 'de').map((b) => b.label), ['Einmal erlauben', 'Immer: Dateien lesen', 'Immer: Dokumente', 'Nein']);
  assert.deepEqual(answerOptions(request, 'en').map((b) => b.label), ['Allow once', 'Always: Reading files', 'Always: Dokumente', 'No']);
  assert.deepEqual(answerOptions(request, 'de').map((b) => b.answer), ['once', 'setting', 'place', 'decline']);
  assert.equal(answerWords({ capability: 'commands' }, 'setting', 'de'), 'Immer: Befehle ausführen');
});

test('the engines pass the exact command for Details and their own purpose line; Grep and WebSearch say what they look for', () => {
  const bash = nativeStep('Bash', { command: COMMAND, description: 'Ich möchte nach deinem Lebenslauf suchen' });
  assert.deepEqual(bash.ask, { detail: COMMAND, why: 'Ich möchte nach deinem Lebenslauf suchen' });
  assert.ok(bash.summary.startsWith('Run: cd /tmp'), 'the summary (agent-facing) stays as it was');
  assert.deepEqual(nativeStep('Grep', { pattern: 'Miete', path: '/home/anna' }).ask, { verb: 'search', text: 'Miete' });
  assert.deepEqual(nativeStep('WebSearch', { query: 'Wetter Linz' }).ask, { text: 'Wetter Linz' });
  assert.deepEqual(acpStep({ kind: 'execute', title: 'ls', rawInput: { command: 'ls -la' } })?.ask?.detail, 'ls -la');
});

test('the Secure-mode status line follows the language', () => {
  assert.ok(secureNoticeWords('de').text.startsWith('Secure mode: Die App fragt dich'));
  assert.equal(secureNoticeWords('en').text, 'Secure mode: the app asks you before the team goes beyond what you opened.');
});

// ---------------------------------------------------------------- end to end through the gate: to-do, buttons, Details, toast

const root = path.resolve('plain-asks-root');

function setup(language: string | undefined) {
  const h = harness();
  const settings = new SettingsStore({ db: h.db, bus: h.bus, clock: h.clock, env: { locale: 'en-US', timezone: 'UTC' } });
  settings.update({ profile: { name: 'Anna', ...(language ? { language } : {}) }, security: { ...securityDefaults('secure'), commands: 'ask' } } as never);
  const services = h.services as RuntimeServices;
  services.settings = settings;
  services.paths = { data: path.join(root, 'data'), workspace: path.join(root, 'Workforce'), resources: path.join(root, 'res'), temp: path.join(root, 'data', 'tmp') } as RuntimeServices['paths'];
  h.org.add(agent('ag_paula', 'Paula'));
  const sec = new Security({ services: () => services, waitMs: 10 });
  services.security = sec;
  return { ...h, sec };
}

const ask = (extra: Partial<GateRequest>): GateRequest => ({ agentId: 'ag_paula', capability: 'commands', summary: `Run: ${COMMAND}`, fingerprint: `fp_${Math.random()}`, ...extra });
type Choice = { question: string; options: Array<{ value: string; label: string }> };

test('German UI, a shell command: the to-do and its toast are one German sentence, German buttons, the command behind Details', async () => {
  const h = setup('de');
  await h.sec.gate(ask({ ask: { detail: COMMAND, why: 'Ich möchte Chrome nach deinem Lebenslauf durchsuchen.' } }));
  const [todo] = h.tasks.todos(10);
  assert.equal(todo.title, 'Paula: Ich möchte Chrome nach deinem Lebenslauf durchsuchen.');
  const widget = todo.widget as unknown as Choice;
  assert.equal(widget.question, todo.title);
  assert.deepEqual(widget.options.map((o) => [o.value, o.label]), [['once', 'Einmal erlauben'], ['setting', 'Immer: Befehle ausführen'], ['decline', 'Nein']]);
  assert.equal(todo.ledger?.askDetail, COMMAND, 'the whole command, for the Details link');
  assert.match(todo.notes, /^Secure mode ist auf .* an, darum fragt Autark dich zuerst\./);
  const push = h.notified.find((n) => n.kind === 'todo');
  assert.equal(push?.title, 'Paula: Ich möchte Chrome nach deinem Lebenslauf durchsuchen.', 'the toast leads with the same sentence');
  assert.ok(!/asks:|Allow|google-chrome/.test(`${push?.title} ${push?.body}`), `no English and no command in the toast: ${push?.title} / ${push?.body}`);
  const [request] = h.sec.requests();
  assert.equal(request.sentence, 'Ich möchte Chrome nach deinem Lebenslauf durchsuchen.');
  assert.equal(request.detail, COMMAND);
});

test('English UI, a file write: the sentence names the file, English buttons, the path behind Details', async () => {
  const h = setup('en');
  const file = path.join(root, 'elsewhere', 'Brief.pdf');
  await h.sec.gate(ask({ capability: 'write', summary: `Write ${file}`, path: file }));
  const [todo] = h.tasks.todos(10);
  assert.equal(todo.title, 'Paula: I want to change the file “Brief.pdf”.');
  const widget = todo.widget as unknown as Choice;
  assert.deepEqual(widget.options.map((o) => o.label).slice(0, 2), ['Allow once', 'Always: Changing and deleting files']);
  assert.equal(widget.options.at(-1)?.label, 'No');
  assert.equal(todo.ledger?.askDetail, `Write ${file}`);
});

test('German UI, a step that brings no words of its own (an older caller) still gets a German sentence', async () => {
  const h = setup('de');
  await h.sec.gate(ask({ capability: 'message', summary: 'Send a mail to Anna' }));
  assert.equal(h.tasks.todos(10)[0].title, 'Paula: Ich möchte jemandem eine Nachricht schicken.');
});

// ---------------------------------------------------------------- shell.exec's `why` and a linked PC from before it

test('a linked PC from before `why` refuses the property: the same step goes again without it, once', async () => {
  const h = toolSetup();
  const sent: Array<Record<string, unknown>> = [];
  h.services.devices = {
    self: () => ({ id: 'dev_self' }), list: () => [{ id: 'dev_tower', n: 3, name: 'Tower', kind: 'pc', status: 'online' }],
    call: async (_id: string, _method: string, params: { args: Record<string, unknown> }) => {
      sent.push(params.args);
      if ('why' in params.args) throw new WorkforceError('bad_request', 'Invalid arguments for far.run:\nwhy: unknown property – the tool takes command');
      return { content: [{ type: 'text', text: 'ran' }] };
    },
  } as never;
  const registry = new Registry({ services: () => h.services });
  registry.register(tool('far.run', 'device', { remote: true, needs: {}, inputSchema: { type: 'object', properties: { command: { type: 'string' }, why: { type: 'string' } }, additionalProperties: false } }));
  const out = await registry.call('far.run', { command: 'ls', why: 'Ich möchte nachsehen.', device: 3 }, ctxFor(h), 'call_1');
  assert.equal(out.content[0]?.type === 'text' && out.content[0].text, 'ran');
  assert.deepEqual(sent.map((args) => Object.keys(args).sort()), [['command', 'why'], ['command']]);
});

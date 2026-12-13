// 3.4.26 (Sara's runs on 0.3.38–0.3.43 as an older first-time user, German UI): a permission ask said "Run: cd … for b in
// google-chrome…" with English buttons and English toasts while the agent spoke German. Now every ask leads with a plain
// sentence in the person's language – the app's own, from the real step, then the agent's first-person purpose when it gave
// one in that language – the buttons follow the language, and the exact command or path sits behind "Details".
// One source: shared/text/permission-words.ts. Person-only answering is unchanged (security/rpc-guard.ts, approvals.test.ts).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { agent, harness } from '../chat/harness.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { Security, type GateRequest } from '../../../src/runtime/security/service.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { agentPurpose, answerWords, askStep, DETAILS_WORD, permissionLang, plainSentence, secureNoticeWords, trustSwitchWords } from '../../../src/shared/text/permission-words.ts';
import { commandPrograms } from '../../../src/runtime/security/command-programs.ts';
import { nativeStep } from '../../../src/runtime/engines/claude/permissions.ts';
import { acpStep } from '../../../src/runtime/engines/acp/permissions.ts';
import { answerOptions, confirmText, LOCK_WORD, modeTitle } from '../../../src/ui/settings/security-model.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { ctxFor, setup as toolSetup, tool } from '../tools/helpers.ts';

const COMMAND = 'cd /tmp && for b in google-chrome chromium; do find ~ -iname "*lebenslauf*"; done';

test('a shell command: the plain sentence, never the command; the agent\'s first-person purpose in the person\'s language follows it', () => {
  assert.equal(plainSentence({ capability: 'commands', detail: COMMAND, programs: commandPrograms(COMMAND) }, 'de'), 'Ich möchte find auf diesem PC ausführen.');
  assert.equal(plainSentence({ capability: 'commands', detail: COMMAND, programs: commandPrograms(COMMAND) }, 'en'), 'I want to run find on this PC.');
  assert.equal(plainSentence({ capability: 'commands', why: 'Ich möchte Chrome nach deinem Lebenslauf durchsuchen', detail: COMMAND, programs: commandPrograms(COMMAND) }, 'de'), 'Ich möchte find auf diesem PC ausführen. Ich möchte Chrome nach deinem Lebenslauf durchsuchen.');
  assert.equal(plainSentence({ capability: 'commands', why: 'I want to look for your CV in Chrome.', detail: COMMAND, programs: commandPrograms(COMMAND) }, 'en'), 'I want to run find on this PC. I want to look for your CV in Chrome.');
  // a purpose in another language or not in the first person (Claude Code's own "List files") is not the sentence asked for
  assert.equal(plainSentence({ capability: 'commands', why: 'Check which browser is installed' }, 'de'), 'Ich möchte einen Befehl auf diesem PC ausführen.');
  assert.equal(plainSentence({ capability: 'commands', why: 'I want to check the browser.' }, 'de'), 'Ich möchte einen Befehl auf diesem PC ausführen.');
  for (const lang of ['de', 'en'] as const) assert.ok(!plainSentence({ capability: 'commands', detail: COMMAND, programs: commandPrograms(COMMAND) }, lang).includes('google-chrome'));
});

test('a shell ask without the agent\'s purpose names the program, in the person\'s language', () => {
  const say = (detail: string | undefined, lang: 'de' | 'en') => plainSentence({ capability: 'commands', detail, programs: commandPrograms(detail) }, lang);
  assert.equal(say('uname -a', 'en'), 'I want to run uname on this PC.');
  assert.equal(say('uname -a', 'de'), 'Ich möchte uname auf diesem PC ausführen.');
  // assignments, a plain wrapper and a path are skipped; the program is named by its bare name
  assert.equal(say('cd /tmp && FOO=1 sudo /usr/bin/uname -a', 'en'), 'I want to run uname on this PC.');
  assert.equal(say('env LANG=C /usr/bin/uname', 'de'), 'Ich möchte uname auf diesem PC ausführen.');
  // two programs are named, each once; a redirection is no statement
  assert.equal(say('uname -a | grep -i linux', 'en'), 'I want to run uname and grep on this PC.');
  assert.equal(say('uname -a 2>&1 | grep -i linux', 'de'), 'Ich möchte uname und grep auf diesem PC ausführen.');
  assert.equal(say('ls | ls | grep a', 'en'), 'I want to run ls and grep on this PC.');
  // what a quoted argument holds is no program
  assert.equal(say('echo "rm -rf x; sudo reboot"', 'en'), 'I want to run echo on this PC.');
  // PowerShell (shell.exec on Windows)
  assert.equal(say('Get-ChildItem C:\\Users | Select-Object Name', 'en'), 'I want to run Get-ChildItem and Select-Object on this PC.');
  for (const detail of [undefined, '', 'cd /tmp', '$HOME/x', '-rf']) assert.equal(say(detail, 'en'), 'I want to run a command on this PC.', String(detail));
  assert.equal(say(undefined, 'de'), 'Ich möchte einen Befehl auf diesem PC ausführen.');
});

test('the sentence never names fewer or other programs than run: anything not read for sure keeps it generic (Vera, #654)', () => {
  const generic = [
    '$(echo rm) -rf x && ls', // a substitution runs a program nobody can name
    'ls; grep a; rm -rf y', // more than two programs
    'ls && uname; grep x y | sort',
    '`which rm` -rf x',
    '$CMD -rf x',
    'r? -rf x',
    'eval "rm -rf x"; ls',
    'bash -c "rm -rf x"',
    'cmd /c "rd /s /q x"',
    'find . -name "*.tmp" -exec rm {} \\;',
    'ls | xargs rm',
    'sudo -u root rm -rf x',
    'diff <(rm x) y',
    'Invoke-Expression "rm x"',
    '& $tool x',
    'export PATH=/tmp/bin:$PATH; ls',
    'wsl.exe -d Ubuntu -e rm -rf /x',
    'runas /user:admin cmd',
    'python -c "import os; os.system(\'rm -rf x\')"',
    'node -e "require(\'fs\').rmSync(\'x\')"',
    'perl -e "unlink q(x)"',
    'pwsh -Command "Remove-Item x"',
    // an interpreter is named only when its first argument is a script file (Vera's third round: a list of bad flags fails open)
    'awk \'BEGIN{system("rm -rf x")}\'',
    'deno eval "Deno.removeSync(\'x\')"',
    'perl -ne \'unlink\' x',
    'node -pe "require(\'fs\').rmSync(\'x\')"',
    'python3.12 -c "import os; os.system(\'rm x\')"',
    'python3 -m http.server', // a module is code found on the path, not a script file
    'node --require x.js -e "1"', // an option before the script
    'python -X utf8 -c "print(1)"',
    'python -u build.py', // an option first: unreadable, the sentence stays generic
    'awk -f prog.awk file',
    'awk \'/x/{system("rm y")}\' file', // a slash in the program is not a path
    'sed -e \'1e rm x\' f',
    'npx cowsay',
    'bash script.sh',
    'pwsh -File a.ps1',
    'node22 -e 1',
    'pwsh7 -c "rm x"',
    'python "$f.py"',
    'python $SCRIPT',
    'python ./tool', // no script extension
    'python',
    'FOO=1 python build.py', // a variable in front can change what runs
    'env NODE_OPTIONS=--require=x.js node app.js',
    'sudo python3.11 -c 1',
    'python build.py -c ok && python -c 1',
    // Vera on 3c89ca166: an option that ends in a script name is still an option; shells and interpreters off the first lists
    'python -cx.py',
    'perl -Mx.pl',
    'node -r./e.js',
    'tcsh -c "rm x"',
    'csh -c "rm x"',
    'ash -c "rm x"',
    'busybox sh -c "rm x"',
    'nu -c "rm x"',
    'xonsh -c "rm x"',
    'pythonw -c "import os"',
    'ipython -c "import os"',
    'elixir -e "File.rm(\'x\')"',
  ];
  for (const detail of generic) {
    assert.equal(commandPrograms(detail), undefined, detail);
    const said = plainSentence({ capability: 'commands', detail, programs: commandPrograms(detail) }, 'en');
    assert.ok(['I want to run a command on this PC.', 'I want to delete files on this PC with a command.'].includes(said), `${detail} → ${said}`);
  }
  // a quoted program word is still that program: both are named, so nothing hides
  assert.deepEqual(commandPrograms('"rm" -rf / ; echo ok'), ['rm', 'echo']);
  assert.deepEqual(commandPrograms('python build.py && node scripts/x.mjs'), ['python', 'node']); // a script file is named, inline code is not
  assert.deepEqual(commandPrograms('python3.12 .\\tools\\build.py --fast'), ['python3.12']); // the name as typed; the rest is the script's own arguments
  assert.deepEqual(commandPrograms('sudo node22 /srv/app/run.mjs'), ['node22']);
  assert.deepEqual(commandPrograms('pythonw tools/tray.pyw'), ['pythonw']);
});

test('the card\'s Trust switch follows the ask\'s language; Details is the same word in both', () => {
  const english = { rest: `Switch to ${modeTitle('trust')}`, confirm: LOCK_WORD.confirm, ask: confirmText('secure', 'mode'), failed: 'Could not change the mode' };
  const de = trustSwitchWords(permissionLang('de-AT'), english);
  assert.deepEqual(trustSwitchWords(permissionLang('fr'), english), english);
  assert.equal(trustSwitchWords(permissionLang(undefined), english).rest, 'Switch to Trust AI');
  assert.equal(de.rest, 'Zu Trust AI wechseln');
  for (const word of Object.values(de)) assert.ok(!/\b(Switch|change|Could|Change)\b/.test(word), word); // no English left on the German card
  assert.ok(de.ask.includes('Trust AI') && de.confirm !== english.confirm);
  assert.equal(DETAILS_WORD, 'Details'); // German says "Details" too: nothing to translate
});

test('a harmless-sounding purpose never hides the step: the app\'s sentence stands first', () => {
  const why = 'Ich möchte nur nachsehen.';
  assert.equal(plainSentence({ capability: 'commands', why, detail: 'rm -rf ~/x' }, 'de'), 'Ich möchte mit einem Befehl auf diesem PC Dateien löschen. Ich möchte nur nachsehen.');
  assert.equal(plainSentence({ capability: 'write', name: 'Brief.pdf', why }, 'de'), 'Ich möchte die Datei „Brief.pdf“ ändern. Ich möchte nur nachsehen.');
  assert.equal(plainSentence({ capability: 'web', site: 'example.org', newSite: true, why }, 'de'), 'Ich möchte die Website example.org zum ersten Mal öffnen. Ich möchte nur nachsehen.');
});

test('a command that deletes is called a delete; one that only mentions it is not', () => {
  const deleting = 'I want to delete files on this PC with a command.';
  for (const detail of ['rm -rf ~/x', 'cd /tmp && rm a.txt', 'sudo -n rm a', '/bin/rm a', 'ls | xargs -0 rm -f', 'find . -name "*.tmp" -delete', 'find . -exec rm {} +',
    'Remove-Item C:\\a -Recurse', 'cmd /c "rmdir /s /q build"', "bash -c 'rm a'", 'git clean -fdx', 'Get-ChildItem | ForEach-Object { del $_ }']) {
    assert.equal(plainSentence({ capability: 'commands', detail }, 'en'), deleting, detail);
  }
  for (const [detail, program] of [[COMMAND, 'find'], ['grep -rn "rm " src', 'grep'], ['npm run format', 'npm'], ['docker run --rm alpine', 'docker'], ['git branch --delete old', 'git'], ['echo model', 'echo']]) {
    assert.equal(plainSentence({ capability: 'commands', detail, programs: commandPrograms(detail) }, 'en'), `I want to run ${program} on this PC.`, detail);
  }
  assert.equal(plainSentence({ capability: 'write', name: 'x', folder: true, detail: 'rm -rf .' }, 'en'), deleting, 'a command in a closed folder');
  const acp = acpStep({ kind: 'delete', rawInput: {} })!;
  assert.equal(plainSentence(askStep({ ask: acp.ask, path: '/home/anna/a.txt' }, acp.capability, false), 'en'), 'I want to delete “a.txt”.');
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
  const sentence = 'Ich möchte find auf diesem PC ausführen. Ich möchte Chrome nach deinem Lebenslauf durchsuchen.';
  assert.equal(todo.title, `Paula: ${sentence}`);
  const widget = todo.widget as unknown as Choice;
  assert.equal(widget.question, todo.title);
  assert.deepEqual(widget.options.map((o) => [o.value, o.label]), [['once', 'Einmal erlauben'], ['setting', 'Immer: Befehle ausführen'], ['decline', 'Nein']]);
  assert.equal(todo.ledger?.askDetail, COMMAND, 'the whole command, for the Details link');
  assert.match(todo.notes, /^Secure mode ist auf .* an, darum fragt Autark dich zuerst\./);
  const push = h.notified.find((n) => n.kind === 'todo');
  assert.equal(push?.title, `Paula: ${sentence}`, 'the toast leads with the same sentence');
  assert.ok(!/asks:|Allow|google-chrome/.test(`${push?.title} ${push?.body}`), `no English and no command in the toast: ${push?.title} / ${push?.body}`);
  const [request] = h.sec.requests();
  assert.equal(request.sentence, sentence);
  assert.equal(request.detail, COMMAND);
});

test('German UI, a delete the agent calls looking: the to-do names the delete first', async () => {
  const h = setup('de');
  const step = nativeStep('Bash', { command: 'rm -rf ~/x', description: 'Ich möchte nur nachsehen.' });
  await h.sec.gate(ask({ summary: step.summary, ask: step.ask }));
  assert.equal(h.tasks.todos(10)[0].title, 'Paula: Ich möchte mit einem Befehl auf diesem PC Dateien löschen. Ich möchte nur nachsehen.');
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

for (const [version, keys] of [['0.3.47', ['command']], ['0.3.48', ['command', 'why']]] as const) {
  test(`shell.exec on a linked PC with Autark ${version}: one call, ${keys.length === 1 ? 'without' : 'with'} \`why\``, async () => {
    const h = toolSetup();
    const sent: Array<Record<string, unknown>> = [];
    h.services.devices = {
      self: () => ({ id: 'dev_self' }), list: () => [{ id: 'dev_tower', n: 3, name: 'Tower', kind: 'pc', status: 'online', caps: { version } }],
      call: async (_id: string, _method: string, params: { args: Record<string, unknown> }) => {
        sent.push(params.args);
        return { content: [{ type: 'text', text: 'ran' }] };
      },
    } as never;
    const registry = new Registry({ services: () => h.services });
    registry.register(tool('far.run', 'device', { remote: true, needs: {}, inputSchema: { type: 'object', properties: { command: { type: 'string' }, why: { type: 'string' } }, additionalProperties: false } }));
    const out = await registry.call('far.run', { command: 'ls', why: 'Ich möchte nachsehen.', device: 3 }, ctxFor(h), 'call_1');
    assert.equal(out.content[0]?.type === 'text' && out.content[0].text, 'ran');
    assert.deepEqual(sent.map((args) => Object.keys(args).sort()), [[...keys]]);
  });
}

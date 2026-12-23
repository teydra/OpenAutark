// 3.4.26 (Sara's runs on 0.3.38–0.3.43 as an older first-time user): a permission ask said "Run: cd … for b in
// google-chrome…". Now every ask leads with a plain sentence – the app's own, from the real step, then the agent's
// first-person purpose when it gave one – and the exact command or path sits behind "Details".
// CEO 14.12.2026: the app is English only – the asks are English whatever language the person speaks.
// One source: shared/text/permission-words.ts. Person-only answering is unchanged (security/rpc-guard.ts, approvals.test.ts).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { agent, harness } from '../chat/harness.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { Security, type GateRequest } from '../../../src/runtime/security/service.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { agentPurpose, answerWords, askStep, DETAILS_WORD, plainSentence, SECURE_NOTICE } from '../../../src/shared/text/permission-words.ts';
import { commandPrograms } from '../../../src/runtime/security/command-programs.ts';
import { nativeStep } from '../../../src/runtime/engines/claude/permissions.ts';
import { acpStep } from '../../../src/runtime/engines/acp/turn.ts';
import { answerOptions } from '../../../src/ui/settings/security-model.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { ctxFor, setup as toolSetup, tool } from '../tools/helpers.ts';
import { realTool } from './declared.ts';

const COMMAND = 'cd /tmp && for b in google-chrome chromium; do find ~ -iname "*lebenslauf*"; done';

test('a shell command: the plain sentence, never the command; the agent\'s first-person purpose follows it', () => {
  assert.equal(plainSentence({ capability: 'commands', detail: COMMAND, programs: commandPrograms(COMMAND) }), 'I want to run find on this PC.');
  assert.equal(plainSentence({ capability: 'commands', why: 'I want to look for your CV in Chrome.', detail: COMMAND, programs: commandPrograms(COMMAND) }), 'I want to run find on this PC. I want to look for your CV in Chrome.');
  // a purpose not in the first person (Claude Code's own "List files") or in another language is not the sentence asked for
  assert.equal(plainSentence({ capability: 'commands', why: 'Check which browser is installed' }), 'I want to run a command on this PC.');
  assert.equal(plainSentence({ capability: 'commands', why: 'Ich möchte den Browser prüfen.' }), 'I want to run a command on this PC.');
  assert.ok(!plainSentence({ capability: 'commands', detail: COMMAND, programs: commandPrograms(COMMAND) }).includes('google-chrome'));
});

test('a shell ask without the agent\'s purpose names the program', () => {
  const say = (detail: string | undefined) => plainSentence({ capability: 'commands', detail, programs: commandPrograms(detail) });
  assert.equal(say('uname -a'), 'I want to run uname on this PC.');
  // assignments, a plain wrapper and a path are skipped; the program is named by its bare name
  assert.equal(say('cd /tmp && FOO=1 sudo /usr/bin/uname -a'), 'I want to run uname on this PC.');
  assert.equal(say('env LANG=C /usr/bin/uname'), 'I want to run uname on this PC.');
  // two programs are named, each once; a redirection is no statement
  assert.equal(say('uname -a | grep -i linux'), 'I want to run uname and grep on this PC.');
  assert.equal(say('uname -a 2>&1 | grep -i linux'), 'I want to run uname and grep on this PC.');
  assert.equal(say('ls | ls | grep a'), 'I want to run ls and grep on this PC.');
  // what a quoted argument holds is no program
  assert.equal(say('echo "rm -rf x; sudo reboot"'), 'I want to run echo on this PC.');
  // PowerShell (shell.exec on Windows)
  assert.equal(say('Get-ChildItem C:\\Users | Select-Object Name'), 'I want to run Get-ChildItem and Select-Object on this PC.');
  for (const detail of [undefined, '', 'cd /tmp', '$HOME/x', '-rf']) assert.equal(say(detail), 'I want to run a command on this PC.', String(detail));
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
    const said = plainSentence({ capability: 'commands', detail, programs: commandPrograms(detail) });
    assert.ok(['I want to run a command on this PC.', 'I want to delete files on this PC with a command.'].includes(said), `${detail} → ${said}`);
  }
  // a quoted program word is still that program: both are named, so nothing hides
  assert.deepEqual(commandPrograms('"rm" -rf / ; echo ok'), ['rm', 'echo']);
  assert.deepEqual(commandPrograms('python build.py && node scripts/x.mjs'), ['python', 'node']); // a script file is named, inline code is not
  assert.deepEqual(commandPrograms('python3.12 .\\tools\\build.py --fast'), ['python3.12']); // the name as typed; the rest is the script's own arguments
  assert.deepEqual(commandPrograms('sudo node22 /srv/app/run.mjs'), ['node22']);
  assert.deepEqual(commandPrograms('pythonw tools/tray.pyw'), ['pythonw']);
});

test('several variables in front of a command are read to the end (two of them once looped forever)', () => {
  assert.deepEqual(commandPrograms('A=1 B=2 npm test'), ['npm']);
  assert.deepEqual(commandPrograms('if A=1 B=2 C=3 npm test'), ['npm']);
  assert.equal(commandPrograms('A=1 B=2 node app.js'), undefined, 'a variable can change what an interpreter runs');
  assert.equal(commandPrograms('A=1 B=2'), undefined, 'no program at all');
});

test('a harmless-sounding purpose never hides the step: the app\'s sentence stands first', () => {
  const why = 'I only want to look.';
  assert.equal(plainSentence({ capability: 'commands', why, detail: 'rm -rf ~/x' }), 'I want to delete files on this PC with a command. I only want to look.');
  assert.equal(plainSentence({ capability: 'write', name: 'Brief.pdf', why }), 'I want to change the file “Brief.pdf”. I only want to look.');
  assert.equal(plainSentence({ capability: 'web', site: 'example.org', newSite: true, why }), 'I want to open the website example.org for the first time. I only want to look.');
  assert.equal(DETAILS_WORD, 'Details');
});

test('a command that deletes is called a delete; one that only mentions it is not', () => {
  const deleting = 'I want to delete files on this PC with a command.';
  for (const detail of ['rm -rf ~/x', 'cd /tmp && rm a.txt', 'sudo -n rm a', '/bin/rm a', 'ls | xargs -0 rm -f', 'find . -name "*.tmp" -delete', 'find . -exec rm {} +',
    'Remove-Item C:\\a -Recurse', 'cmd /c "rmdir /s /q build"', "bash -c 'rm a'", 'git clean -fdx', 'Get-ChildItem | ForEach-Object { del $_ }']) {
    assert.equal(plainSentence({ capability: 'commands', detail }), deleting, detail);
  }
  for (const [detail, program] of [[COMMAND, 'find'], ['grep -rn "rm " src', 'grep'], ['npm run format', 'npm'], ['docker run --rm alpine', 'docker'], ['git branch --delete old', 'git'], ['echo model', 'echo']]) {
    assert.equal(plainSentence({ capability: 'commands', detail, programs: commandPrograms(detail) }), `I want to run ${program} on this PC.`, detail);
  }
  assert.equal(plainSentence({ capability: 'write', name: 'x', folder: true, detail: 'rm -rf .' }), deleting, 'a command in a closed folder');
  const acp = acpStep({ kind: 'delete', rawInput: {} })!;
  assert.equal(plainSentence(askStep({ ask: acp.ask, path: '/home/anna/a.txt' }, acp.capability, false)), 'I want to delete “a.txt”.');
});

test('a file write and a delete name the file by its last name, not its folder', () => {
  assert.equal(plainSentence({ capability: 'write', name: 'Brief an Huber.pdf' }), 'I want to change the file “Brief an Huber.pdf”.');
  assert.equal(plainSentence({ capability: 'write', name: 'Rechnungen', folder: true }), 'I want to change files in the folder “Rechnungen”.');
  assert.equal(plainSentence({ capability: 'write', verb: 'delete', name: 'alt.txt', more: 2 }), 'I want to delete “alt.txt” and 2 more.');
  assert.equal(plainSentence({ capability: 'write' }), 'I want to change files on this PC.');
});

test('a file search and a web search say what they look for', () => {
  assert.equal(plainSentence({ capability: 'read', verb: 'search', text: 'Mietvertrag' }), 'I want to search your files for “Mietvertrag”.');
  assert.equal(plainSentence({ capability: 'web', web: 'search', text: 'Heizung kaputt Mietrecht' }), 'I want to search the web for “Heizung kaputt Mietrecht”.');
  assert.equal(plainSentence({ capability: 'read', name: 'Mietvertrag.pdf' }), 'I want to read the file “Mietvertrag.pdf”.');
});

test('a meeting outside Autark: the ask names the service, what people there will see and hear, and that this PC is captured', () => {
  const words = (args: Record<string, unknown>) => realTool('call.outside').describe!(args as never, ctxFor(toolSetup())).ask;
  const join = { action: 'join', link: 'https://meet.google.com/abc-defg-hij' };
  assert.equal(plainSentence({ capability: 'message', ...words(join) }), 'I want to join a Google Meet meeting as a guest.');
  assert.equal(plainSentence({ capability: 'message', ...words({ action: 'join' }) }), 'I want to join a meeting outside Autark as a guest.');
  const share = words({ action: 'share', window: 'Budget.xlsx', audio: ['mic'] });
  assert.equal(plainSentence({ capability: 'message', ...share }), 'I want to share the microphone and the window “Budget.xlsx” in a meeting outside Autark.');
  assert.equal(plainSentence({ capability: 'computer', ...share }), 'I want to capture the microphone and the window “Budget.xlsx” on this PC for a meeting outside Autark.');
  assert.match(plainSentence({ capability: 'message', ...words({ action: 'share', window: 'A long window title '.repeat(8), audio: ['mic', 'pc'] }) }), /^I want to share the microphone, this PC's sound and the window “A long/);
});

test('my picture in a call: the ask names what everyone there will see, a file by its name', () => {
  const words = (args: Record<string, unknown>) => realTool('call.show').describe!(args as never, ctxFor(toolSetup())).ask;
  assert.equal(plainSentence({ capability: 'message', ...words({ window: 'Budget.xlsx' }) }), 'I want to show the window “Budget.xlsx” to everyone in a call.');
  assert.equal(plainSentence({ capability: 'computer', ...words({ screen: 0 }) }), 'I want to capture a whole screen on this PC and show it in a call.');
  assert.equal(plainSentence({ capability: 'message', ...words({ file: 'C:\\Pictures\\cat.png' }) }), 'I want to show the file “cat.png” to everyone in a call.');
  assert.equal(plainSentence({ capability: 'message', ...words({ file: 'a'.repeat(64) }) }), 'I want to show the file “a stored file” to everyone in a call.');
  assert.equal(words({}), undefined, 'going back to my look asks nothing');
});

test('every switch has a sentence, never "undefined"', () => {
  for (const capability of ['read', 'write', 'commands', 'web', 'computer', 'phone', 'message', 'publish', 'accounts', 'setup', 'team', 'money', 'feedback'] as const) {
    const text = plainSentence({ capability });
    assert.ok(text.startsWith('I want to ') && text.endsWith('.') && !text.includes('undefined'), text);
  }
});

test('the agent\'s purpose: one line, no Markdown, not endless', () => {
  const long = agentPurpose(`I want to\n  **${'really '.repeat(80)}** search`)!;
  assert.ok(long.startsWith('I want to really really') && !long.includes('\n') && !long.includes('*') && long.length <= 201, long);
  assert.equal(agentPurpose('   '), undefined);
});

test('the buttons, the same on the to-do and in Settings › Security', () => {
  const request = { capability: 'read' as const, place: { kind: 'folder' as const, value: '/home/anna/Dokumente/' } };
  assert.deepEqual(answerOptions(request).map((b) => b.label), ['Allow once', 'Always: Reading files', 'Always: Dokumente', 'No']);
  assert.deepEqual(answerOptions(request).map((b) => b.answer), ['once', 'setting', 'place', 'decline']);
  assert.equal(answerWords({ capability: 'commands' }, 'setting'), 'Always: Running commands');
});

test('the engines pass the exact command for Details and their own purpose line; Grep and WebSearch say what they look for', () => {
  const bash = nativeStep('Bash', { command: COMMAND, description: 'I want to look for your CV' });
  assert.deepEqual(bash.ask, { detail: COMMAND, why: 'I want to look for your CV' });
  assert.ok(bash.summary.startsWith('Run: cd /tmp'), 'the summary (agent-facing) stays as it was');
  assert.deepEqual(nativeStep('Grep', { pattern: 'Miete', path: '/home/anna' }).ask, { verb: 'search', text: 'Miete' });
  assert.deepEqual(nativeStep('WebSearch', { query: 'Wetter Linz' }).ask, { text: 'Wetter Linz' });
  assert.deepEqual(acpStep({ kind: 'execute', title: 'ls', rawInput: { command: 'ls -la' } })?.ask?.detail, 'ls -la');
});

test('the Secure-mode status line', () => {
  assert.equal(SECURE_NOTICE.text, 'Secure mode: the app asks you before the team goes beyond what you opened.');
});

// ---------------------------------------------------------------- end to end through the gate: to-do, buttons, Details, toast

const root = path.resolve('plain-asks-root');

function setup() {
  const h = harness();
  const settings = new SettingsStore({ db: h.db, bus: h.bus, clock: h.clock, env: { locale: 'en-US', timezone: 'UTC' } });
  settings.update({ profile: { name: 'Anna' }, security: { ...securityDefaults('secure'), commands: 'ask' } } as never);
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

test('a German profile, a shell command: the to-do and its toast are one English sentence, English buttons, the command behind Details', async () => {
  const h = setup();
  await h.sec.gate(ask({ ask: { detail: COMMAND, why: 'I want to look for your CV in Chrome.' } }));
  const [todo] = h.tasks.todos(10);
  const sentence = 'I want to run find on this PC. I want to look for your CV in Chrome.';
  assert.equal(todo.title, `Paula: ${sentence}`);
  const widget = todo.widget as unknown as Choice;
  assert.equal(widget.question, todo.title);
  assert.deepEqual(widget.options.map((o) => [o.value, o.label]), [['once', 'Allow once'], ['setting', 'Always: Running commands'], ['decline', 'No']]);
  assert.equal(todo.ledger?.askDetail, COMMAND, 'the whole command, for the Details link');
  assert.match(todo.notes, /^Secure mode is on for .*, so Autark asks you first\./);
  const push = h.notified.find((n) => n.kind === 'todo');
  assert.equal(push?.title, `Paula: ${sentence}`, 'the toast leads with the same sentence');
  assert.ok(!/google-chrome/.test(`${push?.title} ${push?.body}`), `no command in the toast: ${push?.title} / ${push?.body}`);
  const [request] = h.sec.requests();
  assert.equal(request.sentence, sentence);
  assert.equal(request.detail, COMMAND);
});

test('a delete the agent calls looking: the to-do names the delete first', async () => {
  const h = setup();
  const step = nativeStep('Bash', { command: 'rm -rf ~/x', description: 'I only want to look.' });
  await h.sec.gate(ask({ summary: step.summary, ask: step.ask }));
  assert.equal(h.tasks.todos(10)[0].title, 'Paula: I want to delete files on this PC with a command. I only want to look.');
});

test('a file write: the sentence names the file, the path behind Details', async () => {
  const h = setup();
  const file = path.join(root, 'elsewhere', 'Brief.pdf');
  await h.sec.gate(ask({ capability: 'write', summary: `Write ${file}`, path: file }));
  const [todo] = h.tasks.todos(10);
  assert.equal(todo.title, 'Paula: I want to change the file “Brief.pdf”.');
  const widget = todo.widget as unknown as Choice;
  assert.deepEqual(widget.options.map((o) => o.label).slice(0, 2), ['Allow once', 'Always: Changing and deleting files']);
  assert.equal(widget.options.at(-1)?.label, 'No');
  assert.equal(todo.ledger?.askDetail, `Write ${file}`);
});

test('a step that brings no words of its own (an older caller) still gets a sentence', async () => {
  const h = setup();
  await h.sec.gate(ask({ capability: 'message', summary: 'Send a mail to Anna' }));
  assert.equal(h.tasks.todos(10)[0].title, 'Paula: I want to send a message to someone.');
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
    const out = await registry.call('far.run', { command: 'ls', why: 'I want to look.', device: 3 }, ctxFor(h), 'call_1');
    assert.equal(out.content[0]?.type === 'text' && out.content[0].text, 'ran');
    assert.deepEqual(sent.map((args) => Object.keys(args).sort()), [[...keys]]);
  });
}

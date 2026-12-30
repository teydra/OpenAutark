// How the hidden Claude Code is started on each system and how its screen is read (runtime/voice/claude/start.ts, screen.ts,
// look.ts, hook.ts).
// Owns: these assertions. Never: starts a program.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openHook } from '../../../src/runtime/voice/claude/hook.ts';
import { lookAt, problemIn, saysNoWords } from '../../../src/runtime/voice/claude/look.ts';
import { Screen } from '../../../src/runtime/voice/claude/screen.ts';
import { earArgs, earEnv, earSettings, inTerminal, voiceLanguage } from '../../../src/runtime/voice/claude/start.ts';

const RULE = '─'.repeat(160);
const screenOf = (...lines: string[]) => {
  const screen = new Screen(160, 40);
  screen.feed(lines.join('\r\n'));
  return screen;
};

test('the start command of each system', () => {
  const program = { command: "/opt/it's here/claude", args: earArgs('/tmp/x y/settings.json') };
  assert.deepEqual(inTerminal(program, 'win32', { SystemRoot: 'D:\\Windows' }), {
    command: 'D:\\Windows\\System32\\conhost.exe',
    args: ['--headless', '--width', '160', '--height', '40', '--', program.command, '--strict-mcp-config', '--setting-sources', 'user', '--tools', '', '--settings', '/tmp/x y/settings.json'],
  });
  const line = "stty cols 160 rows 40; exec '/opt/it'\\''s here/claude' '--strict-mcp-config' '--setting-sources' 'user' '--tools' '' '--settings' '/tmp/x y/settings.json'";
  assert.deepEqual(inTerminal(program, 'linux', {}), { command: 'script', args: ['-qfec', line, '/dev/null'] });
  assert.deepEqual(inTerminal(program, 'darwin', {}), { command: 'script', args: ['-q', '/dev/null', '/bin/sh', '-c', line] });
});

test('the program gets no key and little else of our environment', () => {
  for (const platform of ['win32', 'linux', 'darwin'] as const) {
    const env = earEnv({ PATH: '/usr/bin', HOME: '/home/x', SYSTEMROOT: 'C:\\Windows', ANTHROPIC_API_KEY: 'a', ANTHROPIC_AUTH_TOKEN: 'b', CLAUDE_CODE_OAUTH_TOKEN: 'c', CLAUDECODE: '1', OTHER: 'd', https_proxy: 'http://proxy:1' }, platform, '/login');
    assert.equal(env.CLAUDE_CONFIG_DIR, '/login');
    assert.equal(env.DISABLE_AUTOUPDATER, '1');
    assert.equal(env.CLAUDE_CODE_DISABLE_CRON, '1');
    assert.equal(env.HTTPS_PROXY, 'http://proxy:1');
    assert.match(env.NO_PROXY ?? '', /127\.0\.0\.1/);
    assert.deepEqual(Object.keys(env).filter((name) => /ANTHROPIC|OAUTH|CLAUDECODE|OTHER/.test(name)), []);
  }
});

test('languages', () => {
  for (const [given, known] of [['de', 'de'], ['de-AT', 'de'], ['EN_us', 'en'], ['nb-NO', 'no'], ['zh', undefined], ['', undefined], [undefined, undefined]] as const) assert.equal(voiceLanguage(given), known);
});

test('the settings turn tap mode on and block every prompt twice', () => {
  const settings = earSettings('http://127.0.0.1:1/secret', 'de');
  assert.deepEqual(settings.voice, { enabled: true, mode: 'tap' });
  assert.equal(settings.language, 'de');
  assert.equal('language' in earSettings('http://127.0.0.1:1/secret', undefined), false);
  const { UserPromptSubmit } = settings.hooks as { UserPromptSubmit: Array<{ hooks: Array<Record<string, unknown>> }> };
  assert.deepEqual(UserPromptSubmit[0]?.hooks.map(({ type, url, command }) => [type, url ?? command]), [['http', 'http://127.0.0.1:1/secret'], ['command', 'exit 2']]);
});

test('the hook blocks whatever comes, and only its secret address hands words in', async () => {
  const heard: string[] = [];
  const hook = await openHook((prompt) => { heard.push(prompt); });
  try {
    const post = (url: string, body: string) => fetch(url, { method: 'POST', body });
    for (const body of ['{"prompt":"Grüß dich"}', '{"prompt":5}', 'no json', `{"prompt":"${'x'.repeat(1_100_000)}"}`]) {
      assert.deepEqual(await (await post(hook.url, body)).json(), { decision: 'block', reason: 'heard', suppressOutput: true });
    }
    assert.equal((await post(new URL('/', hook.url).href, '{"prompt":"mine"}')).status, 404);
    assert.equal((await fetch(hook.url)).status, 404);
    assert.deepEqual(heard, ['Grüß dich']);
  } finally { await hook.close(); }
  await assert.rejects(fetch(hook.url));
});

test('the input line: its faint example is not text, and recording shows above it', () => {
  const idle = lookAt(screenOf('', RULE, '> \x1b[2mTry "fix it"\x1b[22m', RULE, '  hold space to speak'));
  assert.deepEqual(idle, { input: '', recording: false, notes: 'hold space to speak' });
  const recording = lookAt(screenOf(`${' '.repeat(120)}\x1b[31m● REC\x1b[39m · tap to send`, RULE, '❯ guten', '  Morgen', RULE, ''));
  assert.equal(recording.input, 'guten Morgen');
  assert.equal(recording.recording, true);
});

test('what a person dictates is never read as a message', () => {
  const look = lookAt(screenOf('', RULE, '> No speech detected, microphone access is denied, REC · tap to send', RULE, ''));
  assert.equal(look.recording, false);
  assert.equal(problemIn(look.notes), undefined);
  assert.equal(saysNoWords(look.notes), false);
});

test('a dialog between two long lines is no input line', () => {
  const look = lookAt(screenOf(RULE, 'Autocompact now defaults to 400k tokens', RULE, '> Apply (all models)', '  Keep 1M', RULE, 'enter to confirm · esc to close'));
  assert.equal(look.input, undefined);
  assert.equal(look.question, 'question');
  assert.equal(lookAt(screenOf(RULE, '> Yes', RULE, 'enter to confirm · tab to change')).question, 'setup');
});

test('the screen: pieces cut in the middle, wide and joined characters, moves and erasing', () => {
  const screen = new Screen(20, 4);
  for (const piece of ['ab\x1b[', '2;3Hx\x1b[3', '1my\x1b[0m', '\x1b[3;1H日本e\u0301', '\x1b[4;1H12345\x1b[4;3H\x1b[K']) screen.feed(piece);
  assert.deepEqual(screen.lines().map((line) => line.trimEnd()), ['ab', '  xy', '日本e\u0301', '12']);
  screen.feed('\x1b[2J\x1b[Hnew');
  assert.deepEqual(screen.lines().map((line) => line.trimEnd()), ['new', '', '', '']);
});

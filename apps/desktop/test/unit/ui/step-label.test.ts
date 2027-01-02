// D5 step wording (src/shared/text/step-label.ts): engine-native and our own tool calls as kind +
// verb + target like Codex ("Ran npm test", "Read …/chat/List.tsx", "Searched “todo”"), shell
// wrappers unwrapped (Windows PowerShell paths never reach the line), the engine's title or the
// journaled summary for anything else, and the reasoning headline. Root cause fixed: every step
// showed the raw tool name ("shell", "Bash") with one generic icon and no human line.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commandText, isCommandText, reasoningHeadline, shortPath, stepLabel, stepText, toolDoing } from '../../../src/shared/text/step-label.ts';

const line = (name: string, args: unknown, hints = {}) => {
  const step = stepLabel(name, args, hints);
  return [step.kind, stepText(step)];
};

test('commands: Codex, Claude Code and ACP shells read "Ran <command>" without the shell wrapper', () => {
  assert.deepEqual(line('shell', { command: ['bash', '-lc', 'npm test'] }), ['command', 'Ran npm test']);
  assert.deepEqual(line('Bash', { command: 'git status', description: 'Show status' }), ['command', 'Ran git status']);
  assert.deepEqual(line('shell', { command: '"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -Command "Get-ChildItem C:\\Users"' }),
    ['command', 'Ran Get-ChildItem C:\\Users'], 'the inner PowerShell command, never the System32 path');
  assert.deepEqual(line('shell.exec', { command: 'pnpm build' }), ['command', 'Ran pnpm build']);
  assert.equal(stepText(stepLabel('Bash', { command: 'npm test' }), true), 'Running npm test');
  assert.equal(commandText({ command: ['cmd.exe', '/c', 'dir'] }), 'dir');
  // Review fix: PowerShell 7's usual path has a space; cmd's /d /s flags.
  assert.equal(commandText({ command: '"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoLogo -Command "npm test"' }), 'npm test');
  assert.equal(commandText({ command: 'C:\\Windows\\System32\\cmd.exe /d /s /c "dir /b"' }), 'dir /b');
  assert.equal(commandText({ cmd: 'ls -la' }), 'ls -la');
});

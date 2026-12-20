// No empty console window from agents' scheduled jobs (src/runtime/system/hidden-tasks.ts, 5A3): a task that wants no window
// runs through conhost --headless; Microsoft's, another user's, a non-interactive one, an already headless one and the
// person's own visible console stay. The app's own children always start hidden (host/child-process.ts).
// Owns: these assertions only. Never: a real Task Scheduler.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { headlessAction, hideConsoleTasks, type TaskAction } from '../../../src/runtime/system/hidden-tasks.ts';

const task = (extra: Partial<TaskAction>): TaskAction => ({ path: '\\', name: 'job', execute: 'powershell.exe', arguments: '-NoProfile -WindowStyle Hidden -File C:\\Users\\Heess\\AppData\\Roaming\\Autark Companies\\company-6\\a.ps1', logonType: 'Interactive', userId: 'Heess', ...extra });

test('a hidden-wanting console task is wrapped, keeping its program and arguments', () => {
  assert.deepEqual(headlessAction(task({}), 'Heess'), { execute: 'C:\\Windows\\System32\\conhost.exe', arguments: '--headless "powershell.exe" -NoProfile -WindowStyle Hidden -File C:\\Users\\Heess\\AppData\\Roaming\\Autark Companies\\company-6\\a.ps1' });
  const py = headlessAction(task({ execute: 'C:\\Python312\\python.exe', arguments: '"C:\\Users\\Heess\\AppData\\Roaming\\Autark Companies\\company-6\\workspace\\w.py"' }), 'Heess');
  assert.equal(py?.arguments, '--headless "C:\\Python312\\python.exe" "C:\\Users\\Heess\\AppData\\Roaming\\Autark Companies\\company-6\\workspace\\w.py"');
  assert.ok(headlessAction(task({ execute: '"C:\\Program Files\\PowerShell\\7\\pwsh.exe"', arguments: '-NonInteractive -File C:\\Users\\Heess\\AppData\\Roaming\\Autark Companies\\company-6\\a.ps1', userId: 'PC\\Heess' }), 'Heess'));
});

test('what stays as it is', () => {
  const stays = (extra: Partial<TaskAction>) => assert.equal(headlessAction(task(extra), 'Heess'), undefined, JSON.stringify(extra));
  stays({ path: '\\Microsoft\\Windows\\' });
  stays({ execute: 'C:\\WINDOWS\\System32\\conhost.exe', arguments: '--headless powershell.exe -WindowStyle Hidden' });
  stays({ execute: 'pythonw.exe' }); // no console
  stays({ execute: 'Autark.exe', arguments: '--background --launcher' });
  stays({ logonType: 'S4U' });
  stays({ userId: 'SYSTEM' });
  stays({ arguments: '-NoProfile -WindowStyle Hidden -File C:\\\\mine\\\\x.ps1' }); // hidden / non-interactive alone is not enough: not an agent's file
  stays({ arguments: '-NonInteractive -File C:\\\\mine\\\\x.ps1' });
  stays({ execute: 'node.exe', arguments: 'src\\cli.ts morgen' }); // the person's own console: it may want its window
});

test('one sweep changes only what counts and notes the old action; a failing list changes nothing', async () => {
  const scripts: string[] = [];
  const notes: string[] = [];
  const listed = [task({ name: 'a' }), task({ name: 'b', execute: 'pythonw.exe' })];
  const changed = await hideConsoleTasks({ user: 'Heess', note: async (line) => { notes.push(line); }, powershell: async (script) => { scripts.push(script); return scripts.length === 1 ? JSON.stringify(listed) : ''; } });
  assert.deepEqual(changed, ['\\a']);
  assert.equal(scripts.length, 2);
  assert.match(scripts[1]!, /New-ScheduledTaskAction -Execute 'C:\\Windows\\System32\\conhost\.exe' -Argument '--headless "powershell\.exe" /);
  assert.match(scripts[1]!, /Set-ScheduledTask -TaskPath '\\' -TaskName 'a' -Action \$a/);
  assert.match(notes[0]!, /was `powershell\.exe -NoProfile -WindowStyle Hidden/);
  assert.deepEqual(await hideConsoleTasks({ user: 'Heess', note: async () => undefined, powershell: async () => { throw new Error('no'); } }), []);
});

test("the app's own child processes always start without a console; only known GUI apps show their window", () => {
  const source = readFileSync(path.resolve('src/host/child-process.ts'), 'utf8');
  assert.match(source, /windowsHide: true as const/);
  assert.equal(source.match(/windowsHide: false/g)?.length, 1);
  assert.match(source, /export function spawnDesktopApp[^]*windowsHide: false, shell: false/);
});

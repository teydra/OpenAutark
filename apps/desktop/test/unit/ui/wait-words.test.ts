// 2.1.189 (Stanislaus 23.12.2026, on a step clock at 17 and 21 minutes: is it really that long, or does it hang?): a step
// that waits says what it waits for (shared/text/wait-words.ts) – from the awaited command's `why`, else from the command
// read kindly –, and is a kind of its own (step-label.ts), never "Wait for command run_…".
// Owns: these assertions only. The commands are shaped like the ones the parts of a real night waited on.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commandThing, onlyWaits, waitPieces, waitWords } from '../../../src/shared/text/wait-words.ts';
import { stepLabel, stepText } from '../../../src/shared/text/step-label.ts';

const line = (args: unknown, hints = {}) => {
  const step = stepLabel('shell.exec', args, { own: true, ...hints });
  return [step.kind, stepText(step, true)];
};

test('a command is read kindly: checks and runs on GitHub, tests, a type check, a build, an install, a script', () => {
  for (const [command, thing] of [
    ['gh pr checks 975 --watch --repo teydra/OpenAutark', 'the checks of PR 975 on GitHub'],
    ['& "C:\\ws\\scripts\\merge-when-green.ps1" -Pr 986', 'the checks of PR 986 on GitHub'],
    ['pwsh -File scripts\\merge-when-green.ps1 984', 'the checks of PR 984 on GitHub'],
    ['gh run watch 20461234567 --exit-status', 'a run on GitHub'],
    ['$gh=\'C:\\x\\gh.exe\'; while(1){ $p=& $gh api repos/$repo/pulls/972; $c=& $gh api "repos/$repo/commits/x/check-runs"; Start-Sleep 40 }', 'the checks of PR 972 on GitHub'],
    ['$end=(Get-Date).AddMinutes(18); while((Get-Date) -lt $end){ if((Test-Path out-fix3.txt)) { break }; Start-Sleep 15 }', 'the file out-fix3.txt'],
    ['while (Get-Process -Id 25272) { Start-Sleep 5 }', 'something else to finish'], ['$gh=\'C:\\x\\gh.exe\'; & $gh release list', 'a command: & $gh release list'], ['$x = robocopy a b', 'a command: $x = robocopy a b'],
    ['npm test', 'tests'], ['node --test test/unit/a.test.ts', 'tests'],
    ['& "C:\\ws\\scripts\\heavy.ps1" -Kind test -Dir x -Log y -Run "node a.mjs"', 'tests'],
    ['& "C:\\ws\\scripts\\heavy.ps1" -Kind types -Dir x -Log y', 'a type check'], ['npx tsc -p . --noEmit', 'a type check'],
    ['npm run build', 'a build'], ['./gradlew assembleDebug', 'a build'], ['npm ci', 'an install'],
    ['Start-Sleep -Seconds 45', 'a pause of 45 s'], ['sleep 10m', 'a pause of 10 min'], ['Wait-Process -Id 4120', 'another program to end'],
    ['python tools/measure.py --all', 'the script measure.py'], ['robocopy a b', 'a command: robocopy a b'], ['  ', 'a command'],
  ] as const) assert.equal(commandThing(command), thing, command);
  assert.ok(commandThing(`robocopy ${'x'.repeat(300)}`).length < 80, 'never more than a short line');
});

test('the agent\'s own sentence for the person comes first, in the person\'s language', () => {
  assert.equal(waitWords('gh run watch 1', 'Waits for the checks of the login fix.'), 'Waiting for the checks of the login fix');
  assert.equal(waitWords('gh run watch 1', 'Wait until the build is on GitHub'), 'Waiting until the build is on GitHub');
  assert.equal(waitWords('npm test', 'Runs the tests of the login page'), 'Waiting: Runs the tests of the login page');
  assert.equal(waitWords('gh run watch 1', 'Wartet auf die Prüfungen bei GitHub'), 'Wartet auf die Prüfungen bei GitHub');
  assert.equal(waitWords('npm test', '  '), 'Waiting for tests', 'an empty one counts as none');
  assert.equal(waitWords(), 'Waiting for a command');
  assert.equal(waitWords('npm test', 'Runs the tests', true), 'Waiting for free memory to start tests', 'what it waits for now is the memory');
});

test('the step of a wait: its kind, the line the tool wrote, and no id in it', () => {
  assert.deepEqual(line({ wait: 'run_7dbaa38e', seconds: 3500 }, { summary: 'Waiting for the checks of PR 975 on GitHub' }), ['wait', 'Waiting for the checks of PR 975 on GitHub']);
  assert.deepEqual(line({ wait: 'run_7dbaa38e' }, { summary: 'Wait for command run_7dbaa38e' }), ['wait', 'Waiting for a command'], 'a row from before');
  assert.deepEqual(line({ wait: 'run_7dbaa38e' }), ['wait', 'Waiting for a command']);
  assert.deepEqual(line({ wait: 'run_7dbaa38e' }, { summary: 'Wartet auf die Prüfungen' }), ['wait', 'Wartet auf die Prüfungen']);
  assert.equal(stepText(stepLabel('shell.exec', { wait: 'run_1' }, { own: true, summary: 'Waiting for tests' })), 'Waited for tests', 'afterwards');
  assert.notEqual(line({ wait: 'run_7dbaa38e', background: true })[0], 'wait', 'handed to the background: nothing waits');
});

test('a command that only waits is a wait too, whichever tool runs it; one that works is not', () => {
  assert.deepEqual(line({ command: 'gh run watch 20461234567' }), ['wait', 'Waiting for a run on GitHub']);
  assert.deepEqual(line({ command: 'gh pr checks 975 --watch', why: 'Waits for the checks of my fix' }), ['wait', 'Waiting for the checks of my fix']);
  const bash = stepLabel('Bash', { command: 'sleep 300', description: 'Wait for the server' });
  assert.deepEqual([bash.kind, stepText(bash, true)], ['wait', 'Waiting for the server']);
  assert.equal(onlyWaits('while ($true) { gh run view 1; Start-Sleep 30 }'), true);
  for (const command of ['npm test', 'gh pr checks 975', 'git commit -m "wait for it"', 'rg sleep src', 'npm run build']) {
    assert.equal(onlyWaits(command), false, command);
    assert.deepEqual(line({ command }), ['command', `Running ${command}`]);
  }
});

test('the line in its three pieces, so that it can be told while it waits and after', () => {
  assert.deepEqual(waitPieces('Waiting for tests'), ['Waited for', 'Waiting for', 'tests']);
  assert.deepEqual(waitPieces('Waiting: Runs the tests'), ['Waited:', 'Waiting:', 'Runs the tests']);
  assert.deepEqual(waitPieces('Waiting until it is green'), ['Waited until', 'Waiting until', 'it is green']);
  assert.deepEqual(waitPieces(''), ['Waited for', 'Waiting for', 'a command']);
});

// 2.1.189 (Stanislaus 23.12.2026, on a step clock at 17 and 21 minutes: is it really that long, or does it hang?): a step
// that waits says what it waits for (shared/text/wait-words.ts) – from the awaited command's `why`, else from the command
// read kindly –, and is a kind of its own (step-label.ts), never "Wait for command run_…".
// Owns: these assertions only. The commands are shaped like the ones the parts of a real night waited on.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commandThing, onlyWaits } from '../../../src/shared/text/command-thing.ts';
import { waitPieces, waitWords } from '../../../src/shared/text/wait-words.ts';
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

test('work is never shown as a mere wait: a sleep before it, a loop that works, a package script called watch', () => {
  for (const command of [
    'Start-Sleep 2; git push', 'sleep 5 && ./deploy.sh', 'sleep 3; npm run build', 'for f in *.png; do convert $f; sleep 1; done',
    'npm run watch', 'pnpm run watch', 'npm run view', 'while ($true) { git push; Start-Sleep 5 }', 'sleep 5\ngit push',
    '$p = Get-Process node; $p.Kill(); Start-Sleep 5', 'sleep 5; . ./deploy.sh', 'cd C:\\work\\; git push; sleep 5', 'sleep 5; "unfinished',
    'while true; do gh api -X POST repos/o/r/merges; sleep 9; done', 'timeout 60 ./deploy.sh', 'nice -n 10 ./deploy.sh; sleep 5',
  ]) {
    assert.equal(onlyWaits(command), false, command);
    assert.equal(line({ command })[0], 'command', command);
  }
  for (const command of ['Start-Sleep 5', 'sleep 5 && sleep 6', 'sleep 60; gh pr checks 975', 'Start-Sleep 240; Get-Content out.log -Tail 5', 'timeout 600 gh run watch 1',
    'until curl -s http://localhost:3000/; do sleep 1; done', 'for i in $(seq 1 30); do [ -f out.txt ] && break; sleep 2; done', '1..30 | ForEach-Object { Start-Sleep 5 }',
    'while($true){ if((Get-Process -Id 5 -ErrorAction SilentlyContinue).HasExited){ break } else { Start-Sleep 5 } }',
    'gh.exe -R o/r run watch 5', '& "C:\\ws\\scripts\\merge-when-green.ps1" -Pr 986']) assert.equal(onlyWaits(command), true, command);
});

test('two things are both named, a mention is no command, and what is not known for sure stands as itself', () => {
  for (const [command, thing] of [
    ['npm run build && npm test', 'a build and tests'], ['npm run typecheck && npm run build', 'a type check and a build'],
    ['gh pr checks 975; gh pr checks 976', 'the checks of PR 975 and PR 976 on GitHub'], ['gh pr checks 1; gh pr checks 2; gh pr checks 3', 'checks on GitHub'],
    ['gh pr checks 975; gh pr checks $other', 'checks on GitHub'], ['gh -R o/r pr checks 975 --watch', 'the checks of PR 975 on GitHub'],
    ['npm run build -- --test', 'a build'], ['cd app && npm test 2>&1 | tail -5', 'tests'], ['pwsh -Command "npm test"', 'tests'], ['bash -lc "cd x && npm run build"', 'a build'],
    ['$h = "C:\\ws\\heavy.ps1"; & $h -Kind test -Run "node a.mjs"', 'tests'], ['sleep 3; npm run build', 'a build'], ['node --import tsx tools/seed.ts --test-data x', 'the script seed.ts'],
    ['1..30 | ForEach-Object { Start-Sleep 5 }', 'something else to finish'], ['sleep 40; sleep 80', 'a pause of 2 min'],
    ['until [ -f out/result.json ]; do sleep 5; done', 'the file result.json'],
    ['while($true){ Get-Content C:\\logs\\bg_0a1b2c3d.log -Tail 1; Start-Sleep 5 }', 'a background command'],
  ] as const) assert.equal(commandThing(command), thing, command);
  for (const command of ['npm run watch', './report.ps1 -Pr 975 | sh', 'rg "pr checks" src', 'git commit -m "fix the pr checks view"', 'gh pr merge 975 --squash', 'npm install && npm start',
    'sleep 5 && git push', 'npm test && git push', 'npm ci && npm run build && npm test', 'Get-Content notes/build.ps1', 'echo "npm test"', 'git add src/a.ts',
    'npx tsc --watch', 'git commit -m "say \\"npm test\\" twice"']) assert.equal(commandThing(command), `a command: ${command.length > 60 ? `${command.slice(0, 59)}…` : command}`, command);
  assert.equal(commandThing('./report.ps1 -Pr 975'), 'the script report.ps1', 'a number behind -Pr is a pull request only for our own scripts');
  assert.equal(commandThing('git commit -F - <<\'EOF\'\nnpm test\nEOF'), "a command: git commit -F - <<'EOF' npm test EOF", 'a text handed over is no command');
  assert.equal(commandThing(`$env:PATH = 'C:/tools'; Set-Location C:/work/${'d'.repeat(300)}; gh pr checks 975 --watch`), 'the checks of PR 975 on GitHub');
  const long = `sleep 5; ${'echo x; '.repeat(4000)}`;
  assert.deepEqual([onlyWaits(long), commandThing(long).length < 80], [false, true], 'nobody reads that much for three words');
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

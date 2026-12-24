// Which shell commands queue while memory is low (tools/builtin/heavy-command.ts, 2.1.131): what a line runs counts, not what it
// mentions. The lines are shaped like the ones the agents of teydra-server gave on 22.12.2026.
// Owns: these assertions only. Never: starts a command.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isHeavyCommand } from '../../../src/runtime/tools/builtin/heavy-command.ts';

test('PowerShell: a build, a test, a type check or an install is heavy, also behind a wrapper or a variable', () => {
  for (const command of [
    'npm test', 'npm run typecheck 2>&1 | Select-Object -Last 5', 'cd apps\\desktop; npx tsc -p . --noEmit', '$out = npm ci', '$out=npm ci',
    'node --test --test-concurrency=2 test/unit/**/*.test.ts', 'node --test $files', 'node --test test/e2e/runtime-move.test.mjs',
    'node node_modules\\typescript\\bin\\tsc --noEmit', 'node scripts\\build.mjs', '.\\gradlew.bat assembleDebug', 'cargo test --release',
    '& "C:\\ws\\scripts\\build.ps1" -Dir x -Log y', 'pwsh -NoProfile -File C:\\ws\\run-tests.ps1 -Fast',
    "$b='C:\\ws\\scripts\\build.ps1'; & $b -Dir x", '$b = "$WS\\build.ps1"\npwsh -File $b -Release', 'cmd /c "cd x && npm run build"',
    "wsl -d Ubuntu -- bash -lc 'cd ~/x && npm run build'", 'wsl bash /mnt/c/ws/build-wsl.sh', 'if ($ok) { npm install }', 'foreach ($d in $dirs) { cd $d; vitest run }',
    'npm test -w apps/desktop', 'npm run build -w apps/desktop', // a workspace, no watching
    'npx jest -w 4', 'pytest -W error', '.\\gradlew.bat -w build', 'mvn -W package', 'npx playwright test -w 2', // -w is no watching here
  ]) assert.equal(isHeavyCommand(command, true), true, command);
});

test('PowerShell: a line that only mentions such work, asks a version, starts a server or runs a few named tests is not', () => {
  for (const command of [
    '', 'git status', "Select-String -Path package.json -Pattern 'tsc|vitest|npm test'", 'rg -n "npm run build" docs', 'Get-Content scripts\\build.ps1',
    "$p = 'scripts\\build.mjs'; $t = [IO.File]::ReadAllText($p)", '$p="$PWD\\scripts\\build.mjs"; $t=[IO.File]::ReadAllText($p)', "$b='C:\\ws\\build.ps1'; Get-Content $b",
    "Set-Content note.md @'\nnpm test\ntsc --noEmit\n'@", 'git commit -m "npm test; npm run build"', '# npm test\nls', '<# npm test #> ls',
    'tsc --version', 'npm -v', 'npm run dev', 'npm run dev -w apps/desktop', 'vitest --watch', 'tsc -w', 'npx vitest -w',
    'npm run test -w apps/desktop -- --watch', 'npm exec -w apps/desktop -- vitest --watch', 'npm run typecheck --workspace apps/desktop -- --noEmit --watch', 'node scripts\\build.mjs --watch', 'npm view typescript version', 'git log -- build.ps1', 'node --test test/unit/a.test.ts test\\unit\\b.test.ts',
  ]) assert.equal(isHeavyCommand(command, true), false, command);
});

test('a script that keeps its own line for heavy work is not held a second time, whatever it is told to run', () => {
  for (const command of [
    '& "C:\\ws\\scripts\\heavy.ps1" -Kind test -Dir x -Log y -Run "node --test test/unit/**/*.test.ts"', 'pwsh -NoProfile -File C:\\ws\\heavy.ps1 -Kind types -Run "npm run typecheck"',
    "$h='C:\\ws\\scripts\\heavy.ps1'; & $h -Kind types -Dir x -Run 'npm run typecheck' -Cloud", '& "$WS\\heavy-detached.ps1" -Kind test -Run "pwsh -NoProfile -File test.ps1"', 'node C:\\logs\\heavy-overlap.mjs a.db',
  ]) assert.equal(isHeavyCommand(command, true), false, command);
});

test('sh: the same reading with its own quotes, assignments and here-documents', () => {
  for (const command of ['CI=1 npm test', 'cd x && ./gradlew build', './scripts/build.sh', 'time make -j4', '(cd a; cargo build)', 'npm test > log 2>&1 &', "bash -c 'npm ci'"]) assert.equal(isHeavyCommand(command, false), true, command);
  for (const command of ['grep -rn "npm test" .', "cat <<'EOF' > a.md\nnpm test\nEOF", 'cat <<-EOF\nnpm test\n\n\tEOF', 'echo npm test', 'echo \\"; npm\\ test', 'make --version']) assert.equal(isHeavyCommand(command, false), false, command);
});

test('a here-document that never ends, followed by thousands of empty lines, is read at once', () => {
  const from = performance.now();
  isHeavyCommand(`cat <<${'E'.repeat(16)}${'\n'.repeat(7900)}`, false);
  assert.ok(performance.now() - from < 1000, 'before: 4.9 s, in the process of the whole runtime');
});

test('a broken line is read to its end: an open quote, an open here-string, very deep wrappers', () => {
  for (const command of ['echo "npm test', "$x = @'\nnpm test", '`', '$', '&', '&&', 'pwsh -c pwsh -c pwsh -c pwsh -c pwsh -c echo']) assert.doesNotThrow(() => isHeavyCommand(command, true), command);
});

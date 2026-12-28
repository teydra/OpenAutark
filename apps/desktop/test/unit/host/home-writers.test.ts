// A new place that completes setup must leave a home first. Keep this inventory beside the lifetime tests:
// one exception is isSetUp recording an already completed settings step; it does not start a company.
// Owns: this source check only. Never: changes the doors or their tests.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../src/runtime/', import.meta.url));
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');
function sources(folder = ''): string[] {
  return readdirSync(path.join(root, folder), { withFileTypes: true }).flatMap((entry) => {
    const file = folder + entry.name;
    return entry.isDirectory() ? sources(file + '/') : entry.isFile() && file.endsWith('.ts') ? [file] : [];
  });
}

test('every setup writer and the join commit go through leaveHome', () => {
  const writers = sources().flatMap((file) => {
    if (file === 'people/perspective.ts') return []; // a view, not a settings write
    // Ignore only the plugin install result, not any other writes in the store.
    const code = file === 'plugins/store/service.ts' ? read(file).replace("{ step: 'done', plugin: next.plugin! }", '') : read(file);
    const writes = code.match(/\bstep\s*:\s*['"]done['"]|\.set\(\s*(?:COMPANY\.ns\s*,\s*COMPANY\.key|['"]company\.state['"]\s*,\s*['"]setUp['"])/g) ?? [];
    return writes.map(() => file);
  });
  assert.deepEqual(writers.sort(), ['devices/first-run.ts', 'devices/first-run.ts', 'devices/first-run.ts', 'onboarding/service.ts']);
  const connect = read('devices/first-run.ts');
  assert.match(connect, /function markSetUp\b[^}]*leaveHome\(s\.db,[^}]*\.set\(COMPANY\.ns, COMPANY\.key/);
  assert.match(connect, /function finishFirstRun\b[^}]*leaveHome\(s\.db,[^}]*step: 'done'/);
  assert.match(read('remote/grant.ts'), /leaveHome\(deps\.db, \(\) => joinCompany\(deps\.db,/);
  assert.match(read('onboarding/service.ts'), /const begin = \(home: boolean\)[^]*if \(home\) noteStart\([^]*settings\.update\([^]*return leaveHome\(s\.db, \(home\) => \(home \? s\.db\.tx\(\(\) => begin\(home\)\) : begin\(home\)\)\)/);
  assert.match(read('rpc/handlers/system.ts'), /patch\.onboarding\?\.step === 'done' \? leaveHome\(services\.db, update\)/);
});

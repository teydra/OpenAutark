// The product is Autark. An early AI-invented name ("Proactive Agent Workforce") and the code name "workforce" must not reach
// what people see about the app: package metadata, the Linux menu entry and AppStream summary, the website sources.
// The old name stays only where an old install is found and migrated (OLD_FOLDER, installer.nsh, the Mac Keychain helper).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const desktop = path.resolve(import.meta.dirname, '../../..');
const repo = path.resolve(desktop, '../..');
const read = (p: string) => readFileSync(p, 'utf8');
const OLD = /proactive[\s-]*agent[\s-]*workforce/i;

test('package metadata names Autark and describes it without the old name or "workforce"', () => {
  const pkg = JSON.parse(read(path.join(desktop, 'package.json')));
  assert.equal(pkg.productName, 'Autark');
  assert.doesNotMatch(pkg.description, /workforce/i);
  assert.doesNotMatch(JSON.stringify(pkg.build ?? {}).replace(/com\.teydralab\.workforce/g, ''), OLD);
});

test('the Linux menu entries and AppStream file carry the same summary, without "workforce" in visible text', () => {
  const pkg = JSON.parse(read(path.join(desktop, 'package.json')));
  for (const file of [path.join(desktop, 'src/main/linux-package.ts'), path.join(repo, 'scripts/install-linux.sh')]) {
    const comment = /Comment=([^'\n]+)/.exec(read(file))?.[1];
    assert.equal(comment, pkg.description, file);
  }
  const meta = read(path.join(desktop, 'resources/linux/com.teydralab.workforce.metainfo.xml'));
  assert.match(meta, /<name>Autark<\/name>/);
  assert.doesNotMatch(meta.replace(/com\.teydralab\.workforce/g, ''), /workforce/i);
});

test('the website sources never use the old project name', () => {
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : /\.(mjs|json|md|html|css|txt)$/.test(n) ? [p] : [];
  });
  for (const file of walk(path.join(repo, 'apps/website/src'))) assert.doesNotMatch(read(file), OLD, file);
});

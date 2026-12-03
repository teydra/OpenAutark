import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isTextPath, parseManifest, sha256, fitsApp } from '../../../src/runtime/texts/manifest.ts';

test('manifest accepts valid entries and ignores invalid paths and hashes', () => {
  const hash = sha256('example\n');
  const parsed = parseManifest({ format: 1, texts: {
    'prompts/example.md': { v: 1, sha256: hash },
    'prompts/../escape.md': { v: 1, sha256: hash },
    'security/a.md': { v: 1, sha256: 'wrong' },
  }, tasks: {} });
  assert.deepEqual(Object.keys(parsed!.texts), ['prompts/example.md']);
  assert.equal(isTextPath('prompts/../escape.md'), false);
  assert.equal(parseManifest({ format: 2 }), undefined);
});
test('hash normalization and version window', () => {
  assert.equal(sha256('\ufeffa\r\nb\r'), sha256('a\nb\n'));
  assert.equal(fitsApp({ minApp: '0.3.2', maxApp: '0.3.4' }, '0.3.3'), true);
  assert.equal(fitsApp({ minApp: '0.3.4' }, '0.3.3'), false);
});

// .github/workflows/desktop-hotfix-source.yml: the hotfix draft is built from this run's checkout of main, never from a finished
// ZIP somebody else made, and the checkout's commit is written into the evidence. Static checks of the workflow text.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const text = readFileSync(new URL('../../../../../.github/workflows/desktop-hotfix-source.yml', import.meta.url), 'utf8');
const at = (needle: string): number => {
  const index = text.indexOf(needle);
  assert.notEqual(index, -1, `workflow lacks: ${needle}`);
  return index;
};

test('the only dispatch input is the tag: no foreign source ZIP, payload name or digest is accepted', () => {
  const inputs = text.slice(at('workflow_dispatch:'), at('permissions:'));
  assert.deepEqual([...inputs.matchAll(/^ {6}([a-z0-9_]+):$/gm)].map((m) => m[1]), ['tag']);
  assert.doesNotMatch(text, /inputs\.(payload|sha256)|RELEASE_PAYLOAD|RELEASE_SHA256|Expand-Archive|gh release download/);
});

test('the job runs from main only and builds the commit of this run', () => {
  assert.match(text, /if: github\.repository == 'teydra\/OpenAutark' && github\.ref == 'refs\/heads\/main'/);
  assert.match(text, /uses: actions\/checkout@[0-9a-f]{40}[^\n]*\n\s+with:\n\s+ref: \$\{\{ github\.sha \}\}\n\s+persist-credentials: false/);
  assert.doesNotMatch(text, /working-directory: source\b/);
});

test('the main gate runs before any dependency install, build or upload, and the checkout is bound to the run', () => {
  const gate = at('require-main-ancestor.mjs --tag $env:RELEASE_TAG --no-head-check');
  assert.ok(at('(git rev-parse HEAD) -cne $env:GITHUB_SHA') < gate);
  for (const later of ['npm ci', 'npm run package', "'release', 'upload'"]) assert.ok(gate < at(later), `${later} comes after the gate`);
  assert.ok(gate < at('Verify the draft'), 'the draft is looked at after the gate');
});

test('the uploaded evidence names the source commit and is covered by the uploaded hashes', () => {
  assert.match(text, /source_commit = \$env:GITHUB_SHA/);
  assert.ok(at('Set-Content -LiteralPath test-results/hotfix-source.json') < at('$files += Get-Item test-results/hotfix-source.json'));
  assert.ok(at('$files += Get-Item test-results/hotfix-source.json') < at('Get-FileHash -LiteralPath $_.FullName'));
  assert.ok(at('Get-FileHash -LiteralPath $_.FullName') < at('$files += Get-Item test-results/hotfix-ci-hashes.json'));
});

// .github/workflows/desktop-hotfix-source.yml: the hotfix draft is built from this run's checkout of main, never from a finished
// ZIP somebody else made, and the checkout's commit is written into the evidence. Static checks of the workflow text.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const text = readFileSync(new URL('../../../../../.github/workflows/desktop-hotfix-source.yml', import.meta.url), 'utf8');
const releaseBuild = 'uses: ./.autark-release-actions/.github/actions/build-desktop-release';
const packageDesktop = 'node scripts/package-desktop.mjs --publish never --win --x64';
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
  for (const later of ['npm ci', releaseBuild, packageDesktop, "'release', 'upload'"]) assert.ok(gate < at(later), `${later} comes after the gate`);
  assert.ok(gate < at('Verify the draft'), 'the draft is looked at after the gate');
});

test('after the gate the job builds exactly the tag commit, and the tag must still name it at upload', () => {
  const gate = at('require-main-ancestor.mjs --tag $env:RELEASE_TAG --no-head-check');
  const checkout = at('git checkout --quiet --detach $gate.tag_sha');
  assert.ok(gate < checkout, 'the tag commit is checked out only after the main gate');
  assert.ok(checkout < at('(git rev-parse HEAD) -cne $gate.tag_sha'));
  for (const later of ['npm ci', releaseBuild, packageDesktop]) assert.ok(checkout < at(later), `${later} builds the tag commit`);
  assert.ok(at('(git rev-parse HEAD) -cne $env:TAG_SHA') < at("'release', 'upload'"));
  assert.ok(at("throw 'Release tag moved during build'") < at("'release', 'upload'"));
});

test('the hotfix loads the shared release build from the workflow commit into a separate checkout', () => {
  const checkout = at('git checkout --quiet --detach $gate.tag_sha');
  const build = at(releaseBuild);
  assert.match(text.slice(checkout, build), /ref: \$\{\{ github\.sha \}\}\s+path: \.autark-release-actions\s+sparse-checkout: \.github\/actions\/build-desktop-release/);
  assert.ok(build < at(packageDesktop), 'the tag source builds before packaging');
});

test('the uploaded evidence names the source commit and is covered by the uploaded hashes', () => {
  assert.match(text, /source_commit = \$env:TAG_SHA; workflow_commit = \$env:GITHUB_SHA/);
  assert.ok(at('Set-Content -LiteralPath test-results/hotfix-source.json') < at('$files += Get-Item test-results/hotfix-source.json'));
  assert.ok(at('$files += Get-Item test-results/hotfix-source.json') < at('Get-FileHash -LiteralPath $_.FullName'));
  assert.ok(at('Get-FileHash -LiteralPath $_.FullName') < at('$files += Get-Item test-results/hotfix-ci-hashes.json'));
});

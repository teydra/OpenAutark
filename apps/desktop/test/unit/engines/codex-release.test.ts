// Owns: the Codex update decision with supplied versions only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codexUpdateOffer } from '../../../src/runtime/engines/codex/release.ts';

test('Codex offers nothing when the installed version is current or newer', () => {
  assert.equal(codexUpdateOffer('0.172.0', '0.172.0'), undefined);
  assert.equal(codexUpdateOffer('0.100.0', '0.99.0'), undefined);
  assert.equal(codexUpdateOffer('0.172.0', '0.172.0-alpha.13'), undefined);
});

test('Codex offers the newer published release in version order', () => {
  assert.equal(codexUpdateOffer('0.99.0', '0.100.0'), '0.100.0');
  assert.equal(codexUpdateOffer('0.172.0-alpha.2', '0.172.0-alpha.13'), '0.172.0-alpha.13');
  assert.equal(codexUpdateOffer('0.172.0-alpha.13', '0.172.0'), '0.172.0');
});

test('Codex uses exact numeric and ASCII SemVer precedence in both directions', () => {
  for (const [older, newer] of [
    ['1.9007199254740992.9', '1.9007199254740993.0'],
    ['1.0.0-9007199254740992', '1.0.0-9007199254740993'],
    ['1.0.0-12', '1.0.0-1a'],
    ['1.0.0-Z', '1.0.0-a'],
    ['1.0.0-rc10', '1.0.0-rc2'],
    ['1.0.0-alpha-x', '1.0.0-alpha-x.0'],
  ]) {
    assert.equal(codexUpdateOffer(older, newer), newer);
    assert.equal(codexUpdateOffer(newer, older), undefined);
  }
});

test('Codex rejects noncanonical numeric prereleases even when the core differs', () => {
  assert.equal(codexUpdateOffer('1.0.0-alpha.01', '2.0.0'), undefined);
  assert.equal(codexUpdateOffer('1.0.0', '2.0.0-00'), undefined);
  assert.equal(codexUpdateOffer('1.0.0', '2.0.0-01a'), '2.0.0-01a');
});

test('Codex requires exact releases on both sides, excluding platform packages', () => {
  for (const bad of [undefined, null, 172, '', 'latest', '0.172', '0.0172.0', '0.172.0-alpha..1', '0.172.0-win32-x64']) {
    assert.equal(codexUpdateOffer(bad, '0.173.0'), undefined);
    assert.equal(codexUpdateOffer('0.171.0', bad), undefined);
  }
});

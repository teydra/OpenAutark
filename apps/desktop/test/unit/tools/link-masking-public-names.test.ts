// Owns: the exact Calendar read scope and nearby sign-in values. All secret fixtures are synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskAppLinksInText, maskLinksInText } from '../../../src/shared/secrets/secret-names.ts';

const origin = 'https://www.googleapis.com';
const scope = 'calendar.events.readonly';
const publicScope = `${origin}/auth/${scope}`;
const synthetic = 'synthetic.auth-test_value';

test('the Calendar read scope stays readable while its query and fragment are masked', () => {
  for (const mask of [maskLinksInText, maskAppLinksInText]) {
    assert.equal(mask(publicScope), publicScope);
    assert.equal(mask(`Scopes: ${publicScope}, and more.`), `Scopes: ${publicScope}, and more.`);
    assert.equal(mask(`${publicScope}?access_token=${synthetic}&x=1#${synthetic}`), `${publicScope}?access_token=hidden&x=1#hidden`);
    assert.equal(mask(`${publicScope}?code=${synthetic}#/auth/${scope}`), `${publicScope}?code=hidden#/auth/hidden`);
  }
});

test('neither a familiar host nor ordinary words make an auth value public', () => {
  for (const mask of [maskLinksInText, maskAppLinksInText]) {
    for (const value of [synthetic, 'create-events-for-users', 'calendar.synthetic.readonly', 'syntheticopaquevalue', 'SyntheticOpaque1234']) {
      assert.equal(mask(`${origin}/auth/${value}`), `${origin}/auth/hidden`);
      assert.equal(mask(`https://example.invalid/login/${value}`), 'https://example.invalid/login/hidden');
    }
    for (const prefix of ['https://example.invalid/auth/', 'http://www.googleapis.com/auth/', `${origin}/login/`, `${origin}/extra/auth/`, `${origin}/auth#`]) {
      assert.equal(mask(prefix + scope), prefix + 'hidden');
    }
    assert.equal(mask(`${publicScope}/extra`), `${origin}/auth/hidden/extra`);
    assert.equal(mask(`${origin}/magic-link/fake`), `${origin}/magic-link/hidden`);
    assert.equal(mask(`${origin}/magic-link#${synthetic}`), `${origin}/magic-link#hidden`);
  }
});

test('ordinary documentation paths stay readable', () => {
  const docs = 'https://example.invalid/docs/workspace/calendar/api/guides/overview-of-everything-here';
  assert.equal(maskLinksInText(docs), docs);
});

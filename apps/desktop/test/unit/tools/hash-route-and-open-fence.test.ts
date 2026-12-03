// 03.12.2026 (review of the second round): two gaps closed, both synthetic.
//  - an explicit magic-link HASH route ("/#/magic-link/<token>") keeps its token raw today; a hash route is read as the path it is,
//    so the token behind a sign-in segment is hidden like in a path. Ordinary routes and an ordinary query on a route stay byte for byte.
//  - an ```app fence that is never closed is no exception: its rest is the message's text, masked like any text (agentBody), and
//    the key shape finder (findKeys) counts only a genuinely closed app fence as the app's own text.
// Owns: these assertions. Never: a real address, a real key, a real journal – invented example.invalid values only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskLinksInText } from '../../../src/shared/secrets/secret-names.ts';
import { findKeys } from '../../../src/shared/secrets/token-patterns.ts';
import { agentBody } from '../../../src/runtime/chat/publish-message.ts';

const VALUE = 'Qm4xT8vLk2ZrN7wBc5Hd'; // invented, 20 characters, no key shape
// Google-shaped, assembled at run time so no literal key sits in the source.
const GOOGLE = ['AIza', 'x1Q9'.repeat(8)].join('');
const LINK = `https://app.example.invalid/#/magic-link/${VALUE}`;
const MASKED = 'https://app.example.invalid/#/magic-link/hidden';

test('a hash route with a sign-in segment hides the token behind it, as a path does', () => {
  const cases: Array<[string, string]> = [
    [LINK, MASKED],
    [`${LINK}?lang=de`, `${MASKED}?lang=de`],
    [`https://app.example.invalid/#/reset-password/${VALUE}`, 'https://app.example.invalid/#/reset-password/hidden'],
    [`https://app.example.invalid/#/magic-link/ab12`, 'https://app.example.invalid/#/magic-link/hidden'],
    [`https://app.example.invalid/#/verify-email/${VALUE}?next=/home`, 'https://app.example.invalid/#/verify-email/hidden?next=/home'],
  ];
  for (const [raw, masked] of cases) {
    const out = maskLinksInText(`open ${raw}.`);
    assert.equal(out, `open ${masked}.`, raw);
    assert.ok(!out.includes(VALUE), `no part of the value stays in ${raw}`);
    assert.equal(maskLinksInText(out), out, 'idempotent');
  }
});

test('ordinary hash routes and anchors stay byte for byte', () => {
  const kept = [
    'https://example.invalid/#/login/help',
    'https://example.invalid/#/verify/email',
    'https://example.invalid/#/docs/page?lang=de&page=2',
    'https://example.invalid/#/magic-link',
    'https://example.invalid/#/chat/ch_abc123',
    'https://example.invalid/#top',
    'https://example.invalid/#/',
  ];
  for (const raw of kept) assert.equal(maskLinksInText(raw), raw, raw);
});

test('an agent line hides the token of a hash route; a closed app fence runs as written, a tilde fence too', () => {
  const body = `Login: ${LINK}\n\`\`\`app\n<a href="${LINK}">x</a>\n\`\`\`\nAgain: ${LINK}`;
  assert.equal(agentBody(body), `Login: ${MASKED}\n\`\`\`app\n<a href="${LINK}">x</a>\n\`\`\`\nAgain: ${MASKED}`);
  const tilde = `~~~~app\n<a href="${LINK}">x</a>\n~~~~\n${LINK}`;
  assert.equal(agentBody(tilde), `~~~~app\n<a href="${LINK}">x</a>\n~~~~\n${MASKED}`);
});

test('an unclosed app fence is no exception: the rest of the agent message is masked, line breaks kept', () => {
  const open = `Start ${LINK}\n\`\`\`app title="x"\n<a href="${LINK}">y</a>\nafter ${LINK}`;
  assert.equal(agentBody(open), `Start ${MASKED}\n\`\`\`app title="x"\n<a href="${MASKED}">y</a>\nafter ${MASKED}`);
  // an opening line with no closing line after it, at the very end
  assert.equal(agentBody(`\`\`\`app\n${LINK}`), `\`\`\`app\n${MASKED}`);
  // a closing line before the opening one does not close it
  assert.equal(agentBody(`\`\`\`\nplain\n\`\`\`\n\`\`\`app\n${LINK}`), `\`\`\`\nplain\n\`\`\`\n\`\`\`app\n${MASKED}`);
});

test('a key in an unclosed app fence is found; a key in a closed one stays its page\'s', () => {
  const unclosed = `\`\`\`app\n<script src="https://maps.example.invalid/js?key=${GOOGLE}"></script>`;
  assert.deepEqual(findKeys(unclosed).map((key) => key.value), [GOOGLE], 'no closing fence: the text is the message\'s');
  const closed = `\`\`\`app\n<script src="https://maps.example.invalid/js?key=${GOOGLE}"></script>\n\`\`\`\nend`;
  assert.deepEqual(findKeys(closed), [], "a closed app fence keeps its page's own key");
});

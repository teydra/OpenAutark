// The vectors the report redactor shares with the Android app's own (FeedbackRedact.java runs the same file): a rule changed
// here alone fails over there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { redactText } from '../../../src/shared/secrets/redact-text.ts';

const { cases } = JSON.parse(readFileSync(new URL('../../redact-vectors/redact-v1.json', import.meta.url), 'utf8')) as { cases: Array<{ why: string; in: string[]; out: string }> };

for (const one of cases) {
  test(one.why, () => {
    const out = redactText(one.in.join(''));
    assert.equal(out, one.out);
    assert.equal(redactText(out), out, 'redacted again it stays');
  });
}

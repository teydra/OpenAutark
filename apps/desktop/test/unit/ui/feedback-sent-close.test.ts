// Owns: feedback 16.11.2026 F10/F11 – a confirmed send closes the feedback form at once and the status line says
// "Feedback sent · No. …" for 4 s (src/ui/feedback/delivery.ts); a report that waits keeps the form's held line, a refused one
// is back in the form (FeedbackPanel.tsx show). Einfach-Runde 29.11.2026: only the outbox's outcomes exist – sent, held, refused.
// Never: renders the form.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { toasts } from '../../../src/ui/lib/toasts.ts';
import { SENT_TOAST_MS, announceSent, heldText, sentText } from '../../../src/ui/feedback/delivery.ts';

test('only a sent outcome closes the form at once; held and refused keep it', () => {
  const panel = readFileSync(new URL('../../../src/ui/feedback/FeedbackPanel.tsx', import.meta.url), 'utf8');
  const show = panel.slice(panel.indexOf('const show ='), panel.indexOf('const submit ='));
  assert.match(show, /outcome\.kind === 'sent'\) \{[^}]*props\.onClose\(\);[^}]*announceSent/s);
  assert.match(show, /outcome\.kind === 'held'\) \{ setHeld\(true\); if \(outcome\.error\) setError\(errorText\(outcome\.error\)\); return; \}/, 'held: the form stays, with why it did not go (14.12.2026)');
  assert.match(show, /feedbackDraft\.value = draftOf\(entry\)/, 'a refused report is back in the form');
});

test('the sent toast: one short line with the report number, gone after 4 s', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  assert.equal(sentText({ receiptId: '6f9619ff-8b86-4011-b42d-00cf4fc964ff' }), 'Feedback sent · No. 6F9619FF');
  assert.equal(sentText({ receiptId: '' }), 'Feedback sent');
  assert.equal(SENT_TOAST_MS, 4000);
  toasts.value = [];
  announceSent({ receiptId: '6f9619ff-8b86-4011-b42d-00cf4fc964ff' });
  assert.deepEqual(toasts.value.map((toast) => toast.title), ['Feedback sent · No. 6F9619FF']);
  t.mock.timers.tick(3999);
  assert.equal(toasts.value.length, 1);
  t.mock.timers.tick(1);
  assert.equal(toasts.value.length, 0);
});

test('a held report says where it waits, without a PC', () => {
  assert.equal(heldText('phone'), 'Saved on this phone – it goes by itself as soon as there is a connection.');
  assert.equal(heldText('browser'), 'Saved in this browser – it goes by itself as soon as there is a connection.');
  assert.equal(heldText('window'), 'Saved in this window – it goes by itself as soon as there is a connection.');
  for (const text of [heldText('phone'), heldText('browser'), heldText('window')]) assert.doesNotMatch(text, /\b(the|your) PC\b/);
});

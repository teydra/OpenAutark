// Round 76 E–F: an attached multipart is one file, not message text; ID comments hold no message identifiers.
// Owns: these checks of mime.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMessage } from '../../../src/runtime/apps/mail/mime.ts';

const parse = (...lines: string[]) => parseMessage(Buffer.from(lines.join('\r\n')));

test('E: an attached multipart/alternative is a file with metadata only; an inline one still gives its plain text', () => {
  const attached = parse('Content-Type: multipart/mixed; boundary=outer', '', '--outer', 'Content-Type: text/plain', '', 'Keep Monday',
    '--outer', 'Content-Type: multipart/alternative; boundary=inner', 'Content-Disposition: attachment; filename="options.mime"', '',
    '--inner', 'Content-Type: text/plain', '', 'Old plan Friday', '--inner--', '--outer--');
  assert.equal(attached.text, 'Keep Monday');
  assert.deepEqual(attached.attachments.map((a) => a.name), ['options.mime']);
  const inline = parse('Content-Type: multipart/alternative; boundary=a', '', '--a', 'Content-Type: text/plain', '', 'Plain', '--a',
    'Content-Type: text/html', '', '<p>Html</p>', '--a--');
  assert.equal(inline.text, 'Plain');
  assert.deepEqual(inline.attachments, []);
});

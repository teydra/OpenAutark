// Round 76 A, B (runtime/apps/mail/mailbox.ts): a folder name copied from the list resolves to that very folder (even
// when a trimmed neighbour exists), and a created folder is reported by the name the server accepted.
// Owns: these checks.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Mailbox, MailError } from '../../../src/runtime/apps/mail/mailbox.ts';
import type { ImapArg, ImapValue } from '../../../src/runtime/apps/mail/imap-parse.ts';
import type { MailTarget } from '../../../src/runtime/apps/types.ts';

/** A mailbox whose LIST answers `list` (delimiter `delimiter`); CREATE of a name in `refuse` is refused, any other is added. */
function fixture(list: string[], delimiter = '.', refuse: string[] = []) {
  const mailbox = new Mailbox({ address: 'me@example.org' } as MailTarget);
  const created: string[] = [];
  Object.assign(mailbox, {
    imap: async () => ({ has: () => false }),
    run: async (parts: ImapArg[]) => {
      if (parts[0] === 'CREATE') {
        const name = JSON.parse(parts[1] as string) as string;
        if (refuse.includes(name)) throw new MailError('The mail server said no: refused');
        created.push(name);
        list.push(name);
        return { untagged: [] };
      }
      return { untagged: list.map((name) => ({ type: 'LIST', values: [[], delimiter, name] as ImapValue[] })) };
    },
  });
  return { mailbox, created };
}

test('a listed name resolves to itself even when its trimmed spelling is another folder', async () => {
  const { mailbox } = fixture(['INBOX', ' Sales', 'Sales']);
  assert.equal((await mailbox.folder(' Sales')).name, ' Sales');
  assert.equal((await mailbox.folder('Sales')).name, 'Sales');
});

test('create reports the folder that was created, not an older INBOX.-prefixed neighbour', async () => {
  const { mailbox, created } = fixture(['INBOX', 'INBOX.Projects']);
  assert.equal((await mailbox.create('Projects')).name, 'Projects');
  assert.deepEqual(created, ['Projects']);
});

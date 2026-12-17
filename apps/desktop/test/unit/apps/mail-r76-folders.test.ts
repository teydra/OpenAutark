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

test('without a literal match the trimmed, case-insensitive and alias lookups still work', async () => {
  const { mailbox } = fixture(['INBOX', 'Sales', 'Trash']);
  assert.equal((await mailbox.folder('  Sales ')).name, 'Sales');
  assert.equal((await mailbox.folder('sales')).name, 'Sales');
  assert.equal((await mailbox.folder('inbox')).name, 'INBOX');
  assert.equal((await mailbox.folder('bin')).name, 'Trash');
});

test('create reports the folder that was created, not an older INBOX.-prefixed neighbour', async () => {
  const { mailbox, created } = fixture(['INBOX', 'INBOX.Projects']);
  assert.equal((await mailbox.create('Projects')).name, 'Projects');
  assert.deepEqual(created, ['Projects']);
});

test('create keeps the INBOX. retry on refusal and reports that name, also when the list does not show it', async () => {
  const { mailbox, created } = fixture(['INBOX', 'Projects'], '.', ['Notes']);
  assert.equal((await mailbox.create('Notes')).name, 'INBOX.Notes');
  assert.deepEqual(created, ['INBOX.Notes']);
  const refusing = fixture(['INBOX'], '.', ['Plans']);
  Object.assign(refusing.mailbox, { folders: async (refresh = false) => (refresh ? [] : [{ name: 'INBOX', wire: 'INBOX', delimiter: '.', selectable: true }]) });
  const folder = await refusing.mailbox.create('Plans');
  assert.deepEqual([folder.name, folder.wire], ['INBOX.Plans', 'INBOX.Plans']);
});

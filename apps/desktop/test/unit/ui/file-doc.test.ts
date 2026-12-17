// The file tab's loop against a fake disk: what is typed, saved and followed; line ends survive the text field's LF; a change
// under typed text is a notice and a save over it the person's answer; a tab's id and path rules. B-081: a missing file
// is the not-found page with its similar paths until Create (or an app-own file meant to be made).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PathRead } from '../../../src/shared/api/methods-files.ts';
import { FileDoc, fileStatus, readable } from '../../../src/ui/workspace/file-doc.ts';
import { appTabId, appTabsOf } from '../../../src/ui/workspace/browser-model.ts';

class Conflict extends Error {}

function disk(start: string | null) {
  const f = {
    text: start, stamp: 1, writes: [] as Array<{ text: string; base?: string }>, failWrite: '',
    read: async (_path: string, since?: string): Promise<PathRead> => {
      const stamp = f.text === null ? '' : String(f.stamp);
      if (since === stamp) return { path: 'p', state: 'same', size: 0, stamp };
      if (f.text === null) return { path: 'p', state: 'missing', size: 0, stamp };
      return { path: 'p', state: 'text', size: f.text.length, stamp, text: f.text };
    },
    write: async (_path: string, text: string, base?: string) => {
      if (f.failWrite) throw new Error(f.failWrite);
      f.writes.push({ text, ...(base === undefined ? {} : { base }) });
      if (base !== undefined && base !== (f.text === null ? '' : String(f.stamp))) throw new Conflict();
      f.text = text; f.stamp++;
      return { path: 'p', size: text.length, stamp: String(f.stamp) };
    },
    change: (text: string) => { f.text = text; f.stamp++; },
    conflict: (error: unknown) => error instanceof Conflict,
    errorText: (error: unknown) => (error as Error).message,
  };
  return f;
}

test('a save writes what was typed on the stamp it was made on, and the dirty mark follows the text', async () => {
  const f = disk('one');
  const doc = new FileDoc('p', f);
  await doc.load();
  assert.equal(doc.text, 'one');
  assert.equal(doc.state.value.phase, 'text');
  doc.edit('two');
  assert.equal(doc.state.value.dirty, true);
  doc.edit('one');
  assert.equal(doc.state.value.dirty, false, 'typed back to what is saved');
  await doc.save();
  assert.equal(f.writes.length, 0, 'nothing to save');
  doc.edit('two');
  await doc.save();
  assert.deepEqual(f.writes, [{ text: 'two', base: '1' }]);
  assert.equal(doc.state.value.dirty, false);
  assert.equal(f.text, 'two');
});

test('undoing the whole edit after a notice follows the disk again (round 63 G)', async () => {
  for (const outside of ['outside', null]) { // a change, and a deletion
    const f = disk('base');
    const doc = new FileDoc('p', f);
    await doc.load();
    doc.edit('mine');
    f.change(outside ?? '');
    if (outside === null) f.text = null;
    await doc.poll();
    assert.equal(doc.state.value.changed, true);
    doc.edit('base'); // back to the saved text: nothing of mine is left
    assert.equal(doc.state.value.dirty, false);
    await doc.poll();
    assert.equal(doc.state.value.changed, false, 'no notice without a draft');
    if (outside === null) assert.equal(doc.state.value.phase, 'missing');
    else assert.equal(doc.text, 'outside', 'the field follows the disk');
  }
  const f = disk('base'); // typing again before the look comes back keeps the new text
  const doc = new FileDoc('p', f);
  await doc.load();
  doc.edit('mine');
  f.change('outside');
  await doc.poll();
  doc.edit('base');
  const look = doc.poll();
  doc.edit('newer');
  await look;
  assert.equal(doc.text, 'newer');
  assert.equal(doc.state.value.dirty, true);
});

// Round 63 C: Reload discards the draft present at the click, not what is typed while the read is on its way.
test('typing while a Reload is on its way is kept; a Reload with no typing in between still takes the disk', async () => {
  for (const typed of ['new typing', 'mine', null]) { // new text, back to the draft's own text (still typing), nothing
    const f = disk('base');
    const doc = new FileDoc('p', f);
    await doc.load();
    doc.edit('mine');
    f.change('outside');
    await doc.poll(); // the notice is up
    const first = f.read;
    let answer!: () => void;
    const gate = new Promise<void>((resolve) => { answer = resolve; });
    f.read = async (path, since) => { const read = await first(path, since); await gate; return read; };
    const reload = doc.load();
    if (typed !== null) doc.edit(typed);
    answer();
    await reload;
    if (typed === null) {
      assert.equal(doc.text, 'outside');
      assert.equal(doc.state.value.dirty, false);
    } else {
      assert.equal(doc.text, typed, 'the newer typing stays');
      assert.equal(doc.state.value.dirty, true);
      assert.equal(doc.state.value.changed, true, 'the notice stays: Reload can be pressed again');
    }
  }
  const f = disk('base'); // a cleared field is typing too
  const doc = new FileDoc('p', f);
  await doc.load();
  f.change('outside');
  const reload = doc.load();
  doc.edit('');
  await reload;
  assert.equal(doc.text, '');
});

// Round 63 F: a Ctrl+S while a save is outstanding is one more save on the stamp it returns, not nothing.
test('a second save during a save writes the newer text on the returned stamp, once, and never after a failure', async () => {
  const f = disk('base');
  const doc = new FileDoc('p', f);
  await doc.load();
  const write = f.write;
  let answer!: () => void;
  const gate = new Promise<void>((resolve) => { answer = resolve; });
  f.write = async (path, text, base) => { const written = await write(path, text, base); if (text === 'first') await gate; return written; };
  doc.edit('first');
  const one = doc.save();
  doc.edit('second');
  const two = doc.save();
  const three = doc.save(); // repeats coalesce
  answer();
  await Promise.all([one, two, three]);
  assert.deepEqual(f.writes, [{ text: 'first', base: '1' }, { text: 'second', base: '2' }]);
  assert.equal(f.text, 'second');
  assert.equal(doc.state.value.dirty, false);

  const g = disk('base'); // typing alone asks for nothing; same text again is no second write
  const other = new FileDoc('p', g);
  await other.load();
  const gwrite = g.write;
  let release!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  g.write = async (path, text, base) => { const written = await gwrite(path, text, base); await hold; return written; };
  other.edit('first');
  const a = other.save();
  other.edit('second');
  const b = other.save();
  other.edit('first'); // back to the text being saved
  release();
  await Promise.all([a, b]);
  assert.equal(g.writes.length, 1, 'nothing left to write');
  const h = disk('base'); // a conflict on the first attempt is no automatic overwrite
  const third = new FileDoc('p', h);
  await third.load();
  third.edit('first');
  h.change('theirs');
  const c = third.save();
  third.edit('second');
  const d = third.save();
  await Promise.all([c, d]);
  assert.equal(h.text, 'theirs');
  assert.equal(third.state.value.changed, true);
});

test('round 63 E: a save keeps the line ends of the lines it did not change', async () => {
  const save = async (start: string, edit: (text: string) => string) => {
    const f = disk(start);
    const doc = new FileDoc('p', f);
    await doc.load();
    doc.edit(edit(doc.text));
    await doc.save();
    return f.text;
  };
  assert.equal(await save('one\ntwo\nthree\r\nfour\r', (t) => 'ONE' + t.slice(3)), 'ONE\ntwo\nthree\r\nfour\r', 'mixed, a word edit');
  assert.equal(await save('a\rb\rc', (t) => t.replace('b', 'B')), 'a\rB\rc', 'CR only, no last line end');
  assert.equal(await save('a\nb\n', (t) => t + 'c\n'), 'a\nb\nc\n', 'LF');
  assert.equal(await save('a\r\nb\r\n', (t) => t.replace('a\n', 'a\nnew\n')), 'a\r\nnew\r\nb\r\n', 'an inserted line takes the ends around it');
  assert.equal(await save('a\r\nb', (t) => t + '\nc'), 'a\r\nb\r\nc', 'no last line end, then more lines');
  assert.equal(await save('a\nb\r\n', (t) => t + 'c'), 'a\nb\r\nc', 'a line added after the end');
  assert.equal(await save('single', (t) => t + '\nmore'), 'single\nmore', 'no line end anywhere: LF');
  const f = disk('x\ny\r\n');
  const doc = new FileDoc('p', f);
  await doc.load();
  doc.edit('X\ny\n');
  await doc.save();
  doc.edit('X\nY\n');
  await doc.save();
  assert.equal(f.text, 'X\nY\r\n', 'a second save');
});

test('round 63 H: a folder where a path was missing is followed; a draft in Create mode stays', async () => {
  const f = disk(null);
  let folder = false;
  const calls = { ...f, read: async (at: string, since?: string): Promise<PathRead> => (folder ? { path: at, state: 'folder', size: 0, stamp: '' } : f.read(at, since)) };
  const doc = new FileDoc('p', calls);
  await doc.load();
  assert.equal(doc.state.value.phase, 'missing');
  folder = true;
  assert.equal(await doc.poll(), true);
  assert.equal(doc.state.value.phase, 'folder');
  const revision = doc.state.value.revision;
  assert.equal(await doc.poll(), false, 'a folder that stays a folder is not news');
  assert.equal(doc.state.value.revision, revision);
  folder = false;
  const made = new FileDoc('p', calls);
  await made.load();
  made.create();
  made.edit('typed');
  folder = true;
  await made.poll();
  assert.equal(made.state.value.phase, 'text');
  assert.equal(made.text, 'typed');
  const empty = new FileDoc('p', calls);
  folder = false;
  await empty.load();
  empty.create();
  folder = true;
  await empty.poll();
  assert.equal(empty.state.value.phase, 'text', 'Create mode stays');
});

test('CR LF line ends are shown as LF and written back', async () => {
  const f = disk('a\r\nb\r\n');
  const doc = new FileDoc('p', f);
  await doc.load();
  assert.equal(doc.text, 'a\nb\n');
  doc.edit('a\nb\nc\n');
  await doc.save();
  assert.equal(f.text, 'a\r\nb\r\nc\r\n');
});

test('a change on disk is followed while nothing typed waits', async () => {
  const f = disk('one');
  const doc = new FileDoc('p', f);
  await doc.load();
  const revision = doc.state.value.revision;
  await doc.poll();
  assert.equal(doc.state.value.revision, revision, 'unchanged: nothing happens');
  f.change('from an agent');
  await doc.poll();
  assert.equal(doc.text, 'from an agent');
  assert.equal(doc.state.value.followed, true);
  assert.ok(doc.state.value.revision > revision);
  assert.match(fileStatus(doc.state.value, '13 B'), /reloaded/);
  doc.edit('from an agent!');
  assert.equal(doc.state.value.followed, false);
});

test('a change under typed text is a notice: Reload takes the disk, Ctrl+S keeps the text', async () => {
  const f = disk('one');
  const doc = new FileDoc('p', f);
  await doc.load();
  doc.edit('mine');
  f.change('theirs');
  await doc.poll();
  assert.equal(doc.text, 'mine', 'typed text stays');
  assert.equal(doc.state.value.changed, true);
  assert.match(fileStatus(doc.state.value, ''), /Changed on disk/);
  await doc.load();
  assert.equal(doc.text, 'theirs');
  assert.equal(doc.state.value.changed, false);
  assert.equal(doc.state.value.dirty, false);

  doc.edit('mine again');
  f.change('theirs again');
  await doc.poll();
  await doc.save();
  assert.equal(f.text, 'mine again');
  assert.equal(f.writes.at(-1)?.base, undefined, 'with the notice up a save overwrites');
  assert.equal(doc.state.value.changed, false);
});

test('a save that meets a newer file becomes the notice instead of overwriting', async () => {
  const f = disk('one');
  const doc = new FileDoc('p', f);
  await doc.load();
  doc.edit('mine');
  f.change('theirs'); // no poll came between
  await doc.save();
  assert.equal(f.text, 'theirs');
  assert.equal(doc.state.value.changed, true);
  assert.equal(doc.state.value.dirty, true);
  await doc.save();
  assert.equal(f.text, 'mine');
});

// Round 63 D: a look that was on its way across a completed save must not roll the field back to what it read.
test('an old look that answers after a completed save is dropped; the next look still follows a real change', async () => {
  for (const stale of ['different', 'matching']) {
    const f = disk('base');
    const doc = new FileDoc('p', f);
    await doc.load();
    doc.edit('mine');
    f.change('outside');
    await doc.poll(); // the notice is up
    const first = f.read;
    let answer!: () => void;
    const gate = new Promise<void>((resolve) => { answer = resolve; });
    f.change('intermediate');
    const old = await first('p', '2'); // what the held look will deliver
    f.read = async () => { await gate; return stale === 'matching' ? { ...old, stamp: '3' } : old; };
    const look = doc.poll();
    f.read = first;
    await doc.save(); // over the notice: disk has 'mine'
    answer();
    await look;
    assert.equal(f.text, 'mine');
    assert.equal(doc.text, 'mine', `${stale}: the field keeps the saved text`);
    assert.equal(doc.state.value.followed, false);
    f.change('really new');
    assert.equal(await doc.poll(), true, 'the next look follows a genuine change');
    assert.equal(doc.text, 'really new');
  }
});

test('a missing file is the not-found page with its similar paths; Create makes it a new one a save creates, also empty; a failed save keeps the text and says why', async () => {
  const f = disk(null);
  const near = [{ name: 'q', path: '/q', folder: false }, { name: 'a', path: '/a', folder: true }];
  const doc = new FileDoc('p', { ...f, read: async (at, since) => { const read = await f.read(at, since); return read.state === 'missing' ? { ...read, near } : read; } });
  await doc.load();
  assert.equal(doc.state.value.phase, 'missing');
  assert.deepEqual(doc.state.value.near, near);
  await doc.save();
  assert.equal(f.writes.length, 0, 'nothing is made before Create');
  await doc.poll();
  assert.equal(doc.state.value.phase, 'missing', 'still nothing there');
  const revision = doc.state.value.revision;
  doc.create();
  assert.equal(doc.state.value.phase, 'text');
  assert.equal(doc.state.value.near, undefined);
  assert.ok(doc.state.value.revision > revision, 'the field takes the empty text');
  assert.equal(doc.state.value.fresh, true);
  assert.match(fileStatus(doc.state.value, ''), /New file/);
  f.failWrite = 'The system does not allow writing p.';
  await doc.save();
  assert.equal(doc.state.value.error, f.failWrite);
  f.failWrite = '';
  await doc.save();
  assert.equal(f.text, '');
  assert.equal(doc.state.value.fresh, false);
});

test('an app-own file meant to be made opens in the editor; a file that appears is followed; one deleted under no draft is not found', async () => {
  const f = disk(null);
  const made = new FileDoc('p', f);
  made.create();
  await made.load();
  assert.equal(made.state.value.phase, 'text', 'straight to the editor');
  assert.equal(made.state.value.fresh, true);

  const doc = new FileDoc('p', f);
  await doc.load();
  assert.equal(doc.state.value.phase, 'missing');
  f.change('made by an agent');
  await doc.poll();
  assert.equal(doc.state.value.phase, 'text');
  assert.equal(doc.text, 'made by an agent');
  assert.equal(doc.state.value.followed, true);

  f.text = null; f.stamp++;
  await doc.poll();
  assert.equal(doc.state.value.phase, 'missing', 'deleted with nothing typed');
  f.change('back');
  await doc.poll();
  doc.edit('typed');
  f.text = null; f.stamp++;
  await doc.poll();
  assert.equal(doc.state.value.phase, 'text', 'a draft stays');
  assert.equal(doc.state.value.changed, true);
});

test('a look that crossed our own save is no change on disk', async () => {
  const f = disk('one');
  let answer!: (read: PathRead) => void;
  const crossing = new FileDoc('p', { ...f, read: (at, since) => since === undefined ? f.read(at) : new Promise<PathRead>((resolve) => { answer = resolve; }) });
  await crossing.load();
  crossing.edit('two');
  const look = crossing.poll();
  await crossing.save();
  crossing.edit('two more');
  answer({ path: 'p', state: 'text', size: 3, stamp: String(f.stamp), text: 'two' });
  await look;
  assert.equal(crossing.state.value.changed, false);
  assert.equal(crossing.text, 'two more');
});

test('a Reload that fails keeps the field and the draft, and says why', async () => {
  const f = disk('one');
  let locked = false;
  const doc = new FileDoc('p', { ...f, read: (at, since) => { if (locked) throw new Error('locked'); return f.read(at, since); } });
  await doc.load();
  doc.edit('typed');
  locked = true;
  await doc.load();
  assert.equal(doc.state.value.phase, 'text');
  assert.equal(doc.state.value.error, 'locked');
  assert.equal(doc.state.value.dirty, true);
  assert.equal(doc.text, 'typed');
});

test('other contents only say what they are, and open keeps a draft', async () => {
  const doc = new FileDoc('p', { ...disk('x'), read: async () => ({ path: 'p', state: 'binary', size: 9, stamp: '1' }) });
  await doc.open();
  assert.equal(doc.state.value.phase, 'binary');
  const f = disk('one');
  const draft = new FileDoc('p', f);
  await draft.open();
  draft.edit('typed');
  await draft.open();
  assert.equal(draft.text, 'typed');
  assert.equal(draft.state.value.dirty, true);
});

test('file and folder tabs are one tab per path and come back from storage', () => {
  assert.equal(appTabId({ kind: 'file', path: 'C:\\a\\b.md' }), 'file:C:\\a\\b.md');
  assert.equal(appTabId({ kind: 'folder', path: '/a' }), 'folder:/a');
  assert.deepEqual(appTabsOf([
    { id: 'file:/a/b.md', kind: 'file', path: '/a/b.md' },
    { id: 'folder:/a', kind: 'folder', path: '/a' },
    { id: 'file:/other', kind: 'file', path: '/a/b.md' },
    { id: 'file:', kind: 'file' },
  ]).map((tab) => tab.id), ['file:/a/b.md', 'folder:/a']);
});

test('22.11.2026: a Markdown read page shows front matter as a yaml box, other text as it is', () => {
  assert.equal(readable('---\ntitle: Supplier\n---\nCalls back on Fridays.\n'), '```yaml\ntitle: Supplier\n```\n\nCalls back on Fridays.\n');
  assert.equal(readable('---\r\nname: x\r\n---\r\n# Head'), '```yaml\nname: x\n```\n\n# Head');
  assert.equal(readable('# Report\n\n---\n\ntext'), '# Report\n\n---\n\ntext', 'a rule further down stays a rule');
  assert.equal(readable('---\nnote: ```code```\n---\n'), '````yaml\nnote: ```code```\n````\n\n', 'a fence inside gets a longer fence');
});

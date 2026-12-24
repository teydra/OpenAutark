// One-off, on this proof branch only: takes one rule at a time out of a copy of the source and looks which tests turn red, and at which line.
// A check passes when the test named for the rule is red at its own assertion; every other red test is printed beside it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const LP = 'src/ui/pwa/local-page.ts', FS = 'src/ui/pwa/first-screen.ts', UV = 'src/ui/pwa/unit-views.ts', CL = 'src/ui/lib/chat-lines.ts';
const FIRST = 'test/unit/ui/first-screen.test.ts', UNREAD = 'test/unit/ui/phone-unread.test.ts';

interface Rule { name: string; edits: Array<[file: string, from: string, to: string]>; red: Array<[test: string, line: string]>; file?: string }
const rules: Rule[] = [
  { name: 'nothing taken out', edits: [], red: [] },
  { name: 'nothing taken out (unread)', edits: [], red: [], file: UNREAD },
  { name: 'a chat\'s row holds only its newest 40 lines', edits: [[FS, 'const LINES = 40;', 'const LINES = 4000;'], [LP, 'const lines = rows.map((row) => {', 'const lines = rows.slice(-40).map((row) => {']],
    red: [['what is read before the first screen does not grow', 'ten times the history, the same rows']] },
  { name: 'a line stands once (merged by id)', edits: [[LP, 'return [...byId.values()].sort((a, b) => a.seq - b.seq);', 'return [...rows, ...(messages.get(id)?.peek() ?? []).filter((line) => !isSending(line))].sort((a, b) => a.seq - b.seq);']],
    red: [['(before it was looked up)', 'slice(-4)'], ['(after it was looked up)', 'slice(-4)']] },
  { name: 'a line of the first screen the store no longer names goes', edits: [[LP, 'const shown = this.shownLines.get(line.id)?.line === line;', 'const shown = false;']], red: [['(before it was looked up)', 'slice(-4)']] },
  { name: 'listen before replaying changes', edits: [[LP, 'this.stops.push(onListChange((id) => this.touch(id)));', ''], [LP, '    // Whose device this is', '    this.stops.push(onListChange((id) => this.touch(id)));\n    // Whose device this is']], red: [['a removal after the lookup', 'only the edited line is still unread']] },
  { name: 'changes that come early are applied', edits: [[LP, 'try { this.apply(this.early.splice(0)); } finally', 'try { this.early.splice(0); } finally']], red: [['(after it was looked up)', 'slice(-4)']] },
  { name: 'a chat read here: the mark is kept', edits: [[LP, 'this.readHere.set(id, lineId);', '']], red: [['a chat read here while the history is read stays read', 'the history does not bring the count back']] },
  { name: 'a chat read here: the count goes at once', edits: [[LP, '{ ...rest, unread: 0 }', '{ ...rest }']], red: [['a chat read here while the history is read stays read', 'unread, 0);']] },
  { name: 'a chat read here: a refusal takes the mark back', edits: [[LP, 'this.readHere.delete(id);\n      if (this.ready) this.touch(id); else', 'if (this.ready) this.touch(id); else']], red: [['a chat read here while the history is read stays read', 'unread, 2);']] },
  { name: 'a line on its way is kept', edits: [[CL, 'list.value = withSending(sorted, list.peek());', 'list.value = sorted;']], red: [['a line on its way stays', 'on its way']] },
  { name: 'the list\'s version', edits: [[FS, 'if (row?.v !== VERSION || !Array.isArray(row.chats)', 'if (!row || !Array.isArray(row.chats)']], red: [['a first screen of another version', ': the chats']] },
  { name: 'the lines\' version', edits: [[FS, 'return row?.v === VERSION && Array.isArray(row.ids)', 'return row && Array.isArray(row.ids)']], red: [['a first screen of another version', ': the lines']] },
  { name: 'the lines\' shape', edits: [[FS, 'return row?.v === VERSION && Array.isArray(row.ids)', 'return row?.v === VERSION']], red: [['a first screen of another version', ': the chats']] },
  { name: 'a chat entry has an id', edits: [[FS, 'named(chat) && Array.isArray(chat.members)', 'Array.isArray(chat.members)']], red: [['a first screen of another version', ': the chats']] },
  { name: 'a chat entry has members', edits: [[FS, 'named(chat) && Array.isArray(chat.members)', 'named(chat)']], red: [['a first screen of another version', ': the chats']] },
  { name: 'a task entry has an id', edits: [[FS, 'row.todos.filter(named)', 'row.todos']], red: [['a first screen of another version', '']] },
  { name: 'stop() ends a start under way', edits: [[LP, '    this.run++;\n', '']], red: [['two quick starts', 'the first one ends without touching the page']] },
  { name: 'a removed device: the rows stay gone', edits: [[FS, 'this.gone = true;', '']], red: [['a removed device keeps nothing', 'store.keys(\'first:\'), []']] },
  { name: 'a removed device: the rows go', edits: [[LP, 'await Promise.all([this.units.forget(), this.first.forget()]);', 'await this.units.forget();']], red: [['a removed device keeps nothing', 'store.data.keys()']] },
  { name: 'finding 1: the chat on screen is fetched first', edits: [[LP, 'if (run === this.run) this.stops.push(effect(() => { const id = shownConversationId.value; if (id && !this.ready) void this.bring(id); }));', '']],
    red: [['a task tapped while the history is held', 'the room is a chat of the page'], ['a step opened from a notification', 'tsk_quest\')']] },
  { name: 'finding 3: off the screen a write comes soon', edits: [[FS, 'hidden ? HIDDEN_MS : GATHER_MS', 'GATHER_MS']], red: [['off the screen, what comes', 'off it they are written']] },
  { name: 'finding 3: on the screen changes are gathered', edits: [[FS, 'hidden ? HIDDEN_MS : GATHER_MS', 'HIDDEN_MS']], red: [['off the screen, what comes', 'on the screen the changes are gathered']] },
  { name: 'finding 4: a chat\'s row nobody can read', edits: [[LP, 'console.warn(\'[local] a chat\\\'s row could not be read\', id, error); return undefined;', 'throw error;']], red: [['a chat\'s row nobody can read', 'await whole, 3']] },
  { name: 'finding 4: the start goes on after a step that failed', edits: [[LP, 'console.warn(\'[local] the whole store did not take its place\', error);', 'throw error;']], red: [['a failure while applying the early changes', 'one failed step']] },
  { name: 'finding 4: a task nobody can read', edits: [[LP, "console.warn('[local] a task could not be read', row.id, error); return undefined;", "throw error;"]], red: [["a task's row nobody can read", 'await whole, 3']] },
  { name: 'finding 4: the views stop waiting', edits: [[LP, 'try { this.apply(this.early.splice(0)); } finally { storeRead.value = true; }', 'this.apply(this.early.splice(0)); storeRead.value = true;']], red: [['a failure while applying the early changes', 'no view waits any longer']] },
  { name: 'unread: a read mark that names a removed line', edits: [[UV, 'if (at < 0 && read) {', 'if (false) {']], red: [['(before it was looked up)', 'the two unread ones and the new one'], ['(after it was looked up)', 'the two unread ones and the new one']] },
  { name: 'unread: the same, by itself', edits: [[UV, 'if (at < 0 && read) {', 'if (false) {']], red: [['the last line read is deleted', '']], file: UNREAD },
  { name: 'divider: the list row keeps where the person had read', edits: [[FS, 'last: { ...line, body: line.body.slice(0, TEXT) } } : rest', 'members: rest.members.map((member) => ({ ...member, readSeq: 0 })), last: { ...line, body: line.body.slice(0, TEXT) } } : rest']],
    red: [['the "New messages" divider', 'divider()']] },
  { name: 'a tapped chat does not wait for the store', edits: [[LP, 'if (!(await this.bring(id))) await whenStoreRead();', 'await whenStoreRead();']], red: [['a chat tapped while the history', 'opens`']] },
  { name: 'what is drawn stays the same object', edits: [[LP, 'shown?.stamp === stampOf(row) ? shown.line : lineOf(row.s)', 'lineOf(row.s)']], red: [['the first screen stands while', 'stays the same object']] },
  { name: 'gone while off: the chat', edits: [[LP, 'for (const id of this.shownChats) if (!this.chats.has(id)) { next.delete(id); forgetChat(id); }', ';']], red: [['what went away while the phone was off', 'chatOf(\'ch_2\'), undefined']] },
  { name: 'gone while off: the task', edits: [[LP, 'for (const id of this.shownTasks) if (!held.has(id)) dropTask(id);', ';']], red: [['what went away while the phone was off', 'tsk_1']] },
  { name: 'gone while off: the chat\'s own row', edits: [[FS, 'if (!same(held, now)) rows.push([key, now]);', 'if (now && !same(held, now)) rows.push([key, now]);']], red: [['what went away while the phone was off', 'first:chat/ch_0']] },
  { name: 'a person\'s phone counts nothing', edits: [[LP, '=> session.peek()?.kind !== \'person\';', '=> true;']], red: [['a person\'s phone has no read marks', '[0, 0]']] },
];

/** Each rule's edits, applied to the text; every place has to be there exactly once. */
function edited(rule: Rule): Map<string, string> {
  const out = new Map<string, string>();
  for (const [file, from, to] of rule.edits) {
    const text = out.get(file) ?? fs.readFileSync(path.join(ROOT, file), 'utf8').replaceAll('\r\n', '\n');
    assert.equal(text.split(from).length, 2, `${rule.name}: its place stands once in ${file}`);
    out.set(file, text.replace(from, () => to));
  }
  return out;
}

if (process.env.COUNTER_DRY) {
  const names = [FIRST, UNREAD].map((file) => fs.readFileSync(path.join(ROOT, file), 'utf8')).join('\n');
  for (const rule of rules) { edited(rule); for (const [, line] of rule.red) assert.ok(names.includes(line), `${rule.name}: no test holds ${line}`); }
  console.log(`${rules.length} rules, every place found once`);
  process.exit(0);
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'counter-'));
const REPORTER = path.join(TMP, 'red.mjs');
fs.writeFileSync(REPORTER, `export default async function* red(events) {
  let passed = 0;
  for await (const { type, data } of events) {
    if (type === 'test:pass') passed += 1;
    if (type === 'test:fail') { const cause = data.details?.error?.cause ?? data.details?.error; yield '\\nRED ' + JSON.stringify({ name: data.name, message: String(cause?.message ?? cause).slice(0, 160), stack: String(cause?.stack ?? '') }) + '\\n'; }
  }
  yield '\\nPASSED ' + passed + '\\n';
}`);
function lane(n: number): string {
  const dir = path.join(TMP, `lane${n}`);
  fs.cpSync(path.join(ROOT, 'src'), path.join(dir, 'src'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'test/unit'), path.join(dir, 'test/unit'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'package.json'), path.join(dir, 'package.json'));
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  return dir;
}
const lanes = [lane(1)];

interface Red { name: string; message: string; line: string }
function run(dir: string, file: string): Promise<{ passed: number; red: Red[]; text: string }> {
  const { NODE_TEST_CONTEXT: _inside, ...env } = process.env;
  const source = fs.readFileSync(path.join(dir, file), 'utf8').split('\n');
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--no-warnings', `--test-reporter=${REPORTER}`, '--test-reporter-destination=stdout', file], { cwd: dir, env });
    let text = '';
    child.stdout.on('data', (chunk) => { text += chunk; });
    child.stderr.on('data', (chunk) => { text += chunk; });
    child.on('close', () => {
      const red = text.split('\n').filter((line) => line.startsWith('RED ')).map((line) => {
        const { name, message, stack } = JSON.parse(line.slice(4)) as { name: string; message: string; stack: string };
        const at = Number(new RegExp(`${path.basename(file).replaceAll('.', '\\.')}:(\\d+):`).exec(stack)?.[1] ?? 0);
        return { name, message: message.replace(/\s+/g, ' '), line: at ? `${at}: ${source[at - 1].trim()}` : 'no line of the test' };
      });
      resolve({ passed: Number(/PASSED (\d+)/.exec(text)?.[1] ?? -1), red, text });
    });
  });
}

test('counter-checks', { concurrency: 1 }, async (t) => {
  await Promise.all(rules.map((rule) => t.test(rule.name, async () => {
    const dir = lanes.pop()!;
    const files = edited(rule);
    try {
      for (const [file, text] of files) fs.writeFileSync(path.join(dir, file), text);
      const { passed, red, text } = await run(dir, rule.file ?? FIRST);
      const own = rule.red.map(([name, line]) => ({ name, line, hit: red.find((each) => each.name.includes(name)) }));
      const others = red.filter((each) => !own.some(({ hit }) => hit === each));
      console.log([`RULE ${rule.name}: ${passed} green, ${red.length} red`,
        ...own.map(({ name, hit }) => `  own   ${hit ? `${hit.name}\n        at ${hit.line}\n        ${hit.message}` : `GREEN WITHOUT ITS RULE: ${name}`}`),
        ...others.map((each) => `  other ${each.name}\n        at ${each.line}`)].join('\n'));
      assert.ok(passed >= 0, `the run did not end: ${text.slice(-400)}`);
      if (!rule.edits.length) assert.deepEqual(red, [], 'all green as it is');
      for (const { name, line, hit } of own) { assert.ok(hit, `green without its rule: ${name}`); assert.ok(hit.line.includes(line), `red elsewhere: ${hit.line}`); }
    } finally {
      for (const file of files.keys()) fs.copyFileSync(path.join(ROOT, file), path.join(dir, file));
      lanes.push(dir);
    }
  })));
  fs.rmSync(TMP, { recursive: true, force: true });
});

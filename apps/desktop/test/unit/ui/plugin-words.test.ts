// What a person reads before they add a plugin covers every call the plugin has: a method put on one of the lists
// (runtime/security/page-calls.ts, plugin-calls.ts) without a word for it in shared/model/plugin-access.ts fails here.
// Owns: that match of lists and sentences. Never: whether a call only reads (rpc/page-calls.test.ts) or where the
// sentences are shown (plugins-page.test.ts, plugins-dashboard.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PAGES_HEAR, PAGES_MAY } from '../../../src/runtime/security/page-calls.ts';
import { PLUGINS_SIGN, PLUGINS_STORE } from '../../../src/runtime/security/plugin-calls.ts';
import { DASHBOARD_READS, PROGRAM_CAN } from '../../../src/ui/plugins/words.ts';

/** The words that stand for the calls and events of one kind, by the part before the dot; a whole name goes before its kind. */
type Words = Readonly<Record<string, string>>;
/** Nothing of the person's in it: which calls there are, the look, the names of the pages and the models. */
const NOTHING_OF_THEIRS = '';

const READS: Words = {
  chats: 'every chat you can see', conversation: 'every chat you can see', messages: 'its messages', message: 'its messages',
  files: 'files', media: 'files', tasks: 'tasks', task: 'tasks', todos: 'tasks', calendar: 'appointments',
  agents: 'team', agent: 'team', spaces: 'team', space: 'team', people: 'team', person: 'team', knowledge: 'notes', skills: 'skills',
  'agents.activity': 'what your agents are doing', 'agent.activity': 'what your agents are doing', 'agents.runs': 'what your agents are doing',
  run: 'what your agents are doing', work: 'what your agents are doing', usage: 'how much of your AI plans is left',
  system: 'and Autark\'s folder on it are called', modes: 'skills',
  rpc: NOTHING_OF_THEIRS, session: NOTHING_OF_THEIRS, theme: NOTHING_OF_THEIRS, events: NOTHING_OF_THEIRS,
  pages: NOTHING_OF_THEIRS, models: NOTHING_OF_THEIRS,
};
const WRITES: Words = {
  messages: 'write in chats', tasks: 'make tasks for you and your agents', files: 'change and delete your files',
  'plugins.keep': NOTHING_OF_THEIRS, 'plugins.secret': NOTHING_OF_THEIRS, // its own storage, and the keys it got by itself
};

/** Names of `list` that no words stand for, and words that are not in `sentence`. */
const unsaid = (list: Iterable<string>, words: Words, sentence: string): string[] => [...list].filter((name) => {
  const said = words[name] ?? words[name.split('.')[0]];
  return said === undefined || !sentence.includes(said);
});

test('a dashboard: every call and every event it has is in the words the person reads', () => {
  assert.deepEqual(unsaid(PAGES_MAY, READS, DASHBOARD_READS), []);
  assert.deepEqual(unsaid(PAGES_HEAR, READS, DASHBOARD_READS), []);
});

test('a program: every call that writes is in the words the person reads', () => {
  assert.deepEqual(unsaid([...PLUGINS_SIGN, ...PLUGINS_STORE], WRITES, PROGRAM_CAN), []);
});

test('a call nobody has worded is found, and so is a word that left the sentence', () => {
  assert.deepEqual(unsaid(['chats.list', 'secrets.list'], READS, DASHBOARD_READS), ['secrets.list']);
  assert.deepEqual(unsaid(['usage.list', 'tasks.list'], READS, DASHBOARD_READS.replace('AI plans', '')), ['usage.list']);
});

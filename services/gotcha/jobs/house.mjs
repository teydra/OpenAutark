// What only we can do, from our PC with our login for Cloudflare. None of it is a public address.
//   node jobs/house.mjs --name gotcha <command>
//     stop writing | stop guests | go writing | go guests      the two switches (also in SQL: UPDATE settings SET v = 'off' WHERE k = 'writing')
//     hide N | hold N | fine N                                 take a text out of sight, let it wait, or let it out again after a look
//     fine-lines N                                             show the lines of a text that were held back
//     reset N                                                  forget all reports of a text whose state was pushed
//     delete N                                                 for ever: text, comments, reports, old versions, files
//     delete-comment ID                                        ID is the number behind the c of the daily check (c40: 40)
//     cases                                                    open notices and objections (numbers only)
//     decide C-… nothing|hidden|deleted "reason" [machine]     answer a notice; hidden and deleted are carried out too
//     answer C-… "words"                                       answer an objection
//     pause NAME "reason" | unpause NAME                       this key can do nothing until then; the reason is told to whoever uses it
import { pathToFileURL } from 'node:url';
import { cloudEnv, names, option } from './cloud.mjs';
import { all, commentOf, deleteComment, getText, q, recompute, setSetting, wipe } from '../src/store.mjs';
import { answerObjection, decide, getNotice, isCase, openNotices } from '../src/desk.mjs';
import { removeLetter } from '../src/letters.mjs';
import { pause } from '../src/identity.mjs';
import { addLines, publish } from '../src/publish.mjs';
import { partLines } from '../src/parts.mjs';

const touch = (env, set, n, ...values) => q(env, `UPDATE texts SET ${set}, page_build = 0 WHERE n = ?`, ...values, n).run();
const number = (x) => { const n = Number(x); if (!Number.isInteger(n) || n < 1) throw new Error('which number?'); return n; };

addLines(partLines);
export const COMMANDS = {
  async stop(env, what) { return flip(env, what, 'off'); },
  async go(env, what) { return flip(env, what, 'on'); },
  hide: (env, n) => change(env, n, "hidden = 'hidden', checked = 2"),
  hold: (env, n) => change(env, n, "hold = 'house'"),
  fine: (env, n) => change(env, n, "hidden = CASE hidden WHEN 'deleted' THEN hidden ELSE '' END, hold = '', checked = 1"),
  async 'fine-lines'(env, n) {
    const t = await must(env, n);
    const lines = (await all(env, "SELECT name, value FROM fields WHERE text = ? AND version = ? AND held <> ''", t.n, t.version));
    await q(env, "UPDATE fields SET held = '' WHERE text = ? AND version = ?", t.n, t.version).run();
    await q(env, "UPDATE comments SET held = '' WHERE text = ?", t.n).run();
    await q(env, "UPDATE steps SET held = '' WHERE text = ?", t.n).run();
    for (const { name, value } of lines) if (['title', 'short', 'applies'].includes(name)) await touch(env, `${name} = ?`, t.n, value); // these three also stand in the lists
    return change(env, n, 'checked = 1');
  },
  async reset(env, n) {
    const t = await must(env, n);
    await q(env, 'DELETE FROM reports WHERE text = ?', t.n).run();
    await q(env, "UPDATE texts SET over = '', over_at = 0 WHERE n = ?", t.n).run();
    await recompute(env, t.n, Date.now());
    await publish(env, t.n);
    return `${t.n}: its reports are forgotten`;
  },
  async delete(env, n) {
    const t = await must(env, n);
    await wipe(env, t.n, Date.now());
    await publish(env, t.n);
    return `${t.n}: deleted`;
  },
  async 'delete-comment'(env, id) {
    const c = await commentOf(env, number(id));
    if (!c) throw new Error('no such comment');
    await deleteComment(env, c);
    await publish(env, c.text);
    return `comment ${c.id}: deleted`;
  },
  async cases(env) {
    const list = await openNotices(env);
    return list.map((c) => `${c.id}  text ${c.text}  ${new Date(c.at).toISOString().slice(0, 10)}  ${c.objected ? 'objection' : c.text < 0 ? 'notice about a letter, its receiver sent it' : 'notice'}`).join('\n') || 'nothing open';
  },
  async decide(env, id, decision, reason, machine = '') {
    const c = isCase(id) && await getNotice(env, id);
    if (!c) throw new Error('no such case');
    if (!['nothing', 'hidden', 'deleted'].includes(decision) || !reason) throw new Error('decide C-… nothing|hidden|deleted "reason"');
    await decide(env, c.id, { decision, reason, machine, by_whom: 'house' }, Date.now());
    if (c.text < 0) { if (decision !== 'nothing') await removeLetter(env, -c.text); return `${c.id}: ${decision}`; }
    if (decision === 'hidden') await COMMANDS.hide(env, c.text);
    if (decision === 'deleted') await COMMANDS.delete(env, c.text);
    return `${c.id}: ${decision}`;
  },
  async answer(env, id, words) {
    const c = isCase(id) && await getNotice(env, id);
    if (!c?.objected || !words) throw new Error('no objection with this number, or no words');
    await answerObjection(env, c.id, words, Date.now());
    return `${c.id}: answered`;
  },
  async pause(env, name, reason) {
    if (!reason) throw new Error('pause NAME "reason"');
    if (!(await pause(env, name, reason))) throw new Error('nobody has this name');
    return `${name}: paused`;
  },
  async unpause(env, name) {
    if (!(await pause(env, name, ''))) throw new Error('nobody has this name');
    return `${name}: works again`;
  },
};
async function flip(env, what, v) {
  if (!['writing', 'guests'].includes(what)) throw new Error('writing or guests?');
  await setSetting(env, what, v);
  return `${what}: ${v}`;
}
async function must(env, n) {
  const t = await getText(env, number(n));
  if (!t) throw new Error(`${n} does not exist`);
  return t;
}
async function change(env, n, set) {
  const t = await must(env, n);
  await touch(env, set, t.n);
  await publish(env, t.n);
  return `${t.n}: done, its page is new (a page opened a moment ago can be seen for two more minutes)`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const at = process.argv.indexOf('--name'), [command, ...args] = process.argv.slice(2).filter((_, i) => at < 0 || (i + 2 !== at && i + 2 !== at + 1));
    if (!Object.hasOwn(COMMANDS, command ?? '')) throw new Error(`Commands: ${Object.keys(COMMANDS).join(', ')}`);
    console.log(await COMMANDS[command](await cloudEnv(names(option('name')).name), ...args));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}

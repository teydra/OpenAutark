// What Android allows an app, kept by the runtime (docs/PHONE_RUNTIME.md, "It keeps going"), shown with the real programs: five turns
// at once of which three work, a program ended with signal 9, and nothing left once the runtime has ended. plans.mjs calls it.
// Owns: the count of processes from outside (/proc, never the runtime's own number), these turns' commands, and what must hold.
// Never: ends a process the runtime did not start, or takes a pause for a proof: it goes on when it has seen the state it waits for.

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { clip, sleep } from './stand-in.mjs';

const SIDE_BY_SIDE = 3, PLACES = 24, WAITS = 'Waiting for its turn on this phone';
const FIVE = ['claude-five1', 'codex-five2', 'claude-five3', 'codex-five4', 'claude-five5'];

/** Shaped like `npm run`: a shell, node, its shell and what that runs. It works until the file `go` is there. */
const BUILD = `import { spawnSync } from 'node:child_process';
spawnSync('sh', ['-c', 'echo $$ > at-work; while [ ! -e ../go ]; do sleep 0.3; done; echo built > built.txt; echo it went on'], { stdio: 'inherit' });\n`;
const sleeper = (name, seconds) => `sh -c 'echo $$ > ${name}.pid; exec sleep ${seconds}' > /dev/null 2>&1`;
const there = (...names) => `while ${names.map((name) => `[ ! -s ${name}.pid ]`).join(' || ')}; do sleep 0.1; done`;

/** The steps of this file's own turns; undefined: the turn does plans.mjs's ordinary ones. */
export function limitSteps(kind, dir) {
  const run = (command, gives) => ({ tool: /shell.?.?exec$/, args: { command, cwd: dir }, gives });
  if (/^five/.test(kind)) return [run(`'${process.execPath}' ../build.mjs; echo "ended with $?"`, /it went on[^]*ended with 0/)];
  if (kind === 'left') return [
    run(`setsid ${sleeper('finished', 611)} & ${there('finished')}; echo one stays behind`, /one stays behind/),
    run(`setsid ${sleeper('session', 612)} & (${sleeper('orphan', 613)} &); ${there('session', 'orphan')}; echo $$ > running.pid; while :; do sleep 0.3; done`, /never/),
  ];
  return undefined;
}

/** Holds the first answer of a turn's next `times` starts, so that its program is there and has done nothing yet. */
export function holds() {
  const wanted = new Map(), held = new Map();
  return {
    want: (tag, times) => { wanted.set(tag, times); held.set(tag, 0); },
    held: (tag) => held.get(tag) ?? 0,
    hold: (tag, results) => {
      if (results || !wanted.get(tag)) return undefined;
      wanted.set(tag, wanted.get(tag) - 1); held.set(tag, held.get(tag) + 1);
      return new Promise(() => {}); // its program is ended, so nobody waits for this answer
    },
  };
}

/** Every process as /proc has it now; one that only waits for its parent is none. */
function processes() {
  return readdirSync('/proc').flatMap((name) => {
    if (!/^\d+$/.test(name)) return [];
    try {
      const text = readFileSync(`/proc/${name}/stat`, 'utf8'), end = text.lastIndexOf(')'), rest = text.slice(end + 2).split(' ');
      return /[ZX]/.test(rest[0]) ? [] : [{ pid: Number(name), ppid: Number(rest[1]), start: rest[19], name: text.slice(text.indexOf('(') + 1, end) }];
    } catch { return []; }
  });
}
const markOf = (pid) => { try { return /(?:^|\0)AUTARK_PROGRAM=([^\0]*)/.exec(readFileSync(`/proc/${pid}/environ`, 'utf8'))?.[1] ?? ''; } catch { return ''; } };

/** Who started what, as name[what is below it]; git also says what it fetches, because a program does that by itself. */
function tree(list) {
  const said = (one) => { if (one.name !== 'git') return one.name; try { return `git(${clip(readFileSync(`/proc/${one.pid}/cmdline`, 'utf8').split('\0').slice(1).join(' ').replace(/\/\/[^/@ ]*@/g, '//'), 140)})`; } catch { return 'git'; } };
  const below = (pid) => list.filter((one) => one.ppid === pid && one.pid !== pid).map((one) => { const more = below(one.pid); return said(one) + (more ? `[${more}]` : ''); }).join(' ');
  return list.filter((one) => !list.some(({ pid }) => pid === one.ppid)).map((one) => `{${said(one)}: ${below(one.pid)}}`).join(' ');
}

/** Looks ten times a second at the runtime, all below it, and what carries its mark but lost its parent. */
function watcher(root, each) {
  const ever = new Map(), marks = new Map(), most = { count: 0, names: '' };
  const look = () => {
    const all = processes(), mine = new Set([root]);
    const mark = (one) => { const key = `${one.pid}:${one.start}`; if (!marks.has(key)) marks.set(key, markOf(one.pid)); return marks.get(key); };
    for (let grew = true; grew;) { grew = false; for (const { pid, ppid } of all) if (mine.has(ppid) && !mine.has(pid)) { mine.add(pid); grew = true; } }
    for (const one of all) if (!mine.has(one.pid) && mark(one).startsWith(`${root}-`)) mine.add(one.pid);
    const now = all.filter((one) => mine.has(one.pid));
    for (const one of now) if (one.pid !== root) ever.set(`${one.pid}:${one.start}`, one);
    const count = now.length + 1; // on the phone proot is one more, above the runtime
    if (count > most.count) Object.assign(most, { count, names: tree(now) });
    return now;
  };
  const timer = setInterval(() => { look(); each(); }, 100);
  return {
    look, most, ever,
    /** The programs of turns: straight below the runtime, with a lease's mark (a command's ends in c and its number). */
    programs: () => look().filter((one) => one.ppid === root && /^\d+-\w+-\d+$/.test(markOf(one.pid))),
    left: () => { const now = new Set(processes().map((one) => `${one.pid}:${one.start}`)); return [...ever].filter(([key]) => now.has(key)).map(([, one]) => one); },
    stop: () => clearInterval(timer),
  };
}

/** All of it, in this order; the last step ends the runtime. `turn`, `hire`, `finished`, `until`, `need`: plans.mjs. */
export async function keepsToTheLimit({ running, stopped, call, model, held, work, team, turn, hire, finished, until, need, log }) {
  const root = running.child.pid, provider = (tag) => tag.split('-')[0];
  const starts = (tag) => model.seen.turns.filter((one) => one.about === tag).length;
  const open = () => { const last = new Map(model.seen.turns.map((one) => [one.about, one])); return [...last.values()].filter((one) => !one.ended).length; };
  let sideBySide = 0;
  const watch = watcher(root, () => { sideBySide = Math.max(sideBySide, open()); });
  try {
    // Five at once.
    writeFileSync(path.join(work, 'build.mjs'), BUILD);
    const agents = { [FIVE[0]]: team.claude, [FIVE[1]]: team.codex };
    for (const tag of FIVE.slice(2)) agents[tag] = await hire(provider(tag), `Also ${tag}`);
    const five = Promise.all(FIVE.map((tag) => turn(provider(tag), tag, agents[tag])));
    five.catch(() => {}); // heard below, after what is seen meanwhile
    const state = await until(async () => {
      const activity = await call('agents.activity');
      return { atWork: FIVE.filter((tag) => existsSync(path.join(work, tag, 'at-work'))),
        waiting: FIVE.flatMap((tag) => activity.filter((one) => one.agentId === agents[tag].id && one.queued === 'programs').map((one) => ({ tag, note: one.note, begun: starts(tag) }))) };
    }, ({ atWork, waiting }) => atWork.length >= SIDE_BY_SIDE && atWork.length + waiting.length === FIVE.length, 'three turns at work and two that wait');
    const now = watch.look();
    log(`five at once: at work ${state.atWork.join(', ')}; waiting ${state.waiting.map((one) => `${one.tag} ("${one.note}")`).join(', ') || 'nobody'}`);
    log(`  ${now.length + 1} processes with proot, so beside it and the runtime ${((now.length - 1) / state.atWork.length).toFixed(1)} for each turn at work: ${tree(now)}`);
    writeFileSync(path.join(work, 'go'), '');
    for (const [n, { dir, body }] of (await five).entries()) {
      need(/^DONE after 1 tool calls/.test(body) && existsSync(path.join(dir, 'built.txt')), `${FIVE[n]} did not finish its work: ${clip(body)}`);
    }
    log(`  all five finished by themselves; most turns side by side: ${sideBySide}; most processes: ${watch.most.count} of ${PLACES}: ${watch.most.names}`);
    const broken = [
      sideBySide > SIDE_BY_SIDE && `${sideBySide} turns had a program at the same time, not at most ${SIDE_BY_SIDE}`,
      watch.most.count > PLACES && `${watch.most.count} processes at once, more than ${PLACES}`,
      state.waiting.length !== 2 && `${state.waiting.length} turns waited, not two`,
      state.waiting.some((one) => one.note !== WAITS || one.begun) && `a waiting turn did not say "${WAITS}", or had begun: ${JSON.stringify(state.waiting)}`,
    ].filter(Boolean);
    need(!broken.length, broken.join('; '));

    // Signal 9 from outside, before the program did anything. Gives the turn's run: a message also starts afresh, as another run,
    // about a minute after its turn failed (agents/turn-wakes.ts againAt), and that is not the second try meant here.
    const endNext = async (tag, nth, known) => {
      const [one] = await until(() => (held.held(tag) === nth ? watch.programs().filter(({ pid }) => !known.has(pid)) : []), (list) => list.length === 1, `the one program of ${tag}, start ${nth}`);
      const run = (await call('agents.activity')).find((each) => each.agentId === team.claude.id)?.runId;
      need(run, `no run of ${tag} at its start ${nth}`);
      known.add(one.pid);
      process.kill(one.pid, 'SIGKILL');
      log(`  ${tag}: its program ${one.pid} (${one.name}) ended with signal 9 at start ${nth}`);
      return run;
    };
    const programsNow = () => new Set(watch.programs().map((one) => one.pid));
    let known = programsNow();
    held.want('claude-killed', 1);
    const once = turn('claude', 'claude-killed', team.claude);
    once.catch(() => {});
    await endNext('claude-killed', 1, known);
    finished(await once, 'claude-killed');
    need(starts('claude-killed') === 2, `claude-killed began ${starts('claude-killed')} times, not twice`);
    log('ended once: the turn began exactly once more and finished with the right files');

    known = programsNow();
    held.want('claude-killedtwice', 2);
    turn('claude', 'claude-killedtwice', team.claude).catch(() => {}); // it has no answer to give
    const run = await endNext('claude-killedtwice', 1, known);
    need(await endNext('claude-killedtwice', 2, known) === run, 'the second start was another run: the turn itself did not try again');
    await until(async () => starts('claude-killedtwice') > 2 || !(await call('agents.activity')).some((one) => one.runId === run), Boolean, 'the turn to end after its second program');
    need(starts('claude-killedtwice') === 2, 'after a second end the same turn began a third time');
    log('ended twice: the turn stopped there and did not begin a third time');

    // The end of the runtime, while a command runs that has put processes out of its reach.
    const dir = path.join(work, 'claude-left'), pidOf = (name) => Number(readFileSync(path.join(dir, `${name}.pid`), 'utf8'));
    const left = await hire('claude', 'Leaves things behind');
    turn('claude', 'claude-left', left).catch(() => {}); // the runtime ends under it
    await until(() => ['finished', 'session', 'orphan', 'running'].every((name) => pidOf(name) > 0), Boolean, 'the command that leaves things behind');
    const before = watch.look(), names = Object.fromEntries(['finished', 'session', 'orphan', 'running'].map((name) => [pidOf(name), name]));
    need(Object.keys(names).every((pid) => before.some((one) => one.pid === Number(pid))), `not all of ${JSON.stringify(names)} were seen from outside`);
    const asked = Date.now();
    running.child.stdin.end();
    need(await Promise.race([stopped().then(() => true), sleep(30_000)]), 'the runtime did not end within 30 s');
    const took = ((Date.now() - asked) / 1000).toFixed(1);
    let rest = watch.left();
    for (const end = Date.now() + 3000; rest.length && Date.now() < end; rest = watch.left()) await sleep(100);
    log(`the runtime ended after ${took} s with ${before.length - 1} processes of its own, ${watch.ever.size} in all since the five; still there: ${rest.map((one) => `${names[one.pid] ?? one.name} (${one.pid})`).join(', ') || 'none'}`);
    for (const one of rest) { try { process.kill(one.pid, 'SIGKILL'); } catch { /* gone */ } }
    need(!rest.length, `${rest.length} of what the runtime started stayed: ${rest.map((one) => names[one.pid] ?? one.name).join(', ')}`);
  } finally { watch.stop(); }
}

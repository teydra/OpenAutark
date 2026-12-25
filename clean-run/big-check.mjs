// The size rules of the automatic cleanup, written down on their own: nothing here is taken from the product's code.
// Pure: it judges what big.mjs saw, so it can be tried on made-up results (node big-check.mjs) without any app.
//   a run here: { id, ended, protect, real, before, after, stay, bytes }
//   ended: ms or null; protect: why none of it may go, or null; real: made by the app itself, not by the driver;
//   before / after: its steps before and after the round; stay: how many of them must never go; bytes: its size in the database
import { pathToFileURL } from 'node:url';

export const DAY = 24 * 3600 * 1000;
export const RULE = Object.freeze({ soft: 1_000_000_000, hard: 2_000_000_000, softDays: 7, hardDays: 3 });
const LEEWAY = 2_000_000; // bytes that other writing may move the database meanwhile
const HAIR = 200_000; // bytes that the turns of one round may write after the clean-up asked for the size: less than two made-up turns hold
const ORDER = 2 * 3600 * 1000; // runs side by side do not end in the order they began

const removable = (run) => run.ended !== null && !run.protect && run.after > run.stay;
const daysOld = (run, clock) => Math.round((clock - run.ended) / DAY * 100) / 100;

/** One round. clock: just before it began; clockEnd: after it. */
export function checkRound({ traceDays, clock, clockEnd, usedBefore, usedAfter, runs }, rule = RULE) {
  const wrong = []; const say = (run, why) => wrong.push({ run: run.id, days: run.ended === null ? null : daysOld(run, clockEnd), why });
  const kinds = { over30: { runs: 0, rows: 0 }, over7: { runs: 0, rows: 0 }, over3: { runs: 0, rows: 0 }, young: { runs: 0, rows: 0 } };
  let rows = 0; let biggest = 0; let youngest = -Infinity; let partial = 0;
  for (const run of runs) {
    const gone = run.before - run.after; if (gone <= 0) continue;
    rows += gone; if (removable(run)) partial += 1;
    if (traceDays === 0) say(run, 'traceDays is 0');
    if (run.protect) say(run, run.protect);
    if (run.after < run.stay) say(run, `only ${run.after} of ${run.stay} steps that must stay are left`);
    if (run.ended === null) { say(run, 'its turn has not ended'); continue; }
    const age = clockEnd - run.ended;
    const kind = traceDays > 0 && age > traceDays * DAY ? 'over30' : age > rule.softDays * DAY ? 'over7' : age > rule.hardDays * DAY ? 'over3' : 'young';
    kinds[kind].runs += 1; kinds[kind].rows += gone;
    if (kind === 'young') say(run, `younger than ${rule.hardDays} days`);
    if (kind === 'over7' || kind === 'over3') biggest = Math.max(biggest, run.bytes);
    if (!run.real) youngest = Math.max(youngest, run.ended);
  }
  const slack = Math.round(biggest * 1.3) + LEEWAY; // the run it is in goes whole, so it may end that much under the limit
  for (const [kind, limit] of [['over3', rule.hard], ['over7', rule.soft]]) {
    if (!kinds[kind].runs) continue;
    if (usedBefore < limit - LEEWAY) wrong.push({ why: `${kind}: went for size although only ${usedBefore} bytes were used, the limit is ${limit}` });
    if (usedAfter < limit - slack) wrong.push({ why: `${kind}: went on under the limit of ${limit}, down to ${usedAfter}` });
  }
  const older = runs.filter((run) => !run.real && removable(run) && run.ended < youngest - ORDER);
  if (older.length) wrong.push({ why: `not the oldest first: ${older.length} older runs are left`, first: older.slice(0, 3).map((run) => ({ run: run.id, days: daysOld(run, clock) })) });
  return { wrong, rows, kinds, slack, partial };
}

/** What still may go by the rules at this size. In bytes and runs. */
export function due({ traceDays, clock, used, runs }, rule = RULE) {
  const answer = { runs: 0, bytes: 0, first: [] }; if (traceDays === 0) return answer;
  for (const run of runs) {
    if (!removable(run)) continue; const age = clock - run.ended;
    if (!(age > traceDays * DAY || (age > rule.softDays * DAY && used > rule.soft) || (age > rule.hardDays * DAY && used > rule.hard))) continue;
    answer.runs += 1; answer.bytes += run.bytes; if (answer.first.length < 3) answer.first.push({ run: run.id, days: daysOld(run, clock) });
  }
  return answer;
}

/** When a stage came to rest nothing may be left that should have gone. clock: when the last round began. */
export function checkRest(state, rule = RULE) {
  const left = due(state, rule);
  return left.runs ? [{ why: `at rest with ${state.used} bytes used, ${left.runs} runs are left that should have gone`, first: left.first }] : [];
}

/** At rest, and over a limit by so little that a turn may have written it after the clean-up had asked for the size. Only then may one more round decide. */
export const onTheLine = (state, rule = RULE) => due(state, rule).runs > 0 && due({ ...state, used: state.used - HAIR }, rule).runs === 0;

/** That one more round: it has to take a made-up run for the size, and then the strict look at rest holds. facts: as for checkRound, with clock and usedAfter. */
export function checkLine({ traceDays, clock, clockEnd, usedAfter, runs }, rule = RULE) {
  const madeUp = runs.filter((run) => !run.real);
  const took = madeUp.filter((run) => run.before > run.after && run.ended !== null && clockEnd - run.ended > rule.hardDays * DAY && clockEnd - run.ended <= traceDays * DAY);
  return [...(took.length ? [] : [{ why: 'over the limit when the next round began, and it took nothing for the size' }]), ...checkRest({ traceDays, clock, used: usedAfter, runs: madeUp }, rule)];
}

// ---------------------------------------------------------------- tried on made-up results

function trial() {
  const clock = 100 * DAY; const say = []; let bad = 0;
  const run = (id, days, more = {}) => ({ id, ended: clock - days * DAY, protect: null, real: false, before: 75, after: 75, stay: 1, bytes: 130_000, ...more });
  const gone = (id, days, more = {}) => run(id, days, { after: 1, ...more });
  const base = { traceDays: 30, clock, clockEnd: clock + 30_000, usedBefore: 2_100_000_000, usedAfter: 1_999_950_000 };
  const good = [gone('a', 35), gone('b', 12), gone('c', 6), gone('d', 5.5), run('e', 4), run('f', 1), run('q', 20, { protect: 'newest 60 turns' })];
  const expect = (what, wrong, red) => { const ok = red ? wrong.length > 0 : wrong.length === 0; if (!ok) bad += 1; say.push(`${ok ? 'ok ' : 'BAD'} ${red ? 'red  ' : 'green'} ${what}${wrong.length ? `: ${wrong[0].why}` : ''}`); };
  const round = (change, runs = good, rule = RULE) => checkRound({ ...base, ...change, runs }, rule).wrong;
  const rest = (change, runs = good, rule = RULE) => checkRest({ traceDays: 30, clock, used: base.usedAfter, runs, ...change }, rule);
  expect('a proper size round', round({}), false);
  expect('and it is at rest under 2 GB', rest({}), false);
  expect('ON PURPOSE: the driver believes the limit were 1.5 GB', rest({}, good, { ...RULE, hard: 1_500_000_000 }), true);
  expect('ON PURPOSE: the driver believes the limit were 2.5 GB', round({}, good, { ...RULE, hard: 2_500_000_000 }), true);
  expect('went on far under 2 GB', round({ usedAfter: 1_900_000_000 }), true);
  expect('from 3 to 7 days although the database was under 2 GB', round({ usedBefore: 1_900_000_000, usedAfter: 1_899_000_000 }), true);
  expect('something younger than 3 days went', round({}, [...good, gone('y', 2.5)]), true);
  expect('the younger one before the older one', round({}, [gone('c', 5), run('b', 6)]), true);
  expect('3 to 7 days before what is over 7 days', round({}, [gone('c', 6), run('b', 9)]), true);
  expect('a step that must stay went', round({}, [gone('a', 35, { after: 0 })]), true);
  expect('a step of the newest 60 turns went', round({}, [gone('a', 35, { protect: 'newest 60 turns' })]), true);
  expect('anything at traceDays 0', round({ traceDays: 0 }, [gone('a', 35)]), true);
  expect('nothing at traceDays 0', round({ traceDays: 0 }, [run('a', 35)]), false);
  expect('over 7 days at 1.2 GB, down to 1 GB', round({ usedBefore: 1_200_000_000, usedAfter: 999_950_000 }, [gone('a', 9), run('b', 8)]), false);
  expect('over 7 days under 1 GB', round({ usedBefore: 900_000_000, usedAfter: 890_000_000 }, [gone('a', 9)]), true);
  expect('over 7 days left at rest over 1 GB', rest({ used: 1_200_000_000 }, [run('a', 9)]), true);
  expect('over 7 days left at rest under 1 GB', rest({ used: 990_000_000 }, [run('a', 9)]), false);
  expect('the last three days alone over 2 GB, all left', rest({ used: 2_300_000_000 }, [run('a', 2.9), run('b', 1)]), false);
  expect('over 3 days left at rest over 2 GB', rest({ used: 2_300_000_000 }, [run('a', 3.2)]), true);
  expect('over 30 days left at rest in a small one', rest({ used: 50_000_000 }, [run('a', 31)]), true);
  const near = (used, runs = good) => (onTheLine({ traceDays: 30, clock, used, runs }) ? [{ why: 'one more round decides' }] : []);
  expect('19,456 bytes over 2 GB at rest: still red by itself', rest({ used: 2_000_019_456 }), true);
  expect('19,456 bytes over 2 GB at rest: one more round decides', near(2_000_019_456), true);
  expect('19,456 bytes over 1 GB with one over 7 days: one more round decides', near(1_000_019_456, [run('a', 9)]), true);
  expect('300,000 bytes over 2 GB at rest: no further round, it stays wrong', near(2_000_300_000), false);
  expect('under 2 GB: nothing to decide', near(1_999_999_000), false);
  expect('over 30 days left: no further round, the size does not matter', near(2_000_019_456, [run('a', 31)]), false);
  const line = (change, runs) => checkLine({ ...base, usedBefore: 2_000_019_456, usedAfter: 1_999_900_000, ...change, runs });
  expect('that round took the next run', line({}, [gone('d', 4.2), run('e', 4)]), false);
  expect('that round took nothing', line({ usedAfter: 2_000_030_000 }, [run('d', 4.2), run('e', 4)]), true);
  expect('nothing taken, although the database is under the limit again', line({}, [run('d', 4.2), run('e', 4)]), true);
  expect('only one of the app\'s own turns went', line({}, [gone('own', 4.2, { real: true }), run('e', 4)]), true);
  expect('it took one and is still over the limit', line({ usedAfter: 2_000_010_000 }, [gone('d', 4.2), run('e', 4)]), true);
  console.log(say.join('\n')); console.log(bad ? `${bad} BAD` : `all ${say.length} as expected`); return bad;
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exit(trial() ? 1 : 0);

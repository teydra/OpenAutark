// Takes one check at a time out of the source, runs that check's test file and says whether it noticed. Puts the source back each time.
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
const app = process.argv[2];
const L = 'src/runtime/agents/removed-logs.ts', LT = 'test/unit/agents/removed-logs.test.ts';
const O = 'src/runtime/system/old-tmp.ts', OT = 'test/unit/system/old-tmp.test.ts';
const Q = 'src/runtime/compose/quiet-cleanup.ts', QT = 'test/unit/compose/quiet-cleanup.test.ts';
const D = 'src/runtime/compose/data-lifecycle.ts';
const R = 'src/runtime/system/remove-tree.ts', S = 'src/runtime/system/temp-uses.ts';
const U = 'src/runtime/db/upgrade.ts', UT = 'test/unit/repair/upgrade.test.ts';
const P = 'src/main/updates/resume-download.ts', PT = 'test/unit/main/update-download.test.ts';
const B = 'src/runtime/engines/claude/bodies.ts', BT = 'test/unit/engines/claude-bodies.test.ts';
const C = 'src/main/company-remove.ts', CT = 'test/unit/main/company-remove.test.ts';
const all = [
  ['logs: removal at least 14 days old', L, 'if (at > now - WAIT_MS || here', 'if (here', LT],
  ['logs: number in use again / folder there', L, 'here.some((name) => name === id || name.startsWith(`${id}-`))', 'false', LT],
  ['logs: a folder beside named company-2-x', L, '|| name.startsWith(`${id}-`))) return', ') || false) return', LT],
  ['logs: company-1 and company-10', L, 'name.toLowerCase().startsWith(`${own}-`)', 'name.toLowerCase().startsWith(own)', LT],
  ['logs: written after the company went', L, ' || newest >= company.at', '', LT],
  ['logs: written at the time of removal', L, 'newest >= company.at', 'newest > company.at', LT],
  ['logs: a transcript names another place', L, "return 'other';", 'continue;', LT],
  ['logs: no transcript names its place', L, "return named ? 'its own' : 'unknown';", "return 'its own';", LT],
  ['logs: a living folder gives the same name', L, ' || await livingFolder(name)', '', LT],
  ['logs: number given again while it read', L, 'if (!removed(dir, d.clock.now()).some((one) => one.owns(name) && one.at === company.at)) continue;', '', LT],
  ['logs: a transcript that is a link', L, ' || !(await fsp.lstat(file)).isFile()', '', LT],
  ['logs: a login that is a link', L, 'if (!(await fsp.lstat(home)).isDirectory() || !(await fsp.lstat(projects)).isDirectory()) return [];', '', LT],
  ['logs: a name cut by Claude Code', L, 'name.length < NAME_MAX && ', '', LT],
  ['logs wired: a found login stays', D, 'ownHome(account, homeRoots(s.paths)) && ', '', QT],
  ["logs wired: another person's login stays", D, ' && !sharedWithOthers(s.host?.app, account)', '', QT],
  ["logs wired: a login that is the person's alone, older than the record", D, '!sharedWithOthers(s.host?.app, account)', '!(s.host?.app && usedByAnotherPerson(s.host.app, account.home!))', QT],
  ['wired: stop', D, 'sweep.stop(); cleanup.stop();', 'sweep.stop();', QT],
  ['tmp: 7 days', O, ' && now - changed(stat) >= KEEP_MS', '', OT],
  ['tmp: when it was made or moved counts, not only its date', O, 'Math.max(stat.mtimeMs, stat.ctimeMs, stat.birthtimeMs)', 'stat.mtimeMs', OT],
  ['tmp: a repository stays', O, '!REPOSITORY.has(name) && ', '', OT],
  ['tmp: a bare repository stays', O, "'.jj', 'HEAD'", "'.jj'", OT],
  ['tmp: standing folders', O, 'STANDING.has(name) || ', '', OT],
  ["tmp: Antigravity's folder", O, "'agy', ", '', OT],
  ['tmp: links are no entries', O, ' || !(entry.isDirectory() || entry.isFile()) ||', ' ||', OT],
  ['tmp: only <data>/tmp', O, "temp !== path.join(data, 'tmp') || ", '', OT],
  ['tmp: the folder itself is a link', O, '!(await fsp.lstat(temp).catch(() => undefined))?.isDirectory()', '!(await fsp.stat(temp).catch(() => undefined))?.isDirectory()', OT],
  ['tmp: written to while it asked', O, ' || !(await settled(name)) || !on()) continue;', ' || !on()) continue;', OT],
  ['tmp: a big one comes last', O, 'if (!on()) slow.add(name);', '', OT],
  ['tmp: not all notes read in time', O, 'if (!said) return gone;', 'if (!said) { asked = true; continue; }', OT],
  ['uses: a pause while listing notes', S, '(active &&= going())', 'going()', OT],
  ['uses: not all notes read in time', S, 'if (!on()) return undefined;', '', OT],
  ['uses: the reading ends with the round', S, 'at < list.length && on();', 'at < list.length;', OT],
  ['uses: what was read is remembered', S, 'known.get(file)?.stamp !== stamp', 'true', OT],
  ['uses: a changed note is read again', S, 'known.get(file)?.stamp !== stamp', '!known.has(file)', OT],
  ['uses: a line that begins with the folder, as JSON', S, '/(?:tmp|temp)(?:dir|path)?(?!', '/(?<![\\p{L}\\p{N}])(?:tmp|temp)(?:dir|path)?(?!', OT],
  ['uses: a long name', S, 'const words = tokens(one).slice(0, WORDS)', 'const words = tokens(one)', OT],
  ['uses: a note that cannot be read', S, 'if (!absent(error)) throw error; known.delete(file);', '', OT],
  ['uses: a note that went meanwhile', S, 'if (!absent(error)) throw error; known.delete(file);', 'throw error;', OT],
  ["uses: a running turn's own file", S, 'for (const one of names) if (one.includes(id)) used.add(one);', '', OT],
  ['uses: a running turn names it', S, "look(steps.map((step) => step.data).join('\\n'));", '', OT],
  ['uses: a long turn names it late', S, 'read.set(id, after = steps.at(-1)!.seq);', 'read.set(id, after = steps.at(-1)!.seq); break;', OT],
  ['uses: a waiting turn counts', S, "IN ('queued', 'running')\"", "IN ('running')\"", OT],
  ['uses: other letters in a turn', S, 'const lower = text.toLowerCase();', 'const lower = text;', OT],
  ['uses: only the new steps are read again', S, '(read.get(id) ?? 0) - CHANGING', '0', OT],
  ['uses: a step that grew is read again', S, 'const CHANGING = 10;', 'const CHANGING = 0;', OT],
  ['uses: the running turns are asked for each time', S, 'for (const { id } of db.all<{ id: string }>(LIVE)) {', 'if (!read.size) for (const { id } of db.all<{ id: string }>(LIVE)) {', OT],
  ['uses: what is in use is not asked for again', S, 'if (used.has(name)) return true;', '', OT],
  ['uses: the closing app ends the look', S, 'if (!going()) return true;', '', OT],
  ['uses: a turn names it as a link', S, 'JSON.stringify(name).slice(1, -1), ...spellings(name)', 'JSON.stringify(name).slice(1, -1), name', OT],
  ['uses: waiting work', S, 'for (const { text } of db.all<{ text: string }>(WAITING)) look(text);', '', OT],
  ['uses: a part that waits, not one that ended', S, " WHERE s.status IN ('pending', 'queued', 'running')", '', OT],
  ["uses: a part's goal", S, " || ' ' || g.goal AS text", ' AS text', OT],
  ['uses: a wake', S, '  UNION ALL SELECT note FROM wakes WHERE note IS NOT NULL\n', '', OT],
  ['uses: a schedule', S, "  UNION ALL SELECT title || ' ' || payload FROM schedules WHERE active = 1\n", '', OT],
  ['uses: a schedule that is off', S, ' WHERE active = 1', '', OT],
  ['uses: a draft', S, "\n  UNION ALL SELECT text || ' ' || attachments FROM drafts", '', OT],
  ['uses: a chat names it', S, "'messages_fts', 'tasks_fts'", "'tasks_fts'", OT],
  ['uses: a task names it', S, "'messages_fts', 'tasks_fts'", "'messages_fts'", OT],
  ['uses: a name as the index holds it', S, '${foldText(one)', '${one', OT],
  ['uses: a name as a link holds it', S, '[...new Set([name, encodeURIComponent(name.toWellFormed())])];', '[name];', OT],
  ['uses: a note', S, "'memory', 'connectors'", "'connectors'", OT],
  ['uses: a connection', S, "'memory', 'connectors'", "'memory'", OT],
  ['uses: a skill and an agent\'s own', S, "['skills', 'agents', 'briefs']", "['briefs']", OT],
  ['uses: a brief', S, "['skills', 'agents', 'briefs']", "['skills', 'agents']", OT],
  ['uses: a setting', S, 'for await (const file of textFiles(d.paths.data, false, on)) files.add(file);', '', OT],
  ['uses: a script', S, '|[mc]?js|', '|', OT],
  ['uses: the state of an app', S, "'SELECT value AS text FROM kv', ", '', OT],
  ["uses: an agent's role", S, ", 'SELECT instructions AS text FROM agents'", '', OT],
  ["uses: a task's facts", S, 'SELECT ledger || ', "SELECT '' || ", OT],
  ["uses: a task's evidence", S, "coalesce(result, '')", "''", OT],
  ['uses: $TMPDIR', S, '(?:dir|path)?', '', OT],
  ['uses: a text of Windows PowerShell', S, "bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf16le' : 'utf8'", "'utf8'", OT],
  ['uses: packages say nothing', S, "entry.name !== 'node_modules' && ", '', OT],
  ['tree: another drive is not judged', R, 'if (stat.dev !== device) return false;\n    newest', 'newest', OT],
  ['tree: another drive is not emptied', R, 'if (stat.dev !== device) return false;\n    if (!stat', 'if (!stat', OT],
  ['tree: a mounted entry is not judged', R, 'await look(target, (await fsp.lstat(path.dirname(target))).dev)', 'await look(target, (await fsp.lstat(target)).dev)', OT],
  ['tree: a mounted entry is not emptied', R, 'device ??= (await fsp.lstat(path.dirname(target))).dev;', 'device ??= (await fsp.lstat(target)).dev;', OT],
  ['tree: a begun one is finished', R, 'name.startsWith(ASIDE)', 'false', OT],
  ['tree: last name before the deletion', R, 'await fsp.rename(target, aside); return aside;', 'return target;', OT],
  ['tree: nothing through a link', R, 'const stat = await fsp.lstat(target);', 'const stat = await fsp.stat(target);', OT],
  ['runner: once an hour', Q, 'if (this.last !== undefined && now >= this.last && now - this.last < EVERY_MS) return;', '', QT],
  ['runner: a clock set back', Q, 'now >= this.last && ', '', QT],
  ['runner: only a turn that ended', Q, "run.endedAt === undefined || run.status === 'running' || run.status === 'queued'", 'false', QT],
  ['runner: a call or short memory first', Q, 'if (this.d.busy()) return;', '', QT],
  ['runner: 20 s in all', Q, ' || this.d.clock.now() >= until', '', QT],
  ['runner: goes on where it stopped', Q, 'const from = this.next;', 'const from = 0;', QT],
  ['runner: the closing app begins nothing', Q, 'const going = (): boolean => !this.stopped && ', 'const going = (): boolean => ', QT],
  ['runner: an error is said once', Q, ' && !this.failed.has(step.name)', '', QT],
  ['copies: the update ran a week', U, 'clean?.migratedAt === undefined || now - clean.migratedAt < SETTLED_MS', 'clean?.migratedAt === undefined', UT],
  ['copies: the update finished', U, 'if (clean?.migratedAt === undefined || now', 'if (!clean || now', UT],
  ['copies: from before data was set aside', U, '\n    && setAside.every((when) => when < info.createdAt)', '', UT],
  ['copies: a clock that ran ahead', U, 'info.schema <= clean.schema', 'true', UT],
  ['copies: the newest clean one stays', U, 'const older = list.slice(at + 1)', 'const older = list.slice(at)', UT],
  ['updater: only when nothing newer was offered', P, 'if (!offered) void', 'void', PT],
  ['updater: the finished file goes at all', P, "updater.on('update-not-available'", "updater.on('nothing'", PT],
  ["turn files: a crash's go at the start", B, ' : entry.isFile() ? TURN_FILE : undefined', ' : undefined', BT],
  ['record: when the folder went', C, ', gone: deps.now()', '', CT],
];
const looks = all.map(([name, file, from]) => [name, readFileSync(path.join(app, file), 'utf8').split(from).length - 1]).filter(([, times]) => times !== 1);
for (const [name, times] of looks) console.log(`??    ${name}: found ${times} times`);
if (process.argv[3] === '--look') { console.log(`${all.length} texts, ${looks.length} not found exactly once`); process.exit(looks.length ? 1 : 0); }
if (looks.length) process.exit(1);

const run = (test) => {
  const r = spawnSync(process.execPath, ['--no-warnings', '--test', '--test-reporter=tap', '--test-timeout=60000', test], { cwd: app, encoding: 'utf8', timeout: 180_000, windowsHide: true });
  return { code: r.status, failed: [...`${r.stdout}`.matchAll(/^ *not ok \d+ - (.+)$/gm)].map((m) => m[1].slice(0, 110)) };
};
let missed = 0;
for (const test of new Set(all.map((one) => one[4]))) {
  const r = run(test);
  console.log(`${r.code === 0 ? 'green ' : 'RED   '} unchanged ${test} ${r.failed.join(' | ')}`);
  if (r.code !== 0) missed += 1;
}
for (const [name, file, from, to, test] of all) {
  const at = path.join(app, file);
  const before = readFileSync(at, 'utf8');
  writeFileSync(at, before.replace(from, () => to));
  let r;
  try { r = run(test); } finally { writeFileSync(at, before); }
  if (r.code === 0) missed += 1;
  console.log(`${r.code === 0 ? 'MISSED' : 'seen  '} ${name}${r.failed.length ? ` -> ${r.failed[0]}` : ''}`);
}
console.log(`${all.length} checks taken out, ${missed} problems`);
process.exitCode = missed ? 1 : 0;

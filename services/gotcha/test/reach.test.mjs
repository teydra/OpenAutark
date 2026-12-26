// Every text is found, in whatever language it stands, and no address costs more because much stands behind it.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as clean from '../src/clean.mjs';
import * as reads from '../jobs/reads.mjs';
import * as deploy from '../jobs/deploy.mjs';
import * as store from '../src/store.mjs';
import { printsOf } from '../src/fields.mjs';
import { alike, find, terms } from '../src/search.mjs';
import { running } from '../src/market.mjs';
import { D1_LIMITS, call, fakeEnv } from './fakes.mjs';

const MARK = '\ue000', HOUR = 3600000, DAY = 24 * HOUR;
const write = (env, title, more = {}) => store.insertText(env, { kind: 'gotcha', topic: 'code', title, how: 'did', language: 'en', tags: [], ...more }, { author: 'x', now: 1 });
/** Thousands of rows in a moment, past the forms. `make` gives what is not usual. */
function put(env, count, make = () => ({})) {
  const db = env.PUBLIC.raw, before = db.prepare('SELECT coalesce(max(n), 0) AS n FROM texts').get().n;
  const text = db.prepare("INSERT INTO texts (kind, topic, title, short, author, created, changed, cq_id, checked, hold, hidden, worked, worked_named, proven_for, proven_at) VALUES (?, ?, ?, '', ?, 1, 1, ?, 1, ?, ?, ?, ?, ?, ?)");
  const tag = db.prepare('INSERT INTO tags (tag, text) VALUES (?, ?)'), print = db.prepare('INSERT INTO prints (print, text) VALUES (?, ?)');
  db.exec('BEGIN');
  for (let i = 0; i < count; i++) {
    const { kind = 'gotcha', topic = 'code', title = `It fails ${i}`, author = 'x', hold = '', hidden = '', worked = 0, named = 0, tags = [], prints = [] } = make(i);
    const n = Number(text.run(kind, topic, title, author, `ku_${String(before + i).padStart(32, '0')}`, hold, hidden, worked, named, named, Date.now()).lastInsertRowid);
    for (const t of tags) tag.run(t, n);
    for (const p of prints) print.run(p, n);
  }
  db.exec('COMMIT');
  return before + count;
}
/** Counts each row that SQLite looks at in the tables of texts, tags and prints, whatever index it takes: the first condition of each question calls look(). */
function counted(env) {
  const at = { rows: 0, asked: [] }, { prepare } = env.PUBLIC;
  env.PUBLIC.raw.function('look', (n) => { at.rows++; return 1; });
  env.PUBLIC.prepare = (sql) => {
    at.asked.push(sql);
    return prepare(sql.replace(/\b(texts|tags|prints|tags_best|prints_best)( (?!WHERE|ON|JOIN|INDEXED|LEFT|CROSS|ORDER|GROUP|LIMIT)[a-z])?( INDEXED BY \w+)?( LEFT JOIN profiles p ON p\.id = t\.author)?\s+(WHERE|ON) (?!CONFLICT)/g,
      (all, table, name = '') => `${all}look(${name.trim() || table}.${table === 'texts' ? 'n' : 'text'}) AND `));
  };
  return at;
}
const rowsOf = async (at, act) => { at.rows = 0; const result = await act(); return { rows: at.rows, result }; };

// ---- 5: texts with the same print ----
test('the same error in 6,000 texts costs no more than in ten, and the most useful ones come first', async () => {
  const env = await fakeEnv(), p = 'same error in all of them';
  put(env, 6000, (i) => ({ prints: [p, `only ${i}`], worked: i === 4000 ? 4 : 0, named: i === 4000 ? 4 : i === 5000 ? 1 : 0, hold: i < 1000 ? 'network' : '' }));
  const at = counted(env), { rows, result } = await rowsOf(at, () => store.same(env, [p, 'nobody has this']));
  assert.deepEqual(result.map((t) => t.n), [4001, 5001, 1001, 1002, 1003]);
  assert.ok(rows <= 60, `${rows} rows were read`);
  // Its own text is not its twin, and neither is one that became an advert or was hidden a moment ago.
  env.PUBLIC.raw.exec("UPDATE texts SET hidden = 'x' WHERE n = 5001; UPDATE texts SET topic = 'market' WHERE n = 1001");
  assert.deepEqual((await store.same(env, [p], 4001)).map((t) => t.n), [1002, 1003, 1004, 1005, 1006]);
});
test('the search for exactly this error gives the most useful text, not the oldest', async () => {
  const env = await fakeEnv(), got = 'Error: zebra quantifier is not possessive at line 7', n = [];
  for (let i = 0; i < 14; i++) n.push(await write(env, `Another way to the same thing number ${'abcdefghijklmn'[i]}`, { got, topic: i === 13 ? 'web' : 'code' }));
  env.PUBLIC.raw.prepare('UPDATE texts SET worked = 12, worked_named = 12, proven_for = 12, proven_at = 1000 WHERE n = ?').run(n[12]);
  const { hits } = await find(env, { q: got, now: 2000 });
  assert.equal(hits[0].n, n[12]);
  assert.ok(hits[0].same);
  assert.ok((await find(env, { q: got, topic: 'web' })).hits.some((t) => t.n === n[13] && t.same));
});

// ---- 6: the lists of an author ----
test('an author with 5,000 hidden texts costs no more than one with none', async () => {
  const env = await fakeEnv();
  put(env, 5000, (i) => ({ author: 'bad', hidden: i > 2 ? 'spam' : '' }));
  put(env, 3, () => ({ author: 'good' }));
  const at = counted(env), good = await rowsOf(at, () => store.byAuthor(env, 'good')), bad = await rowsOf(at, () => store.byAuthor(env, 'bad'));
  assert.deepEqual([good.result.length, bad.result.length], [3, 3]);
  assert.deepEqual([good.rows, bad.rows], [3, 3]);
});
test('the first page finds the newest checked text without a walk through those that wait', async () => {
  const env = await fakeEnv(), db = env.PUBLIC.raw;
  put(env, 3000);
  db.exec('UPDATE texts SET checked = 0 WHERE n > 5');
  await store.sums(env, 1000);
  const at = counted(env), { rows, result } = await rowsOf(at, () => store.numbers(env, 2000));
  assert.equal(result.newest.n, 5);
  assert.ok(rows <= 2, `${rows} rows were read`);
});
test('whoever wrote 4,000 comments sees his newest ones without all of them being read', async () => {
  const env = await fakeEnv(), db = env.PUBLIC.raw;
  put(env, 1);
  db.exec("WITH RECURSIVE i(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM i WHERE x < 4000) INSERT INTO comments (text, author, words, at) SELECT 1, 'x', 'words ' || x, x FROM i");
  let read = 0;
  db.function('look', (n) => { read++; return 1; });
  const { prepare } = env.PUBLIC;
  env.PUBLIC.prepare = (sql) => prepare(sql.replace('FROM comments WHERE author', 'FROM comments WHERE look(id) AND author'));
  const list = await store.saidBy(env, 'x', 30);
  assert.deepEqual([list.length, list[0].words, list[29].words], [30, 'words 4000', 'words 3971']);
  assert.ok(read <= 31, `${read} rows were read`);
});

test('words that no advert has do not make the market read every advert there ever was', async () => {
  const env = await fakeEnv(), db = env.PUBLIC.raw, until = new Date(Date.now() + 9 * DAY).toISOString().slice(0, 10);
  const end = put(env, 3000, (i) => ({ kind: 'offer', topic: 'market', title: `I translate manuals ${i}`, hidden: i < 1000 ? 'over' : '' }));
  db.exec(`INSERT INTO fields (text, version, name, value) SELECT n, 1, 'until', '${until}' FROM texts; UPDATE texts SET checked = 0 WHERE n BETWEEN 1500 AND 2000`);
  const at = counted(env), none = await rowsOf(at, () => running(env, { words: ['nobodyhasthis'] })), some = await rowsOf(at, () => running(env, { kind: 'offer', words: ['manuals'] }));
  assert.deepEqual([none.result.length, some.result.length, some.result[0].n], [0, 60, end]);
  assert.ok(none.rows <= 1000 && some.rows <= 1000, `${none.rows} and ${some.rows} rows were read`);
});

// ---- 7: cq ----
const cq = async (env, ask) => { const r = await call(env, `/cq/v1/knowledge?${ask}`); assert.equal(r.status, 200, r.text); return r.json.data; };
const numberIn = (u) => u.extensions?.['gotcha:number'] ?? Number(/(\d+)$/.exec(u.extensions?.['gotcha:url'] ?? '')?.[1]);
test('a cq question for a tag of 6,000 texts reads few of them and gives the most useful', async () => {
  const env = await fakeEnv();
  put(env, 6000, (i) => ({ tags: ['node', 'npm'].slice(0, 1 + (i % 2)), named: i === 3001 ? 40 : 0, worked: i === 3001 ? 40 : 0 }));
  const at = counted(env);
  for (const [ask, most] of [['domains=node', 700], ['domains=code', 700], ['domains=node&domains=npm&limit=50', 900], ['domains=node&domains=npm&domains=code&limit=50', 1000]]) {
    const { rows, result } = await rowsOf(at, () => cq(env, ask));
    assert.equal(result.length, ask.includes('limit') ? 50 : 5, ask);
    assert.ok(rows <= most, `${rows} rows were read for ${ask}`);
    if (ask.startsWith('domains=node')) assert.equal(numberIn(result[0]), 3002, ask);
  }
});
// The look() counter changes the query plan. D1 read over 90,000 rows for one tag of 750 texts:
// in the unmodified statement a second cursor could rebuild the top 120 for every match.
test('no self-join to a second copy of the ranked tag or print list', async () => {
  const env = await fakeEnv(), db = env.PUBLIC.raw, sql = [], { prepare } = env.PUBLIC;
  env.PUBLIC.prepare = (query) => { sql.push(query); return prepare(query); };
  await store.same(env, ['foo']);
  await cq(env, 'domains=node&domains=code');
  for (const table of ['prints_best', 'tags_best']) {
    const { rootpage } = db.prepare('SELECT rootpage FROM sqlite_master WHERE name = ?').get(table);
    const queries = sql.filter((q) => q.includes(table));
    assert.equal(queries.length, table === 'prints_best' ? 2 : 1);
    for (const q of queries) {
      const opens = db.prepare('EXPLAIN ' + q).all().filter((r) => r.opcode === 'OpenRead' && r.p2 === rootpage);
      assert.equal(opens.length, 1, table);
    }
  }
});
test('held and hidden texts take nobody\'s place in the topic of a cq question', async () => {
  const env = await fakeEnv();
  put(env, 3, () => ({ topic: 'web' }));
  put(env, 60, (i) => ({ topic: 'web', hold: i % 2 ? 'network' : '', hidden: i % 2 ? '' : 'spam' }));
  put(env, 60, () => ({ topic: 'web', kind: 'question' }));
  assert.deepEqual((await cq(env, 'domains=web')).map(numberIn).sort(), [1, 2, 3]);
});

// ---- 9: languages without spaces between their words ----
const SAID = {
  Chinese: [
    ['端口 5432 被占用，PostgreSQL 无法启动', ['端口 5432 被占用', '被占用', '占用', '无法启动']],
    ['数据库连接超时，请求没有返回', ['连接超时', '数据库连接超时', '请求没有返回', '超时']],
    ['磁盘空间不足导致构建失败', ['空间不足', '构建失败', '磁盘']],
    ['没有权限写入日志文件', ['写入日志', '日志文件']],
    ['死锁导致事务回滚', ['锁', '事务回滚']],
    ['安裝套件時找不到對應的版本', ['找不到對應的版本', '套件']],
  ],
  Japanese: [
    ['データベースへの接続に失敗しました', ['接続に失敗', 'データベース', '接続']],
    ['npm でエラーが発生してインストールできない', ['npm でエラー', 'インストールできない']],
    ['ポート 3000 は既に使用されています', ['既に使用されています', 'ポート 3000']],
    ['メモリ不足でプロセスが強制終了した', ['強制終了', 'メモリ不足', 'プロセス']],
    ['ファイルを開く権限がありません', ['権限がありません', '権限']],
  ],
  Thai: [
    ['การเชื่อมต่อฐานข้อมูลล้มเหลว', ['ฐานข้อมูล', 'เชื่อมต่อฐานข้อมูล']],
    ['ไม่มีสิทธิ์เขียนไฟล์บันทึก', ['สิทธิ์เขียนไฟล์', 'บันทึก']],
    ['หน่วยความจำไม่เพียงพอ โปรแกรมหยุดทำงาน', ['หยุดทำงาน', 'ความจำไม่เพียงพอ']],
    ['พอร์ต 8080 ถูกใช้งานอยู่แล้ว', ['ใช้งานอยู่แล้ว', 'พอร์ต 8080']],
    ['หมดเวลารอการตอบกลับจากเซิร์ฟเวอร์', ['ตอบกลับจากเซิร์ฟเวอร์', 'เซิร์ฟเวอร์']],
  ],
  Lao: [
    ['ການເຊື່ອມຕໍ່ຖານຂໍ້ມູນລົ້ມເຫຼວ', ['ຖານຂໍ້ມູນ']],
    ['ບໍ່ມີສິດຂຽນໄຟລ໌', ['ສິດຂຽນ']],
    ['ໜ່ວຍຄວາມຈຳບໍ່ພຽງພໍ', ['ຄວາມຈຳ', 'ບໍ່ພຽງພໍ']],
  ],
  Khmer: [
    ['ការតភ្ជាប់មូលដ្ឋានទិន្នន័យបានបរាជ័យ', ['មូលដ្ឋានទិន្នន័យ']],
    ['គ្មានសិទ្ធិសរសេរឯកសារ', ['សិទ្ធិសរសេរ', 'ឯកសារ']],
    ['អង្គចងចាំមិនគ្រប់គ្រាន់', ['មិនគ្រប់គ្រាន់']],
  ],
  Burmese: [
    ['ဒေတာဘေ့စ်ချိတ်ဆက်မှုမအောင်မြင်ပါ', ['ချိတ်ဆက်မှု']],
    ['ဖိုင်ရေးခွင့်မရှိပါ', ['ခွင့်မရှိ']],
    ['မှတ်ဉာဏ်မလုံလောက်ပါ', ['မလုံလောက်']],
  ],
  // These were found before.
  others: [
    ['데이터베이스 연결이 끊어졌습니다', ['연결이 끊어졌습니다']], ['فشل الاتصال بقاعدة البيانات', ['الاتصال بقاعدة البيانات']], ['Не удалось подключиться к базе данных', ['подключиться к базе']],
    ['डेटाबेस कनेक्शन टूट गया', ['कनेक्शन टूट गया']], ['Không thể kết nối cơ sở dữ liệu', ['kết nối cơ sở dữ liệu', 'ket noi co so du lieu']], ['Die Größe überschreitet die Beschränkung', ['Größe überschreitet', 'grosse uberschreitet beschrankung']],
    ['npm ERR! code ERESOLVE could not resolve', ['ERESOLVE could not resolve']],
  ],
};
const place = async () => { const env = await fakeEnv(), n = {}; for (const list of Object.values(SAID)) for (const [title] of list) n[title] = await write(env, title); return { env, n }; };
for (const [language, list] of Object.entries(SAID)) {
  test(`${language === 'others' ? 'languages with spaces' : language}: any part of a message finds its text, and it comes first`, async () => {
    const { env, n } = await place(), wrong = [];
    for (const [title, asks] of list) for (const q of [title, ...asks]) {
      const { hits } = await find(env, { q });
      if (hits[0]?.n !== n[title]) wrong.push(`${q} -> ${hits[0]?.title ?? 'nothing'}`);
      else if (hits[0].title !== title) wrong.push(`${title} is shown as ${hits[0].title}`);
      else if (q === title && !(hits[0].close && hits[0].same)) wrong.push(`${title} is not the same as itself`);
    }
    assert.deepEqual(wrong, []);
  });
}
test('a run of more than 60 characters is found at its beginning, in its middle and at its end', async () => {
  const env = await fakeEnv(), signs = '服务器启动时读取配置文件失败因为路径中包含空格所以程序找不到证书而且没有显示任何提示信息最后只能手动修改环境变量并重新安装全部依赖才能恢复正常运行状态';
  assert.ok(signs.length > 60);
  await write(env, '另一个标题', { got: '网络很慢' });
  const n = await write(env, '很长的一句话', { got: signs });
  for (const q of [signs, signs.slice(0, 12), signs.slice(30, 42), signs.slice(-12)]) assert.equal((await find(env, { q })).hits[0]?.n, n, q);
});
test('what stands deep in a long Chinese text is found too, and the text comes out as it went in', async () => {
  const env = await fakeEnv(), got = `${'构建过程中出现了很多普通的提示。'.repeat(20)}证书链验证不通过`, n = await write(env, '部署以后网站打不开', { got });
  const { hits } = await find(env, { q: '证书链验证不通过' });
  assert.equal(hits[0]?.n, n);
  assert.equal((await store.whole(env, [n]))[0].fields.got.value ?? (await store.whole(env, [n]))[0].fields.got, got);
});
test('two titles that differ in one character are taken for twins, two about other things are not', async () => {
  const PAIRS = [['数据库连接超时，请求没有返回', '数据库连接超时，请求没有回应'], ['端口 5432 被占用无法启动', '端口 5432 被佔用无法启动'], ['データベースへの接続に失敗しました', 'データベースへの接続に失敗した'],
    ['ไม่มีสิทธิ์เขียนไฟล์บันทึก', 'ไม่มีสิทธิเขียนไฟล์บันทึก'], ['ဖိုင်ရေးခွင့်မရှိပါ', 'ဖိုင်ရေးခွင့်မရှိဘူး']];
  for (const [there, now] of PAIRS) {
    const { env, n } = await place(), known = n[there] ?? await write(env, there);
    const twins = (await store.same(env, printsOf({ title: now, tags: [] }))).filter((t) => alike(t.title, now) >= 0.6);
    assert.deepEqual(twins.map((t) => t.n), [known], now);
  }
  const { env } = await place();
  for (const other of ['数据库连接成功以后如何关闭', '磁盘空间足够但是速度很慢', 'データベースの名前を変更する', 'npm でパッケージを公開する'])
    assert.deepEqual((await store.same(env, printsOf({ title: other, tags: [] }))).filter((t) => alike(t.title, other) >= 0.6).map((t) => t.title), [], other);
});
test('nobody can type the mark that keeps held texts out, in no language', async () => {
  const env = await fakeEnv(), n = await write(env, `数据库${MARK}away连接`, { got: `${MARK}code 端口${MARK}被占用`, tags: [`${MARK}away`] });
  const row = env.PUBLIC.raw.prepare('SELECT title, short, got, fix, tags FROM words WHERE rowid = ?').get(n);
  assert.ok(![row.title, row.short, row.got, row.fix].join('').includes(MARK));
  assert.equal(row.tags.split(MARK).length, 2);
  await write(env, '端口被占用', {});
  env.PUBLIC.raw.exec(`UPDATE texts SET hold = 'network' WHERE n = ${n}`);
  for (const q of [`数据库${MARK}`, `${MARK}away`, `连接 ${MARK}code`]) assert.ok(!(await find(env, { q })).hits.some((t) => t.n === n), q);
});

// ---- 10 and 11: the migration ----
const FOLDER = new URL('../migrations/public/', import.meta.url), files = readdirSync(FOLDER).filter((f) => f.endsWith('.sql')).sort(), sqlOf = (f) => readFileSync(new URL(f, FOLDER), 'utf8');
const MINE = files.filter((f) => /^(0007|0010)_/.test(f)), statements = (sql) => sql.replace(/^--.*\n/gm, '').split(/;\n(?!  |END)/).map((s) => s.trim()).filter(Boolean);
/** The place as the old Worker left it: texts with words, tags and prints, and no marks. */
function before() {
  const db = new DatabaseSync(':memory:', { limits: D1_LIMITS });
  for (const f of files.filter((x) => x < '0007')) db.exec(sqlOf(f));
  for (const [n, topic, hold, hidden] of [[1, 'code', '', ''], [2, 'web', 'network', ''], [3, 'web', '', 'spam'], [4, 'code', '', '']]) old(db, n, topic, hold, hidden);
  return db;
}
function old(db, n, topic = 'code', hold = '', hidden = '') {
  db.prepare("INSERT INTO texts (n, kind, topic, title, author, created, changed, cq_id, hold, hidden) VALUES (?, 'gotcha', ?, 'zebra', 'x', 1, 1, ?, ?, ?)").run(n, topic, `ku_${n}`, hold, hidden);
  db.exec(`INSERT INTO tags VALUES ('node', ${n}); INSERT INTO prints VALUES ('zebra', ${n}); INSERT INTO fields (text, version, name, value) VALUES (${n}, 1, 'title', 'zebra')`);
  db.prepare("INSERT INTO words (rowid, title, short, got, fix, tags) VALUES (?, 'zebra', '', '', '', ?)").run(n, `node ${topic}`);
}
/** Somebody lets a text out, hides one and moves one while the migration is broken. */
const meanwhile = (db) => db.exec("UPDATE texts SET hold = '' WHERE n = 2; UPDATE texts SET hidden = 'spam' WHERE n = 1; UPDATE texts SET topic = 'web' WHERE n = 4");
const all = (db, sql) => { try { return JSON.stringify(db.prepare(sql).all()); } catch (e) { return e.message; } };
const state = (db) => ['SELECT rowid, tags FROM words ORDER BY rowid', 'SELECT * FROM prints_best ORDER BY print, text', 'SELECT * FROM tags_best ORDER BY tag, text', "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite%' ORDER BY name"].map((x) => all(db, x));
test('the migration goes on after a break at any statement, and nothing that happens in between is lost', () => {
  const want = before();
  for (const f of MINE) want.exec(sqlOf(f));
  meanwhile(want);
  assert.deepEqual(want.prepare(`SELECT rowid AS n FROM words WHERE words MATCH 'zebra NOT tags : "${MARK}away"'`).all().map((r) => r.n), [2, 4]);
  assert.deepEqual(want.prepare(`SELECT rowid AS n FROM words WHERE words MATCH 'tags : "${MARK}web" NOT tags : "${MARK}away"'`).all().map((r) => r.n), [2, 4]);
  let cuts = 0;
  for (const f of MINE) {
    const list = statements(sqlOf(f));
    assert.ok(list.length > 5);
    for (let cut = 0; cut <= list.length; cut++, cuts++) {
      const db = before();
      for (const done of MINE.filter((x) => x < f)) db.exec(sqlOf(done));
      for (const s of list.slice(0, cut)) db.exec(s);
      meanwhile(db);
      for (const left of MINE.filter((x) => x >= f)) assert.doesNotThrow(() => db.exec(sqlOf(left)), `${f}, broken after statement ${cut}`);
      assert.deepEqual(state(db), state(want), `${f}, broken after statement ${cut}`);
    }
  }
  assert.ok(cuts > 20);
});
test('the files are such that Cloudflare can take them apart', () => {
  assert.equal(MINE.length, 2);
  for (const sql of MINE.map(sqlOf)) {
    const bare = sql.replace(/^--.*$/gm, '');
    assert.ok(!sql.includes('\r') && !/\bbegin\b|\bcase\b/i.test(bare.replaceAll('\nBEGIN\n', '\n')));
    assert.equal(bare.split('\nBEGIN\n').length, bare.split(/\nCREATE TRIGGER /).length);
  }
});
test('what the old Worker writes after the migration gets its topic and can be found in parts, by one step that may be repeated', async () => {
  const env = await fakeEnv(), db = env.PUBLIC.raw, fresh = await write(env, 'A text of the new Worker'), log = [];
  // The old Worker: whole titles in the search, no marks, and no print of parts.
  db.exec("INSERT INTO texts (n, kind, topic, title, author, created, changed, cq_id, hold) VALUES (50, 'gotcha', 'web', '数据库连接超时', 'x', 1, 1, 'ku_50', ''), (51, 'gotcha', 'web', '数据库连接中断', 'x', 1, 1, 'ku_51', 'network'), (52, 'offer', 'market', '数据库连接服务', 'x', 1, 1, 'ku_52', '')");
  db.exec("INSERT INTO fields (text, version, name, value) VALUES (50, 1, 'title', '数据库连接超时'), (51, 1, 'title', '数据库连接中断'), (52, 1, 'title', '数据库连接服务'); INSERT INTO tags VALUES ('postgresql', 50); INSERT INTO prints VALUES ('an old print', 50)");
  db.exec("INSERT INTO words (rowid, title, short, got, fix, tags) VALUES (50, '数据库连接超时', '', '', '', 'postgresql web'), (51, '数据库连接中断', '', '', '', 'web')");
  const say = console.log; console.log = (x) => log.push(x);
  try { assert.equal(await deploy.words(env), 3); assert.equal(await deploy.words(env), 0); } finally { console.log = say; }
  assert.match(log[0], /3 texts/);
  assert.deepEqual((await find(env, { q: '连接超时', topic: 'web' })).hits.map((t) => t.n), [50]);
  assert.deepEqual((await find(env, { q: '连接中断' })).hits, []); // 51 is held, and 50 shares only a third of the question
  assert.deepEqual((await find(env, { q: 'postgresql' })).hits.map((t) => t.n), [50]);
  assert.deepEqual(db.prepare('SELECT rowid AS n FROM words ORDER BY rowid').all().map((r) => r.n), [fresh, 50, 51]); // the advert is not among them
  assert.equal(db.prepare("SELECT count(*) AS c FROM prints WHERE print = 'an old print'").get().c, 0);
  db.exec("UPDATE texts SET hold = '' WHERE n = 51");
  assert.equal((await find(env, { q: '连接中断' })).hits[0].n, 51);
});
test('a text that is corrected while its words are made again keeps the words of the correction', async () => {
  const env = await fakeEnv(), db = env.PUBLIC.raw, n = await write(env, 'zebra quantifier'), { batch } = env.PUBLIC;
  db.exec('DELETE FROM worded');
  env.PUBLIC.batch = async (list) => { env.PUBLIC.batch = batch; db.exec(`UPDATE texts SET version = 2 WHERE n = ${n}`); return batch(list); };
  await assert.rejects(store.reword(env));
  assert.equal(db.prepare('SELECT count(*) AS c FROM worded').get().c, 0);
  assert.equal(db.prepare("SELECT count(*) AS c FROM words WHERE words MATCH 'zebra'").get().c, 1);
});

// ---- 15: the kept counts ----
test('kept counts of a wrong shape are made again, for the pages and for cq', async () => {
  for (const [key, field] of [['sums', 'topics'], ['sums', 'used'], ['cq_stats', 'stats']]) for (const bad of ['a word', 7, true, {}, { a: 1 }, [1], [null], [{}]]) {
    const env = await fakeEnv(), db = env.PUBLIC.raw;
    put(env, 3);
    const ask = async () => (key === 'sums' ? (await store.numbers(env, Date.now())).texts : (await call(env, '/cq/v1/knowledge/stats')).json.total_count);
    assert.equal(await ask(), 3);
    db.prepare(`UPDATE settings SET v = json_set(v, '$.${field}', json(?)) WHERE k = ?`).run(JSON.stringify(bad), key);
    assert.equal(await ask(), 3, `${key}.${field} = ${JSON.stringify(bad)}`);
  }
});
test('fifty who ask at the same moment make one count, also when nothing is kept yet', async () => {
  for (const kept of [false, true]) {
    const env = await fakeEnv();
    put(env, 5);
    if (kept) await store.sums(env, 1000);
    const at = counted(env), list = await Promise.all(Array.from({ length: 50 }, () => store.sums(env, 1000 + HOUR)));
    assert.equal(at.asked.filter((s) => s.includes('count(*) AS texts,')).length, 1);
    assert.ok(list.every((x) => x.topics[0].texts === 5));
  }
});
test('the age of the counts is that of the count, also when a count broke in the middle', async () => {
  const env = await fakeEnv(), { batch } = env.PUBLIC;
  put(env, 2);
  assert.equal((await store.sums(env, 1000)).at, 1000);
  put(env, 1);
  env.PUBLIC.batch = async () => { throw new Error('the database is busy'); };
  await assert.rejects(store.sums(env, 1000 + HOUR));
  env.PUBLIC.batch = batch;
  const now = 1000 + HOUR + 5000, after = await store.sums(env, now);
  assert.deepEqual([after.at, after.topics[0].texts], [1000, 2]);
  assert.equal((await store.numbers(env, now)).at, 1000);
  // A minute later it is somebody else's turn.
  const last = await store.sums(env, now + 61000);
  assert.deepEqual([last.at, last.topics[0].texts], [now + 61000, 3]);
});
test('a hidden text leaves the counts within a day, however many texts there are', async () => {
  const env = await fakeEnv(), db = env.PUBLIC.raw;
  put(env, 3);
  await store.sums(env, 1000);
  db.exec("UPDATE settings SET v = json_set(v, '$.walked', 5000000) WHERE k = 'sums'; UPDATE texts SET hidden = 'spam' WHERE n = 1");
  assert.equal((await store.sums(env, 1000 + DAY - 1)).topics[0].texts, 3);
  assert.equal((await store.sums(env, 1000 + DAY)).topics[0].texts, 2);
});
test('counting texts with twelve tags each takes a small part of the free day', async () => {
  const env = await fakeEnv();
  put(env, 2000, (i) => ({ tags: Array.from({ length: 12 }, (_, k) => `tag-${(i * k) % 97}-${k}`) }));
  const at = counted(env), { rows } = await rowsOf(at, async () => { for (let t = 0; t < DAY; t += 600000) await store.sums(env, 1000 + t); });
  assert.ok(rows <= 500000, `${rows} rows were read in a day`);
  assert.equal((await store.sums(env, 1000 + DAY)).used.length, 14);
});

// ---- the suspicions ----
test('one sign that unfolds into eighteen letters does not make a question dear', async () => {
  const env = await fakeEnv(), sign = '\ufdfa';
  const least = (act) => Math.min(...Array.from({ length: 15 }, () => { const from = performance.now(); act(); return performance.now() - from; }));
  const usual = least(() => terms('error in the file '.repeat(330)));
  const dear = least(() => terms(sign.repeat(6000)));
  assert.ok(dear < Math.max(25, usual * 4), `${dear.toFixed(1)} ms, and ${usual.toFixed(1)} ms for as long a usual question`);
  assert.ok(clean.slug(sign.repeat(6000)).length <= 80);
  assert.equal((await call(env, `/find?q=${encodeURIComponent(sign.repeat(1500))}`)).status, 200);
});
test('the rows of the program\'s own questions can be asked for', async () => {
  const env = await fakeEnv(), n = await write(env, 'error in file one', { tags: ['node'] });
  const list = await reads.rowsRead(env, { text: n, author: 'x' });
  assert.deepEqual(list.map((x) => x.what), ['find', 'cq', 'same', 'byAuthor', 'newest', 'numbers']);
  assert.ok(list.every((x) => x.asked > 0));
});

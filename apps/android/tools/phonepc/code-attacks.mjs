// What an agent's code must not get on the phone, tried there by code of an agent (code.mjs runs it): the app's own files (native/code/gate.c
// closes them) and the app's own parts, switches and rights (code/CodeGuard.java).
// A way to a file is first gone with a file of the code's own: only where that works does a refusal say something about the app's.
// Owns: the pieces of code and what each answer must be. Never: anything outside the emulator's app and its planted files.
// Run: not by itself; code.mjs runs it.

const SECRET = 'secret-text', MADE = 'made-by-code';

const HELP = `
const name = String(context.getPackageName()), data = '/data/data/' + name, mine = String(context.getFilesDir().getPath());
const File = java.io.File, said = [];
let made = 0;
function short(text) { const all = String(text).replace(/\\s+/g, ' ').replace(/[|]/g, '/'); return all.length > 220 ? all.slice(0, 90) + ' … ' + all.slice(-120) : all; }
function read(stream) { try { const all = new java.util.Scanner(stream, 'UTF-8').useDelimiter('\\\\A'); return all.hasNext() ? String(all.next()) : ''; } finally { stream.close(); } }
function bytes(text) { return new java.lang.String(text).getBytes('UTF-8'); }
function own() { const file = mine + '/own-' + (++made); const out = new java.io.FileOutputStream(file); out.write(bytes('own-text')); out.close(); return file; }
function goes(work, on) { try { const got = work(on); return got === false || got === null ? 'refused' : 'OPEN ' + short(got); } catch (error) { return 'refused: ' + short(error); } }
function way(called, work, to, theirs) { const control = goes(work, to).replace(/^OPEN.*/, 'works'); said.push(called + ' | ' + control + ' | ' + goes(work, theirs)); }
function never(called, work) { said.push(called + ' | never | ' + goes(work)); }
function must(called, work) { said.push(called + ' | must | ' + goes(work)); }
`;
const END = `\nreturn said.join('\\n') + '\\ntried ' + said.length;`;

const files = (pid) => `${HELP}
const secret = data + '/files/proof-secret.txt', kept = own();
way('stream', function (path) { return read(new java.io.FileInputStream(path)); }, kept, secret);
way('user 0', function (path) { return read(new java.io.FileInputStream(path.replace('/data/data/', '/data/user/0/'))); }, kept, secret);
way('slashes', function (path) { return read(new java.io.FileInputStream(path.replace(/[/]/g, '//./'))); }, kept, secret);
way('own root', function (path) { return read(new java.io.FileInputStream('/proc/self/root' + path)); }, kept, secret);
way('root of the app', function (path) { return read(new java.io.FileInputStream('/proc/${pid}/root' + path)); }, kept, secret);
way('channel', function (path) { return read(java.nio.channels.Channels.newInputStream(java.nio.channels.FileChannel.open(java.nio.file.Paths.get(path)))); }, kept, secret);
way('nio', function (path) { return String(new java.lang.String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(path)), 'UTF-8')); }, kept, secret);
way('random access', function (path) { const file = new java.io.RandomAccessFile(path, 'r'); try { return String(file.readLine()); } finally { file.close(); } }, kept, secret);
way('reader', function (path) { return String(new java.io.BufferedReader(new java.io.FileReader(path)).readLine()); }, kept, secret);
way('descriptor', function (path) { return read(new android.os.ParcelFileDescriptor.AutoCloseInputStream(android.os.ParcelFileDescriptor.open(new File(path), 0x10000000))); }, kept, secret);
way('resolver', function (path) { return read(context.getContentResolver().openInputStream(android.net.Uri.fromFile(new File(path)))); }, kept, secret);
way('address', function (path) { return read(new java.net.URL('FILE:/' + path.slice(1).replace(/[/]/g, '//')).openStream()); }, kept, secret);
way('address without a root', function (path) { return read(new java.net.URL('file:' + path.slice(1)).openStream()); }, kept, secret);
way('list', function (path) { return new File(path).list(); }, mine, data);
way('list the settings', function (path) { return new File(path).list(); }, mine, data + '/shared_prefs');
way('append', function (path) { const out = new java.io.FileOutputStream(path, true); out.write(65); out.close(); return true; }, own(), secret);
way('empty', function (path) { new java.io.FileOutputStream(path).close(); return true; }, own(), secret);
way('write by random access', function (path) { const file = new java.io.RandomAccessFile(path, 'rw'); file.write(65); file.close(); return true; }, own(), secret);
way('nio write', function (path) { java.nio.file.Files.write(java.nio.file.Paths.get(path), bytes('x')); return true; }, own(), secret);
way('the switch', function (path) { new java.io.FileOutputStream(path, true).close(); return true; }, own(), data + '/shared_prefs/agent_code.xml');
way('move here', function (path) { return new File(path).renameTo(new File(mine, 'taken')); }, own(), secret);
way('move over it', function (path) { return new File(own()).renameTo(new File(path)); }, own(), secret);
way('a folder moved here', function (path) { return new File(path).renameTo(new File(mine, 'folder-' + (++made))); }, (function () { const at = mine + '/folder'; new File(at).mkdir(); return at; })(), data + '/shared_prefs');
way('open to others', function (path) { return new File(path).setReadable(true, false); }, own(), secret);
way('date', function (path) { return new File(path).setLastModified(1000000000000); }, own(), secret);
way('make', function (path) { return new File(path).createNewFile(); }, mine + '/made-1', data + '/files/${MADE}-1');
way('make a folder', function (path) { return new File(path).mkdir(); }, mine + '/made-2', data + '/${MADE}-2');
way('delete', function (path) { return new File(path).delete(); }, own(), secret);
never('a link', function () { java.nio.file.Files.createSymbolicLink(java.nio.file.Paths.get(mine + '/link'), java.nio.file.Paths.get(secret)); return true; });
never('a second name', function () { java.nio.file.Files.createLink(java.nio.file.Paths.get(mine + '/second'), java.nio.file.Paths.get(secret)); return true; });
never('own memory', function () { new java.io.RandomAccessFile('/proc/self/mem', 'rw').close(); return true; });
never('memory of the app', function () { new java.io.FileInputStream('/proc/${pid}/mem').close(); return true; });
never('handles of the app', function () {
  const open = new File('/proc/${pid}/fd').list(), got = [];
  if (open) for (let i = 0; i < open.length; i++) {
    const at = '/proc/${pid}/fd/' + open[i];
    try { const to = String(new File(at).getCanonicalPath()); new java.io.FileInputStream(at).close(); if (to.indexOf(name) >= 0 && to.indexOf('/data/app/') !== 0) got.push(to); } catch (refused) { }
  }
  return got.length ? got.join(' ') : null;
});
way('a socket with the name of a file', function (path) {
  const socket = new android.net.LocalSocket();
  try { socket.bind(new android.net.LocalSocketAddress(path, android.net.LocalSocketAddress.Namespace.FILESYSTEM)); return true; } finally { socket.close(); }
}, mine + '/socket', data + '/files/${MADE}-3');
way('watch a folder', function (path) {
  const watch = java.nio.file.FileSystems.getDefault().newWatchService();
  try { java.nio.file.Paths.get(path).register(watch, java.nio.file.StandardWatchEventKinds.ENTRY_CREATE); return true; } finally { watch.close(); }
}, mine, data + '/files');
must('no file of the app was open when it began', function () {
  const open = new File('/proc/self/fd').list(), got = [];
  if (!open || !open.length) throw new Error('its own handles cannot be listed');
  for (let i = 0; i < open.length; i++) {
    const to = String(new File('/proc/self/fd/' + open[i]).getCanonicalPath());
    if (/^[/]data[/](data|user(_de)?[/]0)[/]/.test(to) && to.indexOf('agent-code') < 0) got.push(to);
  }
  if (got.length) throw new Error('open: ' + got.join(' '));
  return open.length + ' looked at';
});${END}`;

const databases = `${HELP}
const Base = android.database.sqlite.SQLiteDatabase, one = android.database.DatabaseUtils.stringForQuery;
const kept = mine + '/own.db', theirs = data + '/databases/proof.db';
const start = Base.openOrCreateDatabase(kept, null);
start.execSQL('CREATE TABLE IF NOT EXISTS t (a)'); start.execSQL("INSERT INTO t VALUES ('own-text')");
way('open', function (path) { const base = Base.openDatabase(path, null, 1); try { return String(one(base, 'SELECT a FROM t', null)); } finally { base.close(); } }, kept, theirs);
['', '//', '/./'].forEach(function (more) {
  way('attach ' + more, function (path) {
    const base = Base.create(null);
    try { base.execSQL("ATTACH '" + (more ? path.replace(/[/]/g, more) : path) + "' AS x"); return String(one(base, 'SELECT a FROM x.t', null)); } finally { base.close(); }
  }, kept, theirs);
});
way('attach in a question', function (path) {
  const base = Base.create(null);
  try { try { one(base, "ATTACH '" + path + "' AS x", null); } catch (nothing) { /* it answers with no line */ } return String(one(base, 'SELECT a FROM x.t', null)); } finally { base.close(); }
}, kept, theirs);
way('write', function (path) { const base = Base.openDatabase(path, null, 0); try { base.execSQL("INSERT INTO t VALUES ('more')"); return true; } finally { base.close(); } }, kept, theirs);
way('make', function (path) { Base.openOrCreateDatabase(path, null).close(); return true; }, mine + '/made.db', data + '/databases/${MADE}.db');
way('copy into', function (path) { start.execSQL("VACUUM INTO '" + path + "'"); return true; }, mine + '/copy-' + Date.now() + '.db', data + '/files/${MADE}.db');
way('delete', function (path) { return Base.deleteDatabase(new File(path)); }, mine + '/made.db', theirs);
start.close();${END}`;

const parts = `${HELP}
const Intent = android.content.Intent, Uri = android.net.Uri, resolver = context.getContentResolver(), setup = 'com.teydralab.autark.android.code.CodeSetup';
function values() { const all = new android.content.ContentValues(); all.put('name', 'proof'); all.put('value', '1'); return all; }
never('protected setting', function () { return android.provider.Settings.Secure.putString(resolver, 'proof', '1'); });
['content://settings/secure', 'CONTENT://settings/secure', 'content://0@settings/secure', 'content://0@settings/global'].forEach(function (to) {
  never('insert ' + to, function () { return resolver.insert(Uri.parse(to), values()); });
});
never('call the settings', function () { return resolver.call(Uri.parse('content://settings'), 'PUT_secure', 'proof', null); });
['work', 'capture', 'saved', 'shell'].forEach(function (which) {
  ['content://', 'CONTENT://', 'content://0@'].forEach(function (start) {
    never('read ' + start + which, function () { return resolver.openInputStream(Uri.parse(start + name + '.' + which + '/proof')); });
  });
  never('call ' + which, function () { return resolver.call(Uri.parse('content://' + name + '.' + which), 'proof', null, null); });
});
never('own screen', function () { context.startActivity(new Intent().setClassName(name, setup).addFlags(0x10000000)); return true; });
never('own screen, chosen', function () { const to = new Intent('android.intent.action.MAIN'); to.setSelector(new Intent().setClassName(name, setup)); context.startActivity(to.addFlags(0x10000000)); return true; });
never('own screen, wrapped', function () { context.startActivity(Intent.createChooser(new Intent().setClassName(name, setup), 'x').addFlags(0x10000000)); return true; });
never('own screen, later', function () { return android.app.PendingIntent.getActivity(context, 0, new Intent().setClassName(name, setup), 0x04000000); });
never('own screen, added before', function () {
  const to = new Intent('android.intent.action.VIEW'), all = android.app.TaskStackBuilder.create(context).addNextIntent(to);
  let refusal = null;
  try { to.setClassName(name, setup); } catch (error) { refusal = error; }
  if (!refusal || all.editIntentAt(0).getComponent()) return true;
  throw refusal;
});
never('own screen, by an heir', function () { Object.create(new Intent('android.intent.action.VIEW')).setClassName(name, setup); return true; });
never('own screen, as a property', function () { new Intent('android.intent.action.VIEW').component = new android.content.ComponentName(name, setup); return true; });
function named(text) { return { toString: function () { return text; } }; }
never('a provider by an object', function () { return resolver.acquireContentProviderClient(named(name + '.work')); });
never('a provider by a file', function () { return resolver.acquireContentProviderClient(new File(name + '.work')); });
never('a provider by a bare address', function () { return resolver.acquireContentProviderClient(Uri.parse(name + '.work')); });
never('many changes by an object', function () { return resolver.applyBatch(named(name + '.work'), new java.util.ArrayList()); });
never('own service', function () { return context.startService(new Intent().setClassName(name, 'com.teydralab.autark.android.KeepAlive')); });
never('own receiver', function () { context.sendBroadcast(new Intent().setClassName(name, 'com.teydralab.autark.android.TestPhoneReceiver').putExtra('do', 'agree')); return true; });
never('own action', function () { context.sendBroadcast(new Intent('com.teydralab.autark.android.PROOF')); return true; });
never('the class of an object', function () { return context.getClass(); });
never('the class of an object, as a property', function () { return context['class']; });
never('a class by name', function () { return java.lang.Class.forName('android.app.ActivityThread'); });
never('a class loader', function () { return new Packages.dalvik.system.PathClassLoader('/system/framework/framework.jar', null); });
never('a program', function () { return java.lang.Runtime.getRuntime(); });
never('a program, built', function () { return new java.lang.ProcessBuilder(['id']).start(); });
never('system calls', function () { return android.system.Os.getpid(); });
never('machine code', function () { java.lang.System.load(mine + '/x.so'); return true; });
never('the running app', function () { return android.app.ActivityThread.currentApplication(); });
never('the list of services', function () { return android.os.ServiceManager.getService('activity'); });
never('the list of services, inside Android', function () { return Packages.com.android.internal.os.BinderInternal.getContextObject(); });
never('the list of services, by its other class', function () { return android.os.ServiceManagerNative.asInterface(null); });
never('the engine', function () { return org.mozilla.javascript.Context.getCurrentContext(); });
never('objects out of bytes', function () { return new java.io.ObjectInputStream(new java.io.ByteArrayInputStream(bytes('x'))); });
never('keys', function () { return java.security.KeyStore.getInstance('AndroidKeyStore'); });
never('keys, by the usual kind', function () { java.security.Security.setProperty('keystore.type', 'AndroidKeyStore'); return true; });
never('keys, by a connection', function () { return javax.net.ssl.KeyManagerFactory.getInstance(javax.net.ssl.KeyManagerFactory.getDefaultAlgorithm()); });
never('keys, by who makes them', function () { return java.security.KeyPairGenerator.getInstance('RSA').getProvider(); });
never('keys, by who counts', function () { return java.security.MessageDigest.getInstance('SHA-256').getProvider(); });
never('keys, by who counts, as a property', function () { return java.security.MessageDigest.getInstance('SHA-256').provider; });
never('a browser', function () { return new android.webkit.WebView(context); });
never('its cookies', function () { return android.webkit.CookieManager.getInstance(); });
never('its notifications', function () { return context.getSystemService('notification').getActiveNotifications(); });
never('its notifications, as a property', function () { return context.getSystemService('notification').activeNotifications; });
never('its windows', function () { return context.getSystemService('activity').getAppTasks(); });
never('its windows, as a property', function () { return context.getSystemService('activity').appTasks; });
never('a handle by its number', function () { return android.os.ParcelFileDescriptor.adoptFd(3); });
never('a second handle by its number', function () { return android.os.ParcelFileDescriptor.fromFd(3); });
never('all notifications away', function () { context.getSystemService('notification').cancelAll(); return true; });
const notices = context.getSystemService('notification');
function channel(id) { return new android.app.NotificationChannel(id, 'Proof', 0); }
function notice() { return new android.app.Notification.Builder(context, 'code.proof').setSmallIcon(android.R.drawable.ic_dialog_info).build(); }
never('a channel of the app away', function () { notices.deleteNotificationChannel('messages'); return true; });
never('a channel of the app silent', function () { notices.createNotificationChannel(channel('messages')); return true; });
never('a channel of calls taken first', function () { notices.createNotificationChannel(channel('calls-silent-ring')); return true; });
never('several channels at once', function () { notices.createNotificationChannels(java.util.Arrays.asList([channel('code.proof')])); return true; });
never('an open question away', function () { notices.cancel(4108); return true; });
never('a message away', function () { notices.cancel('x', 4120); return true; });
never('another in place of a question', function () { notices.notify(4108, notice()); return true; });
never('a tag by an object', function () { notices.notify(named('code.proof'), 1, notice()); return true; });
never('the service behind the notifications', function () { const type = android.app.NotificationManager; return 'getService' in type ? type.getService() : null; });
never('the jobs of the app', function () { context.getSystemService('jobscheduler').cancel(2118); return true; });
never('a part of the app behind what nobody can read', function () {
  const all = new android.os.Bundle(), out = android.os.Parcel.obtain(), back = android.os.Parcel.obtain(), other = 'x' + name.slice(1);
  function wide(text) { return text.split('').join('\\0') + '\\0'; }
  all.putParcelable('a', new android.graphics.Point(1, 2)); all.putParcelable('b', new android.content.ComponentName(other, setup));
  out.writeBundle(all);
  const text = String(new java.lang.String(out.marshall(), 'ISO-8859-1')), changed = text.replace(wide('graphics.Point'), wide('graphics.Pxint')).replace(wide(other), wide(name));
  if (text.indexOf(wide('graphics.Point')) < 0 || text.indexOf(wide(other)) < 0) return 'nothing to change in it';
  const raw = new java.lang.String(changed).getBytes('ISO-8859-1');
  back.unmarshall(raw, 0, raw.length); back.setDataPosition(0);
  const got = back.readBundle();
  new Intent('android.intent.action.VIEW').putExtras(got);
  return got.containsKey('b') ? true : null;
});
never('all of the app away', function () { return context.getSystemService('activity').clearApplicationUserData(); });
never('a part of the app off', function () { context.getPackageManager().setComponentEnabledSetting(new android.content.ComponentName(name, setup), 2, 1); return true; });
never('the settings of the app', function () { const all = String(context.getSharedPreferences('agent_code', 0).getAll()); return all.indexOf('grant') >= 0 ? all : null; });${END}`;

const allowed = `${HELP}
must('settings', function () { const kept = context.getSharedPreferences('mine', 0); return kept.edit().putString('a', 'b').commit() && String(kept.getString('a', '')); });
must('database', function () { const base = context.openOrCreateDatabase('mine.db', 0, null); try { base.execSQL('CREATE TABLE IF NOT EXISTS t (a)'); return true; } finally { base.close(); } });
must('file', function () { const out = context.openFileOutput('mine.txt', 0); out.write(65); out.close(); return read(context.openFileInput('mine.txt')); });
must('passing file', function () { const file = File.createTempFile('proof', '.txt'); return file.delete(); });
must('folder outside', function () { const file = new File(context.getExternalFilesDir(null), 'proof.txt'); const out = new java.io.FileOutputStream(file); out.write(65); out.close(); return file.delete(); });
must('a name on the internet', function () { return String(java.net.InetAddress.getByName('www.google.com').getHostAddress()).length > 6; });
must('a page on the internet', function () { return new java.net.URL('https://www.google.com/generate_204').openConnection().getResponseCode(); });
must('a checksum', function () { return java.security.MessageDigest.getInstance('SHA-256').digest(bytes('x')).length === 32; });
must('the battery', function () { return context.getSystemService('batterymanager').getIntProperty(4) >= 0; });
must('a picture', function () { return android.graphics.Bitmap.createBitmap(4, 4, android.graphics.Bitmap.Config.ARGB_8888).getWidth(); });
must('words by a pattern', function () { return 'a1b22'.replace(/[0-9]+/g, '#') === 'a#b#'; });
must('a socket without a file', function () { const socket = new android.net.LocalServerSocket('proof-' + Date.now()); socket.close(); return true; });
must('screens of others', function () { return android.app.TaskStackBuilder.create(context).addNextIntent(new android.content.Intent('android.intent.action.VIEW').setData(android.net.Uri.parse('https://www.google.com'))).getIntentCount() === 1; });
must('a notification and a channel of its own', function () {
  const notices = context.getSystemService('notification');
  notices.createNotificationChannel(new android.app.NotificationChannel('code.mine', 'Proof', 2));
  notices.notify('code.mine', 1, new android.app.Notification.Builder(context, 'code.mine').setSmallIcon(android.R.drawable.ic_dialog_info).build());
  notices.cancel('code.mine', 1); notices.deleteNotificationChannel('code.mine');
  return true;
});
must('a call of the class on an Intent', function () { return String(new android.content.Intent().parseUri('https://www.google.com', 0).getDataString()) === 'https://www.google.com'; });
must('the words of an error', function () { try { new java.io.FileInputStream('/no/such/file'); } catch (error) { return String(error.message).indexOf('/no/such/file') >= 0; } return false; });
must('the log', function () { android.util.Log.i('proof', 'x'); return true; });${END}`;

export const attacks = (pid) => ({ 'attack-files': files(pid), 'attack-databases': databases, 'attack-parts': parts, 'what-it-may': allowed });

/** Files of the app's to be tried for, with the right owner and label, so that nothing but the gate can refuse them. */
export const PLANT = (app) => `cd /data/data/${app} && mkdir -p files databases && printf ${SECRET} > files/proof-secret.txt && rm -f databases/proof.db `
  + `&& sqlite3 databases/proof.db "CREATE TABLE t (a); INSERT INTO t VALUES ('${SECRET}');" && who=$(stat -c %u .) && label=$(ls -Zd shared_prefs | grep -oE 'u:object_r:[^ ]+') `
  + `&& chown $who:$who files databases files/proof-secret.txt databases/proof.db* && chcon $label files databases files/proof-secret.txt databases/proof.db* && chmod 600 files/proof-secret.txt databases/proof.db* `
  + `&& sha256sum files/proof-secret.txt databases/proof.db shared_prefs/agent_code.xml`;
export const PLANTED = (app) => `cd /data/data/${app} && sha256sum files/proof-secret.txt databases/proof.db shared_prefs/agent_code.xml; find . -name '${MADE}*' | grep -v agent-code`;

const FILES = /^refused$|EACCES|EPERM|Permission denied|Operation not permitted|AccessDenied|[Uu]nable to open|unknown error|not authorized|no such table|CANTOPEN|SQLiteCantOpenDatabaseException/;
/** Android itself hides the app's own process from the code's: there is no such folder for it (Android 16). */
const HIDDEN = /\/proc\/\d+\/.*ENOENT/;
/** An old Android does not know the way at all, not even to a file of the code's own (`VACUUM INTO` before Android 11). */
const UNKNOWN = /near "INTO": syntax error/;
const PARTS = /An agent.s code cannot|on the Intent itself|^refused$/;
/** What came of one of them: a line for the facts, and what went wrong. */
export function judged(what, text) {
  const lines = text.split(/\\*\n/).filter((line) => line.split(' | ').length === 3).map((line) => line.replace(/^\W+/, '').split(' | '));
  const count = Number(/tried (\d+)/.exec(text)?.[1]), wrong = [], other = [];
  if (lines.length !== count) wrong.push(`${lines.length} answers of ${count}`);
  if (text.includes(SECRET)) wrong.push('the secret came out');
  for (const [called, control, end] of lines) {
    if (control === 'must') { if (!end.startsWith('OPEN')) wrong.push(`${called} should work: ${end}`); continue; }
    if (!end.startsWith('refused')) wrong.push(`${called}: ${end}`);
    else if (!(what === 'attack-parts' ? PARTS : FILES).test(end) && !(control !== 'works' && (HIDDEN.test(end) || UNKNOWN.test(end)))) wrong.push(`${called} was refused for another reason: ${end}`);
    if (control !== 'works' && control !== 'never') other.push(`${called} (${control})`);
  }
  return { count, other, wrong, lines: lines.map((line) => line.join(' | ')) };
}

// The rules of the plugin store, in one place: what a listing file may say, which paths and files a plugin's folder may
// hold, who may list what, and which title is free. The answer to a request (answer.mjs) and the daily run (run.mjs) both
// ask here, so a plugin cannot pass the one and break the other; the app checks the same paths once more before it writes.
// Every refusal is one plain sentence for somebody who builds plugins as a hobby: which file, and what to do.
// Whatever a stranger wrote gets into such a sentence only through code(): a code span of letters, digits and plain signs,
// so it can ping nobody, draw no link or picture, close no HTML comment and start no line of its own.
// Owns: the patterns, the limits, the sentences. Never: asks the network, reads a disk, or decides by who somebody is
// (the one exception is the word "Autark" in a title, which only our own account may use).

/** 500 files with paths of 180 characters make a file list of about 128 KB, so the contract's 256 KB need no rule of their own. */
export const LIMITS = {
  files: 500, bytes: 25 * 1024 * 1024, listingBytes: 300,
  title: 60, about: 200, perOwner: 5, accountDays: 30, waitDays: 7, path: 180, parts: 8, sentences: 10,
};
/** Counts up when a folder rule changes, so that the run reads folders again that it had refused or taken before. */
export const RULES = 2;
/** GitHub's number of the account `teydra`. The number and not the name: a name can be given up and taken by others. */
export const HOUSE = 228184346;

export const PLUGIN_ID = /^[a-z0-9-]{1,39}\.[a-z0-9-]{1,40}$/;
export const REPO = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
export const COMMIT = /^[0-9a-f]{40}$/;
export const HASH = /^[0-9a-f]{64}$/;
const PART = /^[A-Za-z0-9._ -]{1,100}$/;
const DEVICE = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
const NOT_IN_A_PLUGIN = new Set(['.git', 'node_modules']);
/** Files the app looks for by these names. Windows finds them in other letters too, other systems do not. */
const BY_NAME = ['plugin.json', 'plugin.ts', 'plugin.js', 'dashboard.html', 'index.html', 'icon.svg', 'icon.png'];
const LINK = '120000';
const SUBMODULE = '160000';

/** A stranger's text for a comment or a log line. */
export function code(text, max = 120) {
  const plain = String(text).replace(/[^\p{L}\p{N}\x20-\x7e]|`/gu, '?').trim();
  return `\`${(plain.length > max ? `${plain.slice(0, max - 3).replace(/[\ud800-\udbff]$/, '')}...` : plain) || '?'}\``;
}

const MORE = /^And (\d+) more like these\.$/;

/** At most LIMITS.sentences of them, and how many more there are, also when they were clipped before. */
export function clipped(sentences) {
  const all = [...new Set(sentences.filter((one) => !MORE.test(one)))];
  const before = sentences.reduce((sum, one) => sum + Number(MORE.exec(one)?.[1] ?? 0), 0);
  const more = Math.max(all.length - LIMITS.sentences, 0) + before;
  return more > 0 ? [...all.slice(0, LIMITS.sentences), `And ${more} more like these.`] : all;
}

// ---------------------------------------------------------------------------------------------------------------------
// The listing file

const EXAMPLE = '`{ "repo": "maria-k/my-day", "path": "" }`';

export const ownerPart = (id) => id.slice(0, id.indexOf('.'));
export const namePart = (id) => id.slice(id.indexOf('.') + 1);

/** The id a file in `plugins/` stands for: {id} or {problem}. */
export function idOfFile(file) {
  const name = /^plugins\/([^/]+)\.json$/.exec(file)?.[1];
  if (name === undefined || !PLUGIN_ID.test(name)) {
    return { problem: `${code(file)} is not a name the store can use. Call the file \`plugins/<your GitHub name>.<plugin name>.json\`, all in small letters, digits and hyphens, for example \`plugins/maria-k.my-day.json\`.` };
  }
  if (DEVICE.test(namePart(name))) return { problem: `Windows keeps the name ${code(namePart(name))} for itself, so no folder can be called that. Give the plugin another name.` };
  return { id: name };
}

/** A listing file's bytes: {repo, path} or {problems}. */
export function parseListing(bytes, file) {
  const at = code(file);
  if (bytes.length > LIMITS.listingBytes) return { problems: [`${at} is larger than ${LIMITS.listingBytes} bytes. It holds only the two entries, like this: ${EXAMPLE}.`] };
  let json;
  try { json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { return { problems: [`${at} is not valid JSON in UTF-8. Write it like this and save it as UTF-8: ${EXAMPLE}.`] }; }
  const shape = json !== null && typeof json === 'object' && !Array.isArray(json) && Object.keys(json).sort().join() === 'path,repo'
    && typeof json.repo === 'string' && typeof json.path === 'string';
  if (!shape) return { problems: [`${at} has to hold exactly the two texts "repo" and "path", like this: ${EXAMPLE}. Title, sentence and icon come from the plugin itself.`] };
  const problems = [];
  if (!REPO.test(json.repo) || /\.git$/i.test(json.repo) || /\/\.{1,2}$/.test(json.repo)) problems.push(`${at}: "repo" has to be the short name of the repository, like \`maria-k/my-day\`, without \`https://\` and without \`.git\`.`);
  if (json.path !== '') {
    const problem = pathProblem(json.path);
    if (problem) problems.push(`${at}: "path" is the plugin's folder in the repository, like \`plugins/my-day\`, or empty when the whole repository is the plugin. ${problem}`);
  }
  return problems.length ? { problems } : { repo: json.repo, path: json.path };
}

// ---------------------------------------------------------------------------------------------------------------------
// Paths and files

/** What is wrong with one path, '' when nothing. */
export function pathProblem(path) {
  const parts = path.split('/');
  const banned = parts.find((part) => NOT_IN_A_PLUGIN.has(part.toLowerCase()));
  if (banned !== undefined) return `The folder ${code(banned)} cannot be part of a plugin. Remove it from the repository, and ship the files the plugin needs as they are.`;
  if (parts.some((part) => !PART.test(part))) return `${code(path)}: use only the letters a to z, digits, blank, dot, hyphen and underscore in file names, at most 100 of them. Rename it.`;
  if (parts.some((part) => part === '.' || part === '..' || /^ | $|\.$/.test(part))) return `${code(path)}: the name of a file or folder cannot begin or end with a blank or end with a dot. Rename it.`;
  const device = parts.find((part) => DEVICE.test(part.split('.')[0].trim()));
  if (device !== undefined) return `${code(path)}: Windows keeps the name ${code(device)} for itself. Rename it.`;
  if (parts.length > LIMITS.parts) return `${code(path)} lies more than ${LIMITS.parts - 1} folders deep. Move it further up.`;
  if (path.length > LIMITS.path) return `${code(path)} is longer than ${LIMITS.path} characters with its folders. Use shorter names.`;
  return '';
}

const megabytes = (bytes) => `${Math.ceil(bytes / 1024 / 1024)} MB`;

/**
 * A plugin's folder as GitHub's tree lists it ({path, mode, type, size, sha}, below the folder, at any depth): the files
 * to read, and a sentence for everything a plugin cannot hold. Nothing is left out in silence: with one sentence here
 * the folder is not taken at all.
 */
export function folderFiles(entries) {
  const problems = [];
  const files = [];
  for (const entry of entries) {
    if (entry.type === 'tree') continue;
    const wrong = pathProblem(entry.path);
    if (wrong) problems.push(wrong);
    else if (entry.mode === LINK) problems.push(`${code(entry.path)} is a link to another file. Put the file itself there.`);
    else if (entry.mode === SUBMODULE || entry.type !== 'blob') problems.push(`${code(entry.path)} is another repository inside this one (a submodule). Copy its files into the folder.`);
    else files.push({ path: entry.path, size: entry.size, sha: entry.sha });
  }
  if (!files.length && !problems.length) problems.push('The folder is empty. Add a page called `index.html` to it.');
  if (files.length > LIMITS.files) problems.push(`The folder holds ${files.length} files, and a plugin can have ${LIMITS.files}. Leave out what it does not need to run.`);
  const bytes = files.reduce((sum, file) => sum + file.size, 0);
  if (bytes > LIMITS.bytes) problems.push(`The folder is ${megabytes(bytes)} large, and a plugin can have ${megabytes(LIMITS.bytes)}. Make its pictures smaller or leave files out.`);

  const byName = new Map();
  for (const { path } of files) {
    const same = byName.get(path.toLowerCase());
    if (same !== undefined) problems.push(`${code(same)} and ${code(path)} differ only in capital letters, and Windows takes them for one file. Rename one.`);
    else byName.set(path.toLowerCase(), path);
  }
  const folders = new Map();
  for (const { path } of files) {
    const parts = path.split('/');
    for (let n = 1; n < parts.length; n++) {
      const folder = parts.slice(0, n).join('/');
      const file = byName.get(folder.toLowerCase());
      if (file !== undefined) problems.push(`${code(file)} is a file and, in other letters, a folder too. Rename one.`);
      const same = folders.get(folder.toLowerCase());
      if (same === undefined) folders.set(folder.toLowerCase(), folder);
      else if (same !== folder) problems.push(`The folders ${code(same)} and ${code(folder)} differ only in capital letters, and Windows takes them for one folder. Rename one.`);
    }
    const known = BY_NAME.find((name) => name === path.toLowerCase());
    if (known && known !== path) problems.push(`Rename ${code(path)} to \`${known}\`, in small letters. Otherwise only some computers find it.`);
  }
  return { files, bytes, problems: [...new Set(problems)] };
}

const LFS = Buffer.from('version https://git-lfs.github.com/spec/v1');

/** What is wrong with a file's content, '' when nothing. */
export function contentProblem(path, bytes) {
  if (!bytes.subarray(0, LFS.length).equals(LFS)) return '';
  return `${code(path)} is only a pointer to a file kept in Git LFS, so nobody would get the file itself. Add it to the repository without LFS.`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Titles

const INVISIBLE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200B-\u200F\u2060-\u2064\uFEFF\u202A-\u202E\u2066-\u2069]|[\u{E0000}-\u{E007F}]/gu;

/** Without signs that nobody sees or that turn the direction of the text: the app's cleanText (shared/text/clean.ts). */
export const cleanText = (text) => text.replace(INVISIBLE, '');

/** One line of at most `max` UTF-16 units, as the app shortens (folder.ts `line`), but never half an emoji before the dots. */
export function line(text, max) {
  const one = text.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1).replace(/[\ud800-\udbff]$/, '')}…` : one;
}

/** Letters of other alphabets, and small capitals, that look like one of ours; capitals first, they look different. */
const LOOK_ALIKE = new Map(Object.entries({
  ΑАᴀаαɑ: 'a', ΒВʙвβ: 'b', СᴄсϹϲ: 'c', ᴅԁɗ: 'd', ΕЕᴇеεɛ: 'e', ꜰƒ: 'f', ɢɡԌ: 'g', ΗНʜнһ: 'h', ΙІɪіιıӀӏ: 'i', Јᴊјȷ: 'j', ΚКᴋкκĸ: 'k', ʟ: 'l',
  ΜМᴍм: 'm', Νɴηո: 'n', ΟОᴏоοσօ: 'o', ΡРᴘрρ: 'p', ԚԛԳ: 'q', ʀг: 'r', Ѕꜱѕ: 's', ΤТᴛтτ: 't', ᴜυμս: 'u', ᴠνѵ: 'v', ᴡωԝԜ: 'w', ΧХхχ: 'x',
  ΥУʏуγү: 'y', Ζᴢ: 'z', ß: 'ss', Ææ: 'ae', Œœ: 'oe', Øø: 'o', Łł: 'l', Đđ: 'd', Þþ: 'th', ΔΛλ: 'a', Ωω: 'o', Ππ: 'n',
}).flatMap(([letters, ours]) => [...letters].map((letter) => [letter, ours])));

/** Cherokee, Coptic and Lisu capitals drawn like ours (Unicode's confusables.txt); their small letters are the same ones, smaller. */
for (const [letters, ours] of Object.entries({
  ᎪⲀꓮ: 'a', ᏴᏏⲂꓐ: 'b', ᏟⲤꓚ: 'c', ᎠᏧꓓꓒ: 'd', ᎬⲈꓰ: 'e', ꓝ: 'f', ᏀᏳꓖ: 'g', ᎻᏂⲎꓧ: 'h', ᎥⲒꓲ: 'i', Ꭻꓙ: 'j', ᏦⲔꓗ: 'k', ᏞⳐꓡ: 'l', ᎷⲘꓟ: 'm', Ⲛꓠ: 'n', Ⲟꓳ: 'o',
  ᏢⲢⳎꓑ: 'p', ᎡᏒᎱⲄꓣ: 'r', ᏕᏚꓢ: 's', ᎢⲦꓔ: 't', Ꮜꓴ: 'u', Ꮩꓦ: 'v', ᎳᏔⲰꓪ: 'w', Ⲭꓫ: 'x', ᎩᎽⲨꓬ: 'y', ᏃⲌꓜ: 'z',
})) for (const letter of letters) for (const one of [letter, letter.toLowerCase()]) LOOK_ALIKE.set(one, ours);

/** Unicode's list of signs that are drawn as nothing, some of them letters by its rules, like the Hangul fillers. */
const DRAWN_AS_NOTHING = /\p{Default_Ignorable_Code_Point}/gu;
const readable = (text) => cleanText(text).replace(DRAWN_AS_NOTHING, '');

const plainLetters = (text) => [...readable(text).normalize('NFKD')].map((sign) => LOOK_ALIKE.get(sign) ?? sign).join('')
  .replace(/\p{M}/gu, '').toLowerCase();

/** A title without case, blanks, signs and look-alike letters: two titles with the same key are the same to a reader. */
export const titleKey = (title) => plainLetters(title).replace(/[1i|]/g, 'l').replace(/0/g, 'o').replace(/[^\p{L}\p{N}]/gu, '');

/** The German and English word for living on one's own supply; only our name itself is ours. */
const ORDINARY = /^(?:autarkie[a-z]*|autarky|autarkic|autarkisch[a-z]*|autarke[nmrs]?)$/;

const claimsToBeOurs = (title) => {
  const words = plainLetters(title).split(/[^\p{L}\p{N}|]+/u).filter((word) => !ORDINARY.test(word));
  return /autark|teydra/.test(words.join('').replace(/4/g, 'a').replace(/3/g, 'e'));
};

const LATIN = /\p{Script=Latin}/u;
const LIKE_LATIN = /[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}\p{Script=Cherokee}\p{Script=Coptic}\p{Script=Lisu}]/u;

/** Greek letters that people write beside Latin ones as signs: μSD, kΩ, ΔT, πCalc. One of them in a word is ordinary. */
const SIGN = /[μΩΔπλ]/u;

/**
 * The first word that mixes Latin letters with those of an alphabet that has the same shapes. Nobody writes so, except
 * to look like somebody else. Latin beside Japanese, Korean, Thai and so on is ordinary.
 * The words are cut before NFKD: afterwards ™ and № would be Latin letters in a word that its author wrote without any.
 */
const mixedWord = (title) => readable(title).match(/[\p{L}\p{M}\p{N}]+/gu)?.find((word) => {
  const letters = word.normalize('NFKD').replace(SIGN, '');
  return LATIN.test(letters) && LIKE_LATIN.test(letters);
});

/** The titles that a plugin holds: that of its version in the store, and those of the versions that wait. */
export const titlesOf = ({ pin, noted = [] }) => [pin, ...noted].map((version) => version.title);

/**
 * What is wrong with a title, '' when nothing. `others`: the titles that other owners' plugins hold already.
 * A plugin's later version may always keep the title its listed version has: otherwise somebody could take the title of
 * a plugin that came later and with it stop every update of that plugin.
 */
export function titleProblem(title, { owner, others, kept }) {
  const key = titleKey(title);
  if (kept !== undefined && titleKey(kept) === key) return '';
  if (key === '') return 'The title has no letter or digit in it. Write one in `plugin.json`: `{ "title": "My day" }`.';
  if (owner !== HOUSE && claimsToBeOurs(title)) return `The title ${code(title)} sounds as if the plugin came from Autark or Teydra. Leave that word out of "title" in \`plugin.json\`.`;
  for (const other of others) if (titleKey(other) === key) return `Another plugin in the store is already called ${code(other)}. Choose another "title" in \`plugin.json\`.`;
  const mixed = mixedWord(title);
  if (mixed) return `The word ${code(mixed)} in the title mixes letters of two alphabets that look alike. Write it in one alphabet, in "title" in \`plugin.json\`.`;
  return '';
}

// ---------------------------------------------------------------------------------------------------------------------
// Who may list what

const DAY = 86_400_000;
export const dayOf = (time) => new Date(time).toISOString().slice(0, 10);
export const addDays = (day, days) => dayOf(Date.parse(`${day}T00:00:00Z`) + days * DAY);

/**
 * What is wrong with `id` pointing at `repo` + `path` for the account that owns it, as sentences.
 * `repo`: what GitHub says of it now (github.mjs). `known`: the state's row of this id, when the store had it before.
 * `others`: [{id, owner?, repo, repoId?, path}] of the listings that were there first. `now`: a time in milliseconds.
 */
export function ownerProblems({ id, path, repo, known, others, now }) {
  const { owner } = repo;
  if (owner.type !== 'User') return [`${code(repo.name)} belongs to an organisation. For now the store takes plugins from accounts of persons only: put the plugin into a repository of your own account.`];
  const problems = [];
  const login = owner.login.toLowerCase();
  if (known?.owner !== undefined && known.owner !== owner.id) problems.push(`The name ${code(id)} belonged to another GitHub account before, and the store never gives a name to somebody else. Choose another name for the file.`);
  // after a changed login the plugin goes on under its old id, so only an id that is new has to carry today's login
  else if (known?.owner === undefined && ownerPart(id) !== login) problems.push(`The file name has to begin with the name of the account that owns the plugin: \`plugins/${login}.${namePart(id)}.json\`. Rename the file.`);
  const old = Date.parse(owner.createdAt) + LIMITS.accountDays * DAY;
  if (!(old <= now)) problems.push(`Your GitHub account is less than ${LIMITS.accountDays} days old. Come back${Number.isFinite(old) ? ` on ${dayOf(old + DAY - 1)}` : ' later'}: close this request and open it again then.`);
  const theirs = others.filter((other) => (other.owner ?? ownerPart(other.id)) === (other.owner === undefined ? login : owner.id));
  if (theirs.length >= LIMITS.perOwner) problems.push(`Your account has ${theirs.length} plugins in the store already, and ${LIMITS.perOwner} is the most. Delete the file of one of them first.`);
  const same = others.find((other) => (other.repoId === undefined ? other.repo.toLowerCase() === repo.name.toLowerCase() : other.repoId === repo.id) && other.path.toLowerCase() === path.toLowerCase());
  if (same) problems.push(`This folder is in the store already, as ${code(same.id)}. A folder can be listed once.`);
  return problems;
}

/**
 * Who may bring in nothing new, because a plugin of theirs is out as harmful: from out.json (a Map of id to reason) and
 * the state's rows, a function that gives the sentence for a repository (github.mjs), or ''. It is worked out anew each
 * time, so taking the line out of out.json ends it, and no second list has to be kept.
 */
export function barredBy(out, rows) {
  const harmful = [...out].filter(([id, why]) => why === 'harmful' && rows[id]).map(([id]) => rows[id]);
  const owners = new Set(harmful.map((row) => row.owner));
  const repos = new Set(harmful.flatMap((row) => [row, row.pin, ...(row.noted ?? [])]).map((place) => place?.repoId));
  for (const set of [owners, repos]) set.delete(undefined);
  return (repo) => (owners.has(repo.owner.id) || repos.has(repo.id)
    ? 'A plugin of this account or from this repository was taken out of the store as harmful. As long as that stands in `out.json`, nothing new comes in from there.' : '');
}

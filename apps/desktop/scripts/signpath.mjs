// Owns: the Windows release files SignPath signs – only Autark's own programs, each with one product name and version –
// and putting the signed ones back into the app folder, the installer and the update metadata.
// Never: submits a file of another project, accepts a file whose content changed, falls back to an unsigned file, publishes.
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const project = fileURLToPath(new URL('../', import.meta.url));
const work = path.join(project, 'dist', 'signpath');
const PRODUCT = 'Autark';
const INSTALLER = 'autark-windows-x64.exe';
const UNINSTALLER = 'uninstaller.exe';
const BROKER = 'broker/AutarkDesktopBroker.exe';
const unpacked = 'resources/app.asar.unpacked/resources';
/** Name in the signing request → place in the app folder. The uninstaller has none: it goes into the installer. */
export const OWN_FILES = {
  'Autark.exe': 'Autark.exe',
  [BROKER]: `${unpacked}/${BROKER}`,
  'broker/schedule/AutarkWakeHelper.exe': `${unpacked}/broker/schedule/AutarkWakeHelper.exe`,
  [UNINSTALLER]: null,
};

function headers(file) {
  const pe = file.length > 64 && file.readUInt16LE(0) === 0x5a4d ? file.readUInt32LE(60) : 0;
  if (!pe || pe + 200 > file.length || file.readUInt32LE(pe) !== 0x4550) throw new Error('Not a Windows program.');
  const optional = pe + 24;
  const security = optional + (file.readUInt16LE(optional) === 0x20b ? 112 : 96) + 4 * 8;
  return { checksum: optional + 64, security, at: file.readUInt32LE(security), size: file.readUInt32LE(security + 4) };
}

const isSigned = file => headers(file).size > 0;

/** The program without what signing adds: the certificate table, its entry in the header and the checksum. */
function withoutSignature(file) {
  const { checksum, security, at, size } = headers(file);
  if (size && at + size !== file.length) throw new Error('Data behind the signature.');
  const bare = Buffer.from(size ? file.subarray(0, at) : file);
  bare.fill(0, checksum, checksum + 4);
  bare.fill(0, security, security + 8);
  return bare;
}

/** Signing pads the program to 8 bytes with zeros; anything else that differs is another program. */
export function sameProgram(submitted, returned) {
  const before = withoutSignature(submitted), after = withoutSignature(returned), padding = after.length - before.length;
  return padding >= 0 && padding < 8 && after.subarray(0, before.length).equals(before) && after.subarray(before.length).every(byte => byte === 0);
}

export function requireSigned(name, submitted, returned) {
  if (!isSigned(returned)) throw new Error(`SignPath returned ${name} without a signature.`);
  if (!sameProgram(submitted, returned)) throw new Error(`${name} came back with other content than was submitted.`);
}

function versionInfo(file) {
  const { NtExecutable, NtExecutableResource, Resource } = require('resedit');
  const executable = NtExecutable.from(file, { ignoreCert: true });
  const resources = NtExecutableResource.from(executable);
  const [info] = Resource.VersionInfo.fromEntries(resources.entries);
  if (!info) throw new Error('No version information.');
  return { executable, resources, info };
}

export function requireIdentity(name, file, version) {
  const { info } = versionInfo(file);
  const languages = info.getAllLanguagesForStringValues();
  if (!languages.length) throw new Error(`${name} names no product.`);
  for (const language of languages) {
    const { ProductName, ProductVersion } = info.getStringValues(language);
    if (ProductName !== PRODUCT || ProductVersion !== version) throw new Error(`${name} names "${ProductName}" "${ProductVersion}", expected "${PRODUCT}" "${version}".`);
  }
}

/** electron-builder writes 1.2.3.0 into Autark.exe and 1.2.3-beta.4 into the installer; SignPath wants one value in all. */
function setProductVersion(file, version) {
  const { executable, resources, info } = versionInfo(file);
  for (const language of info.getAllLanguagesForStringValues()) info.setStringValues(language, { ProductVersion: version });
  info.outputToResourceEntries(resources.entries);
  resources.outputResource(executable);
  return Buffer.from(executable.generate());
}

async function put(file, data) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, data);
}

export async function requireExactly(dir, names) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  const found = entries.filter(entry => !entry.isDirectory()).map(entry => path.relative(dir, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/')).sort();
  const expected = [...names].sort();
  if (JSON.stringify(found) !== JSON.stringify(expected)) throw new Error(`Expected ${expected.join(', ')}; found ${found.join(', ') || 'nothing'}.`);
}

/** electron-builder's signing hook. SignPath signs outside the build, so the first build only hands the uninstaller out
 *  and the second takes the signed one in. */
export async function sign({ path: file, hash }) {
  if (hash !== 'sha256') throw new Error('The signed Windows build uses SHA256 only.');
  if (!path.basename(file).endsWith('__uninstaller.exe')) return;
  const step = process.env.AUTARK_SIGNPATH_STEP;
  if (step === 'collect') return put(path.join(work, 'own', UNINSTALLER), await readFile(file));
  if (step !== 'embed') throw new Error('AUTARK_SIGNPATH_STEP is collect or embed.');
  const signed = path.join(work, 'own-signed', UNINSTALLER);
  requireSigned(UNINSTALLER, await readFile(file), await readFile(signed));
  await copyFile(signed, file);
}

/** After the first build: the signing request, holding our own programs and nothing else. */
async function stageOwn(app, request, version) {
  const main = path.join(app, 'Autark.exe');
  await writeFile(main, setProductVersion(await readFile(main), version));
  for (const [name, place] of Object.entries(OWN_FILES)) if (place) await put(path.join(request, name), await readFile(path.join(app, place)));
  await requireExactly(request, Object.keys(OWN_FILES));
  for (const name of Object.keys(OWN_FILES)) {
    const file = await readFile(path.join(request, name));
    if (isSigned(file)) throw new Error(`${name} is signed already.`);
    requireIdentity(name, file, version);
  }
}

/** Before the second build. installer.nsh packs a second copy of the broker, from the project folder. */
export async function applyOwn(request, signed, app, projectDir) {
  await requireExactly(signed, Object.keys(OWN_FILES));
  const files = new Map();
  for (const name of Object.keys(OWN_FILES)) {
    const file = await readFile(path.join(signed, name));
    requireSigned(name, await readFile(path.join(request, name)), file);
    files.set(name, file);
  }
  for (const [name, place] of Object.entries(OWN_FILES)) if (place) await put(path.join(app, place), files.get(name));
  await put(path.join(projectDir, 'resources', BROKER), files.get(BROKER));
}

/** latest.yml names the installer's hash and size, and signing changed both. */
export function updateMetadata(yml, before, after) {
  const digest = file => createHash('sha512').update(file).digest('base64');
  let hashes = 0, sizes = 0;
  const next = yml
    .replace(/(\bsha512:\s*)(\S+)/g, (_, key, value) => {
      if (value !== digest(before)) throw new Error('latest.yml names another installer.');
      hashes++;
      return key + digest(after);
    })
    .replace(/(\bsize:\s*)(\d+)/g, (_, key, value) => {
      if (Number(value) !== before.length) throw new Error('latest.yml names another size.');
      sizes++;
      return key + after.length;
    });
  if (!hashes || !sizes) throw new Error('latest.yml names no hash or size.');
  return next;
}

async function finishInstaller(version) {
  const dist = path.join(project, 'dist'), file = path.join(dist, INSTALLER), signedDir = path.join(work, 'installer-signed');
  await requireExactly(signedDir, [INSTALLER]);
  const before = await readFile(file), after = await readFile(path.join(signedDir, INSTALLER));
  requireSigned(INSTALLER, before, after);
  requireIdentity(INSTALLER, after, version);
  const yml = path.join(dist, 'latest.yml'), next = updateMetadata(await readFile(yml, 'utf8'), before, after);
  await writeFile(file, after);
  const { buildBlockMap } = require('app-builder-lib/out/targets/blockmap/blockmap.js');
  await buildBlockMap(file, 'gzip', `${file}.blockmap`);
  await writeFile(yml, next);

  // The installer must hold the app folder byte for byte, the signed uninstaller, and the signed broker twice:
  // in the app folder and beside install.ps1.
  const { bindInstaller } = await import('./windows-installer-content.mjs');
  const { peFiles } = await import('./windows-signing.mjs');
  const sha256 = data => createHash('sha256').update(data).digest('hex');
  const programs = [];
  const content = await bindInstaller(path.join(dist, 'win-unpacked'), file, null, async dir => {
    for (const program of await peFiles(dir)) programs.push(sha256(await readFile(program)));
    return [];
  });
  const uninstaller = sha256(await readFile(path.join(work, 'own-signed', UNINSTALLER)));
  const broker = sha256(await readFile(path.join(work, 'own-signed', BROKER)));
  if (!programs.includes(uninstaller)) throw new Error('The installer does not hold the signed uninstaller.');
  if (programs.filter(hash => hash === broker).length !== 2) throw new Error('The installer does not hold the signed broker twice.');
  await put(path.join(work, 'evidence', 'installer.json'), JSON.stringify({ version, sha256: sha256(after), bytes: after.length,
    uninstaller, broker, applicationFiles: Object.keys(content.applicationFiles).length, applicationBytesMatch: content.bytesMatch }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const { version } = JSON.parse(await readFile(path.join(project, 'package.json'), 'utf8'));
  const app = path.join(project, 'dist', 'win-unpacked');
  if (process.argv[2] === 'stage') await stageOwn(app, path.join(work, 'own'), version);
  else if (process.argv[2] === 'apply') await applyOwn(path.join(work, 'own'), path.join(work, 'own-signed'), app, project);
  else if (process.argv[2] === 'finish') await finishInstaller(version);
  else throw new Error('Usage: signpath.mjs stage | apply | finish');
}

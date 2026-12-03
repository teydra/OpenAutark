// Owns: the normal packaging CLI plus static NSIS extraction for local Windows builds and, on a Mac, the AX helper build first.
// Never: disables security checks, bypasses a failed CRC, or changes the installed app/profile.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { enableStaticUninstaller } from './nsis-build.mjs';

// 03.12.2026: a signed build (a Windows certificate, an ad-hoc or Developer ID Mac signature) comes only from the commit of the
// release tag vX.Y.Z (X.Y.Z = package.json) and only when that commit is an ancestor of origin/main; it fails closed before any
// signing setting is read or anything is built. A plain `npm run package` for a test build is not a release and passes.
if (process.env.AUTARK_WINDOWS_SIGNING || process.env.AUTARK_MAC_SIGNING) {
  const { requireMainAncestor } = await import('./require-main-ancestor.mjs');
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  requireMainAncestor({ cwd: fileURLToPath(new URL('.', import.meta.url)), tag: `v${version}` });
}
if (process.platform === 'win32') enableStaticUninstaller(createRequire(import.meta.url));
if (process.env.AUTARK_WINDOWS_SIGNING) {
  // 'azure': Artifact Signing on the CI runner. 'certum' (16.11.2026): a certificate in this PC's store (windows-signing-config.cjs).
  if (!['azure', 'certum'].includes(process.env.AUTARK_WINDOWS_SIGNING) || process.platform !== 'win32') throw new Error('Expected a Windows signing runner: AUTARK_WINDOWS_SIGNING is azure or certum.');
  if (process.argv.some(arg => arg === '-c' || arg.startsWith('--config') || arg.startsWith('-c.'))) throw new Error('Signed builds use the reviewed Windows signing configuration.');
  process.argv.push('--config', fileURLToPath(new URL('./windows-signing-config.cjs', import.meta.url)));
  const require = createRequire(import.meta.url);
  const config = require('./windows-signing-config.cjs');
  const { prepareNsisTools } = await import('./windows-nsis-tools.mjs');
  await prepareNsisTools({ config, projectDir: fileURLToPath(new URL('../', import.meta.url)) });
}
if (process.env.AUTARK_MAC_SIGNING) {
  // 'developer-id': certificate + notarization; 'adhoc': hardened-runtime test build (mac-signing-config.cjs).
  if (process.platform !== 'darwin') throw new Error('Expected a macOS runner: AUTARK_MAC_SIGNING needs macOS.');
  if (process.env.AUTARK_WINDOWS_SIGNING) throw new Error('Sign one platform at a time.');
  if (process.argv.some(arg => arg === '-c' || arg.startsWith('--config') || arg.startsWith('-c.'))) throw new Error('Signed builds use the reviewed macOS signing configuration.');
  process.argv.push('--config', fileURLToPath(new URL('./mac-signing-config.cjs', import.meta.url)));
}
// 24.11.2026 (Felix, Juri): a package built on a Mac carries the AX control helper (apps/mac-steuerung). It is built here,
// before electron-builder, so every Mac package has it – a missing helper fails the package instead of shipping a Mac that
// cannot be operated. resources/computer/darwin/ stays out of git.
if (process.platform === 'darwin') {
  const { execFileSync } = await import('node:child_process');
  execFileSync(process.execPath, [fileURLToPath(new URL('./build-mac-helper.mjs', import.meta.url))], { stdio: 'inherit' });
}
await import('electron-builder/cli.js');

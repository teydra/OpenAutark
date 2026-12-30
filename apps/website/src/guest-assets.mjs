// What the guest page (/meet/3) takes from the app beside its modules: a module with its types stripped, the app's own styles
// and icons, the list of public relays, and the two libraries it needs, Preact and noble (vendor/noble holds the npm files
// as they are, a test compares them with the app's). build.mjs writes them; the app's browser test serves the very same files.
// Owns: that list and the rewriting. Never: a second copy of the app's look – it is read from apps/desktop at each build.

import { readFile, readdir } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';

const ICONS = ['microphone', 'microphone-slash', 'speaker-high', 'speaker-slash', 'video-camera', 'video-camera-slash', 'monitor-arrow-up', 'chat-circle', 'phone-disconnect', 'info', 'dots-three', 'x', 'caret-down'];

/** A desktop module as the browser loads it from /meet/3/<module>.js. `version`: the desktop version these sources are,
 * put where they ask for __APP_VERSION__ (the app's own build does the same). JSON is a module there: not every browser imports it. */
export function guestModule(source, module, version) {
  const up = '../'.repeat(module.split('/').length - 1);
  const code = stripTypeScriptTypes(source).replaceAll(".ts'", ".js'")
    .replaceAll(".json' with { type: 'json' }", ".js'").replaceAll("from '@noble/", `from '${up}vendor/noble/`)
    .replaceAll("from 'preact'", `from '${up}vendor/preact.js'`).replaceAll("from 'preact/hooks'", `from '${up}vendor/hooks.js'`);
  return version ? code.replaceAll('__APP_VERSION__', JSON.stringify(version)) : code;
}

/** Every other file of /meet/3 by its path there. `root`: apps/website. */
export async function guestAssets(root) {
  const read = (file) => readFile(join(root, file), 'utf8');
  const styles = (name) => read(`../desktop/src/ui/styles/${name}.css`);
  const files = {
    'app.css': (await Promise.all([styles('tokens'), styles('base'), styles('loader'), styles('meeting'), read('src/assets/meet.css')])).join('\n'),
    'vendor/preact.js': await read('src/vendor/preact/preact.js'),
    'vendor/hooks.js': (await read('src/vendor/preact/hooks.js')).replace('from"preact"', 'from"./preact.js"'),
    'vendor/LICENSE': await read('src/vendor/preact/LICENSE'),
    'shared/link/find/relays-v1.js': `export default ${(await read('../desktop/src/shared/link/find/relays-v1.json')).trim()};\n`,
  };
  for (const name of await readdir(join(root, 'src/vendor/noble'), { recursive: true })) {
    const file = name.replaceAll('\\', '/');
    const up = '../'.repeat(file.split('/').length - 1);
    if (/(\.js|LICENSE)$/.test(file)) files['vendor/noble/' + file] = (await read('src/vendor/noble/' + file)).replaceAll("from '@noble/", `from '${up}`);
  }
  for (const name of ICONS) files[`icons/${name}.svg`] = await read(`../desktop/assets/icons/${name}.svg`);
  return files;
}

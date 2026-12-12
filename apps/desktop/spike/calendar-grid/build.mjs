// Builds the three spike pages into dist/ and prints each one's JS + CSS size (minified, gzip).
// Libraries come from SPIKE_MODULES (a node_modules folder outside the app: the spike adds nothing to package.json).
//   npm i @fullcalendar/preact@7.1.5 temporal-polyfill@1.0.9 @event-calendar/build@5.23.0 preact@10.29.8 esbuild@0.28.2
import { createRequire } from 'node:module';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const modules = process.env.SPIKE_MODULES ?? join(here, 'node_modules');
const esbuild = createRequire(join(modules, 'x.js'))('esbuild');
const out = join(here, 'dist');
mkdirSync(out, { recursive: true });

const base = { bundle: true, minify: true, format: 'iife', target: 'chrome120', nodePaths: [modules], loader: { '.css': 'css' }, jsx: 'automatic', jsxImportSource: 'preact', logLevel: 'warning', legalComments: 'none' };
const gz = (file) => gzipSync(readFileSync(file)).length;

for (const name of ['own', 'fc', 'ec']) {
  await esbuild.build({ ...base, entryPoints: [join(here, name === 'ec' ? 'ec.ts' : `${name}.tsx`)], outfile: join(out, `${name}.js`) });
  writeFileSync(join(out, `${name}.html`), `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1"><title>${name} – calendar grid spike</title>${name === 'ec' ? '<link rel="stylesheet" href="ec-lib.css">' : ''}<link rel="stylesheet" href="${name}.css"></head><body>${name === 'ec' ? '<script src="ec-lib.js"></script>' : ''}<script src="${name}.js"></script></body></html>\n`);
  console.log(`${name}: page js ${gz(join(out, `${name}.js`))} B gzip, css ${gz(join(out, `${name}.css`))} B gzip`);
}

// EventCalendar's standalone bundle carries every plugin (timeline and resource views too).
copyFileSync(join(modules, '@event-calendar/build/dist/event-calendar.min.js'), join(out, 'ec-lib.js'));
copyFileSync(join(modules, '@event-calendar/build/dist/event-calendar.min.css'), join(out, 'ec-lib.css'));
console.log(`ec library (standalone bundle): js ${gz(join(out, 'ec-lib.js'))} B, css ${gz(join(out, 'ec-lib.css'))} B (gzip)`);

// The library alone (no shared page code): what the app would ship more. Preact is already in the app.
const libs = {
  fc: `import F from '@fullcalendar/preact'; import a from '@fullcalendar/preact/themes/classic'; import b from '@fullcalendar/preact/daygrid'; import c from '@fullcalendar/preact/timegrid'; import d from '@fullcalendar/preact/list'; import e from '@fullcalendar/preact/interaction'; import '@fullcalendar/preact/skeleton.css'; import '@fullcalendar/preact/themes/classic/theme.css'; import '@fullcalendar/preact/themes/classic/palette.css'; window.x=[F,a,b,c,d,e];`,
};
for (const [name, code] of Object.entries(libs)) {
  await esbuild.build({ ...base, stdin: { contents: code, resolveDir: here, loader: 'js' }, external: ['preact', 'preact/*'], outfile: join(out, `lib-${name}.js`) });
  console.log(`${name} library only: js ${gz(join(out, `lib-${name}.js`))} B, css ${gz(join(out, `lib-${name}.css`))} B (gzip)`);
}

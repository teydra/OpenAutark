// Bundles the shell of the iPhone app (shell-worker.mjs with just-bash and isomorphic-git) so that no node_modules go into the app:
//   npm ci --ignore-scripts && node build.mjs <new folder> [--test]
// The folder gets shell-worker.mjs and its chunks, loaded only when a line needs them. --test adds shell.test.mjs as plain JavaScript:
// a Node without WebAssembly cannot strip the types of the .ts files it imports.
// esbuild is apps/desktop's own. Never: fetches anything.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = process.argv[2] && path.resolve(process.argv[2]);
if (!out) { console.error('usage: node build.mjs <new folder> [--test]'); process.exit(2); }
const { build } = createRequire(path.join(here, '../../desktop/package.json'))('esbuild');
const common = {
  absWorkingDir: here, outdir: out, bundle: true, platform: 'node', format: 'esm', target: 'node24', outExtension: { '.js': '.mjs' }, logLevel: 'warning', legalComments: 'linked',
  banner: { js: "import { createRequire as inlineRequire } from 'node:module'; const require = inlineRequire(import.meta.url);" }, // for the CommonJS inside
};
// Not shipped: native or WebAssembly helpers and the engines of commands shell-worker.mjs leaves out.
const external = ['@mongodb-js/zstd', 'node-liblzma', 'sql.js', 'typescript'];
const made = await build({ ...common, entryPoints: ['shell-worker.mjs'], splitting: true, chunkNames: 'part-[hash]', external, metafile: true });
const files = Object.values(made.metafile.outputs);
console.log(`shell: ${files.length} files, ${(files.reduce((sum, one) => sum + one.bytes, 0) / 1048576).toFixed(1)} MB`);
if (process.argv.includes('--test')) await build({ ...common, entryPoints: ['shell.test.mjs'] });

// Bundles what seat-probe.cjs needs of the app: the meeting windows, their preload and the bridge's page.
// Use: node seat-probe-build.mjs <folder>
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const to = path.resolve(process.argv[2]);
const node = { bundle: true, platform: 'node', format: 'cjs', external: ['electron'], logLevel: 'error' };
await build({ ...node, entryPoints: [path.join(root, 'src/main/meeting-window.ts')], outfile: path.join(to, 'meeting-window.cjs') });
await build({ ...node, entryPoints: [path.join(root, 'src/preload/meeting.ts')], outfile: path.join(to, 'meeting.cjs') });
await build({ bundle: true, platform: 'browser', format: 'iife', target: 'chrome140', logLevel: 'error', entryPoints: [path.join(root, 'src/ui/meeting/bridge-page.ts')], outfile: path.join(to, 'bridge-page.js') });

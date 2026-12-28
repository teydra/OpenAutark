// The real clip maker and analyzer share a single synthetic blob, never a user's profile or store.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { BrowserWindow, app, protocol, session } from 'electron';
import { MediaAnalyzer } from '../../../src/main/media-analyzer.ts';
import { electronAnalyzerWindows } from '../../../src/main/media-analyzer-window.ts';
import { MediaPreview } from '../../../src/main/media-preview.ts';
import { PREVIEW_ORIGIN } from '../../../src/main/media-preview-routes.ts';
import { PRIVILEGED_SCHEMES } from '../../../src/main/protocols/handlers.ts';
import { blobPath } from '../../../src/main/protocols/rules.ts';

const dir = __dirname; // bundled into the test's temporary directory
app.setPath('userData', path.join(dir, 'profile'));
protocol.registerSchemesAsPrivileged(PRIVILEGED_SCHEMES);
app.on('window-all-closed', () => { /* exit after writing the result */ });

async function run() {
  const page = new BrowserWindow({
    show: false,
    webPreferences: { partition: 'wf-live-generator', offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  const deps = { BrowserWindow, fromPartition: session.fromPartition.bind(session) };
  const blobsDir = path.join(dir, 'blobs');
  const analyzer = new MediaAnalyzer({ blobsDir, open: electronAnalyzerWindows(deps) });
  const maker = new MediaPreview({
    blobsDir, dir: path.join(dir, 'previews'), script: () => readFileSync(path.join(dir, 'preview.js'), 'utf8'),
    open: electronAnalyzerWindows(deps, { partition: 'wf-media-preview', origin: PREVIEW_ORIGIN }),
  });
  try {
    await page.loadFile(path.join(dir, 'fixture.html'));
    const source = Buffer.from(await page.webContents.executeJavaScript('Synthetic.make()') as string, 'base64');
    const fileId = createHash('sha256').update(source).digest('hex');
    const file = blobPath(blobsDir, fileId);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, source);
    const mime = 'video/webm';
    const cut = await maker.preview({ fileId, mime, clip: { startMs: 2250, endMs: 3250 } });
    const result = await analyzer.analyze({ fileId, mime, frames: 12, startMs: 0, endMs: 4000, adaptive: true });
    // The path used for a long video's sound: a second cut in private temp storage, decoded in main.
    const decoded = await analyzer.audio({ fileId, mime, clip: true, startMs: 2250, maxMs: 1000 }, maker);
    const samples = new Int16Array(decoded.pcm.buffer, decoded.pcm.byteOffset, decoded.pcm.byteLength / 2);
    const sound = { startMs: decoded.startMs, seconds: samples.length / decoded.sampleRate,
      peak: samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0) / 32768 };
    const preview = await analyzer.analyze({ fileId, mime, frames: 4, adaptive: true, edge: 384 });
    const edges = preview.frames.map((frame) => Math.max(frame.width, frame.height));
    const video = readFileSync(cut.file).toString('base64');
    const frames = result.frames.map(({ data }) => Buffer.from(data).toString('base64'));
    const report = await page.webContents.executeJavaScript(`Synthetic.inspect(${JSON.stringify(video)}, ${JSON.stringify(frames)})`);
    return { ...report, sound, edges, atMs: result.frames.map((frame) => frame.atMs), durationMs: result.durationMs, sampled: result.sampled, unchanged: result.unchanged, mime: cut.mime };
  } finally {
    analyzer.dispose();
    maker.dispose();
    page.destroy();
  }
}

app.whenReady().then(run).then(
  (report) => process.stdout.write(`RESULT ${JSON.stringify(report)}\n`, () => app.exit(0)),
  (error: unknown) => process.stderr.write(`${error instanceof Error ? error.stack : error}\n`, () => app.exit(1)),
);

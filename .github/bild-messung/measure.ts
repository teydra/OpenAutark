// TEMPORARY measurement for task_ks3th4t1 (Anton, 03.12.2026) – lives only on branches anton/ci-bild-messung-*, never on a product branch.
// Runs in Electron on a GitHub runner (xvfb): renders invented pages (no real data), records the real Chromium screencast of them
// like main/side-driver/caster.ts does (jpeg q45, <= 1280 px, one picture per 100 ms at most), runs each picture through the product's
// own codec (frame-diff.ts on Electron's nativeImage) and then through the product's own runtime (SideViews.pull, on a fake clock)
// for two phones: "before" = a viewer that does not ask for patches (what main had until now: the whole picture each time),
// "after" = a viewer that asks (`patches: true`). The number is the byte length of the JSON of each side.pull answer.
// What it does not measure: the RPC envelope around the answer, the relay/WebRTC framing, a real phone's pull cadence.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { nativeFrames, patchOf, type DecodedFrame, type FrameCodec } from '../../apps/desktop/src/main/side-driver/frame-diff.ts';
import { CAST_FRAME_GAP_MS, WHOLES_BEFORE_REST, PATCH_REST_MS } from '../../apps/desktop/src/main/side-driver/caster.ts';
import { SideViews, sideCaller } from '../../apps/desktop/src/runtime/browser/side-view.ts';

// MEASURE_MODE=electron: Electron (xvfb) records the screencast and its nativeImage is the codec – exactly the product's.
// MEASURE_MODE=chrome: plain node – Chrome (playwright-core) records the same screencast, a pure-JS JPEG codec (jpeg-js) stands in for nativeImage;
// frame-diff.ts's comparison and the runtime are still the product's. TOOLS_DIR holds jpeg-js.
const MODE = process.env.MEASURE_MODE === 'chrome' ? 'chrome' : 'electron';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const require: any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const electron: any = MODE === 'electron' ? require('electron') : undefined;
const { app, BrowserWindow, nativeImage } = electron ?? ({} as Record<string, never>);
const W = 412, H = 780;
const DURATION_MS = Number(process.env.MEASURE_MS ?? 8000);
const TAB = 'web-measure';
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const lorem = '<p>Erfundener Text: Die Kaffeemuehle am Markt oeffnet um acht, der Zug nach Nirgendwo faehrt nie, das Blatt faellt und der Hund schlaeft.</p>'.repeat(26);

const pages: Record<string, string> = {
  'weiss-still': `<body style="margin:0;background:#fff"><h3 style="margin:8px;font-family:sans-serif">Erfundene Seite</h3><div style="height:700px"></div></body>`,
  'weiss-zaehler': `<body style="margin:0;background:#fff"><h3 style="margin:8px;font-family:sans-serif">Erfundene Seite</h3><span id=t style="position:absolute;top:8px;right:8px;font:16px monospace">0</span><div style="height:700px"></div><script>let n=0;setInterval(()=>{document.getElementById('t').textContent=String(++n)},250)</script></body>`,
  'weiss-cursor': `<body style="margin:0;background:#fff"><input id=i style="margin:8px;width:300px;font:16px sans-serif"><div style="height:700px"></div><script>document.getElementById('i').focus()</script></body>`,
  'weiss-spinner': `<style>@keyframes r{to{transform:rotate(360deg)}}</style><body style="margin:0;background:#fff"><div style="position:absolute;left:186px;top:300px;width:40px;height:40px;border:5px solid #ccc;border-top-color:#06c;border-radius:50%;animation:r 1s linear infinite"></div></body>`,
  'text-zaehler': `<body style="margin:0;background:#fff;font:14px sans-serif;padding:8px">${lorem}<span id=t style="position:fixed;top:8px;right:8px;background:#eee">0</span><script>let n=0;setInterval(()=>{document.getElementById('t').textContent=String(++n)},250)</script></body>`,
  'voll-bewegung': `<style>@keyframes s{from{background-position:0 0}to{background-position:200px 0}}</style><body style="margin:0;height:780px;background:repeating-linear-gradient(90deg,#c00 0 40px,#06c 40px 80px,#fc0 80px 120px);background-size:200px 100%;animation:s 2s linear infinite"></body>`,
};

interface Shot { t: number; data: string; meta: { deviceWidth: number; deviceHeight: number; offsetTop: number; pageScaleFactor: number } }

async function recordChrome(html: string): Promise<Shot[]> {
  const { chromium } = createRequire(`${process.cwd()}/package.json`)('playwright-core');
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--force-device-scale-factor=1', '--disable-gpu'] });
  try {
    const context = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    await page.goto(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    await page.waitForTimeout(500);
    const cdp = await context.newCDPSession(page);
    const shots: Shot[] = [];
    let t0 = 0;
    cdp.on('Page.screencastFrame', (event: { data: string; sessionId: number; metadata: Shot['meta'] }) => {
      shots.push({ t: Date.now() - t0, data: event.data, meta: event.metadata });
      void cdp.send('Page.screencastFrameAck', { sessionId: event.sessionId }).catch(() => undefined);
    });
    await cdp.send('Page.enable');
    t0 = Date.now();
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 45, maxWidth: 1280, maxHeight: 1280, everyNthFrame: 1 });
    await wait(DURATION_MS);
    await cdp.send('Page.stopScreencast');
    return shots;
  } finally { await browser.close(); }
}

/** Stand-in for Electron's nativeImage (MEASURE_MODE=chrome): jpeg-js decodes to RGBA pixels, crops and encodes. */
function jpegJsCodec(): FrameCodec {
  const jpeg = createRequire(`${process.env.TOOLS_DIR}/`)('jpeg-js');
  return {
    decode(data) {
      try {
        const img = jpeg.decode(Buffer.from(data, 'base64'), { useTArray: true, formatAsRGBA: true }) as { width: number; height: number; data: Uint8Array };
        return {
          width: img.width, height: img.height, pixels: img.data,
          jpeg: (rect, quality) => {
            const out = new Uint8Array(rect.width * rect.height * 4);
            for (let y = 0; y < rect.height; y++) out.set(img.data.subarray(((rect.y + y) * img.width + rect.x) * 4, ((rect.y + y) * img.width + rect.x + rect.width) * 4), y * rect.width * 4);
            return Buffer.from(jpeg.encode({ data: out, width: rect.width, height: rect.height }, quality).data).toString('base64');
          },
        };
      } catch { return undefined; }
    },
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let shared: any;
async function record(html: string): Promise<Shot[]> {
  if (MODE === 'chrome') return recordChrome(html);
  console.log('stage: window');
  // one window for all pages: destroying a window and opening the next one aborted Electron on the runner (SIGTRAP)
  shared ??= new BrowserWindow({ width: W, height: H, useContentSize: true, show: true, webPreferences: { backgroundThrottling: false } });
  const win = shared;
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  console.log('stage: loaded');
  await wait(500);
  const dbg = win.webContents.debugger;
  dbg.attach('1.3');
  console.log('stage: attached');
  const shots: Shot[] = [];
  let t0 = 0;
  dbg.on('message', (_event: unknown, method: string, params: { data: string; sessionId: number; metadata: Shot['meta'] }) => {
    if (method !== 'Page.screencastFrame') return;
    shots.push({ t: Date.now() - t0, data: params.data, meta: params.metadata });
    void dbg.sendCommand('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => undefined);
  });
  await dbg.sendCommand('Page.enable');
  t0 = Date.now();
  await dbg.sendCommand('Page.startScreencast', { format: 'jpeg', quality: 45, maxWidth: 1280, maxHeight: 1280, everyNthFrame: 1 });
  await wait(DURATION_MS);
  console.log('stage: screencast ran, pictures=' + shots.length);
  await dbg.sendCommand('Page.stopScreencast');
  dbg.detach();
  return shots;
}

/** What the caster passes on: at most one picture per CAST_FRAME_GAP_MS, numbered, with the patch frame-diff.ts finds (caster.ts `patch`). */
function cast(shots: Shot[]) {
  const codec = MODE === 'chrome' ? jpegJsCodec() : nativeFrames(nativeImage);
  const out: Array<Shot & { seq: number; patch?: { base: number; x: number; y: number; width: number; height: number; data: string } }> = [];
  let seq = 0, lastPassed = Number.NEGATIVE_INFINITY, last: { seq: number; frame: DecodedFrame } | undefined, wholes = 0, restUntil = 0;
  const stats = { decoded: 0, patches: 0, same: 0, wholes: 0, undecodable: 0, rests: 0, decodeCompareMs: 0 };
  for (const shot of shots) {
    if (shot.t - lastPassed < CAST_FRAME_GAP_MS) continue;
    lastPassed = shot.t;
    const n = ++seq;
    let patch;
    const began = performance.now();
    if (shot.t < restUntil) { last = undefined; } else {
      const prev = last;
      const frame = codec.decode(shot.data);
      stats.decoded++;
      last = frame ? { seq: n, frame } : undefined;
      if (!frame) stats.undecodable++;
      else if (prev && prev.seq === n - 1) {
        const found = patchOf(prev.frame, frame, shot.data.length);
        if (found.kind === 'patch') { wholes = 0; stats.patches++; patch = { base: prev.seq, ...found.patch }; }
        else if (found.kind === 'same') { wholes = 0; stats.same++; }
        else { stats.wholes++; if (++wholes >= WHOLES_BEFORE_REST) { wholes = 0; restUntil = shot.t + PATCH_REST_MS; last = undefined; stats.rests++; } }
      }
    }
    stats.decodeCompareMs += performance.now() - began;
    out.push({ ...shot, seq: n, ...(patch ? { patch } : {}) });
  }
  stats.decodeCompareMs = Math.round(stats.decodeCompareMs);
  return { passed: out, stats };
}

function clock() {
  let now = 10_000, id = 0;
  const timers = new Map<number, { fn: () => void; at: number }>();
  return {
    now: () => now,
    set: (fn: () => void, ms: number) => { const key = ++id; timers.set(key, { fn, at: now + ms }); return key; },
    clear: (key: unknown) => { timers.delete(key as number); },
    async advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const next = [...timers.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        now = next[1].at;
        timers.delete(next[0]);
        next[1].fn();
        await tick();
      }
      now = end;
      await tick();
    },
  };
}

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

async function replay(passed: ReturnType<typeof cast>['passed']) {
  const timers = clock();
  const host = { cast: async () => ({ ok: true as const, page: { url: 'https://erfunden.example/', title: 'Erfunden', back: false, forward: false, loading: false } }), input: async () => ({ ok: true as const }), nav: async () => ({ ok: true as const }) };
  const views = new SideViews({ host: () => host as never, pc: () => 'ci', timers });
  const page = { url: 'https://erfunden.example/', title: 'Erfunden', back: false, forward: false, loading: false };
  const viewer = (who: string, patches: boolean) => {
    const caller = sideCaller(who);
    const v = { after: {} as { state?: number; frame?: number }, inflight: false, answers: [] as Array<{ bytes: number; kind: 'whole' | 'patches' | 'none' }>, errors: [] as string[] };
    const next = () => {
      v.inflight = true;
      views.pull(caller, { tab: TAB, after: v.after, waitMs: 1000, ...(patches ? { patches: true as const } : {}) } as never, new AbortController().signal).then((reply) => {
        v.inflight = false;
        const frame = reply.frame;
        v.after = { state: reply.state.at, frame: frame ? frame.at : v.after.frame };
        v.answers.push({ bytes: bytes(reply), kind: !frame ? 'none' : frame.patches?.length ? 'patches' : 'whole' });
      }, (error: unknown) => { v.inflight = false; v.errors.push(String((error as Error)?.message ?? error)); });
    };
    return { v, ensure: () => { if (!v.inflight) next(); } };
  };
  const before = viewer('dev_phone_before', false), after = viewer('dev_phone_after', true);
  before.ensure(); after.ensure();
  await timers.advance(1);
  let clockAt = 0;
  for (const shot of passed) {
    if (shot.t > clockAt) { await timers.advance(shot.t - clockAt); clockAt = shot.t; }
    views.update({
      tab: TAB, live: true, page,
      frame: { data: shot.data, seq: shot.seq, meta: { deviceWidth: shot.meta.deviceWidth, deviceHeight: shot.meta.deviceHeight, offsetTop: shot.meta.offsetTop, pageScaleFactor: shot.meta.pageScaleFactor, zoom: 1 }, ...(shot.patch ? { patch: shot.patch } : {}) },
    } as never);
    before.ensure(); after.ensure();
    await timers.advance(1);
    clockAt += 1;
  }
  await timers.advance(2000);
  const sum = (v: typeof before.v) => {
    const withFrame = v.answers.filter((a) => a.kind !== 'none');
    const total = withFrame.reduce((a, b) => a + b.bytes, 0);
    return {
      answersWithPicture: withFrame.length, whole: withFrame.filter((a) => a.kind === 'whole').length, patches: withFrame.filter((a) => a.kind === 'patches').length,
      totalBytes: total, firstBytes: withFrame[0]?.bytes ?? 0, bytesAfterFirst: total - (withFrame[0]?.bytes ?? 0),
      meanBytes: withFrame.length ? Math.round(total / withFrame.length) : 0, maxBytes: Math.max(0, ...withFrame.map((a) => a.bytes)),
      emptyAnswers: v.answers.length - withFrame.length, errors: v.errors.slice(0, 3),
    };
  };
  return { before: sum(before.v), after: sum(after.v) };
}

async function main() {
  const results: Record<string, unknown> = {};
  for (const [name, html] of Object.entries(pages)) {
    try {
      const shots = await record(html);
      const { passed, stats } = cast(shots);
      const replayed = await replay(passed);
      const b = replayed.before, a = replayed.after;
      results[name] = {
        screencastPictures: shots.length, passedOn: passed.length, size: shots[0] ? `${shots[0].meta.deviceWidth}x${shots[0].meta.deviceHeight}` : null, firstPictureBase64Chars: shots[0]?.data.length ?? 0,
        caster: stats, before: b, after: a,
        savingAfterFirst: b.bytesAfterFirst > 0 ? `${Math.round((1 - a.bytesAfterFirst / b.bytesAfterFirst) * 100)} %` : 'n/a (nothing after the first picture)',
        meanPerPicture: `${b.meanBytes} -> ${a.meanBytes} bytes`,
      };
    } catch (error) {
      results[name] = { error: String((error as Error)?.stack ?? error).slice(0, 600) };
    }
  }
  const report = { mode: MODE, electron: process.versions.electron,chrome: process.versions.chrome, node: process.versions.node, viewport: `${W}x${H}`, durationMs: DURATION_MS, quality: 45, results };
  const text = JSON.stringify(report, null, 2);
  console.log(text);
  const one = JSON.stringify(report);
  for (let at = 0, part = 1; at < one.length; at += 3000, part++) console.log(`::notice title=bild-messung ${part}::${one.slice(at, at + 3000)}`);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Bild-Messung (erfundene Seiten)\n\n\`\`\`json\n${text}\n\`\`\`\n`);
}

const fail = (error: unknown) => `::error title=bild-messung ${MODE}::${String((error as Error)?.stack ?? error).slice(0, 800).replace(/\n/g, ' | ')}`;
if (MODE === 'chrome') {
  main().then(() => process.exit(0), (error) => { console.log(fail(error)); process.exit(1); });
} else {
  app.disableHardwareAcceleration();
  app.whenReady().then(main).then(() => app.exit(0), (error: unknown) => { console.log(fail(error)); app.exit(1); });
}




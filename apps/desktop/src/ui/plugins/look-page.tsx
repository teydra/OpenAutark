// A look at a plugin's dashboard (25.12.2026, plugins.look): the page in main's hidden window (main/plugin-look.ts). The
// dashboard stands in the app's own frame with the app's own bridge (workspace/PageFrame.tsx), so what works here works there.
// Four things differ, because a look changes nothing: its calls go to main, which sends them as a page's, what it keeps
// stays in this window, a link opens nothing, and the plugin's own code does not run: wf.call gives the sample that came
// with the look (`answers`), if there is one. Events stay silent.
// When it has come to rest the window grows to the whole page, and main takes the picture.
// Owns: when a dashboard is at rest, and what is said of it. Never: the bridge, the picture, or words for a person.

import { render } from 'preact';
import { APP_METHODS } from '../../shared/blocks/app-bridge.ts';
import type { WorkforceErrorData } from '../../shared/errors.ts';
import { LOOK_LIMITS, type LookSeen, type LookSpec } from '../../shared/model/plugin-look.ts';
import { watchLayout } from '../lib/platform.ts';
import { RpcError } from '../lib/rpc-error.ts';
import { PageFrame, type PageFrameProps } from '../workspace/PageFrame.tsx';

/** At rest: no call open, none for QUIET_MS, and this long since the start (longer where it loads from the web). */
const QUIET_MS = 500;
const START_MS = 1_200;
const START_WEB_MS = 3_000;
/** Then the picture is taken as it is; a call open for STUCK_MS by then means that it was still loading. */
const LIMIT_MS = 6_000;
const STUCK_MS = 2_000;
/** How long the dashboard may take to say its size, and to draw itself at a new one. */
const ANSWER_MS = 1_000;
const DRAW_MS = 300;

const wait = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

async function post<T>(part: string, value: unknown): Promise<T> {
  return await (await fetch(part, { method: 'POST', body: JSON.stringify(value) })).json() as T;
}

const seen: LookSeen = {};
/** When each call that is still open went out. */
const open = new Set<{ since: number }>();
/** The functions of the plugin's own code it asked for and no sample is there: in the app they run for the person, and nobody is here. */
const code = new Set<string>();
let ready = false;
let loaded = false;
let lastCall = 0;

const call = async (method: string, params?: unknown): Promise<unknown> => {
  const mine = { since: performance.now() };
  open.add(mine);
  try {
    const told = await post<{ result?: unknown; error?: WorkforceErrorData }>('call', { method, params });
    if (told.error) throw new RpcError(told.error);
    return told.result;
  } finally {
    open.delete(mine);
    lastCall = performance.now();
  }
};
const line = { call, on: () => () => undefined } as unknown as NonNullable<PageFrameProps['line']>;

/** The size of the dashboard's whole page; undefined when its helper does not answer. */
function size(): Promise<{ width: number; height: number } | undefined> {
  const frame = document.querySelector('iframe')?.contentWindow;
  const id = `look-${performance.now()}`;
  return new Promise((resolve) => {
    const end = (value?: { width: number; height: number }): void => { removeEventListener('message', hear); clearTimeout(timer); resolve(value); };
    const hear = (event: MessageEvent): void => {
      const { id: of, result } = (event.data ?? {}) as { id?: unknown; result?: { width?: unknown; height?: unknown } };
      if (event.source !== frame || of !== id) return;
      end({ width: Number(result?.width) || 0, height: Number(result?.height) || 0 });
    };
    const timer = setTimeout(end, ANSWER_MS);
    addEventListener('message', hear);
    frame?.postMessage({ jsonrpc: '2.0', id, method: APP_METHODS.ping, params: { size: true } }, '*');
  });
}

async function rest(began: number, internet: boolean): Promise<void> {
  const start = internet ? START_WEB_MS : START_MS;
  for (;;) {
    const now = performance.now();
    if (ready && loaded && !open.size && now - lastCall >= QUIET_MS && now - began >= start) return;
    if (now - began >= LIMIT_MS) {
      if (!loaded || [...open].some(({ since }) => now - since >= STUCK_MS)) seen.loading = true;
      return;
    }
    await wait(100);
  }
}

/** The window grows with the page, twice at most: one that is always a little taller than its window would never end. */
async function measure(): Promise<void> {
  let now = await size();
  for (let left = 2; now && left > 0 && now.height > innerHeight; left--) {
    const before = innerHeight;
    await post('grow', { height: now.height });
    await wait(DRAW_MS);
    if (now.height > LOOK_LIMITS.maxHeight) seen.cut = true;
    if (innerHeight === before) break;
    now = await size();
  }
  if (!now) seen.silent = true;
  else if (now.width > innerWidth + 1) seen.wide = now.width;
}

async function look(): Promise<void> {
  const spec = await (await fetch('spec')).json() as LookSpec;
  document.head.append(Object.assign(document.createElement('style'), { textContent: spec.css })); // after the app's own, as there
  watchLayout();
  let state: unknown = spec.state ?? undefined;
  const began = performance.now();
  const root = document.getElementById('app')!;
  root.style.display = 'flex';
  render(
    <div class="pane-view plugin-view">
      <PageFrame
        src={spec.src}
        title={spec.title}
        line={line}
        state={{ get: () => state, set: (next) => { state = next ?? undefined; } }}
        call={(name) => {
          if (Object.hasOwn(spec.answers, name)) return Promise.resolve(spec.answers[name]);
          code.add(name);
          return Promise.reject(new Error('A look does not run the plugin\'s own code.'));
        }}
        settings={async () => spec.settings}
        openLink={() => Promise.reject(new Error('A look opens no links.'))}
        onError={(error) => { seen.error ??= error; }}
        onReady={() => { ready = true; }}
        onLoad={() => { loaded = true; }}
      />
    </div>,
    root,
  );
  await rest(began, spec.internet);
  await measure();
  await post('done', { ...seen, code: [...code] });
}

void look();

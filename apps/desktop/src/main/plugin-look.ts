// 25.12.2026: a plugin's dashboard as pictures (host op 'plugin.look', behind plugins.look): one more queue of hidden-window
// jobs (hidden-jobs.ts), one look at a time, its window gone right after. The window shows a small page of ours
// (ui/plugins/look-page.tsx) under an address nobody can guess, new for each picture; in it the dashboard stands in the app's
// own frame (ui/workspace/PageFrame.tsx) with its real document and policy.
// What the dashboard calls goes out by `call`, which is the pages' side of main's line (main/runtime/rpc-client.ts pageCall): the
// runtime serves it as a page's call, so a look can do nothing a dashboard in the app cannot. Main asks nothing for it.
// Owns: the look, its routes, its limits and the list of calls. Never: imports electron values (plugin-look-window.ts),
// calls the runtime as the window or the person, writes a file (the runtime does), or words what went wrong.

import { randomUUID } from 'node:crypto';
import { LOOK_LIMITS, PHONE_BELOW, type LookAsk, type LookCall, type LookPicture, type LookSeen, type LookShot, type LookSpec, type LookTell } from '../shared/model/plugin-look.ts';
import { toErrorData, WorkforceError } from '../shared/errors.ts';
import { frameHeaders } from '../shared/files/frame-headers.ts';
import { body, HiddenJobs, parseJson, readBody, status, type HiddenJobsDeps, type HiddenWindow } from './hidden-jobs.ts';

export const LOOK_ORIGIN = 'wf-file://plugin-look';

/** The dashboard's address, the one it has in the app (ui/plugins/dashboard-src.ts). */
export const lookSrc = (id: string): string => `wf-sandbox://plugin/${encodeURIComponent(id)}`;

/** What the look's window can do beside a hidden window's own. */
export interface LookWindow extends HiddenWindow {
  /** Forgets what earlier pages left in the session all looks share: cookies, storage, sign-ins. */
  empty(): Promise<void>;
  /** Its size in CSS pixels and the theme its pages are told of (prefers-color-scheme). */
  shape(size: { width: number; height: number; dark: boolean }): Promise<void>;
  /** What it shows now, as PNG, `width` pixels wide. */
  picture(width: number): Promise<Uint8Array>;
}

export interface PluginLookDeps extends Omit<HiddenJobsDeps, 'open'> {
  open(serve: (request: Request) => Promise<Response>): LookWindow;
  /** A call of the dashboard, sent as a page's. */
  call(method: string, params: unknown): Promise<unknown>;
  /** The page's script and the app's stylesheet, as built. */
  script(): string;
  styles(): string;
}

interface Shot extends LookShot {
  ask: LookAsk;
  token: string;
  height: number;
  calls: LookCall[];
  /** The calls of the whole look so far, one count for all its pictures. */
  sent: { calls: number };
  done(seen: LookSeen): void;
  fail(error: Error): void;
}

const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; connect-src 'self'; frame-src wf-sandbox:; base-uri 'none'; form-action 'none'";
/** Otherwise the window may look up the names of servers a page only links to; the policies here say nothing about that. */
const NO_LOOKUP = { 'X-DNS-Prefetch-Control': 'off' };

export class PluginLooks {
  private readonly deps: PluginLookDeps;
  private readonly jobs: HiddenJobs;
  private shot: Shot | null = null;

  constructor(deps: PluginLookDeps) {
    this.deps = deps;
    this.jobs = new HiddenJobs(deps, {
      serve: (request) => this.serve(request),
      gone: () => this.shot?.fail(new WorkforceError('internal', 'The dashboard could not be drawn: its window closed.')),
      openFailed: 'The dashboard could not be drawn: its window did not open.',
    });
  }

  look(ask: LookAsk): Promise<LookTell> {
    if (this.jobs.pending > LOOK_LIMITS.waiting) return Promise.reject(new WorkforceError('conflict', 'Other dashboards are being drawn. Try again in a moment.'));
    return this.jobs.enqueue(async () => {
      try {
        const window = this.jobs.window() as LookWindow;
        const pictures: LookPicture[] = [];
        const sent = { calls: 0 };
        for (const shot of ask.shots) pictures.push(await this.draw(window, ask, shot, sent));
        return { pictures };
      } finally {
        this.jobs.close();
      }
    });
  }

  dispose(): void {
    this.jobs.dispose();
    this.shot?.fail(new WorkforceError('unavailable', 'The app is closing.'));
  }

  private async draw(window: LookWindow, ask: LookAsk, { width, dark }: LookShot, sent: Shot['sent']): Promise<LookPicture> {
    let timer: unknown;
    try {
      return await new Promise<LookPicture>((resolve, reject) => {
        let rested = false;
        const noPicture = (why: string) => reject(new WorkforceError('internal', `The dashboard ran, but no picture of it could be taken (${why}). That does not come from the dashboard: look again.`));
        const shot: Shot = {
          ask, width, dark, token: randomUUID(), height: width < PHONE_BELOW ? LOOK_LIMITS.phoneHeight : LOOK_LIMITS.pcHeight, calls: [], sent, fail: reject,
          done: (seen) => {
            rested = true;
            const calls = shot.calls.map((call) => (call.open ? { ...call, ms: Math.round(performance.now() - call.ms) } : { ...call }));
            window.picture(width).then(
              (png) => resolve({ ...seen, width, dark, height: shot.height, png, calls }),
              (error: Error) => noPicture(error.message),
            );
          },
        };
        this.shot = shot;
        timer = this.jobs.setTimer(() => {
          if (rested) noPicture('it took too long');
          else reject(new WorkforceError('timeout', 'The dashboard did not come to rest. Look for a script in it that never ends.'));
        }, LOOK_LIMITS.shotMs);
        // Before each picture, not after a look: so it holds whatever became of the look before, and every picture starts alike.
        window.empty()
          .then(() => window.shape({ width, height: shot.height, dark }))
          .then(() => window.load(`${LOOK_ORIGIN}/${shot.token}/`))
          .catch(() => reject(new WorkforceError('internal', 'The dashboard could not be drawn: its window did not load.')));
      });
    } finally {
      this.jobs.clearTimer(timer);
      this.shot = null;
    }
  }

  private async serve(request: Request): Promise<Response> {
    const shot = this.shot;
    if (!shot) return status(410);
    if (request.url === lookSrc(shot.ask.id)) {
      return request.method === 'GET' ? body(shot.ask.html, 'text/html; charset=utf-8', { ...frameHeaders(shot.ask.policy), ...NO_LOOKUP }) : status(405);
    }
    // The dashboard itself reaches none of these: its policy has no connection, and it does not know the token.
    const base = `${LOOK_ORIGIN}/${shot.token}/`;
    if (!request.url.startsWith(base)) return status(404);
    const part = request.url.slice(base.length);
    if (request.method === 'GET') return this.give(shot, part);
    return request.method === 'POST' ? this.take(shot, part, request) : status(405);
  }

  private give(shot: Shot, part: string): Response {
    const pc = shot.width >= PHONE_BELOW;
    switch (part) {
      case '': return body(
        `<!doctype html><html lang="en" data-theme="${shot.dark ? 'dark' : 'light'}" data-platform="${pc ? 'desktop' : 'pwa'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="app.css"></head><body><div id="app"></div><script src="page.js"></script></body></html>`,
        'text/html; charset=utf-8', { 'Content-Security-Policy': CSP, ...NO_LOOKUP },
      );
      // The page tells a dashboard on which kind of device it stands (ui/lib/platform.ts): on a PC there is the app's bridge.
      case 'page.js': return body(`${pc ? 'window.workforce = { connect() {} };\n' : ''}${this.deps.script()}`, 'text/javascript; charset=utf-8');
      case 'app.css': return body(this.deps.styles(), 'text/css; charset=utf-8');
      case 'spec': {
        const { id, title, state, settings, answers, css, internet } = shot.ask;
        return json({ src: lookSrc(id), title, state, settings, answers, css, internet } satisfies LookSpec);
      }
      default: return status(404);
    }
  }

  private async take(shot: Shot, part: string, request: Request): Promise<Response> {
    const bytes = await readBody(request, LOOK_LIMITS.bodyBytes);
    if (!bytes) return json({ error: { code: 'bad_request', message: 'The call is too large.' } });
    const told = parseJson(bytes);
    if (!told || typeof told !== 'object') return status(400);
    if (this.shot !== shot) return status(410);
    switch (part) {
      case 'call': return this.pass(shot, told as { method?: unknown; params?: unknown });
      case 'grow': {
        const asked = Number((told as { height?: unknown }).height);
        if (!Number.isFinite(asked)) return status(400);
        shot.height = Math.min(LOOK_LIMITS.maxHeight, Math.max(shot.height, Math.ceil(asked)));
        const window = this.jobs.window() as LookWindow;
        await window.shape({ width: shot.width, height: shot.height, dark: shot.dark });
        return json({ height: shot.height });
      }
      case 'done': shot.done(seenOf(told as Record<string, unknown>)); return json({ ok: true });
      default: return status(404);
    }
  }

  private async pass(shot: Shot, { method, params }: { method?: unknown; params?: unknown }): Promise<Response> {
    if (typeof method !== 'string' || !method) return status(400);
    if (method.startsWith('events.')) return json({ result: { ok: true } }); // nothing is pushed to a look, and main's line keeps no topic of it
    const began = performance.now();
    const call: LookCall = { method: method.slice(0, 100), ms: began, bytes: 0, open: true }; // its start, until it has an answer
    if (shot.calls.length < LOOK_LIMITS.calls) shot.calls.push(call);
    if (shot.sent.calls >= LOOK_LIMITS.allCalls) {
      const error = { code: 'rate_limited', message: `A look answers at most ${LOOK_LIMITS.allCalls} calls of a dashboard, all its pictures together. Look for a call that repeats without an end, or ask for one picture with width and dark.` };
      // In a full list it takes the last place: whoever builds the page has to read it.
      shot.calls[shot.calls.length - 1] = { method: call.method, ms: 0, bytes: 0, error: error.message };
      return json({ error });
    }
    shot.sent.calls += 1;
    try {
      const text = JSON.stringify({ result: (await this.deps.call(method, params)) ?? null });
      call.bytes = Buffer.byteLength(text) - '{"result":}'.length;
      return body(text, 'application/json');
    } catch (error) {
      const data = toErrorData(error);
      call.error = data.message.slice(0, MAX_ERROR);
      return json({ error: data });
    } finally {
      call.ms = Math.round(performance.now() - began);
      delete call.open;
    }
  }
}

/** An error's length in what the look tells; the page itself gets the whole one. */
const MAX_ERROR = 500;

const json = (value: unknown): Response => body(JSON.stringify(value), 'application/json');

function seenOf(told: Record<string, unknown>): LookSeen {
  return {
    ...(typeof told.error === 'string' && told.error ? { error: told.error.slice(0, MAX_ERROR) } : {}),
    ...(typeof told.wide === 'number' && Number.isFinite(told.wide) ? { wide: Math.round(told.wide) } : {}),
    ...(told.loading === true ? { loading: true } : {}),
    ...(told.silent === true ? { silent: true } : {}),
    ...(told.cut === true ? { cut: true } : {}),
    ...(Array.isArray(told.code) && told.code.length ? { code: told.code.slice(0, 10).map((name) => String(name).slice(0, 100)) } : {}),
  };
}

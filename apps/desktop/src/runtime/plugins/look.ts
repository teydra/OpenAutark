// plugins.look: a plugin's dashboard as pictures, for whoever builds it, mostly an agent. The runtime gives the document, its
// policy, the person's look and what the dashboard kept and is set to; the desktop app draws them out of sight (main/plugin-look.ts), where
// the dashboard's calls come back here as any page's do. The pictures land in one folder per plugin, the newest look only.
// They show the person's real data, so they go before the next look, with the plugin (forgetLooks), and when they are old
// (system/own-leftovers.ts).
// The answer is read by somebody who has no manual at hand: every problem is a sentence of its own that says where it shows.
// What the page chose itself (an error, a name) stands in it on one line and in quotes, so it does not pass for Autark's words.
// Owns: which pictures are made, their files, and the words for what went wrong. Never: draws, or calls for the dashboard.

import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { PluginLook } from '../../shared/api/methods-plugins.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { LOOK_SHOTS, PHONE_BELOW, type LookCall, type LookPicture, type LookShot } from '../../shared/model/plugin-look.ts';
import type { PluginValues } from '../../shared/model/plugin-values.ts';
import { pluginWords } from '../../shared/text/plugin-label.ts';
import type { Host } from '../host.ts';
import type { Plugins } from './service.ts';

export interface LookDeps {
  plugins: Pick<Plugins, 'get' | 'open'>;
  host: Pick<Host, 'lookPlugin'>;
  /** Holds the pictures, a folder for each plugin. */
  dir: string;
  /** The person's own look (<data>/theme.css). */
  css: string;
  /** The page with the wf helper in it, as every window gets it. */
  document(html: string): Promise<string>;
  state(id: string): unknown;
  /** What wf.settings gives. */
  settings(id: string): PluginValues;
}

export interface LookRequest {
  id: string; width?: number; dark?: boolean;
  /** A sample for each function of the plugin's own code the dashboard asks (wf.call), by its name. */
  answers?: Record<string, unknown>;
}

export async function lookAt(deps: LookDeps, { id, width, dark, answers = {} }: LookRequest): Promise<PluginLook> {
  if (!deps.host.lookPlugin) throw new WorkforceError('unavailable', 'Pictures of a dashboard need the Autark app on a PC. Here, plugins.link gives an address that any browser shows it at.');
  const info = await deps.plugins.get(id);
  if (info.paused) throw new WorkforceError('conflict', `${info.title} is paused, so its dashboard is not run. The person can resume it in Settings › Plugins.`);
  await forgetLooks(deps.dir, id); // first of all: after a look that fails, no older picture passes for this one's
  const { html, policy } = await deps.plugins.open(id);
  const { pictures } = await deps.host.lookPlugin({
    id, title: info.title, html: await deps.document(html), policy, internet: info.internet && !info.internetHeld, css: deps.css, state: deps.state(id), settings: deps.settings(id), answers,
    shots: shotsOf(width, dark),
  });
  const dir = path.join(deps.dir, id);
  await rm(dir, { recursive: true, force: true }); // another look of it may have ended meanwhile
  await mkdir(dir, { recursive: true });
  const files: PluginLook['pictures'] = [];
  for (const picture of pictures) {
    const file = path.join(dir, `${picture.width}-${picture.dark ? 'dark' : 'light'}.png`);
    await writeFile(file, picture.png);
    files.push({ file, width: picture.width, height: picture.height, dark: picture.dark, ...(picture.cut ? { cut: true } : {}) });
  }
  return { pictures: files, calls: (pictures[0]?.calls ?? []).map(answered), problems: [...needed(info.needs), ...problemsOf(pictures, info.problem)] };
}

const needed = (needs: readonly string[] = []): string[] => (needs.length
  ? [`It still needs: ${needs.map(line).join(', ')}. Until the person fills that in, the app shows the form for it in place of the dashboard.`] : []);

/** The folder of all looks in the company's temp folder; system/own-leftovers.ts clears what is old in it. */
export const looksDir = (temp: string): string => path.join(temp, 'plugin-looks');

/** Removes a plugin's pictures. `id` is a folder name the plugin service has accepted. What cannot go now goes when it is old. */
export async function forgetLooks(dir: string, id: string): Promise<void> {
  await rm(path.join(dir, id), { recursive: true, force: true }).catch(() => undefined);
}

/** The four usual ones; a width or a theme that was asked for replaces its two. */
function shotsOf(width: number | undefined, dark: boolean | undefined): LookShot[] {
  const widths = width === undefined ? [...new Set(LOOK_SHOTS.map((shot) => shot.width))] : [width];
  return widths.flatMap((one) => (dark === undefined ? [false, true] : [dark]).map((theme) => ({ width: one, dark: theme })));
}

/** One sentence for each thing that went wrong, after what the plugin's list says already; what not every picture shows names its own. */
export function problemsOf(pictures: readonly LookPicture[], known?: string): string[] {
  const where = new Map<string, LookPicture[]>();
  for (const picture of pictures) {
    for (const problem of new Set(problemsIn(picture))) where.set(problem, [...(where.get(problem) ?? []), picture]);
  }
  const told = [...where].map(([problem, at]) => (
    at.length === pictures.length ? problem : `${problem} (only at ${at.map(({ width, dark }) => `${width} px ${dark ? 'dark' : 'light'}`).join(', ')})`
  ));
  // An error a screen reported stands in the list too: once is enough.
  const listed = line(known ?? '');
  const seen = pictures.some(({ error }) => {
    const start = line(error ?? '').slice(0, 100);
    return start !== '' && listed.includes(start);
  });
  const wide = pictures.filter((picture, index) => picture.wide && pictures.findIndex((other) => other.wide && other.width === picture.width) === index);
  return [
    ...(known ? [known] : []),
    ...(seen ? told.filter((problem) => !problem.startsWith(SCRIPT)) : told),
    ...wide.map((picture) => `At ${picture.width} px its content is ${picture.wide} px wide, so ${picture.width < PHONE_BELOW ? 'a phone' : 'it'} scrolls sideways.`),
  ];
}

const SCRIPT = 'Script error: ';

/** What the page chose, on one line and without signs nobody sees. */
const line = (text: string): string => pluginWords(text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')).replace(/\s+/gu, ' ').trim();

/** The same inside a sentence: in quotes that nothing in it can close. */
const said = (text: string): string => `"${line(text).replaceAll('"', "'")}"`;

const answered = ({ open: _open, method, error, ...call }: LookCall): PluginLook['calls'][number] => (
  { method: line(method), ...call, ...(error === undefined ? {} : { error: line(error) }) }
);

function* problemsIn({ error, silent, loading, calls, code }: LookPicture): Generator<string> {
  if (error) yield `${SCRIPT}${said(error)}`;
  if (code) yield `A look does not run the plugin's own code, so what comes from wf.call is missing in the picture: ${code.map(said).join(', ')}. With answers: { ${said(code[0])}: … } the look shows a sample in its place.`;
  if (silent) yield 'The page does not answer: a script in it runs without an end, or it left its own document.';
  for (const call of calls) {
    if (call.error) yield `${said(call.method)} failed: ${said(call.error)}`;
    else if (call.open && loading) yield `${said(call.method)} had no answer yet when the picture was taken.`;
  }
  if (loading && !calls.some((call) => call.open)) yield 'The page was still loading when the picture was taken.';
}

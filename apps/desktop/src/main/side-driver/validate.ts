// Every field of a side-browser call checked before the driver touches a tab – types, lengths, the tab id pattern,
// refs, step shapes – with one sentence for the agent when one is wrong.
// Owns: the checks and their limits. Never: talks to a page (pure).

import { SIDE_STEPS_MAX, SIDE_WAIT_MAX_MS, SIDE_WEB_SITES_MAX, type SideActStep, type SideBrowserCall, type SideStepAction } from '../../shared/model/side-browser.ts';
import { isMotionStyle, type MotionStyle } from '../../shared/model/pointer-motion.ts';
import { SIDE_TAB_ID } from '../../shared/model/side-view.ts';
import { isSpace } from '../../shared/api/workspace-browser.ts';

const REF = /^s\d{1,12}$/;
const ACTIONS = ['tabs', 'open', 'close', 'snapshot', 'find', 'act', 'describe', 'screenshot', 'text', 'console', 'network', 'eval', 'wait'];
const STEPS: readonly SideStepAction[] = ['click', 'double_click', 'right_click', 'hover', 'fill', 'type', 'press', 'select', 'check', 'uncheck',
  'scroll', 'scroll_into_view', 'back', 'forward', 'reload', 'drag'];
const POINT = ['click', 'double_click', 'right_click', 'hover', 'drag'];
const NEEDS_REF = ['fill', 'select', 'check', 'uncheck', 'scroll_into_view'];
const COORD_MAX = 100_000;

type Fields = Record<string, unknown>;

class Invalid extends Error {}
const fail = (message: string): never => { throw new Invalid(message); };

const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);

function text(value: unknown, name: string, max: number, options: { min?: number } = {}): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') fail(`${name} must be text.`);
  const str = value as string;
  if (str.length < (options.min ?? 0)) fail(`${name} is empty.`);
  if (str.length > max) fail(`${name} is longer than ${max} characters.`);
  return str;
}

function num(value: unknown, name: string, min: number, max: number, int = false): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || (int && !Number.isInteger(value))) fail(`${name} must be ${int ? 'a whole number' : 'a number'}.`);
  const n = value as number;
  if (n < min || n > max) fail(`${name} must be between ${min} and ${max}.`);
  return n;
}

function bool(value: unknown, name: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') fail(`${name} must be true or false.`);
  return value as boolean;
}

function refOf(value: unknown, at: string, name: string): string | undefined {
  const ref = text(value, `${at} ${name}`, 14);
  if (ref !== undefined && !REF.test(ref)) fail(`${at}: ${name} ${JSON.stringify(ref)} is not a side-browser ref (they look like s123 – take a snapshot or use find).`);
  return ref;
}

/** `fields` without the ones the call does not name. */
const given = <T extends object>(fields: T): T => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as T;

function step(value: unknown, index: number): SideActStep {
  const at = `Step ${index + 1}`;
  if (!isObject(value)) return fail(`${at} must be an object.`);
  const action = value.action as SideStepAction;
  if (!STEPS.includes(action)) fail(`${at}: unknown action ${JSON.stringify(String(value.action)).slice(0, 40)} (use ${STEPS.join(', ')}).`);
  const ref = refOf(value.ref, at, 'ref');
  const x = num(value.x, `${at} x`, 0, COORD_MAX);
  const y = num(value.y, `${at} y`, 0, COORD_MAX);
  if ((x === undefined) !== (y === undefined)) fail(`${at}: give both x and y.`);
  const toRef = refOf(value.toRef, at, 'toRef');
  const toX = num(value.toX, `${at} toX`, 0, COORD_MAX);
  const toY = num(value.toY, `${at} toY`, 0, COORD_MAX);
  if ((toX === undefined) !== (toY === undefined)) fail(`${at}: give both toX and toY.`);
  if (action === 'drag' && !toRef && toX === undefined) fail(`${at}: drag needs a place to let go: toRef, or toX and toY.`);
  if (toRef && toX !== undefined) fail(`${at}: let go at toRef (its centre) or at the page point toX and toY, not both.`);
  if (action !== 'drag' && (toRef || toX !== undefined)) fail(`${at}: toRef, toX and toY belong to drag.`);
  const val = text(value.value, `${at} value`, 20_000);
  if (value.values !== undefined && (!Array.isArray(value.values) || value.values.length > 50)) fail(`${at} values must be a list of up to 50 texts.`);
  const values = (value.values as unknown[] | undefined)?.map((item, n) => text(item, `${at} values[${n}]`, 500)!);
  const key = text(value.key, `${at} key`, 40, { min: 1 });
  const dx = num(value.dx, `${at} dx`, -COORD_MAX, COORD_MAX);
  const dy = num(value.dy, `${at} dy`, -COORD_MAX, COORD_MAX);
  if (value.expect !== undefined && !isObject(value.expect)) fail(`${at} expect must be { role, name }.`);
  const want = value.expect as Fields | undefined;
  const expect = want && { role: text(want.role, `${at} expect.role`, 40) ?? '', name: text(want.name, `${at} expect.name`, 300) ?? '' };
  if (POINT.includes(action) && !ref && x === undefined) fail(`${at}: ${action} needs a ref or x and y.`);
  if (NEEDS_REF.includes(action) && !ref) fail(`${at}: ${action} needs a ref.`);
  if (action === 'fill' && val === undefined) fail(`${at}: fill needs a value ('' empties the field).`);
  if (action === 'type' && !val) fail(`${at}: type needs a value.`);
  if (action === 'press' && !key) fail(`${at}: press needs a key (for example Enter, Tab, Escape, ArrowDown, Control+A).`);
  if (action === 'select' && val === undefined && !values?.length) fail(`${at}: select needs a value or values.`);
  return given({ action, ref, x, y, toRef, toX, toY, value: val, secret: bool(value.secret, `${at} secret`), values, key, dx, dy, expect });
}

/** The call checked field by field, or the sentence why not. */
export function checkCall(raw: unknown): { call: SideBrowserCall } | { error: string } {
  try {
    if (!isObject(raw)) fail('The call must be an object.');
    const value = raw as Fields;
    const action = value.action as SideBrowserCall['action'];
    if (!ACTIONS.includes(action)) fail(`Unknown side-browser action (use ${ACTIONS.join(', ')}).`);
    if (!isObject(value.agent)) fail('The call names no agent.');
    const agent = value.agent as Fields;
    const id = text(agent.id, 'agent.id', 120, { min: 1 }) ?? fail('agent.id must be text.');
    if (!/^[\w.:-]+$/.test(id)) fail('agent.id has characters an id never has.');
    const name = (text(agent.name, 'agent.name', 120, { min: 1 }) ?? fail('agent.name must be text.')).replace(/\s+/g, ' ').trim();
    if (!name) fail('agent.name is empty.');
    const tab = text(value.tab, 'tab', 84);
    if (tab !== undefined && !SIDE_TAB_ID.test(tab)) fail(`There is no side-browser tab ${JSON.stringify(tab)} – list the tabs (action tabs).`);
    const space = text(value.space, 'space', 140);
    if (space !== undefined && !isSpace(space)) fail(`There is no browser space ${JSON.stringify(space).slice(0, 80)} (global, chat:<id> or agent:<id>).`);
    const call: SideBrowserCall = given({
      action, agent: { id, name }, tab, space,
      url: text(value.url, 'url', 8192, { min: 1 }),
      newTab: bool(value.newTab, 'newTab'),
      show: bool(value.show, 'show'),
      asked: bool(value.asked, 'asked'),
      chat: text(value.chat, 'chat', 128, { min: 1 }),
      query: text(value.query, 'query', 200, { min: 1 }),
      full: bool(value.full, 'full'),
      expression: text(value.expression, 'expression', 20_000, { min: 1 }),
      pattern: text(value.pattern, 'pattern', 200) || undefined,
      errorsOnly: bool(value.errorsOnly, 'errorsOnly'),
      limit: num(value.limit, 'limit', 1, 300, true),
      requestId: text(value.requestId, 'requestId', 120, { min: 1 }),
    });
    if (call.requestId !== undefined && !/^[\w.~-]+$/.test(call.requestId)) fail('requestId is not a request id from the network list.');
    if (value.pace !== undefined) { const pace = value.pace; if (typeof pace !== 'number' || !Number.isFinite(pace) || pace <= 0) fail('pace must be a positive number.'); call.pace = pace as number; }
    if (value.motion !== undefined) { if (!isMotionStyle(value.motion)) fail('motion must be instant, glide or human.'); call.motion = value.motion as MotionStyle; }
    const maxEdge = num(value.maxEdge, 'maxEdge', 64, 4096, true);
    if (maxEdge !== undefined) call.maxEdge = maxEdge;
    if (value.region !== undefined) {
      if (!isObject(value.region)) fail('region must be an object with x, y, width and height.');
      const r = value.region as Fields;
      call.region = { x: num(r.x, 'region.x', 0, COORD_MAX) ?? fail('region.x is missing.'), y: num(r.y, 'region.y', 0, COORD_MAX) ?? fail('region.y is missing.'),
        width: num(r.width, 'region.width', 1, COORD_MAX) ?? fail('region.width is missing.'), height: num(r.height, 'region.height', 1, COORD_MAX) ?? fail('region.height is missing.') };
    }
    if (value.wait !== undefined) {
      if (!isObject(value.wait)) fail('wait must be an object (text, gone, url, change, idle, timeoutMs).');
      const w = value.wait as Fields;
      call.wait = given({
        text: text(w.text, 'wait.text', 500, { min: 1 }),
        gone: text(w.gone, 'wait.gone', 500, { min: 1 }),
        url: text(w.url, 'wait.url', 2048, { min: 1 }),
        change: bool(w.change, 'wait.change'),
        idle: bool(w.idle, 'wait.idle'),
        cancel: bool(w.cancel, 'wait.cancel'),
        timeoutMs: num(w.timeoutMs, 'wait.timeoutMs', 0, SIDE_WAIT_MAX_MS, true),
      });
    }
    if (value.web !== undefined) { // 25.11.2026: Secure mode's open sites (side-driver/guard.ts)
      if (!isObject(value.web) || !Array.isArray(value.web.sites) || value.web.sites.length > SIDE_WEB_SITES_MAX) fail(`web must be { sites: up to ${SIDE_WEB_SITES_MAX} host names }.`);
      const sites = ((value.web as Fields).sites as unknown[]).map((site, n) => text(site, `web.sites[${n}]`, 253, { min: 1 })!);
      if (sites.some((site) => !/^[a-z0-9.:-]+$/.test(site))) fail('web.sites holds something that is no host name.');
      call.web = { sites };
    }
    if (value.steps !== undefined) {
      if (!Array.isArray(value.steps)) fail('steps must be a list.');
      const steps = value.steps as unknown[];
      if (steps.length > SIDE_STEPS_MAX) fail(`At most ${SIDE_STEPS_MAX} steps per call.`);
      call.steps = steps.map(step);
    }
    // What each action needs.
    if (action === 'open' && !call.url) fail('open needs a url.');
    if (action === 'close' && !call.tab) fail('close needs the tab to close.');
    if (action === 'find' && !call.query) fail('find needs a query (words of the role, name or value).');
    if (action === 'act' && !call.steps?.length) fail('act needs at least one step.');
    if (action === 'describe' && call.steps?.length !== 1) fail('describe needs exactly one step.');
    if (action === 'eval' && !call.expression) fail('eval needs an expression.');
    if (action === 'wait' && !(call.wait && (call.wait.cancel || call.wait.text || call.wait.gone || call.wait.url || call.wait.change || call.wait.idle))) fail('wait needs text, gone, url, change or idle.');
    return { call };
  } catch (error) {
    if (error instanceof Invalid) return { error: error.message };
    throw error;
  }
}

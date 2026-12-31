// An iPhone on iOS 27 or newer behind PhoneDriver, through its own developer services.
// Owns: phone-shaped results. One unit for everything: the iPhone's points, so an element's place, a picture's factor and a touch
// always agree. Never: something installed on the phone, an Apple login, a touch on a turned screen, or a silent second try.
import { WorkforceError } from '../../shared/errors.ts';
import { pngSize, shrinkPng } from '../computer/png.ts';
import type { PhoneDriver, PhoneStepOptions, PhoneShot, PhoneTree, PhoneOpenTarget, PhoneTouched } from '../phone/driver.ts';
import { renderDump, type PhoneNode } from '../phone/uiautomator.ts';
import { LOCKED, object, type Answer, type NativeCommands } from './cli.ts';

const fail = (why: string): never => { throw new WorkforceError('unavailable', why); };
const MAX_EDGE = 1600;
const WHERE = 'iPhone main screen, upright';
const TURNED = 'The iPhone is turned sideways. Hold it upright and take a new picture. Nothing was touched.';
const KEYS: Record<string, string> = { home: 'home', lock: 'lock', 'volume-up': 'volume_up', 'volume-down': 'volume_down' };
const TAPPABLE = new Set(['button', 'link', 'switch', 'tab', 'key', 'text_field', 'secure_text_field', 'search_field', 'adjustable']);

interface Size { width: number; height: number }
interface Reading { size: Size; nodes: PhoneNode[]; front?: { pkg: string; title?: string } }
const words = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.slice(0, 1000) : undefined);

/** iph's answer to `read` as the elements every other phone gives. */
export function reading(answer: Answer): Reading {
  const screen = object(answer.screen);
  const size = { width: Number(screen.width), height: Number(screen.height) };
  if (!(size.width > 0) || !(size.height > 0)) return fail('The iPhone did not tell the size of its screen.');
  const apps = (Array.isArray(answer.apps) ? answer.apps : []).map(object);
  const pkgOf = (app: Answer | undefined) => words(app?.bundle_id) ?? words(app?.name);
  const byPid = new Map(apps.map((app) => [app.pid, pkgOf(app)]));
  const rows = (Array.isArray(answer.elements) ? answer.elements : []).map(object);
  const indexes = new Map(rows.map((row, index) => [row.id, index]));
  const nodes = rows.map((row, index): PhoneNode => {
    const role = String(row.role ?? 'other'); const frame = object(row.frame);
    const [x, y, w, h] = [frame.x, frame.y, frame.w, frame.h].map(Number);
    const parent = indexes.get(row.parent) ?? -1;
    const label = words(row.label); const value = words(row.value);
    const secret = role === 'secure_text_field';
    return {
      index, parent: parent < index ? parent : -1, depth: Math.max(0, Number(row.depth) || 0),
      cls: role.split('_').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(''),
      text: label ?? (secret && value ? '••••••••' : value),
      desc: label && value && label !== value ? (secret ? '••••••••' : value) : undefined,
      id: words(row.identifier), pkg: byPid.get(row.pid),
      // Every number has to be there: a place is read, never guessed.
      bounds: [x, y, w, h].every(Number.isFinite) && w > 0 && h > 0 ? [Math.round(x), Math.round(y), Math.round(x + w), Math.round(y + h)] : undefined,
      clickable: TAPPABLE.has(role) || undefined, checkable: role === 'switch' || undefined,
      checked: role === 'switch' ? value === '1' || undefined : undefined,
      enabled: row.enabled !== false, focused: row.focused === true || undefined, selected: row.selected === true || undefined, password: secret || undefined,
    };
  });
  const pkg = pkgOf(apps[0]);
  return { size, nodes, ...(pkg ? { front: { pkg, title: words(apps[0]?.name) } } : {}) };
}

/** The steps that enter a text. iph replaces {{today…}} and {{ago…}} inside a step, so no step holds two braces in a row. */
export function typingSteps(value: string): unknown[] {
  const submit = value.endsWith('\n'); const text = submit ? value.slice(0, -1) : value;
  const parts = text.split(/(?<=\{)(?=\{)/).filter(Boolean);
  const steps: unknown[] = parts.map((part) => ({ type: { text: part } }));
  return submit ? [...steps, { key: 'return' }] : steps;
}

/** iph says whether the screen looked different afterwards; without that a touch is only sent. */
const touched = (answer: Answer): PhoneTouched => (answer.screen_changed === true ? undefined : { sent: true });

export class NativePhone implements PhoneDriver {
  /** The size in points, and whether the last picture had the same shape. */
  private screens = new Map<string, Size & { upright: boolean }>();
  private listed: { at: number; udids: Set<string> } | undefined;
  private cli: NativeCommands;
  private target: (serial?: string) => { id: string; udid: string };
  private ids: () => string[];
  constructor(cli: NativeCommands, target: (serial?: string) => { id: string; udid: string }, ids: () => string[]) { this.cli = cli; this.target = target; this.ids = ids; }

  async available() { return this.ids().length > 0; }
  async devices() {
    const ids = this.ids(); if (!ids.length) return [];
    if (!this.listed || Date.now() - this.listed.at > 5_000) this.listed = { udids: new Set((await this.cli.list().catch(() => [])).map((d) => d.udid)), at: Date.now() };
    const { udids } = this.listed;
    return ids.map((serial) => ({ serial, state: udids.has(this.target(serial).udid) ? 'device' : 'offline', model: 'iPhone', transport: 'iphone-native' }));
  }
  private selected(serial?: string, step?: PhoneStepOptions) { step?.signal?.throwIfAborted(); return this.target(serial); }

  private async read(t: { id: string; udid: string }, step?: PhoneStepOptions, maxAge?: number): Promise<Reading> {
    const read = reading(await this.cli.call(t.udid, ['read', ...(maxAge ? ['--max-age', String(maxAge)] : [])], { signal: step?.signal }));
    this.screens.set(t.id, { ...read.size, upright: this.screens.get(t.id)?.upright ?? true });
    return read;
  }
  async state(serial?: string, step?: PhoneStepOptions) {
    const t = this.selected(serial, step);
    try {
      const { front } = await this.read(t, step, 1_500);
      return { serial: t.id, locked: false, interactive: true, biometric: false, ...(front ? { front } : {}) };
    } catch (error) {
      if (error instanceof WorkforceError && error.message === LOCKED) return { serial: t.id, locked: true, interactive: false, biometric: false };
      throw error; // no answer is not "unlocked"
    }
  }
  async appFor(serial?: string, open?: { app?: string; package?: string }, step?: PhoneStepOptions) {
    if (open?.app || open?.package) return open.package ? { pkg: open.package } : undefined;
    const { front } = await this.state(serial, step).catch(() => ({ front: undefined }));
    return front && { pkg: front.pkg, ...(front.title ? { label: front.title } : {}) };
  }
  async screenshot(serial?: string, step?: PhoneStepOptions): Promise<PhoneShot> {
    const t = this.selected(serial, step);
    const data = await this.cli.shot(t.udid, step?.signal); const pixels = pngSize(data);
    if (!pixels?.width || !pixels.height || Math.max(pixels.width, pixels.height) > 10_000) return fail('The iPhone did not return a picture that can be read.');
    const fits = (size: Size) => { const x = pixels.width / size.width; const y = pixels.height / size.height; return Math.abs(x - y) <= 0.01 * Math.max(x, y); };
    let screen: Size | undefined = this.screens.get(t.id);
    // Not known yet, or the phone was folded or turned since: ask once. A picture alone is still worth showing.
    if (!screen || !fits(screen)) screen = await this.read(t, step).then((r) => r.size, () => undefined);
    step?.signal?.throwIfAborted();
    const upright = screen !== undefined && fits(screen) && screen.width <= screen.height;
    if (screen) this.screens.set(t.id, { ...screen, upright });
    const small = shrinkPng(data, MAX_EDGE);
    const place = upright ? screen! : pixels;
    return { serial: t.id, data: small.data, mime: 'image/png', width: small.width, height: small.height, scale: place.width / small.width, screen: place,
      where: upright ? WHERE : 'iPhone main screen; only to look at: held sideways, or its size in points is unknown, so no touch from this picture' };
  }
  async uiTree(serial?: string, step?: PhoneStepOptions): Promise<PhoneTree> {
    const t = this.selected(serial, step);
    const { nodes, size } = await this.read(t, step);
    return { serial: t.id, nodes, screen: size, where: WHERE, ...renderDump(nodes) };
  }

  private async points(serial: string | undefined, points: Array<{ x: number; y: number }>, step?: PhoneStepOptions) {
    const t = this.selected(serial, step);
    const size = this.screens.get(t.id) ?? { ...(await this.read(t, step)).size, upright: true };
    if (!size.upright || size.width > size.height) fail(TURNED);
    const at = points.map(({ x, y }) => {
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= size.width || y >= size.height) fail(`The point is outside the iPhone's screen (${size.width}×${size.height}). Nothing was touched.`);
      return `${Math.round(x * 10) / 10},${Math.round(y * 10) / 10}`;
    });
    return { t, at: at.join(',') };
  }
  async tap(serial: string | undefined, x: number, y: number, step?: PhoneStepOptions) {
    const { t, at } = await this.points(serial, [{ x, y }], step);
    return touched(await this.cli.call(t.udid, ['tap', at], { signal: step?.signal }));
  }
  async swipe(serial: string | undefined, from: { x: number; y: number }, to: { x: number; y: number }, durationMs = 300, step?: PhoneStepOptions, via?: Array<{ x: number; y: number }>) {
    if (via?.length) fail('On the iPhone one swipe goes straight from start to end. Nothing was touched.');
    if (!Number.isFinite(durationMs) || durationMs < 50 || durationMs > 10_000) fail('A swipe takes 50 to 10000 milliseconds. Nothing was touched.');
    const { t, at } = await this.points(serial, [from, to], step);
    return touched(await this.cli.call(t.udid, ['swipe', at, '--duration', String(Math.round(durationMs))], { signal: step?.signal }));
  }
  /** Any text, over the phone's clipboard, which iph puts back afterwards. */
  async type(serial: string | undefined, value: string, step?: PhoneStepOptions) {
    const t = this.selected(serial, step); const steps = typingSteps(value);
    if (!steps.length) return;
    const answer = await this.cli.call(t.udid, ['batch', '-'], { signal: step?.signal, input: JSON.stringify(steps), ms: 90_000 });
    if (value.endsWith('\n')) return; // after Return the field may be another one
    const last = object((Array.isArray(answer.steps) ? answer.steps : []).at(-1));
    return typeof last.value === 'string' ? last.value : undefined;
  }
  async key(serial: string | undefined, name: string, step?: PhoneStepOptions) {
    const button = Object.hasOwn(KEYS, name) ? KEYS[name] : fail('Keys on the iPhone: home, lock, volume-up, volume-down. Nothing was pressed.');
    const t = this.selected(serial, step);
    await this.cli.call(t.udid, ['button', button], { signal: step?.signal });
    return name;
  }
  async open(serial: string | undefined, target: PhoneOpenTarget, step?: PhoneStepOptions) {
    const app = target.package ?? target.app;
    if (!app || !/^[^\s-][^\r\n]{0,239}$/.test(app) || target.url || target.shortcut || target.iphone || target.screen === 'second') return fail('On the iPhone an installed app opens by its name (app) or bundle ID (package). For a link, open the browser and type it.');
    const t = this.selected(serial, step);
    const answer = await this.cli.call(t.udid, ['launch', app], { signal: step?.signal });
    const opened = words(answer.bundle_id) ?? app;
    return answer.verified === true ? opened : { opened, stateUnknown: true };
  }
  async say(): Promise<never> { return fail('An iPhone controlled from this PC has no Autark bubble. Write to the person in the chat.'); }
}

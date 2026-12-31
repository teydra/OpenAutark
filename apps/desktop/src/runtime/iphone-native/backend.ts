// iOS 27 native developer services behind PhoneDriver: one picture first, optional text list on request.
// Owns: phone-shaped results and fail-closed input coordinates. Never: a runner, Apple login, or silent retries.
import { WorkforceError } from '../../shared/errors.ts';
import type { PhoneDriver, PhoneStepOptions, PhoneShot, PhoneTree, PhoneOpenTarget } from '../phone/driver.ts';
import type { PhoneNode } from '../phone/uiautomator.ts';
import { CORE, type NativeCommands } from './cli.ts';

export const LOCKED = 'Your iPhone is locked. Unlock it on the phone, then try again.';
const fail = (why: string): never => { throw new WorkforceError('unavailable', why); };
const object = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};

export function lockState(value: unknown): boolean {
  const v = object(value);
  if (typeof v.deviceIsLocked === 'boolean') return v.deviceIsLocked;
  return fail('The iPhone did not report whether it is locked. No input was sent. Unlock it and check again.');
}
export function pngSize(data: Buffer): { width: number; height: number } {
  if (data.length < 24 || data.length > 32 * 1024 * 1024 || data.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return fail('The iPhone did not return a valid PNG picture.');
  const width = data.readUInt32BE(16); const height = data.readUInt32BE(20);
  if (width < 1 || height < 1 || width > 10000 || height > 10000) return fail('The iPhone picture has an unsupported size.');
  return { width, height };
}
/** list-items reports captions but NO rectangles. Do not invent clickable bounds from an inspector identifier. */
export function textItems(value: unknown): PhoneNode[] {
  if (!Array.isArray(value)) return fail('The iPhone did not return an element list.');
  return value.slice(0, 500).map((v, index) => {
    const row = object(v);
    return { index, depth: 0, parent: -1, text: typeof row.caption === 'string' ? row.caption.slice(0, 1000) : undefined,
      desc: typeof row.spoken_description === 'string' ? row.spoken_description.slice(0, 1000) : undefined };
  });
}

export class NativePhone implements PhoneDriver {
  private pictures = new Map<string, { width: number; height: number; at: number }>();
  private cli: NativeCommands;
  private target: (serial?: string) => { id: string; udid: string };
  private ids: () => string[];
  constructor(cli: NativeCommands, target: (serial?: string) => { id: string; udid: string }, ids: () => string[]) { this.cli = cli; this.target = target; this.ids = ids; }
  async available() { return this.ids().length > 0; }
  async devices() {
    const ids = this.ids(); if (!ids.length) return [];
    const seen = new Set((await this.cli.list().catch(() => [])).map((d) => d.udid));
    return ids.map((serial) => ({ serial, state: seen.has(this.target(serial).udid) ? 'device' : 'offline', model: 'iPhone (native developer connection)', transport: 'iphone-native' }));
  }
  private selected(serial?: string, step?: PhoneStepOptions) { step?.signal?.throwIfAborted(); return this.target(serial); }
  async state(serial?: string, step?: PhoneStepOptions) {
    const t = this.selected(serial, step);
    const locked = lockState(await this.cli.call(t.udid, [...CORE, 'get-lockstate'], step?.signal));
    return { serial: t.id, locked, interactive: !locked, biometric: false };
  }
  private async unlocked(serial?: string, step?: PhoneStepOptions) {
    const t = this.selected(serial, step);
    if ((await this.state(t.id, step)).locked) fail(LOCKED);
    return t;
  }
  async screenshot(serial?: string, step?: PhoneStepOptions): Promise<PhoneShot> {
    const t = await this.unlocked(serial, step);
    const data = await this.cli.shot(t.udid, step?.signal); const size = pngSize(data);
    // This preview refuses ambiguous multi-panel/rotated touch coordinates; never guess where a tap lands.
    await this.portrait(t.udid, step);
    this.pictures.set(t.id, { ...size, at: Date.now() });
    return { serial: t.id, data, mime: 'image/png', ...size, scale: 1, screen: size, where: 'iPhone main screen (native developer connection; portrait only)' };
  }
  private async portrait(udid: string, step?: PhoneStepOptions): Promise<void> {
    const info = object(await this.cli.call(udid, [...CORE, 'get-display-info'], step?.signal));
    const displays = (Array.isArray(info.displays) ? info.displays : []).map(object).filter((d) => !d.external);
    if (displays.length !== 1 || displays[0].currentOrientation !== 'rot0') fail('This preview needs one iPhone display held upright in portrait. Turn it upright and take a new picture before touching it.');
  }
  async uiTree(serial?: string, step?: PhoneStepOptions): Promise<PhoneTree> {
    const t = await this.unlocked(serial, step);
    const nodes = textItems(await this.cli.call(t.udid, ['developer', 'accessibility', 'list-items'], step?.signal, 30_000));
    return { serial: t.id, nodes, count: nodes.length, truncated: nodes.length === 500,
      text: ['iPhone accessibility captions (inspector focus moves; no positions). Use a screenshot for touch coordinates.', ...nodes.map((n) => `${n.index}: ${n.text ?? n.desc ?? '(no label)'}`)].join('\n') };
  }
  private async points(serial: string | undefined, points: Array<{ x: number; y: number }>, step?: PhoneStepOptions) {
    const t = await this.unlocked(serial, step); await this.portrait(t.udid, step);
    const size = this.pictures.get(t.id);
    if (!size || Date.now() - size.at > 60_000) fail('Take a fresh iPhone screenshot before touching it.');
    const normalized = points.map(({ x, y }) => {
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= size!.width || y >= size!.height) fail('The touch is outside the last iPhone picture. No input was sent.');
      return [String(x / size!.width), String(y / size!.height)];
    }).flat();
    return { t, normalized };
  }
  async tap(serial: string | undefined, x: number, y: number, step?: PhoneStepOptions) {
    const { t, normalized } = await this.points(serial, [{ x, y }], step);
    await this.cli.call(t.udid, [...CORE, 'hid', 'tap', ...normalized], step?.signal);
  }
  async swipe(serial: string | undefined, from: { x: number; y: number }, to: { x: number; y: number }, durationMs = 300, step?: PhoneStepOptions, via?: Array<{ x: number; y: number }>) {
    if (via?.length) fail('Native iPhone control supports a straight swipe, not a recorded path.');
    if (!Number.isFinite(durationMs) || durationMs < 50 || durationMs > 10000) fail('Swipe duration must be between 50 and 10000 milliseconds.');
    const { t, normalized } = await this.points(serial, [from, to], step);
    await this.cli.call(t.udid, [...CORE, 'hid', 'drag', ...normalized, '--duration', String(durationMs / 1000)], step?.signal);
  }
  async type(serial: string | undefined, value: string, step?: PhoneStepOptions) {
    // Check the whole string first: upstream otherwise types a prefix before rejecting a Unicode character.
    if (!/^[\x20-\x7e\n\t]*$/.test(value) || value.length > 1000) fail('Native iPhone typing currently accepts up to 1000 plain English characters, tabs and newlines. Nothing was typed.');
    const t = await this.unlocked(serial, step);
    // Options precede --, so a leading hyphen in user text is never an option.
    await this.cli.call(t.udid, [...CORE, 'universal-hid-service', 'type', '--', value], step?.signal, Math.min(120_000, 15_000 + value.length * 120));
  }
  async key(serial: string | undefined, name: string, step?: PhoneStepOptions) {
    if (!['home', 'lock', 'volume-up', 'volume-down'].includes(name)) fail('Native iPhone keys: home, lock, volume-up, volume-down. Nothing was pressed.');
    const t = await this.unlocked(serial, step);
    await this.cli.call(t.udid, [...CORE, 'hid', 'button', name], step?.signal); this.pictures.delete(t.id); return name;
  }
  async open(serial: string | undefined, target: PhoneOpenTarget, step?: PhoneStepOptions) {
    if (!target.package || !/^[A-Za-z0-9][A-Za-z0-9.-]{1,240}$/.test(target.package) || target.url || target.app || target.shortcut || target.iphone || target.screen === 'second') fail('Native iPhone control opens an installed app by its bundle ID (package), on the main screen.');
    const t = await this.unlocked(serial, step);
    await this.cli.call(t.udid, [...CORE, 'launch-application', target.package!, '--no-kill-existing'], step?.signal); this.pictures.delete(t.id); return target.package!;
  }
  async say(): Promise<never> { return fail('Native iPhone control has no Autark bubble. Write to the person in the chat.'); }
}

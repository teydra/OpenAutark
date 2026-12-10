// Named tools for Android maintenance (phone.status and phone.logcat also over the Autark link, app-maintenance.ts; the rest over ADB)
// and Android SDK emulators. Owns: schemas, phone and APK file gates, summaries. Never: dispatches an arbitrary ADB command.
import { stat } from 'node:fs/promises';
import { defineTool } from '../tools/builtin/util.ts';
import { realInside } from '../tools/builtin/files.ts';
import { json, failure, type ToolContext, type ToolDef } from '../tools/types.ts';
import { PHONE_LINKED } from './linked.ts';
import type { MaintenancePhone } from './drivers.ts';
import { APP_ACTIONS, LOG_LINES_MAX, PRIORITIES, SETTING_SPACES, type Maintenance } from './maintenance.ts';
import { EMULATOR_ACTIONS, type EmulatorArgs } from './sdk-tools.ts';

type Args<K extends Maintenance['kind']> = Omit<Extract<Maintenance, { kind: K }>, 'kind'> & { serial?: string };
type Schema = Record<string, unknown>;
const string = (maxLength: number, description?: string) => ({ type: 'string', maxLength, ...(description ? { description } : {}) });
const enumOf = (...values: string[]) => ({ type: 'string', enum: values });
const schema = (properties: Schema, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });
const serial = string(120, 'From phone.devices: an Autark app phone (device ID) for phone.status and phone.logcat over the link, an ADB serial for everything else; required if several phones are attached.');
const common = { category: 'device', remote: true, requires: 'device', needs: { gate: 'phone' } } as const;
const action = (summary: string, ctx: ToolContext, reversible: boolean) => ({ summary, resource: ctx.deviceId ?? 'this PC', reversible, external: false });
const label = (value: string | undefined) => (value ?? '').slice(0, 100);

export function maintenanceTools(driver: MaintenancePhone): ToolDef[] {
  const adb = { ...common, worksWhen: PHONE_LINKED };
  const run = async (target: string | undefined, op: Maintenance, ctx: ToolContext) => driver.maintenance
    ? json(await driver.maintenance(target, op, ctx.signal, ctx.runId))
    : failure('ADB maintenance is not set up on this PC.');
  return [
    defineTool<Args<'status'>>({
      ...adb, name: 'phone.status', needs: { gate: 'phone', job: 'look' },
      description: 'Shows a phone’s connection, display, battery, Android version and model. Over ADB it adds power state, free storage with what takes the most space (kinds and the biggest apps), and can wait for it to come online; over the Autark link (an app phone with Phone use on) it adds charging, screen lock, network, free storage and the app version.',
      inputSchema: schema({ serial, waitS: { type: 'integer', minimum: 0, maximum: 60, description: 'Seconds to wait for ADB online; default 0.' } }),
      describe: (args, ctx) => action('Read Android status ' + label(args.serial), ctx, true),
      run: ({ serial, ...args }, ctx) => run(serial, { kind: 'status', ...args }, ctx),
    }),
    defineTool<Args<'install'>>({
      ...adb, name: 'phone.install',
      needs: { gate: 'phone', more: (args) => typeof args.apk === 'string' ? [{ capability: 'read', path: args.apk }] : [] },
      description: 'Installs one APK from the workspace onto a phone over ADB (not yet over the Autark link) and reports its package and version; requires Android SDK Build-Tools.',
      inputSchema: schema({ serial, apk: string(1024, 'APK path inside the workspace on the selected PC.') }, ['apk']),
      describe: (args, ctx) => action('Install APK ' + label(args.apk) + ' on ' + (label(args.serial) || 'the ADB phone'), ctx, false),
      async run({ serial, apk }, ctx) {
        if (!/\.apk$/i.test(apk)) return failure('Pass an .apk file in the workspace.');
        const file = await realInside(ctx.services.paths.workspace, apk);
        if (!/\.apk$/i.test(file) || !(await stat(file).catch(() => undefined))?.isFile()) return failure('The APK must be an existing file in the workspace.');
        return run(serial, { kind: 'install', apk: file }, ctx);
      },
    }),
    defineTool<Args<'setting'>>({
      ...adb, name: 'phone.setting', needs: { gate: 'phone', job: (args) => (args.action === 'get' && args.value === undefined ? 'look' : undefined) },
      description: 'Reads or writes one system, secure or global Android setting on a phone over ADB (not yet over the Autark link).',
      hideArgs: ['value'],
      inputSchema: schema({ serial, action: enumOf('get', 'put'), namespace: enumOf(...SETTING_SPACES), key: string(128), value: string(2048, 'Required for put; omitted for get.') }, ['action', 'namespace', 'key']),
      describe: (args, ctx) => action((args.action === 'get' ? 'Read ' : 'Change ') + label(args.namespace) + ' Android setting ' + label(args.key) + ' on ' + (label(args.serial) || 'the ADB phone'), ctx, args.action === 'get'),
      run: ({ serial, ...args }, ctx) => run(serial, { kind: 'setting', ...args }, ctx),
    }),
    defineTool<Args<'apps'>>({
      ...adb, name: 'phone.apps', needs: { gate: 'phone', job: (args) => (args.action === 'list' ? 'look' : undefined) }, // uninstall, clear …: their own ask
      description: 'Lists apps or enables, disables, force-stops, uninstalls or clears one Android package on a phone over ADB (not yet over the Autark link). Uninstall and clear cannot be undone: first confirm the serial (its model shows in phone.status) and the exact package name.',
      inputSchema: schema({ serial, action: enumOf(...APP_ACTIONS), package: string(255, 'Required except for list.'), filter: string(255, 'Case-insensitive package search, for list only.'), thirdParty: { type: 'boolean', description: 'For list only: omit system apps.' } }, ['action']),
      describe: (args, ctx) => action('Android apps: ' + label(args.action) + ' ' + label(args.package) + ' on ' + (label(args.serial) || 'the ADB phone'), ctx, ['list', 'enable', 'disable'].includes(args.action)),
      run: ({ serial, ...args }, ctx) => run(serial, { kind: 'apps', ...args }, ctx),
    }),
    defineTool<Args<'logcat'>>({
      ...adb, name: 'phone.logcat', needs: { gate: 'phone', job: 'look' },
      description: 'Reads a capped tail of recent Android logs from a phone over ADB, optionally filtered by tag, priority, running main app process or time. Over the Autark link (an app phone with Phone use on) it reads Autark’s own log only, redacted, with no package filter.',
      inputSchema: schema({
        serial, count: { type: 'integer', minimum: 1, maximum: LOG_LINES_MAX, description: 'Default 100; large results are also capped by size.' },
        tag: string(80), package: string(255, 'Exact package name; logs for its currently running main process only.'),
        priority: enumOf(...PRIORITIES), since: string(40, 'ISO timestamp with a time zone.'),
      }),
      describe: (args, ctx) => action('Read Android logs ' + label(args.package ?? args.tag), ctx, true),
      run: ({ serial, ...args }, ctx) => run(serial, { kind: 'logcat', ...args }, ctx),
    }),
    defineTool<EmulatorArgs>({
      // Offered like every phone.* tool: where adb is installed on this PC or an app phone is linked
      // (an SDK with the emulator brings its platform-tools adb), so a PC without phones offers no phone tool.
      ...adb, name: 'phone.emulator',
      description: 'Lists Android virtual devices, boots one with or without a window, stops one Autark started, or reports online emulator connections on this PC.',
      inputSchema: schema({ action: enumOf(...EMULATOR_ACTIONS), avd: string(120, 'Virtual device name from list; required for boot and stop.'), headless: { type: 'boolean', description: 'Boot only; default true (no window or sound).' } }, ['action']),
      describe: (args, ctx) => action('Android emulator: ' + label(args.action) + ' ' + label(args.avd), ctx, args.action === 'list' || args.action === 'status'),
      async run(args, ctx) { return driver.emulator ? json(await driver.emulator(args, ctx.signal)) : failure('No emulator on this PC.'); },
    }),
  ];
}

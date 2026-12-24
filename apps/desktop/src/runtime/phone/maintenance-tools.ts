// Named tools for Android maintenance (phone.status and phone.logcat also over the Autark link, app-maintenance.ts; the rest over ADB)
// and Android SDK emulators. Owns: schemas, phone and APK file gates, summaries. Never: dispatches an arbitrary ADB command.
import { stat } from 'node:fs/promises';
import { defineTool } from '../tools/builtin/util.ts';
import { realInside } from '../tools/builtin/files.ts';
import { json, failure, type ToolContext, type ToolDef, type ToolOutput } from '../tools/types.ts';
import { PHONE_LINKED } from './linked.ts';
import { phone } from './step.ts';
import type { MaintenancePhone } from './drivers.ts';
import { APP_ACTIONS, LOG_LINES_MAX, PRIORITIES, SETTING_SPACES, type Maintenance } from './maintenance.ts';
import { EMULATOR_ACTIONS, type EmulatorArgs } from './sdk-tools.ts';

type Args<K extends Maintenance['kind']> = Omit<Extract<Maintenance, { kind: K }>, 'kind'> & { serial?: string };
type Schema = Record<string, unknown>;
const string = (maxLength: number, description?: string) => ({ type: 'string', maxLength, ...(description ? { description } : {}) });
const enumOf = (...values: string[]) => ({ type: 'string', enum: values });
const schema = (properties: Schema, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });
const common = { category: 'device', remote: true, needs: { gate: 'phone' } } as const;
const label = (value: string | undefined) => (value ?? '').slice(0, 100);

/** `list`: every phone this PC can use (list.ts), what phone.status shows when the call names none. */
export function maintenanceTools(driver: MaintenancePhone, list?: (ctx: ToolContext) => Promise<ToolOutput>): ToolDef[] {
  const pc = { ...common, worksWhen: PHONE_LINKED };
  const adb = { ...pc, onPhone: true } as const;
  /** A call without a phone, and without the wait for one, asks for the list. */
  const listed = (args: Args<'status'>) => args.serial === undefined && args.waitS === undefined;
  const run = async (target: string | undefined, op: Maintenance, ctx: ToolContext) => driver.maintenance
    ? json(await driver.maintenance(target, op, ctx.signal, ctx.runId))
    : failure('ADB maintenance is not set up on this PC.');
  return [
    defineTool<Args<'status'>>({
      ...adb, name: 'phone.status', needs: { gate: 'phone', job: 'look' },
      description: 'Shows the phones I can use from here and their state. They are the person\'s phone with the Autark app, phones over ADB, and phones nearby that offer pairing. Each says whether its adb link is up or being repaired; one through the Autark app opens by itself when a tool needs it. With device one phone comes in detail: connection, display, battery, Android version and model; over ADB also power state and free storage with what takes the most space; over the Autark app charging, screen lock, network, free storage and the app version.',
      inputSchema: schema({
        device: { description: 'The phone, by its number in my device list or the ADB serial phone.status shows; needed only when several are linked. Without it: the list.' },
        waitS: { type: 'integer', minimum: 0, maximum: 60, description: 'Over ADB: seconds to wait for the phone to come online; default 0.' },
      }),
      replaces: { 'phone.devices': true },
      describe: (args, ctx) => phone(listed(args) ? 'List connected phones' : 'Read Android status ' + label(args.serial), ctx, true),
      wire: (args) => (listed(args) ? { name: 'phone.devices', args: {} } : { name: 'phone.status', args: { ...args } }),
      run: ({ serial, ...args }, ctx) => (list && listed({ serial, ...args }) ? list(ctx) : run(serial, { kind: 'status', ...args }, ctx)),
    }),
    defineTool<Args<'install'>>({
      ...adb, name: 'phone.install',
      needs: { gate: 'phone', more: (args) => typeof args.apk === 'string' ? [{ capability: 'read', path: args.apk }] : [] },
      description: 'Installs one APK from the workspace onto a phone and reports its package and version. It works over ADB, also through the Autark app with Full access on. It needs the Android SDK Build-Tools on the PC.',
      inputSchema: schema({ apk: string(1024, "The APK's path inside the workspace on the PC the phone hangs on.") }, ['apk']),
      describe: (args, ctx) => phone('Install APK ' + label(args.apk) + ' on ' + (label(args.serial) || 'the ADB phone'), ctx, false),
      async run({ serial, apk }, ctx) {
        if (!/\.apk$/i.test(apk)) return failure('Pass an .apk file in the workspace.');
        const file = await realInside(ctx.services.paths.workspace, apk);
        if (!/\.apk$/i.test(file) || !(await stat(file).catch(() => undefined))?.isFile()) return failure('The APK must be an existing file in the workspace.');
        return run(serial, { kind: 'install', apk: file }, ctx);
      },
    }),
    defineTool<Args<'setting'>>({
      ...adb, name: 'phone.setting', needs: { gate: 'phone', job: (args) => (args.action === 'get' && args.value === undefined ? 'look' : undefined) },
      description: 'Reads or writes one system, secure or global Android setting on a phone. It works over ADB, also through the Autark app with Full access on.',
      hideArgs: ['value'],
      inputSchema: schema({ action: enumOf('get', 'put'), namespace: enumOf(...SETTING_SPACES), key: string(128), value: string(2048, 'For put.') }, ['action', 'namespace', 'key']),
      describe: (args, ctx) => phone((args.action === 'get' ? 'Read ' : 'Change ') + label(args.namespace) + ' Android setting ' + label(args.key) + ' on ' + (label(args.serial) || 'the ADB phone'), ctx, args.action === 'get'),
      run: ({ serial, ...args }, ctx) => run(serial, { kind: 'setting', ...args }, ctx),
    }),
    defineTool<Args<'apps'>>({
      ...adb, name: 'phone.apps', needs: { gate: 'phone', job: (args) => (args.action === 'list' ? 'look' : undefined) }, // uninstall, clear …: their own ask
      description: 'Lists the apps on a phone, or enables, disables, stops, uninstalls or clears one package. It works on Android packages over ADB, also through the Autark app with Full access on; stopping is a force-stop. Uninstall and clear cannot be undone, so I check the phone (its model shows in phone.status) and the exact package name first.',
      inputSchema: schema({ action: enumOf(...APP_ACTIONS), package: string(255, 'The package; not needed for list.'), filter: string(255, 'For list: words of the package name, in any case.'), thirdParty: { type: 'boolean', description: 'For list: true leaves the system apps out.' } }, ['action']),
      describe: (args, ctx) => phone('Android apps: ' + label(args.action) + ' ' + label(args.package) + ' on ' + (label(args.serial) || 'the ADB phone'), ctx, ['list', 'enable', 'disable'].includes(args.action)),
      run: ({ serial, ...args }, ctx) => run(serial, { kind: 'apps', ...args }, ctx),
    }),
    defineTool<Args<'logcat'>>({
      ...adb, name: 'phone.logcat', needs: { gate: 'phone', job: 'look' },
      description: "Reads the tail of a phone's Android log, filtered by tag, priority, package or time. It works over ADB. Over the Autark app (Phone use on) it reads Autark's own log only, redacted, without a package filter.",
      inputSchema: schema({
        count: { type: 'integer', minimum: 1, maximum: LOG_LINES_MAX, description: 'Default 100; a large answer is also capped by size.' },
        tag: string(80), package: string(255, 'The exact package name: the log of its running main process.'),
        priority: enumOf(...PRIORITIES), since: string(40, 'An ISO time with a time zone.'),
      }),
      describe: (args, ctx) => phone('Read Android logs ' + label(args.package ?? args.tag), ctx, true),
      run: ({ serial, ...args }, ctx) => run(serial, { kind: 'logcat', ...args }, ctx),
    }),
    defineTool<EmulatorArgs>({
      // Offered like every phone.* tool: where adb is installed on this PC or an app phone is linked
      // (an SDK with the emulator brings its platform-tools adb), so a PC without phones offers no phone tool.
      ...pc, name: 'phone.emulator',
      description: 'Lists the Android virtual devices on a PC, boots one or stops one that Autark started. It boots with or without a window and also shows the emulators that are online.',
      inputSchema: schema({ action: enumOf(...EMULATOR_ACTIONS), avd: string(120, "The virtual device's name from list; for boot and stop."), headless: { type: 'boolean', description: 'For boot: default true, without window or sound.' } }, ['action']),
      describe: (args, ctx) => phone('Android emulator: ' + label(args.action) + ' ' + label(args.avd), ctx, args.action === 'list' || args.action === 'status'),
      async run(args, ctx) { return driver.emulator ? json(await driver.emulator(args, ctx.signal)) : failure('No emulator on this PC.'); },
    }),
  ];
}

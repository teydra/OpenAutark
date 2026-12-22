// 5A2 (owner: "read Authenticator codes", Stripe 2FA via the S9's authenticator): phone.authenticator_code opens the
// authenticator app on the phone, reads its screen (the accessibility tree – a code app forbids screenshots), takes the
// live code beside the named account into the vault entry secret://phone-code (the same one phone.code fills) and returns
// only the handle. A phone kept dark (screenDark) is not woken: the tree reads it with its screen off.
// Owns: the tool, the known authenticator apps and authCodeIn (which code belongs to which account).
// Never: returns or logs the code, wakes the screen, or taps anything in the app.

import { defineTool } from '../tools/builtin/util.ts';
import { failure, text, type ToolContext, type ToolDef } from '../tools/types.ts';
import type { JobScope } from '../../shared/model/security-settings.ts';
import type { PhoneDriver } from './driver.ts';
import type { PhoneNode } from './uiautomator.ts';
import { CODE_ID } from './notification-tools.ts';
import { lockLine } from './wait.ts';
import { phone, phoneStep } from './step.ts';

/** Authenticator apps by package, the first installed one is opened when no package is named. */
export const AUTH_APPS = [
  'com.google.android.apps.authenticator2', // Google Authenticator
  'com.azure.authenticator', // Microsoft Authenticator
  'com.authy.authy',
  'com.beemdevelopment.aegis',
  'org.fedorahosted.freeotp',
  'com.twofasapp',
] as const;

const CODE = /^\d{3}[\s\u00a0]?\d{3}$|^\d{4}[\s\u00a0]?\d{4}$|^\d{7}$/;
const READ_MS = 1500;
const label = (node: PhoneNode) => `${node.text ?? ''} ${node.desc ?? ''}`.trim();
const middle = (node: PhoneNode) => (node.bounds ? (node.bounds[1] + node.bounds[3]) / 2 : Number.NaN);

/** The live code beside `account` on an authenticator's screen: the code nearest the account's line; 'several' when the account is not named and more show. */
export function authCodeIn(nodes: PhoneNode[], account: string): string | 'several' | undefined {
  const codes = nodes.filter((node) => CODE.test((node.text ?? '').trim()) || CODE.test((node.desc ?? '').trim()));
  const digits = (node: PhoneNode) => (CODE.test((node.text ?? '').trim()) ? node.text! : node.desc!).replace(/\D/g, '');
  if (!codes.length) return undefined;
  const words = account.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return codes.length === 1 ? digits(codes[0]) : 'several';
  const named = nodes.filter((node) => !codes.includes(node) && words.every((word) => label(node).toLowerCase().includes(word)));
  if (!named.length) return undefined;
  let best: { code: string; far: number } | undefined;
  for (const at of named) {
    for (const code of codes) {
      const far = Math.abs(middle(code) - middle(at));
      if (Number.isFinite(far) && (!best || far < best.far)) best = { code: digits(code), far };
    }
  }
  return best?.code ?? (codes.length === 1 ? digits(codes[0]) : undefined);
}

export function authenticatorTool(adb: PhoneDriver, scopeIn: (args: Record<string, unknown>, ctx: ToolContext, open: { package: string }) => Promise<JobScope | 'look' | undefined>): ToolDef {
  return defineTool<{ account: string; package?: string; serial?: string }>({
    name: 'phone.authenticator_code',
    description: `Reads the live code of one account in the authenticator app on the phone (Google or Microsoft Authenticator, Authy, Aegis, FreeOTP, 2FAS) and stores it as secret://${CODE_ID}. I fill that handle into the code field within about 30 seconds, so the code never reaches me. The phone must be unlocked. A 2FA entry kept in the catalog needs no phone (secrets.list kind "totp").`,
    inputSchema: {
      type: 'object',
      properties: {
        account: { type: 'string', minLength: 1, maxLength: 100, description: 'Words of the account as the app lists it, e.g. "Stripe".' },
        package: { type: 'string', maxLength: 200, description: `The app's package; default the first of ${AUTH_APPS.join(', ')}.` },
      },
      required: ['account'], additionalProperties: false,
    },
    category: 'device', remote: true, onPhone: true,
    needs: { gate: 'phone', job: 'use', scope: (args, ctx) => scopeIn(args, ctx, { package: typeof args.package === 'string' && args.package ? args.package : AUTH_APPS[0] }) },
    waitsOn: 'phone',
    describe: (args, ctx) => phone(`Read the ${String(args.account).slice(0, 60)} code in the phone's authenticator`, ctx, true),
    async run(args, ctx) {
      const step = phoneStep(ctx);
      // The phone itself is asked (aside), not a second screen: behind its lock the codes stay closed.
      const state = await adb.state(args.serial, step, true).catch(() => undefined);
      if (state?.locked) return failure(lockLine(state) || 'The phone is locked. The person unlocks it on the phone.');
      const serial = state?.serial ?? args.serial;
      ctx.status('opening the authenticator on the phone');
      let opened: string | undefined;
      for (const pkg of args.package ? [args.package] : AUTH_APPS) {
        try { await adb.open(serial, { package: pkg }, step); } catch { continue; } // not installed: the next one
        const front = (await adb.state(serial, step).catch(() => undefined))?.front?.pkg;
        if (front === undefined || front === pkg) { opened = pkg; break; } // a front the phone does not tell counts as opened
      }
      if (!opened) return failure(`No authenticator app opened on the phone (tried ${(args.package ? [args.package] : AUTH_APPS).join(', ')}). Name its package.`);
      ctx.status('reading the code');
      let found: ReturnType<typeof authCodeIn>;
      for (let tries = 0; tries < 3 && !found && !ctx.signal.aborted; tries++) {
        await new Promise((resolve) => setTimeout(resolve, READ_MS));
        found = authCodeIn((await adb.uiTree(serial, step)).nodes, args.account);
      }
      if (found === 'several') return failure('The authenticator shows several codes: name the account.');
      if (!found) return failure(`No code for "${args.account}" is readable in ${opened}. The account may be further down or its codes hidden (Microsoft Authenticator shows one after a tap on the account); phone.ui_tree shows the screen.`);
      await ctx.services.secrets.save({ id: CODE_ID, label: 'Last one-time code from the phone', kind: 'password', value: found, createdBy: ctx.agent.id,
        description: 'The newest sign-in code taken on the phone (phone.code or phone.authenticator_code); the next one replaces it.', source: `${opened}: ${args.account.slice(0, 60)}` });
      return text(`The ${args.account} code from ${opened} is stored as secret://${CODE_ID}. Fill that handle into the code field now – it changes within 30 seconds.`);
    },
  });
}

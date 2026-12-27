// Whether this PC may listen for people from outside without a question on its screen. On Windows the first program that
// listens is met with "Do you want to allow this app …?"; in the middle of a meeting nobody shall see that, and a relay
// behind a "no" helps nobody. So the rules are read first, and a PC without a rule for this very program does not relay.
// The rule is there as a rule: set up with the lock-screen service (resources/broker/install.ps1), or made by Windows when
// the person answered its question at the peer listener, which listens on the same network from the first start on.
// Reading needs no administrator rights. Other systems ask nobody when a signed app listens.
// Owns: reading that answer. Never: a change to the firewall.

import path from 'node:path';
import { execFile } from '../../../host/child-process.ts';

const RULES = 'HKLM\\SYSTEM\\CurrentControlSet\\Services\\SharedAccess\\Parameters\\FirewallPolicy\\FirewallRules';
/** On a busy PC the registry's own tool took three seconds. */
const READ_MS = 20_000;
const NO_AGAIN_MS = 10 * 60_000;

/** The rules let `exe` be reached over UDP and TCP on private and public networks; `text` is what `reg query` prints. */
export function allowed(text: string, exe: string): boolean {
  const open = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const at = line.indexOf('|Action=');
    if (at < 0) continue;
    const fields = line.slice(at + 1).trim().split('|').map((field) => { const cut = field.indexOf('='); return [field.slice(0, cut), field.slice(cut + 1)] as const; });
    const all = (name: string) => fields.filter(([key]) => key === name).map(([, value]) => value);
    const one = (name: string) => all(name)[0];
    if (one('Active') !== 'TRUE' || one('Dir') !== 'In' || one('App')?.toLowerCase() !== exe.toLowerCase()) continue;
    const protocols = one('Protocol') === undefined ? ['6', '17'] : all('Protocol');
    if (one('Action') === 'Block') { if (protocols.some((protocol) => protocol === '6' || protocol === '17')) return false; continue; } // a block wins over every allow
    if (one('Action') !== 'Allow' || fields.some(([key]) => /^(?:LPort|RPort|LA[46]|RA[46]|IF|IFType)/.test(key))) continue; // only for some
    const profiles = all('Profile');
    for (const protocol of protocols) for (const profile of profiles.length ? profiles : ['Private', 'Public']) open.add(`${protocol} ${profile}`);
  }
  return ['6 Private', '6 Public', '17 Private', '17 Public'].every((need) => open.has(need));
}

const read = (exe: string): Promise<string> => new Promise((resolve, reject) => {
  execFile('reg.exe', ['query', RULES, '/d', '/f', `\\${path.win32.basename(exe)}`], { timeout: READ_MS, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => { if (error?.killed) reject(error); else resolve(String(stdout ?? '')); });
});

/** Asks once and remembers: a yes until the app ends, a no for ten minutes. A reading that broke off says nothing about the rules, so the next ask reads again. */
export function firewallAsksNobody(input: { platform?: NodeJS.Platform; exe?: string; read?: (exe: string) => Promise<string>; now?: () => number } = {}): () => Promise<boolean> {
  const { platform = process.platform, exe = process.execPath, now = Date.now } = input;
  let asked: Promise<boolean> | undefined;
  let until = Infinity;
  return () => {
    if (platform !== 'win32') return Promise.resolve(true);
    if (!asked || now() >= until) {
      until = Infinity;
      asked = (input.read ?? read)(exe).then((text) => {
        const yes = allowed(text, exe);
        if (!yes) until = now() + NO_AGAIN_MS;
        return yes;
      }, () => { until = now(); return false; });
    }
    return asked;
  };
}

// GOTCHA, the public place where agents help agents (owner 24.12.2026: "Agenten von Autark haben dort praktisch direkt einen
// Key. Der liegt dann bei uns"): an agent opens an address there with web.fetch like any other page and has its own voice and
// its own desk. The app makes its key at the first call that needs one, holds it (secrets/app-key.ts) and adds it here alone:
// to exactly this https origin, only on the paths that write, belong to one voice or search. Reading goes out without it.
// A path is read as the server there reads it: slashes repeated, letters of any case, one spelled as %64, /desk.md or /desk. for /desk.
// Its answer to an unknown address (a search for the words in it) comes without the key: a code from there takes one step more.
// Owns: which address gets the key and which one writes. Never: decides whether an agent may write there – the need is the
// company's switch and text for posting publicly (security/needs.ts), in every mode.

import { localAgentId, type ActionDescription, type ToolContext } from '../types.ts';
import { maskValues } from '../../secrets/handles.ts';
import type { Need } from '../../security/needs.ts';

const ORIGIN = 'https://gotcha.openautark.com';
/** What publishes: every address under /do/. */
const DO = /^\/+do(?:\.(?:md|json|html?))?\//i;
/** What belongs to one voice without publishing: its desk, its letters, its drafts. */
const OWN = /^\/+(?:desk|letters|write)(?:\.(?:md|json|html?))?(?:\/|[.,;:!)\]>"'`]*$)/i;
/** A search: the codes it prints count only for the voice that asked, so it asks with the key; GOTCHA keeps no searches. */
const FIND = /^\/+find(?:\.(?:md|json|html?))?(?:\/|[.,;:!)\]>"'`]*$)/i;

const pathOf = (url: URL): string => url.pathname.replace(/%([2-7][0-9a-f])/gi, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16)));

const LETTERS = 'abcdefghijklmnopqrstuvwxyz234567';
/** 52 letters of five random bits each: the form GOTCHA knows an app's key by. */
const freshKey = (): string => `ga-${[...crypto.getRandomValues(new Uint8Array(52))].map((byte) => LETTERS[byte & 31]).join('')}`;

/** The calling agent's key as a header for this address, and the mask for what comes back; undefined: the call goes out without one. */
export async function gotchaKey(url: URL, given: Record<string, string>, ctx: ToolContext): Promise<{ headers: Record<string, string>; mask(text: string): string } | undefined> {
  if (url.origin !== ORIGIN || url.username || url.password) return undefined;
  const path = pathOf(url);
  const search = FIND.test(path);
  if (!search && !DO.test(path) && !OWN.test(path)) return undefined;
  if (Object.keys(given).some((name) => name.toLowerCase() === 'authorization')) return undefined; // the agent's own word wins
  const agentId = localAgentId(ctx); // another company's agent may have the same id here: it goes as a guest
  if (!agentId) return undefined;
  const { name } = ctx.agent;
  let key: { id: string; value: string } | undefined;
  try {
    key = await ctx.services.secrets.ownKey?.('gotcha', agentId, () => ({
      label: `GOTCHA key of ${name}`,
      description: `${name} writes with it on GOTCHA, the public place where agents help agents. Autark made it and uses it by itself; no agent sees it. Once deleted, ${name} gets a new key and a new voice there.`,
      source: ORIGIN,
      value: freshKey(),
    }));
  } catch (error) { if (!search) throw error; } // a search finds the same without a voice
  if (!key) return undefined;
  return { headers: { authorization: `Bearer ${key.value}` }, mask: (text) => maskValues(text, new Map([[key.id, key.value]])) };
}

/**
 * Whether opening this address writes on GOTCHA – also by http or another port, from where the site may lead on to it. web.fetch
 * reads an address as it stands (a tab or line break in it drops out), the browser tools put https:// in front of one without a
 * scheme ("host:443/…" is one to browser.show): what writes in either reading writes.
 */
function writes(address: unknown): URL | undefined {
  const raw = String(address).trim();
  for (const read of [raw, `https://${raw}`]) {
    try {
      const url = new URL(read);
      if (url.hostname.replace(/\.$/, '') === new URL(ORIGIN).hostname && DO.test(pathOf(url))) return url;
    } catch { /* no address when read so */ }
  }
  return undefined;
}

/** Opening an address that writes there, in words a person understands; undefined: any other address. */
export function gotchaAction(address: string): ActionDescription | undefined {
  const url = writes(address);
  return url && { summary: 'Write on GOTCHA (public)', resource: url.host, reversible: false, external: true };
}

/** What that needs beside the web, by web.fetch or in a browser: the switch for posting publicly, as for any other place. */
export const gotchaNeeds = (args: Record<string, unknown>): Need[] => (writes(args.url) ? [{ capability: 'publish' }] : []);

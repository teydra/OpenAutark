// A2A configuration and the Agent Card. The person (or an agent they asked) writes `a2a.json` in the data folder:
//   { "name", "description", "version", "provider": {"organization","url"}, "colleagues": {"<skill id>": "<agent id>"} … see below }
// Each skill is { id, name, description, tags[], agent? } – `agent` is the colleague who may get internal work for that skill
// (the intake agent hands over to no one else, a2a/intake.ts). Without the file the PC offers one plain skill and no hand-over.
// A skill whose `agent` is unknown or archived is not offered at all (offeredConfig, S2(a), 05.12.2026): neither the Card nor the
// core knows it, so a request for it is declined as for any skill that is not there – and one log line says which skill and why.
// The skill's colleague never works by the sender's choice: the intake agent stays the door (a2a/intake.ts), unlike mail.json's `agent`.
// The Card is built from it for every request: version 1.0, one JSONRPC interface, streaming on, push and the extended card off,
// HTTP Bearer security. It names no key, no agent id and no path.
// Owns: reading the file safely and building the Card. Never: writes the file, trusts its types, or reveals who a skill is handed to.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Logger } from '../contracts.ts';
import { A2A_VERSION } from './protocol.ts';

export interface A2aSkill { id: string; name: string; description: string; tags: string[]; agent?: string }
export interface A2aConfig { name: string; description: string; version: string; provider?: { organization: string; url: string }; skills: A2aSkill[] }

export const CONFIG_FILE = 'a2a.json';
const SKILL_ID = /^[A-Za-z0-9._-]{1,64}$/;
const DEFAULT: A2aConfig = {
  name: 'Autark agent team',
  description: 'The agent team of this Autark installation. It answers questions and takes short requests; anything that needs money, accounts, publishing or outgoing messages stays with the people.',
  version: '1.0.0',
  skills: [{ id: 'ask', name: 'Ask the team', description: 'A question or a short request the team can answer from what it knows.', tags: ['question', 'request'] }],
};

const cut = (value: unknown, max: number, fallback: string): string => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : fallback);

function skillOf(value: unknown): A2aSkill | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!SKILL_ID.test(id)) return undefined;
  const tags = Array.isArray(raw.tags) ? raw.tags.filter((tag): tag is string => typeof tag === 'string' && tag.trim() !== '').map((tag) => tag.trim().slice(0, 40)).slice(0, 10) : [];
  const agent = typeof raw.agent === 'string' && /^[A-Za-z0-9._-]{1,80}$/.test(raw.agent) ? raw.agent : undefined;
  return { id, name: cut(raw.name, 80, id), description: cut(raw.description, 400, id), tags: tags.length ? tags : [id], ...(agent ? { agent } : {}) };
}

/** The configuration as the file says it; a missing, unreadable or empty file gives the plain default. */
export function readConfig(dataDir: string | undefined): A2aConfig {
  if (!dataDir) return DEFAULT;
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(path.join(dataDir, CONFIG_FILE), 'utf8')); } catch { return DEFAULT; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return DEFAULT;
  const file = raw as Record<string, unknown>;
  const seen = new Set<string>();
  const skills = (Array.isArray(file.skills) ? file.skills : []).flatMap((entry) => {
    const skill = skillOf(entry);
    if (!skill || seen.has(skill.id)) return [];
    seen.add(skill.id);
    return [skill];
  }).slice(0, 50);
  const provider = file.provider && typeof file.provider === 'object' ? file.provider as Record<string, unknown> : undefined;
  return {
    name: cut(file.name, 80, DEFAULT.name),
    description: cut(file.description, 600, DEFAULT.description),
    version: cut(file.version, 40, DEFAULT.version),
    ...(provider && typeof provider.organization === 'string' && typeof provider.url === 'string' ? { provider: { organization: provider.organization.slice(0, 80), url: provider.url.slice(0, 200) } } : {}),
    skills: skills.length ? skills : DEFAULT.skills,
  };
}

/**
 * What the PC offers: the configuration without the skills whose colleague (`agent`) is unknown or archived ('team' always counts).
 * `log` hears one line when that set changes (not on every card request). Offering a skill nobody can be handed work for would
 * promise the sender something the company cannot keep.
 */
export function offeredConfig(read: () => A2aConfig, agentLive: (id: string) => boolean, log: () => Pick<Logger, 'warn'>): () => A2aConfig {
  let told = '';
  return () => {
    const config = read();
    const gone = config.skills.filter((skill) => skill.agent && skill.agent !== 'team' && !agentLive(skill.agent));
    const key = gone.map((skill) => `${skill.id}>${skill.agent}`).join(',');
    if (key !== told) {
      told = key;
      if (gone.length) log().warn('A2A: skills left out of the Agent Card – their colleague is unknown or archived', { skills: gone.map((skill) => skill.id), agents: gone.map((skill) => skill.agent) });
    }
    return gone.length ? { ...config, skills: config.skills.filter((skill) => !gone.includes(skill)) } : config;
  };
}

/** The Card for the address the caller reached us on (`url`: the full URL of POST /a2a there). */
export function agentCard(config: A2aConfig, url: string): Record<string, unknown> {
  return {
    name: config.name,
    description: config.description,
    version: config.version,
    ...(config.provider ? { provider: config.provider } : {}),
    supportedInterfaces: [{ url, protocolBinding: 'JSONRPC', protocolVersion: A2A_VERSION }],
    capabilities: { streaming: true, pushNotifications: false, extendedAgentCard: false },
    securitySchemes: { bearer: { httpAuthSecurityScheme: { scheme: 'Bearer', description: 'A key issued by the person who runs this PC (one key, one skill set).' } } },
    securityRequirements: [{ schemes: { bearer: { list: [] } } }],
    defaultInputModes: ['text/plain'],
    defaultOutputModes: ['text/plain'],
    skills: config.skills.map((skill) => ({ id: skill.id, name: skill.name, description: skill.description, tags: skill.tags })),
  };
}

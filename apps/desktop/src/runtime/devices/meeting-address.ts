// 01.12.2026 (task_ntgw2qyd): test profiles may open a meeting socket only to an explicit loopback fixture.
// Owns: the gate shared by the runtime socket and its background wake helper. Never: general network isolation.

import { isIPv4 } from 'node:net';
import { relayAddress } from '../../shared/model/relay.ts';

export function meetingAddress(setting: string | undefined, env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (!env.WORKFORCE_TEST_DATA && env.WORKFORCE_FAKE_ENGINE !== '1') return setting;
  const address = relayAddress(setting ?? '');
  if (!address) return '';
  try {
    const { hostname } = new URL(address);
    return hostname === '[::1]' || (isIPv4(hostname) && hostname.startsWith('127.')) ? address : '';
  } catch {
    return '';
  }
}

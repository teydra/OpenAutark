// Types of scripts/codex-live/fixture.mjs (the live check's local fake model).

import type { Server } from 'node:http';

export interface Masked { maskCatalog: boolean; maskShape: boolean; raw: boolean; stdout: boolean; stderr: boolean }
export interface Facts {
  requests: number;
  envelope: 'code mode' | 'direct' | undefined;
  offered: boolean;
  identities: string[];
  declared: string[];
  nativeOffered: string[];
  nativeMentions: { name: string; near: string }[];
  nativeAnswers: Record<string, string | null> | undefined;
  probe: { listed: string[]; asked: string[] } | undefined;
  output: Masked | undefined;
  reply: Masked | undefined;
}
export const NATIVE: readonly string[];
export const EXEC_EXAMPLE: string;
export const TOOL: string;
export function canaryName(key: string, name: string): string;
export function isNativeName(name: string): boolean;
export function refused(name: string, answer: unknown): boolean;
export function classify(text: string, secrets: readonly string[]): Masked;
export function masked(facts: Masked | undefined): boolean;
export function probeScript(): string;
export function nativeCalls(key: string): { type: string; name?: string; call_id: string; [field: string]: unknown }[];
export function outputText(output: unknown): string;
export function readOffer(facts: Facts, packet: { tools?: unknown[] }, items: readonly unknown[]): void;
export function createFixture(options: { auth: string; secrets: readonly string[] }): {
  server: Server;
  state: { facts: Record<string, Facts>; posts: number; authAccepted: number; requests: number; leaked: boolean; errors: string[] };
};

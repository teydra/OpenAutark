// RPC contract part: incoming phone and app calls in Meetings. appCalls.report and .here only from the person's linked phone
// app; list and set only from the person's own window or device. Handlers: runtime/rpc/handlers/app-calls.ts.
// Merged into Methods by module augmentation.
// Owns: these method shapes. Never: behaviour.

import type { AppCallMode, AppCallReport, AppCallResult, AppCallRule } from '../model/app-calls.ts';

declare module '../api/methods.ts' {
  interface Methods {
    'appCalls.report': { params: AppCallReport; result: AppCallResult };
    /** The keys of the calls the phone shows now: its other open ones ended unreported. */
    'appCalls.here': { params: { keys: string[] }; result: void };
    'appCalls.list': { params: void; result: { apps: AppCallRule[] } };
    /** `title` absent keeps the stored one, '' removes it. */
    'appCalls.set': { params: { app: string; mode: AppCallMode; title?: string }; result: { apps: AppCallRule[] } };
  }
}

// Error codes that cross process boundaries (runtime → UI, runtime → peers, tools → agents).
// Owns: the stable code list, the plain-data error shape and the file-system errno → code map (fileErrorData).
// Never: carries secrets, raw provider bodies or stack traces to the UI.

export type ErrorCode =
  | 'bad_request' // invalid params
  | 'not_found'
  | 'conflict' // state changed / already exists / busy
  | 'forbidden' // policy or trust boundary
  | 'budget_exceeded'
  | 'rate_limited' // provider quota; retry later or rotate
  | 'unavailable' // engine/device/provider not reachable or not logged in
  | 'timeout'
  | 'cancelled'
  | 'unknown_effect' // an external effect may or may not have happened
  | 'internal';

export interface WorkforceErrorData {
  code: ErrorCode;
  message: string; // short, user-safe English sentence
  retryAfterMs?: number;
  details?: Record<string, unknown>; // safe, structured extra info (ids, limits)
}

export class WorkforceError extends Error {
  readonly code: ErrorCode;
  readonly retryAfterMs?: number;
  readonly details?: Record<string, unknown>;

  constructor(code: ErrorCode, message: string, extra: { retryAfterMs?: number; details?: Record<string, unknown>; cause?: unknown } = {}) {
    super(message, extra.cause === undefined ? undefined : { cause: extra.cause });
    this.name = 'WorkforceError';
    this.code = code;
    this.retryAfterMs = extra.retryAfterMs;
    this.details = extra.details;
  }

  toData(): WorkforceErrorData {
    return { code: this.code, message: this.message, retryAfterMs: this.retryAfterMs, details: this.details };
  }
}

/** Converts anything thrown into safe error data (unknown errors become `internal`). */
export function toErrorData(error: unknown): WorkforceErrorData {
  if (error instanceof WorkforceError) return error.toData();
  if (error && typeof error === 'object' && 'code' in error && 'message' in error) {
    const value = error as { code: unknown; message: unknown };
    if (typeof value.code === 'string' && typeof value.message === 'string' && isErrorCode(value.code)) {
      return { code: value.code, message: value.message };
    }
  }
  const fileError = fileErrorData(error);
  if (fileError) return fileError;
  return { code: 'internal', message: 'Something went wrong. It was logged.' };
}

/**
 * A failed file-system call (Node errno: EACCES, EPERM, EROFS, ENOENT) says why and what to do, with the path:
 * the tool result is what an agent reads at that moment. No workspace path here – the next step stays generic.
 */
function fileErrorData(error: unknown): WorkforceErrorData | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const { code, path, syscall } = error as { code?: unknown; path?: unknown; syscall?: unknown };
  if (typeof code !== 'string') return undefined;
  // A program that is not installed or not executable (spawn ENOENT/EACCES) is not a path problem: it stays internal.
  if (typeof syscall === 'string' && syscall.startsWith('spawn')) return undefined;
  const where = typeof path === 'string' && path ? path : undefined;
  switch (code) {
    case 'EACCES':
    case 'EPERM':
      return { code: 'forbidden', message: `No permission for ${where ?? 'this path'}. Use a path in the workspace folder instead, or get access to it.` };
    case 'EROFS':
      return { code: 'forbidden', message: `${where ?? 'This path'} is on a read-only disk. Use a path in the workspace folder instead.` };
    case 'ENOENT':
      return { code: 'not_found', message: `No file or folder at ${where ?? 'this path'}. Check the path and its spelling.` };
    default:
      return undefined;
  }
}

const CODES: ReadonlySet<string> = new Set([
  'bad_request', 'not_found', 'conflict', 'forbidden', 'budget_exceeded',
  'rate_limited', 'unavailable', 'timeout', 'cancelled', 'unknown_effect', 'internal',
]);

export function isErrorCode(value: string): value is ErrorCode {
  return CODES.has(value);
}

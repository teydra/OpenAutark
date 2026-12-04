// A2A (Agent2Agent, spec v1.0.1, JSON-RPC binding) – the wire shapes and errors this PC speaks as a server. Names and
// values follow spec/a2a.proto as ProtoJSON: PascalCase methods, TASK_STATE_* / ROLE_* strings, a Part is {text|raw|url|data}.
// Unknown fields are ignored on the way in (spec §5.7), never echoed on the way out.
// Owns: the shapes, the JSON-RPC error codes (-32001 … -32009 plus the standard ones) and the state names.
// Never: touches a task, a chat or the network (core.ts maps, http.ts carries).

export const A2A_VERSION = '1.0';
export const A2A_METHODS = ['SendMessage', 'SendStreamingMessage', 'GetTask', 'ListTasks', 'CancelTask', 'SubscribeToTask'] as const;
export type A2aMethod = typeof A2A_METHODS[number];

export type A2aState = 'TASK_STATE_SUBMITTED' | 'TASK_STATE_WORKING' | 'TASK_STATE_INPUT_REQUIRED' | 'TASK_STATE_AUTH_REQUIRED'
  | 'TASK_STATE_COMPLETED' | 'TASK_STATE_CANCELED' | 'TASK_STATE_FAILED' | 'TASK_STATE_REJECTED';

const TERMINAL: ReadonlySet<A2aState> = new Set(['TASK_STATE_COMPLETED', 'TASK_STATE_CANCELED', 'TASK_STATE_FAILED', 'TASK_STATE_REJECTED']);
const INTERRUPTED: ReadonlySet<A2aState> = new Set(['TASK_STATE_INPUT_REQUIRED', 'TASK_STATE_AUTH_REQUIRED']);

/** Completed, canceled, failed or rejected: nothing moves it any more. */
export const isTerminalState = (state: A2aState): boolean => TERMINAL.has(state);
/** input-required or auth-required: the task waits for the sender (a blocking call returns, a stream ends). */
export const isInterruptedState = (state: A2aState): boolean => INTERRUPTED.has(state);

export interface A2aPart { text?: string; mediaType?: string; filename?: string; metadata?: Record<string, unknown> }
export interface A2aMessage {
  messageId: string;
  role: 'ROLE_USER' | 'ROLE_AGENT';
  parts: A2aPart[];
  contextId?: string;
  taskId?: string;
  metadata?: Record<string, unknown>;
}
export interface A2aStatus { state: A2aState; message?: A2aMessage; timestamp: string }
export interface A2aArtifact { artifactId: string; name?: string; description?: string; parts: A2aPart[] }
export interface A2aTask { id: string; contextId: string; status: A2aStatus; artifacts?: A2aArtifact[]; history?: A2aMessage[]; metadata?: Record<string, unknown> }
export interface A2aStatusUpdate { taskId: string; contextId: string; status: A2aStatus }
export interface A2aArtifactUpdate { taskId: string; contextId: string; artifact: A2aArtifact; append?: boolean; lastChunk?: boolean }
/** StreamResponse: exactly one of these. */
export type A2aEvent = { task: A2aTask } | { message: A2aMessage } | { statusUpdate: A2aStatusUpdate } | { artifactUpdate: A2aArtifactUpdate };

/** The error of a call: a JSON-RPC code, the reason (google.rpc.ErrorInfo) and a safe text. */
export class A2aError extends Error {
  readonly code: number;
  readonly reason: string;
  readonly details?: Record<string, unknown>;
  constructor(code: number, reason: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'A2aError';
    this.code = code;
    this.reason = reason;
    this.details = details;
  }
}

export const taskNotFound = () => new A2aError(-32001, 'TASK_NOT_FOUND', 'Task not found.');
export const taskNotCancelable = () => new A2aError(-32002, 'TASK_NOT_CANCELABLE', 'The task is already finished and cannot be canceled.');
export const pushNotSupported = () => new A2aError(-32003, 'PUSH_NOTIFICATION_NOT_SUPPORTED', 'Push notifications are not supported.');
export const unsupportedOperation = (message = 'This operation is not supported.') => new A2aError(-32004, 'UNSUPPORTED_OPERATION', message);
export const contentTypeNotSupported = (message = 'Only text parts are supported.') => new A2aError(-32005, 'CONTENT_TYPE_NOT_SUPPORTED', message);
export const versionNotSupported = (message: string) => new A2aError(-32009, 'VERSION_NOT_SUPPORTED', message, { supportedVersions: [A2A_VERSION] });
export const invalidParams = (message: string) => new A2aError(-32602, 'INVALID_PARAMS', message);
export const invalidRequest = (message: string) => new A2aError(-32600, 'INVALID_REQUEST', message);
export const methodNotFound = (method: string) => new A2aError(-32601, 'METHOD_NOT_FOUND', `Unknown method ${method.slice(0, 60)}.`);
export const rateLimited = (message: string) => new A2aError(-32000, 'RATE_LIMITED', message); // server error range: no code of its own in the spec

/** The JSON-RPC error object, with the ErrorInfo detail the spec's error model asks for. */
export function errorObject(error: A2aError): { code: number; message: string; data: unknown[] } {
  return {
    code: error.code,
    message: error.message,
    data: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: error.reason, domain: 'a2a-protocol.org', ...(error.details ? { metadata: error.details } : {}) }],
  };
}

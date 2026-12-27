// Owns: the stop signal from the app's gate to the job. Never: decisions about a page or a command.
// Unlike a missing target, a refusal is not a failure the worker may try to fix.
export class MoonRefused extends Error {}

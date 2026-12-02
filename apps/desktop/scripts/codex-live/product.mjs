// What the Codex live check takes from the product's source, file by file. A unit test holds every name against the
// current source, so a change that would leave the check unable to run shows in the normal build.
// Owns: this list. Never: imports anything itself.

export const PRODUCT_MODULES = {
  'src/runtime/engines/codex/engine.ts': ['CodexEngine'],
  'src/runtime/system/supervisor.ts': ['Supervisor'],
  'test/unit/engines/fakes.ts': ['account', 'turnInput', 'fakeFinder'],
  'src/runtime/tools/builtin/command.ts': ['runCommand'],
  'src/runtime/secrets/redact.ts': ['Redactor'],
  'src/runtime/db/database.ts': ['Db'],
  'src/runtime/db/migrate.ts': ['migrate'],
  'src/runtime/engines/managed-path.ts': ['ManagedPathStore', 'measure', 'verifiedCli'],
  'src/runtime/engines/managed-session.ts': ['LEGACY_SESSION'],
};

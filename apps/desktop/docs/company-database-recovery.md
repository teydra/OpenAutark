# Company database replacement and recovery

**Production replacement is disabled on every platform.** Windows is independently blocked.
No deployed mechanism proves that all clients participate in company ownership. There is no
environment variable or command-line override. The synthetic suites mock client verification
inside their own Node processes. The default-policy test runs without that mock.

This blocks staged restore, import through restore, repair from a safety copy, automatic
profile displacement, starting fresh and bringing back an old profile. A previously staged
restore stops startup and remains pending. Ordinary opens and backups still use leases.
A lock conflict is a reason to stop, never permission to delete a lock or start empty.

## Protocol

For a canonical company directory P/C, readers and writers hold a shared SQLite transaction
on P/.C.workforce-lock until their handles close. Replacement requires an exclusive transaction
in rollback-journal mode. Keep this lock file permanently. Recreating it could split ownership
between two inodes. Linked database files and sidecars, orphan sidecars and ambiguous lock
files cause refusal. Directory aliases resolve through the existing directory or its parent.

Restore holds the source folder exclusively during validation and copy. Repair accepts a
standalone pre-upgrade copy under the live lease. Both use runtime/db/replacement.ts.
Before the first move, the helper creates a new safety folder and writes exclusive, flushed
intent files beside both directories. The live intent P/.C.workforce-replacing records
the original directory, destination and original file names. The main file moves first,
then any WAL, SHM and rollback journal. Only after all moves does promotion begin.
The new files are copied without overwriting anything, checked for completeness and
opened for SQLite quick_check. Restore also handles workspace data and machine identity.
The safety folder is released first and the live intent is removed last.

A killed process releases SQLite locks. The intents survive. Even an empty or malformed
intent blocks startup before key generation, path initialization, browser temporary-file
cleanup or database creation. Login cleanup retains sign-ins on uncertain sibling state
and holds the sibling leases through asynchronous deletion. Whole-profile moves keep their
intent outside the directory being renamed.

## Offline recovery

1. Stop all clients, including older versions and background launchers. Preserve the parent
   directory entries, both directories, the source backup, staged request and workspace.
   Do not launch an older build or remove markers to force a retry.
2. Work only on private copies. For an interrupted file move, use the live intent's inventory.
   For each original name, take the safety-folder copy if present. A name still awaiting its
   move remains in the live folder. Once all originals are in the safety folder, any live
   files belong to the attempted promotion. Never pair an incoming main with an original WAL.
   If metadata is torn, a file is missing, or provenance is uncertain, stop for manual review.
3. For whole-profile renames, preserve each tree intact. Check the original and destination
   paths and the old-profile note. Reconcile non-database files and workspace skills separately.
4. Open only a reconstructed scratch copy with SQLite. Check integrity, schema, identity and
   recent committed rows including WAL-only changes. Keep the originals and intents intact
   pending an independently reviewed recovery. There is no automated rollback or unlock.

## Release blockers

- Older clients and independent SQLite handles ignore the sibling lease. Even an active raw
  reader can coexist with exclusive ownership. A rollout barrier or enforced exclusion covering
  every opener is required before enabling replacement.
- Windows needs native tests for sharing modes, open handles, junctions, case and short-name
  aliases, process death, rename failures and durable directory updates. Node directory fsync
  is skipped there. Linux synthetic results cannot establish Windows behavior.
- These tests cover process termination on a local filesystem. Power loss, network filesystems,
  bind mounts, hostile path retargeting and simultaneous changes by outside tools remain
  unverified. Intent flushing alone cannot guarantee durability of every copied file or rename.
- A complete offline recovery tool, atomic recovery of workspace changes, and validation in
  packaged Electron processes remain outstanding. SQLite quick_check alone cannot establish
  correct application contents or prove that a missing WAL never existed.

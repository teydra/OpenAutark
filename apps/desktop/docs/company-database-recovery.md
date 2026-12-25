# Company database replacement and recovery

**Production replacement is disabled on every platform.** Windows is independently blocked.
No deployed mechanism proves that all clients participate in company ownership. There is no
environment variable or command-line override. The synthetic suites mock client verification
inside their own Node processes. The default-policy test runs without that mock.

This blocks a restore into an existing company, repair from a safety copy, automatic
profile displacement, starting fresh and bringing back an old profile. A restore that an older
version staged in place stops startup and remains pending. Ordinary opens and backups still use leases.
A lock conflict is a reason to stop, never permission to delete a lock or start empty.

## The copy before an update

Before older data is migrated, `backups/pre-upgrade/<version>-s<schema>.db` keeps it as it was, with a `.json` manifest.
Up to 128 MB the file is copied before the migration. A larger one is held instead (`runtime/db/held-copy.ts`): the WAL is
emptied into the database file, and a second connection keeps a read transaction open on it. While that is open, SQLite lets
no checkpoint of any connection write to the database file, so the migration and all later writes stay in `workforce.db-wal`.
Once the runtime is ready, the file is copied beside the running app and the read transaction ends.

Until then `<version>-s<schema>.pending` says that the copy is still owed, and **`workforce.db` alone is the old state**:

- An orderly quit and a failed migration finish the copy before the connection closes.
- After a kill the next start finishes it before it opens the database. Without enough disk space that start stops
  (`backup_failed`) and changes nothing.
- A copy beside the running app that fails (no room, a disk fault) is tried again after a minute, then every 10 to 15
  minutes, and stops before it fills the disk. The file stays held meanwhile, every commit is flushed, and from the second
  failure on the Manager has a task with the room it needs.
- Do not open `workforce.db` with an older version or another tool while a `.pending` file is there: the last close of a
  writing connection writes the WAL into the database file, and the old state is gone. The next start notices this (another
  size, schema or `user_version`, which the hold raised in the WAL), logs "pre-update copy lost" and keeps no false copy.
  Work on a private copy of `workforce.db`, `-wal` and `-shm` instead.

## A backup opens as a new company

Settings › About › Restore and Import a company do not replace anything, so they do not wait
for that proof (`src/runtime/portability/new-company.ts`). A folder made for this, without
`workforce.db`, `-wal`, `-shm` or `-journal`, cannot be open in any client. The first start of
the new company checks this under the exclusive lease, and again directly before the rename.
If a database has appeared, it refuses and touches nothing. The backup is only read.

The order is: files and skills, the database as `workforce.db.part`, `quick_check`, the cut from
the original, sync, marker `ready`, rename, result record, marker removed. Before `ready` a new
start copies everything again from the backup. After it only the last steps are left. An error
keeps the marker, and the start notice says that the backup could not be opened. This path runs
on Windows too: `replacement-durability.ts` opens files and folders there with write access,
because Windows refuses to flush a handle that is open for reading only. The new company's window
may be open before its data goes in, and Windows deletes no file held open without the right to
delete: entries of Electron's own (`src/shared/model/electron-profile.ts`) are never copied, also
from an older backup that carries one. `test/ui/backup-second-company-window.test.mjs` opens a backup in the real app on both systems.

The rest of this page is about replacing data in place.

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

All replacement paths use the same rule in `host/replacement-durability.ts`. Sync changed
regular files, then sync changed directories from children to parents. Persist the moved
originals before reusing their names. After SQLite closes, sync the final database and
remaining sidecars, safety tree, copied data, workspace changes and affected parents before
clearing either intent. Restore removes the staged request and syncs its directory before
releasing the safety folder.

With the live intent still in place, restore and import write the complete
`restore-result.json`. Repair writes a stopped `boot.json` with zero attempts and
no repair flag. Each flushes a new private temporary file, renames it over the
record and syncs the data directory. Any failure stops replacement. Only after
that sync can replacement unlink the live intent and sync its parent. Success
logging, return and repair restart wait for that final sync. Ordinary boot
journal updates and Retry remain best effort.

A live intent always takes precedence over a prepared record. Status requires
a shared lease to expose the last result. Preserve any `.replacing` temporary
file along with the intents for offline recovery. If the last directory sync
fails after unlink, the caller still gets an error. A restart that sees no
intent has the complete data and metadata. If the intent survives, startup and
cross-company login cleanup remain blocked.

Whole-profile swaps sync the recovery note, its directory and the common rename parent
before clearing intents. They assume the existing profile contents were already durable.

Identity transfer or removal errors abort the restore. A missing workspace for backed-up
skills, a copy error, or a detected missing or truncated entry also prevents success.
Verification checks entry types, lengths and link targets against the source at copy time.
It cannot detect equal-length corruption or omissions already present in the source.
A partially changed workspace may require manual recovery even when startup is blocked.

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

## What the synthetic tests establish

- `replacement-durability.test.ts` injects sync errors against temporary files and
  directories. It checks refusal and intent retention before cleanup, plus transfer and
  partial-copy failures. A directory sync can also fail **after** an unlink. The error
  propagates, but that marker may already be absent. Its persistence is uncertain.
- `company-ownership.test.ts` kills child processes during moves and promotion and checks
  restart refusal and recovery from scratch copies. The kernel and its caches stay alive.
- These exercises cannot prove power-loss durability. That requires separate crash testing of
  the filesystem and storage stack, including whether the device honors flush requests.

### Linux boundary replay

From `apps/desktop`, run `node test/unit/db/replacement-boundaries.test.ts` with
Node 26.14.0. Each scenario records a control trace, then uses a new temporary
fixture for every SIGKILL after a traced operation and every EIO before a directory
fsync. Restore, import and both repair scenarios also inject EIO before the
completion file flush, its rename and the live intent unlink. Repeated syncs
of one path count separately. The test checks the trace prefix and pins the
event counts. Node changes to the implementation of flushed writes
or recursive copies can require reviewing those counts.

| Synthetic path | SIGKILL | Directory EIO |
| --- | ---: | ---: |
| Restore with shared and agent skills | 55 | 19 |
| Restore into an empty company | 39 | 17 |
| Repair with original WAL and SHM | 31 | 10 |
| Repair with original persistent rollback journal | 28 | 10 |
| Automatic displacement / failed rename | 14 / 7 | 4 / 2 |
| Fresh start / second rename fails | 13 / 13 | 4 / 3 |
| Bring back / second rename fails | 21 / 22 | 6 / 7 |

All 243 kills, 82 directory sync errors, 12 additional completion and unlink
errors and ten controls passed on Linux with Node 26.14.0. Excluding controls,
35 restarts saw the original state, 25 saw the new state and 277 refused
without cleanup or visible success.

A new Node process checks startup ownership and runs login cleanup from another
company. A committed WAL row protects one synthetic login. An unused login tests
that deletion actually works when the sibling database is readable. On refusal,
both logins must survive and the fixture must remain byte-identical apart from
test traces and the lease database's own rollback journal. SQLite removed that
journal on reacquisition after SIGKILL. The company database journal is checked.

For readable states the checks cover integrity, generation, account and machine
identity, saved originals, settings, shared and agent skills. SQLite may checkpoint
both databases during identity transfer. The committed rows must survive. A fresh
profile or automatic displacement must have the recovery note and intact saved
profile before the intentionally empty live folder is accepted.

At `045868f5f`, an error syncing the final live intent removal left restore
without a result or repair with its problem still pinned. The replay now checks
the entire result (including source and both timestamps), the raw journal and
the repair problem read by the next process. It also checks that a prepared
result stays hidden while marked. A fresh process sees the current kernel
view and cannot establish whether an unflushed unlink survives power loss.
Refusal can still leave a partially copied workspace that needs manual recovery.

Coverage starts after staging. It covers the JavaScript filesystem calls on these
paths, including intent flushes, moves, copies, data and directory syncs, note
publication and intent removal. It excludes SQLite's internal I/O, individual
steps inside native copies, hot rollback journal recovery and combinations of
multiple sync failures. Restart exercises the ownership and cleanup entry points
without launching Electron, replaying a pending restore into an unmarked folder
or initializing an empty database.

## Release blockers

- Older clients and independent SQLite handles ignore the sibling lease. Even an active raw
  reader can coexist with exclusive ownership. A rollout barrier or enforced exclusion covering
  every opener is required before enabling replacement.
- Windows needs native tests for sharing modes, open handles, junctions, case and short-name
  aliases, process death, rename failures and durable directory updates. Replacement stays
  blocked there. Linux synthetic results cannot establish Windows behavior.
- These tests cover process termination on a local filesystem. Power loss, network filesystems,
  bind mounts, hostile path retargeting and simultaneous changes by outside tools remain
  unverified.
- A complete offline recovery tool, atomic recovery of workspace changes, and validation in
  packaged Electron processes remain outstanding. SQLite quick_check alone cannot establish
  correct application contents or prove that a missing WAL never existed.

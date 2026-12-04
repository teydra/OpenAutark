# Paired Schema-103 profile – local follow-up to 47248603913

The original 103 fixture and its invalid identity stay unchanged. Run
[47248603913](https://github.com/teydra/OpenAutark/actions/runs/47248603913)
built and hashed the unsigned package, passed its network gate, and exited before readiness.
The exact source reproduced the failure: the old fixture's paired identity is incomplete,
so the runtime refuses to replace it. The job did not prove data preservation.

The new positive profile is prepared only in a disposable directory. It uses fresh
Ed25519 public keys in the installed-device row and the two paired rows, its own fresh
Node-host file key, and the original 0.3.9 JSON layout (no keyHost). The candidate's own
Node host creates and encrypts the stored private key. The host marker is expected to be
added by DeviceIdentity.load without changing the saved ID, public key or ciphertext.
The comparison retains strict pre-upgrade backup checks and requires both original peers
with all their shared columns unchanged. On the self row it allows the known live fields
only and checks status, timestamp, and capability preservation.

Locally, run with Node 24 (source-only, no app or network):

    node recipe/paired-identity.mjs verify <exact-82eb4db5-source>

The positive profile migrates to 127, retains its two peers and signs a fixed test message
that verifies against the original public key. The original invalid fixture and an
otherwise valid paired fixture opened with another synthetic Node-host file key must
both be refused without changing their stored identities or peer rows. The paired source
comparison checks 88 facts. The key/DB are not committed; local verification deletes the
scratch profiles in finally.

In the proposed Windows recipe, the file key is prepared as <profile>/runtime.key,
copied with the profile into the isolated <data> passed to --data, and checked by
byte digest without printing that digest. The baseline key file is deleted immediately;
the runtime data key is checked again after shutdown without any key bytes or digest
in output. Neither the comparison projection nor an upload receives the file key.
The isolated root is deleted after comparison or failure. Runner stderr is captured
privately, drained before exit diagnostics, and reduced to fixed facts. Network gates,
bundle/source pins, workflow trigger and device-key refusal behavior are unchanged.
No CI run, package start, installer, GUI, or first device sync is implied.

## Turn-free package start: the stop latch (local, not yet run on a package)

Historical run 47258020549 stays 84/88: besides the owner row, the calendar status/error pair and the
two direct chats, one new `engine_sessions` row appeared, and no independent turn record exists.
Source reading (82eb4db5) shows why. After the upgrade the profile holds an overdue reminder of
the agent ag_ida (`sch_agent`, due 2026-11-25). `main.ts` starts the scheduler (line 127) and, before
"ready", `dispatcher.start()` (line 176), which pumps at once: the scheduler's wake starts a fake-engine
turn that writes the session row. The update note (not set up), `ensureSeed` (agents exist), delivery
recovery and the quiet pickup are not triggers. No flag or environment variable stops the dispatcher
(`--fake` only adds the demo engine). A turn-free package start is therefore NOT possible with the
unchanged seed, and the independent turn record of a test driver is not needed for this method.

The product's own durable switch is used instead, as one explicit synthetic precondition:
`recipe/stop-latch.mjs apply <profile>` inserts the single row `kv work/stop` that `WorkStop.stop()`
stores when the person presses Stop; `WorkStop.restore()` runs before `dispatcher.start()` and halts
pump, idle and resume. It runs after the pinned baseline check and the paired-identity preparation and
before the copy to the data folder, so profile, data and the product's pre-upgrade backup all carry
it, and the backup-equals-profile check stays exact. `apply` itself compares every table typed before
and after and fails unless only `kv` changed, by exactly that row. The seed, the prior version and the
shipped resources are untouched.

Scope: "the package starts with agent work stopped". This proves what the upgrade and the start-up services
do to stored data while no turn runs. It proves nothing about an agent turn on this data.

Hard gates in the stopped scope (`--stop-latch`, only with `--paired-start --start-scope package`):
no new or changed `engine_sessions` row, and a turn record offered in this scope is itself a failure;
`runs` and `run_items` empty before and after; no claimed wake; the latch row identical (typed) before
and after; the driver's own `work.state` RPC answered stopped=true / working=false at least twice and never
anything else (counted in run-proof.ps1, judged by `Test-StopState`, never read from the compared database).
The READY, quiet, backup, people, conversations, calendar and every other existing comparison are kept.

The scheduler runs even while halted and is not waived: it may do exactly one thing, fire the overdue
reminder, and only the explained fire is accepted, compared column by column against a source-migrated
copy of the same profile (runs +1, last_at in the window, next_at later, lease naming that fire, nothing
else; the person's message schedule untouched). That fire leaves exactly one unclaimed wake with the
reminder's values; any other, missing or claimed wake fails.

Local proof (no package, no network): `s103/test-stop-latch.mjs` drives the product's own scheduler,
wake queue, dispatcher and WorkStop (turn without the latch, none with it, the wake stays unclaimed,
resume lets it run, the `work.state` handler answers stopped) and `s103/test-start-compare.mjs` holds the
comparator against accepted and rejected stopped starts (added session with and without a record, run,
claimed wake, latch missing or changed, absent or invalid RPC evidence, every scheduler deviation);
`s103/test-stop-state.ps1` holds the PowerShell judgement. They run as plain `node`/`pwsh` with the exported
source and the installed `croner` 10.0.1 (arguments in each file's header).

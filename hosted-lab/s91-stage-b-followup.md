# Stage B: separate file-bridge and wake checks

## Prior result (unchanged)

[Run 47244844608](https://github.com/teydra/OpenAutark/actions/runs/47244844608) executed the synthetic Schema 91 fixture (`8f240ef2f0945779d8e3c205ca776d5e32ce951abc7627becf0b39045e4382fa`) with the SHA-pinned v0.3.14 AppImage on Ubuntu 22.04. It reached a ready display, runtime file, RPC and window, then a clean stop (isolated launcher exit 0). The post-stop snapshot reached Schema 109. The strict DB comparison failed (job exit 1), with one missing row each in `settings`, `knowledge` and `wakes`. Other unexpected changed rows: agents 3, calendar_sources 1, conversations 1, members 2, schedules 3, tasks 6. Derived FTS counts changed (messages 9→10, tasks 11→13). No file-content or wake-lineage evidence was collected. The run stays red; it is not a data-preservation verdict.

Source review of v0.3.14 (`dd4d920ff7dbc73a0d1ac999dfad22d179199877`): `knowledge/memory-migrate.ts` moves eligible rows to Markdown and records a relative path in `meta`; `settings/service.ts` moves supported section objects to the file store before deleting old rows; the old fixture's scalar row was not a supported section. A due wake can be consumed when dispatch settles it, but the original run has no evidence establishing that outcome.

## Follow-up

- Keep the strict DB comparison (same script and rules) independent of the additional checks. Either a strict failure or a missing bridge check still fails the job. No claim is made for unrelated rows.
- The replacement fixture keeps the same schema; it uses a valid v0.3.5 `profile` settings entry with an invented, non-default profile name and language, and uses the valid old `global` scope for the Memory row instead of the earlier Knowledge scope. This is a different fixture, not a reevaluation of the prior red run. Two offline runs under Node 24.18.0 reproduced the populated SHA-256 `27bca0d5be5a5f147492f1862ff7bd852dc002b502da8c13ff4c280376fe2ade`. The updated inventory matches all 46 tables. Only the logical hashes for settings and knowledge changed.
- From the pre- and post-stop DB snapshots, verify the old Memory row is absent and its marker leads to a regular non-symlink Markdown file under the company Memory folder. Compare exact synthetic title and body. For settings, require the SQL row to be gone and both profile fields to match the rendered settings section, not a rejected fragment.
- For the wake, require either the corresponding saved tuple (original or claimed ID) or its absence plus exactly one new terminal run matching agent, task, conversation and trigger within the measured isolated launch–stop interval. A claimed row is not necessarily pending. A matching run corroborates consumption; there is no direct run-to-wake link. Ambiguous, out-of-window or missing evidence stays red.
- The Stage B exit handler writes the four fixed bridge counts and the independent strict DB verdict to the Step Summary on success and failure. Missing measurements are labelled `not measured`, not zero. DB verdicts are `PASS`, `FAIL`, `ERROR` (comparison could not complete), or `NOT_RUN`. No scratch output or detailed diff is copied into the summary. Apps, profiles, snapshots, detailed diff output and private scratch files are not included in logs, the summary or artifacts. Sandbox and network namespace scripts are unchanged.

Run the comparator self-test locally with an existing synthetic fixture (no app or network), using Python 3:
```text
python3 -I -X utf8 hosted-lab/lab/test-check-bridges.py <synthetic-workforce.db>
```
17 cases passed locally. A separate local comparison confirmed that passing bridge checks do not clear a strict DB failure; the sanitized report did not expose injected test strings. The test simulates post-stop states; it does not prove the real AppImage creates them. This change has not run in CI.

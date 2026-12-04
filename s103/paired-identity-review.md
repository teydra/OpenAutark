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

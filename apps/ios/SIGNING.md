# Signing and TestFlight for the Autark iPhone app

Two things, kept apart:

1. **One-time setup, by people.** The Account Holder (and whoever they give the access to) creates what Apple has to create:
   the app record, one distribution certificate, three App Store profiles and one upload key. It is repeated only when something
   expires.
2. **The regular run**, `.github/workflows/testflight.yml` (started by hand): checks that material, builds, signs with it and
   uploads to TestFlight. It **creates, changes, revokes and deletes nothing at Apple**.

Nobody needs a Mac or **a registered iPhone**: App Store profiles and Apple Distribution certificates need no device. Xcode's
automatic signing is not used, because its archive signs with a *development* profile (which needs a registered device), ad hoc
signing is refused for iOS by Xcode 26 ("Ad Hoc code signing is not allowed with SDK 'iOS 26.2'", CI run 46169283629), and an
unsigned archive carries no entitlements, so it cannot be exported with the App Group. So signing is **manual**.

## One-time setup, in order

Steps 1–6 are done on Apple's websites by the Account Holder or an Admin they invited. Apple asks the Account Holder to be of age
and to accept the agreements personally. **Nothing existing is revoked or deleted** on the way: check what is there first and
create only what is missing.

1. **Accept the agreements** (App Store Connect > Business), by the Account Holder. No app can be added before that.
   ([Add a new app](https://developer.apple.com/help/app-store-connect/create-an-app-record/add-a-new-app))
2. **Read the Team ID** (developer.apple.com > Account > Membership details), 10 characters → secret `APPLE_TEAM_ID`.
   ([Team ID](https://developer.apple.com/help/glossary/team-id))
3. **The App Group and the three App IDs** (developer.apple.com > Certificates, Identifiers & Profiles). No iPhone, no UDID.
   - **Identifiers > + > App Groups**: description `Autark`, identifier `group.com.teydralab.autark`.
     ([Register an app group](https://developer.apple.com/help/account/identifiers/register-an-app-group))
   - **Identifiers > + > App IDs > App**, three times, Explicit: `com.teydralab.autark` (capabilities **App Groups** and **Push
     Notifications**), `com.teydralab.autark.widgets` and `com.teydralab.autark.share` (capability **App Groups**). On each,
     App Groups > Configure > tick `group.com.teydralab.autark`.
     ([Register an App ID](https://developer.apple.com/help/account/identifiers/register-an-app-id))
4. **The app record** (App Store Connect > Apps > + > New App): platform iOS, name `Autark`, primary language English (U.S.),
   Bundle ID `com.teydralab.autark`, SKU `autark-ios`, Full Access. If the name is taken, pick another store name; the home screen
   keeps `Autark` (`CFBundleDisplayName`). ([Add a new app](https://developer.apple.com/help/app-store-connect/create-an-app-record/add-a-new-app))
5. **One Apple Distribution certificate.** If the account has one that is valid, not revoked, of this team **and its private key
   is at hand**, use it. Otherwise make one, without a Mac, on a trusted machine (OpenSSL 3):

   ```bash
   openssl req -new -newkey rsa:2048 -keyout distribution.key -out distribution.csr -subj "/CN=Autark Distribution"
   # developer.apple.com > Certificates > + > Apple Distribution > upload distribution.csr > download distribution.cer
   openssl x509 -inform DER -in distribution.cer -out distribution.pem
   openssl pkcs12 -export -inkey distribution.key -in distribution.pem -out distribution.p12
   ```

   `distribution.p12` and its password go into the team's secrets catalog; the loose key files are deleted afterwards. If Apple
   says the certificate limit is reached, stop and decide with the owner of the others; do not revoke on the side.
   ([Certificates overview](https://developer.apple.com/help/account/certificates/certificates-overview/))
6. **Three App Store profiles** (Profiles > + > Distribution > **App Store Connect**), one per App ID of step 3, each with the
   certificate of step 5, then download them. Names: letters, digits, spaces and `._()-`, all three different (for example
   `Autark Store app`, `Autark Store widgets`, `Autark Store share`). A profile made before the App Group or Push was set on the
   App ID has to be generated again: the profile's page lists its **Enabled Capabilities**, and the app's must name Push
   Notifications (in the file: `aps-environment` = `production`; the offline check of step 8 refuses it otherwise). Then store the
   new file with step 8. An old profile does not harm the other two. ([Create an App Store Connect provisioning profile](https://developer.apple.com/help/account/provisioning-profiles/create-an-app-store-provisioning-profile/))
7. **The upload key** (App Store Connect > Users and Access > Integrations > App Store Connect API). If API access is not
   active yet, the Account Holder requests it. Team Keys > Generate: name `Autark upload`, role **Developer** – no Admin key is
   stored for CI. Download `AuthKey_<KEYID>.p8` (**only once**), note Key ID and Issuer ID.
   ([App Store Connect API](https://developer.apple.com/help/app-store-connect/get-started/app-store-connect-api))
8. **Check and store the nine secrets in the environment `ios-release`** with `Tools/set_repo_secrets.py`: it runs the same
   offline check as the workflow and writes only with `--apply`. With `--apply` it first creates or updates the GitHub
   environment `ios-release` with the same protection as `android-release`: only the branch `main` may use it, every run waits
   for the required reviewer `teydra`, and admins cannot bypass that. It reads the environment back and refuses if it allows any
   other branch, has another reviewer set or lets admins bypass; only then does it write the secrets there, not as repository
   secrets, so a workflow on another branch never sees them. Both jobs of `testflight.yml` name `environment: ios-release`.
   **Approving a run:** Juri or Felix clicks "Review deployments" → approve in the run, through the teydra login in the
   browser – never the owner. Needs
   `cryptography`, OpenSSL 3 and for writing `pynacl` plus a GitHub token that may administer the repository's environments and
   write their secrets. On Windows run it in WSL (or point `OPENSSL_BIN` at an OpenSSL 3).

   ```bash
   export APPLE_TEAM_ID=... ASC_KEY_ID=... ASC_ISSUER_ID=...
   python3 apps/ios/Tools/set_repo_secrets.py --p8 AuthKey_XXXX.p8 --p12 distribution.p12 \
     --app-profile app.mobileprovision --widget-profile widgets.mobileprovision --share-profile share.mobileprovision
   # asks for the .p12 password; add --apply once it says "checked"
   ```

   | secret | content |
   |---|---|
   | `APPLE_TEAM_ID` | step 2 |
   | `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8_BASE64` | step 7 (`.p8` as base64) |
   | `IOS_DISTRIBUTION_P12_BASE64`, `IOS_DISTRIBUTION_P12_PASSWORD` | step 5 |
   | `IOS_APP_PROFILE_BASE64`, `IOS_WIDGET_PROFILE_BASE64`, `IOS_SHARE_PROFILE_BASE64` | step 6 |

   Private keys live only in the secrets catalog and in the secrets of the environment `ios-release` – never in the repository, a chat, a log or an artifact.

**Later:** a profile lasts about a year, the certificate too. The check names the input that is expired or does not fit; repeat the
step for exactly that one and run the helper again.

## The regular run

Actions > iOS TestFlight > Run workflow (`gh workflow run testflight.yml --ref main`). GitHub lists a `workflow_dispatch`
workflow only once the file is on the default branch. Leave `build_number` empty; the preflight picks one above the highest
existing build. The macOS minutes count tenfold in a private repository (budget about 15 runner minutes).

1. **Linux preflight:** all nine inputs offline (`Tools/testflight_material.py`: form, upload key, certificate with private key
   and team, each profile's CMS signature against the pinned **Apple Root CA** with Apple's profile signer, then team, bundle ID,
   certificate, App Group, Push `production`, App Store type, expiry); then read-only the app record and the next build number
   (`Tools/asc_preflight.py`). Anything wrong ends the run before a macOS minute.
2. **macOS:** the offline check again, before anything is built; npm and the Homebrew installs run before any signing material
   is on the runner; `Tools/testflight_signing.py install` makes a temporary keychain, imports the identity, requires that macOS
   accepts it for code signing, installs the three profiles and writes `ExportOptions.plist` (`app-store-connect`, manual,
   profile names).
3. Archive, verify, export; **then keychain and profiles are removed** (also after any failure); only then the upload key is
   written, `altool` uploads, and the key is deleted. altool's success message says only that the file arrived, so
   `Tools/asc_accepted.py` then waits up to 45 minutes for Apple's answer: green only once the build is `VALID`, red with Apple's
   text if it is refused.
4. No artifact is uploaded. The run summary shows bundle IDs, versions, signing authority, entitlements and the TestFlight link.

## After the upload

- **Internal test:** add the tester to a named internal testing group; leave automatic distribution off for the first run.
  Upload, processing and inviting testers are separate steps.
  ([Add internal testers](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers))
- **Test on a borrowed iPhone:** use a named external email invitation after the product lead approves it. Don't give that person
  an App Store Connect role or share a login. The first external build must pass TestFlight App Review. No public link.
  ([Invite external testers](https://developer.apple.com/help/app-store-connect/test-a-beta-version/invite-external-testers/))
- **Autark Control** is a separate developer-signed runner, not installed by TestFlight. TestFlight acceptance does not prove
  Windows can start the runner on the registered iPhone.

## What else is fixed in the project for this

- Every target is `Automatic` in `project.yml`; the TestFlight archive overrides that on the command line (Manual, the distribution
  identity, the team, one profile per target). The team is never in the spec. The Simulator builds keep `CODE_SIGNING_ALLOWED=NO`.
- `ITSAppUsesNonExemptEncryption: false` is in the Info.plist of app, widgets and share (only the operating system's standard
  encryption: app-store/compliance.md), so App Store Connect asks no export-compliance question per build. `verify-archive.sh` checks it.
- Entitlements come from `project.yml`, and XcodeGen writes the `.entitlements` files:
  - app, widgets and share: App Group `group.com.teydralab.autark`;
  - the app alone: `aps-environment`, `development` in Debug and `production` in Release (`AUTARK_APS_ENVIRONMENT`). It serves one
    thing, the empty push that lets an agent's call ring (`App/RingPhone.swift`), with `UIBackgroundModes: [voip]`. Ordinary notices
    by push stay off (`AutarkPushEnabled: false`). There is no switch for a build without it: a profile without Push is refused
    before anything is built. `verify-archive.sh` fails when the archive claims less or more.
  - Live Activities need no entitlement, only `NSSupportsLiveActivities` in Info.plist.
- `Autark/Resources/PrivacyInfo.xcprivacy` declares the one required-reason API the app uses, `UserDefaults` (reason `CA92.1`).
  Without it, App Store Connect reports ITMS-91053.
  ([Describing use of required reason API](https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api))
- Uploads must be built with Xcode 26 and the iOS 26 SDK. The workflow selects Xcode 26.3 and stops on anything older.
  ([SDK minimum requirements](https://developer.apple.com/news/upcoming-requirements/))
- Build numbers: a build is identified by bundle ID, version and build string
  ([App information](https://developer.apple.com/help/app-store-connect/reference/app-information/app-information)). The
  preflight takes the highest build App Store Connect has, adds one, and passes it as `CURRENT_PROJECT_VERSION`; the app and both
  extensions read it. The version is the input, else that of `apps/desktop/package.json`.
- The runner target (`AutarkRunnerUITests`, "Autark Control") is not in the `Autark` scheme's archive and never goes to TestFlight.
- `Tools/apple_root_ca.pem` is Apple's public root certificate "Apple Root CA"; the code accepts it only with the SHA-256
  fingerprint Apple publishes ([root certificates](https://support.apple.com/105116)).

## Tests (offline)

`cd apps/ios/Tools`, then `python3 <file>` for `test_asc_preflight.py`, `test_asc_accepted.py`, `test_testflight_material.py`,
`test_testflight_profile_validation.py`, `test_testflight_signing.py`, `test_testflight_workflow.py`, `test_set_repo_secrets.py`
and `test_testflight_dryrun.py` (Linux). They need `cryptography`, PyYAML and OpenSSL 3; without OpenSSL 3 the signature cases
are skipped and say so. They use synthetic material, a fake `security` and stand-ins for Xcode.

## Not verified yet (the first real run shows it)

- **macOS tools.** `security` (import, partition list, find-identity), the nested profile setting, `xcodebuild archive` and
  `-exportArchive` with manual signing, and `altool` have only been checked against documentation and stand-ins.
- **Per-target profile names on the command line.** `PROVISIONING_PROFILE_SPECIFIER='$(AUTARK_PROFILE_$(PRODUCT_NAME))'` relies on
  Xcode's nested build-setting expansion. If Xcode rejects it, the fix is one xcconfig file; the archive step then fails early.
- **Developer role.** That a Developer team key may read apps and builds and upload; the preflight answers it first, on Linux.
- **Revocation.** The offline check does not ask Apple whether certificate or profiles were revoked; macOS or the upload does.
- **altool's output.** The run counts "UPLOAD SUCCEEDED" or "No errors uploading". If a new Xcode words it differently, the step
  fails although the upload worked: look in App Store Connect before starting again.
  ([altool man page](https://keith.github.io/xcode-man-pages/altool.1.html))
- **No other required-reason API.** A search of the sources found only `UserDefaults` in the app and its extensions. If
  App Store Connect mails an ITMS-91053 for another API or bundle, add it to the manifest.

# Signing and TestFlight for the Autark iPhone app

The goal: once the Apple Developer Program account exists, **one** run of `.github/workflows/testflight.yml` produces a signed
build in TestFlight. Nobody needs a Mac, a certificate file, a provisioning profile or **a registered iPhone**.

**Why no Xcode automatic signing (decided 28.11.2026).** Xcode's automatic archive signs with a *development* profile, and Apple
cannot make one without a registered device. Ad hoc signing is not an escape: Xcode 26 refuses it for iOS ("Ad Hoc code signing is not
allowed with SDK 'iOS 26.2'", CI run 46169283629), and an unsigned archive carries no entitlements (they live in the signature), so
it cannot be exported with the App Group. App Store profiles and Apple Distribution certificates need no device, and the API makes
them. So the workflow signs **manually** with what `Tools/asc_signing.py` makes through the API (Admin key) in every run:

- an **Apple Distribution certificate** (a CSR made on the runner; revoked at the end of the run, uploaded builds stay valid),
- the **three App IDs** (`com.teydralab.autark`, `.widgets`, `.share`) with the App Groups capability and, for the app, Push,
- one **App Store profile** (IOS_APP_STORE) per App ID,
- then `xcodebuild archive` (manual, one profile per target through `PROVISIONING_PROFILE_SPECIFIER = $(AUTARK_PROFILE_$(PRODUCT_NAME))`),
  `-exportArchive` (manual) and `xcrun altool --upload-package`.

What the API cannot do, and a human does once (step 4): create the App Group `group.com.teydralab.autark` and assign it to the three
App IDs. The job checks every profile for the group and stops with that exact instruction when it is missing.

A Linux preflight job checks the key, the app record and the next build number before the macOS job starts
(macOS minutes count tenfold in a private repository). The unsigned proof of the archive step alone, without any account, is
`ios-archive-check.yml` (push to a `ci/ios-*` branch with `[archive]` in the commit message). Offline tests of the Python parts:
`python3 apps/ios/Tools/test_asc_preflight.py` and `test_asc_signing.py`.

## Steps after paying, in order

Steps 1–5 and 8 can only be done on Apple's websites (developer.apple.com, appstoreconnect.apple.com) by Stanislaus as Account
Holder. Steps 6–7 are GitHub. Step 4 can also go through the API once the key from step 3 exists.

1. **Accept the agreements.** In App Store Connect > Business, the Account Holder accepts the latest agreement. No app can be added
   before that. ([Add a new app](https://developer.apple.com/help/app-store-connect/create-an-app-record/add-a-new-app))
2. **Read the Team ID.** developer.apple.com > Account > Membership details: a 10-character string. It becomes the secret
   `APPLE_TEAM_ID`. ([Team ID](https://developer.apple.com/help/glossary/team-id))
3. **Create the API key.**
   - Request API access first: Users and Access > Integrations > App Store Connect API > Request Access. Only the Account Holder can
     request it, and Apple reviews each request "on a case-by-case basis", so it may not be instant.
   - Then Team Keys > Generate API Key, name `Autark CI`, role **Admin**. Admin is needed because cloud-managed certificates require
     the Account Holder or Admin role.
   - Download `AuthKey_<KEYID>.p8`. It can be downloaded **only once**. Note the Key ID and the Issuer ID shown above the list.
   - Sources: [App Store Connect API](https://developer.apple.com/help/app-store-connect/get-started/app-store-connect-api),
     [Cloud-managed certificates](https://developer.apple.com/help/account/certificates/cloud-managed-certificates).
4. **The App Group and the three App IDs with it** (developer.apple.com > Certificates, Identifiers & Profiles). No iPhone, no UDID.
   - **Identifiers > + > App Groups**: description `Autark`, identifier `group.com.teydralab.autark`.
     ([Register an app group](https://developer.apple.com/help/account/identifiers/register-an-app-group))
   - **Identifiers > + > App IDs > App**, three times, Explicit: `com.teydralab.autark` (capabilities **App Groups** and **Push
     Notifications**), `com.teydralab.autark.widgets` and `com.teydralab.autark.share` (capability **App Groups**). On each, App Groups >
     Configure > tick `group.com.teydralab.autark`. ([Register an App ID](https://developer.apple.com/help/account/identifiers/register-an-app-id))
     The workflow would create the App IDs and their capabilities itself through the API, but **the group assignment exists only on the
     website** (the API can switch the capability on, not attach a group), so this is where the three App IDs are best made.
5. **Create the app record.** App Store Connect > Apps > + > New App:
   - Platform iOS, name `Autark`, primary language English (U.S.), Bundle ID `com.teydralab.autark`, SKU `autark-ios`, Full Access.
   - The API cannot create apps: "create new apps on the App Store Connect website"
     ([Apps API](https://developer.apple.com/documentation/appstoreconnectapi/apps)).
   - A name can be used by only one app per localization. If `Autark` is taken on the App Store, pick another display name for the
     store. The name on the home screen stays `Autark` (`CFBundleDisplayName`).
     ([Add a new app](https://developer.apple.com/help/app-store-connect/create-an-app-record/add-a-new-app),
     [App information](https://developer.apple.com/help/app-store-connect/reference/app-information/app-information))
6. **Set four repository secrets** (GitHub > teydra/OpenAutark > Settings > Secrets and variables > Actions, or
   `gh secret set NAME`): `APPLE_TEAM_ID`, `ASC_KEY_ID`, `ASC_ISSUER_ID`, and `ASC_KEY_P8_BASE64`. The last one is the `.p8` file
   as one base64 line:
   - Windows (PowerShell): `[Convert]::ToBase64String([IO.File]::ReadAllBytes("AuthKey_XXXX.p8")) | gh secret set ASC_KEY_P8_BASE64 --repo teydra/OpenAutark`
   - Linux: `base64 -w0 AuthKey_XXXX.p8 | gh secret set ASC_KEY_P8_BASE64 --repo teydra/OpenAutark`

   The key file itself goes into the team's secrets catalog, not into the repository.
7. **Start the workflow.**
   - GitHub lists a `workflow_dispatch` workflow only once the file is on the default branch, so `testflight.yml` has to reach
     `main` first ([GitHub: workflow_dispatch](https://docs.github.com/en/actions/writing-workflows/choosing-when-your-workflow-runs/events-that-trigger-workflows#workflow_dispatch)).
   - Then Actions > iOS TestFlight > Run workflow, or `gh workflow run testflight.yml --ref main`. Leave `build_number` empty;
     the preflight picks one above the highest existing build.
   - The macOS minutes must be available. Budget about 15 runner minutes, which count 150 against the quota.
   - The run summary shows the bundle IDs, versions, signing authority and entitlements of every bundle, plus the TestFlight link.
8. **TestFlight for Stanislaus.** When the build has processed (an email arrives, usually within half an hour):
   - **Export compliance:** the build shows "Missing Compliance" until the encryption questions are answered once
     ([Overview of export compliance](https://developer.apple.com/help/app-store-connect/manage-app-information/overview-of-export-compliance)).
     The app uses standard algorithms through CryptoKit (AES-GCM, X25519, Ed25519, HKDF) for its own end-to-end channel to the
     PC, so the answer is not simply "no encryption". The account holder decides it. Once it is decided, the key
     `ITSAppUsesNonExemptEncryption` (and, if needed, `ITSEncryptionExportComplianceCode`) can go into `Info.plist` so later
     builds skip the question ([Complying with encryption export regulations](https://developer.apple.com/documentation/security/complying-with-encryption-export-regulations)).
   - **Internal test:** add Stanislaus to a named internal testing group; leave automatic distribution off for the
     first run. Upload, processing and inviting testers are separate steps.
     ([Add internal testers](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers))
   - **Test on a friend's iPhone:** if the friend is the tester, use a named external email invitation after Konrad
     approves it. Don't give the friend an App Store Connect role or share the Account Holder's login. The first
     external build must pass TestFlight App Review. No public link. Keep APNs off for this build unless its use for
     the external test has been explicitly agreed.
     ([Invite external testers](https://developer.apple.com/help/app-store-connect/test-a-beta-version/invite-external-testers/))
   - **Autark Control** is a separate developer-signed runner, not installed by TestFlight. TestFlight acceptance
     does not prove Windows can start the runner on the registered iPhone.


## What else is fixed in the project for this

- Every target is `Automatic` in `project.yml`; the TestFlight archive overrides that on the command line (Manual, the distribution
  identity, the team, one profile per target). The team is never in the spec. The Simulator builds keep `CODE_SIGNING_ALLOWED=NO`.
- `ITSAppUsesNonExemptEncryption: false` is in the Info.plist of app, widgets and share (only the operating system's standard
  encryption: app-store/compliance.md), so App Store Connect asks no export-compliance question per build. `verify-archive.sh` checks it.
- Entitlements come from `project.yml`, and XcodeGen writes the `.entitlements` files:
  - app, widgets and share: App Group `group.com.teydralab.autark`;
  - app only: `aps-environment` (Push on the App ID). Push stays off in the app (`AutarkPushEnabled: false`) until APNs has a sender.
  - Live Activities need no entitlement, only `NSSupportsLiveActivities` in Info.plist.
- `Autark/Resources/PrivacyInfo.xcprivacy` declares the one required-reason API the app uses, `UserDefaults` (reason `CA92.1`).
  Without it, App Store Connect reports ITMS-91053.
  ([Describing use of required reason API](https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api))
- Uploads must be built with Xcode 26 and the iOS 26 SDK. The workflow selects Xcode 26.3 and stops on anything older.
  ([SDK minimum requirements](https://developer.apple.com/news/upcoming-requirements/))
- Build numbers: a build is identified by bundle ID, version and build string
  ([App information](https://developer.apple.com/help/app-store-connect/reference/app-information/app-information)). The
  preflight takes the highest build App Store Connect has, adds one, and passes it as `CURRENT_PROJECT_VERSION`; the app and both
  extensions read it. The version (`MARKETING_VERSION`, now 0.1.0) changes in `project.yml`.
- The runner target (`AutarkRunnerUITests`, "Autark Control") is not in the `Autark` scheme's archive and never goes to TestFlight.

## Not verified yet (the first run shows it)

- **Certificate API.** That the Admin key may create a DISTRIBUTION certificate and profiles through the API (it should: Admin can),
  and that the `.p12` made by `asc_signing.py` imports into the runner's keychain. Both are tested offline against a fake API only.
- **Per-target profile names on the command line.** `PROVISIONING_PROFILE_SPECIFIER='$(AUTARK_PROFILE_$(PRODUCT_NAME))'` relies on
  Xcode's nested build-setting expansion. If Xcode rejects it, the fix is one xcconfig file; the archive step then fails early with a
  readable error before any export.
- **Certificate limit.** Apple allows a few distribution certificates per account; the run makes one and revokes it at the end
  (`cleanup`). If a run is killed, a stale one stays: revoke it under Certificates.
- **altool's exit code.** Xcode 26's altool was reported to exit 0 on a failed upload; the workflow therefore also reads its output.
  ([Bitrise note](https://discuss.bitrise.io/t/deploy-to-app-store-connect-application-loader-formerly-itunes-connect-v2-0-0/25564),
  [altool man page](https://keith.github.io/xcode-man-pages/altool.1.html))
- **No other required-reason API.** A search of the sources found only `UserDefaults` in the app and its extensions. If
  App Store Connect mails an ITMS-91053 for another API or bundle, add it to the manifest.

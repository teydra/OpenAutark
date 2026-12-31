# Owns: one bounded build on the shared PC: the preview (debug) build by default; with -Release the APK signed with the
# release key from outside the repo (new-release-key.ps1 made it), checked with apksigner, copied to
# app/build/outputs/apk/release/autark-android.apk with its record autark-android.json (version, SHA-256, signer), which
# the release PC's publish scripts take; with -Lite also autark-android-lite.apk (no AccessibilityService) for the website.
# A -Release build also builds and checks the control add-on (module hand), which is signed and published once, elsewhere
# (.github/workflows/android-control.yml).
# APKs are the site flavor (they download and install their own update: REQUEST_INSTALL_PACKAGES, UpdateReceiver); Play
# bundles are the play flavor (neither – Play updates them). Every build first bundles the interface (owner 27.11.2026: apps/desktop's
# `node scripts/build.mjs --only ui`, its app/ui copied to app/build/generated/ui/ui with its list ui.json from
# scripts/ui-list.mjs, carried as assets/ui/); a release APK without either fails. A newer interface is published apart,
# file by file into the versioned release, with apps/desktop's `node scripts/ui-publish.mjs --tag vX.Y.Z --key-env AUTARK_UI_KEY` (README). Never: installs,
# publishes or restarts Autark, or prints or stores the key's password.
# With -Release -Unsigned the same release build and checks run without any key and leave autark-android-unsigned.apk (and
# the lite one): GitHub's runner builds so (.github/workflows/android-release.yml, whose separate protected job signs).
# The phone as a PC (docs/PHONE_RUNTIME.md, 22.12.2026): a release APK carries proot, Autark's runtime and their licences, which only a
# Linux machine makes (native/pack.sh). They must lie in app/build/generated/phonepc before a -Release build; a debug build without them is
# the app without that switch. No Play bundle may hold any of it.
param(
    [switch]$Release,
    # With -Release: also the Play bundles (AAB) – autark-android-play.aab (full, with the in-app disclosure) and
    # autark-android-play-lite.aab (buildType playLite: no AccessibilityService) – jarsigner-checked against the APK's signer.
    [switch]$Bundle,
    # With -Release: also the website APK without phone use (buildType playLite) – autark-android-lite.apk with its record
    # autark-android-lite.json; the build fails if its manifest still names an AccessibilityService. Play Protect blocks
    # sideloaded apps that ask for accessibility (08.11.2026, Samsung: "App blocked to protect your device").
    [switch]$Lite,
    # With -Release (not -Bundle): no key is read or passed to Gradle; no signed APK, record or bundle is written.
    [switch]$Unsigned,
    # Where new-release-key.ps1 put the key; the default is the same folder.
    [string]$KeyFolder = (Join-Path $env:USERPROFILE '.autark-release/android')
)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$repository = [IO.Path]::GetFullPath((Join-Path $root '../..'))
$lock = Join-Path $repository '.local/einfach/tc.lock'
$debugSigner = '97630dc5'  # start of the preview's debug certificate SHA-256 (README): a release APK must not carry it

function Invoke-Native([string]$file, [string[]]$arguments) {
    # Windows PowerShell otherwise treats a tool's stderr notes as terminating errors, even on exit 0.
    $ErrorActionPreference = 'Continue'
    $output = & $file @arguments 2>&1 | ForEach-Object { $_.ToString() }
    $code = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    return @{ code = $code; output = @($output) }
}

if ($Unsigned -and (-not $Release -or $Bundle)) { throw '-Unsigned goes with -Release (and -Lite), not alone and not with -Bundle.' }

# 03.12.2026: a build that signs with the release key (or makes the Play bundles) runs only on the commit of the release tag
# vX.Y.Z (X.Y.Z = versionName) and only when that commit is an ancestor of origin/main; fails closed before the key is read,
# before the lock and before any test or Gradle step. -Unsigned (the runner's build, pull request checks) and debug builds are not releases.
if ($Release -and -not $Unsigned) {
    $gradleText = Get-Content -LiteralPath (Join-Path $root 'app/build.gradle') -Raw
    if ($gradleText -cnotmatch "(?m)^\s*versionName = '([^']+)'\s*$") { throw 'versionName not found in app/build.gradle.' }
    $guard = Invoke-Native 'node' @((Join-Path $repository 'apps/desktop/scripts/require-main-ancestor.mjs'), '--tag', "v$($Matches[1])")
    $guard.output | ForEach-Object { $_ }
    if ($guard.code -ne 0) { throw 'The release key signs only the commit of the release tag, and only when it is on main.' }
}

[IO.Directory]::CreateDirectory((Split-Path $lock)) | Out-Null
try { New-Item -ItemType Directory -Path $lock -ErrorAction Stop | Out-Null }
catch { throw "Another heavy check owns $lock. Run this build after that check finishes." }
try {
    & (Join-Path $root 'test.ps1')
    # The app's own interface (owner 27.11.2026; relay/UiFiles answers it on the company's origin): the desktop's UI build,
    # copied whole to app/build/generated/ui/ui, which the APK carries as assets/ui/.
    $desktop = Join-Path $repository 'apps/desktop'
    Push-Location $desktop
    try { $ui = Invoke-Native 'node' @('scripts/build.mjs', '--only', 'ui') } finally { Pop-Location }
    $ui.output | ForEach-Object { $_ }
    $uiBuilt = Join-Path $desktop 'app/ui'
    if ($ui.code -ne 0 -or -not (Test-Path -LiteralPath (Join-Path $uiBuilt 'index.html') -PathType Leaf)) { throw 'The interface (apps/desktop/app/ui) was not built; run npm install in apps/desktop once.' }
    $uiAssets = Join-Path $root 'app/build/generated/ui'
    if (Test-Path -LiteralPath $uiAssets) { Remove-Item -LiteralPath $uiAssets -Recurse -Force }
    [IO.Directory]::CreateDirectory($uiAssets) | Out-Null
    Copy-Item -LiteralPath $uiBuilt -Destination (Join-Path $uiAssets 'ui') -Recurse
    # Its list (owner 27.11.2026, relay/UiUpdate): ui.json with every file's sha256, so a later interface is fetched file by
    # file and only what changed; the APK's own list needs no signature (the APK's is enough).
    $list = Invoke-Native 'node' @((Join-Path $desktop 'scripts/ui-list.mjs'), (Join-Path $uiAssets 'ui'))
    $list.output | ForEach-Object { $_ }
    if ($list.code -ne 0 -or -not (Test-Path -LiteralPath (Join-Path $uiAssets 'ui/ui.json') -PathType Leaf)) { throw 'The interface list (assets/ui/ui.json) was not written.' }
    # Checked before Gradle's minutes, and again in each finished APK below.
    $phonePc = Join-Path $root 'app/build/generated/phonepc'
    $phonePcFiles = 'lib/arm64-v8a/libproot.so', 'lib/arm64-v8a/libproot-loader.so', 'lib/x86_64/libproot.so', 'lib/x86_64/libproot-loader.so', 'lib/arm64-v8a/libcodegate.so', 'lib/x86_64/libcodegate.so', 'lib/armeabi-v7a/libnone.so', 'lib/x86/libnone.so', 'assets/phonepc/autark-runtime.tgz', 'assets/phonepc/licenses/NOTICE.txt', 'assets/phonepc/licenses/GPL-3.0.txt', 'assets/phonepc/licenses/LGPL-3.0.txt', 'assets/phonepc/licenses/ANDROID-NDK.txt'
    if ($Release) {
        foreach ($file in $phonePcFiles) {
            if (-not (Test-Path -LiteralPath (Join-Path $phonePc ($file -creplace '^lib/', 'jniLibs/')) -PathType Leaf)) { throw "The phone's Linux part is missing ($phonePc, $file). Linux makes it with apps/android/native/pack.sh; from a run of android-release.yml take the artifact android-phonepc and unpack its phonepc.tar into app/build/generated." }
        }
    }
    $gradle = Join-Path $root 'gradlew.bat'
    if (-not (Test-Path -LiteralPath $gradle -PathType Leaf)) { throw 'Gradle wrapper is missing.' }
    $signer = Join-Path $env:ANDROID_HOME 'build-tools/36.0.0/apksigner.bat'
    if (-not (Test-Path -LiteralPath $signer -PathType Leaf)) { throw 'Android Build Tools 36.0.0 apksigner is missing.' }

    if ($Release) {
        if ($Unsigned) {
            # app/build.gradle signs exactly when this is set: an inherited one must not sign.
            Remove-Item Env:AUTARK_ANDROID_KEYSTORE -ErrorAction SilentlyContinue
        } else {
            $keystore = Join-Path $KeyFolder 'autark-release.jks'
            $secret = Join-Path $KeyFolder 'autark-release.password'
            if (-not (Test-Path -LiteralPath $keystore -PathType Leaf) -or -not (Test-Path -LiteralPath $secret -PathType Leaf)) {
                throw "No release key in $KeyFolder. Make it once with new-release-key.ps1 (and keep a backup: without it no later APK updates the installed app)."
            }
            if ($KeyFolder.StartsWith($repository, [StringComparison]::OrdinalIgnoreCase)) { throw 'The release key belongs outside the repository.' }
            # The password is stored DPAPI-protected for this Windows user (new-release-key.ps1).
            $secure = Get-Content -LiteralPath $secret | ConvertTo-SecureString
            $env:AUTARK_ANDROID_KEYSTORE = $keystore
            $env:AUTARK_ANDROID_KEYSTORE_PASSWORD = [Net.NetworkCredential]::new('', $secure).Password
            $env:AUTARK_ANDROID_KEY_ALIAS = 'autark'
        }
        try {
            $tasks = @(':app:assembleSiteRelease', ':app:lintSiteRelease', ':hand:assembleRelease', ':hand:lintRelease')
            if ($Bundle) { $tasks += ':app:bundlePlayRelease', ':app:bundlePlayPlayLite' }
            if ($Lite) { $tasks += ':app:assembleSitePlayLite', ':app:lintSitePlayLite' }
            $run = Invoke-Native $gradle (@('-p', $root) + $tasks + @('--no-daemon', '--max-workers=1', '--stacktrace'))
        } finally {
            Remove-Item Env:AUTARK_ANDROID_KEYSTORE_PASSWORD, Env:AUTARK_ANDROID_KEYSTORE, Env:AUTARK_ANDROID_KEY_ALIAS -ErrorAction SilentlyContinue
        }
        $run.output | ForEach-Object { $_ }
        if ($run.code -ne 0) { throw "Android release build failed (exit $($run.code))." }
        $outputs = Join-Path $root 'app/build/outputs/apk/release'
        [IO.Directory]::CreateDirectory($outputs) | Out-Null
        # Gradle names an APK it did not sign "…-unsigned.apk", so each mode finds only its own kind.
        $suffix = if ($Unsigned) { '-unsigned' } else { '' }
        $built = Join-Path $root "app/build/outputs/apk/site/release/app-site-release$suffix.apk"
        $liteBuilt = Join-Path $root "app/build/outputs/apk/site/playLite/app-site-playLite$suffix.apk"
        $handBuilt = Join-Path $root "hand/build/outputs/apk/release/hand-release$suffix.apk"
        foreach ($apkFile in @($built, $handBuilt) + $(if ($Lite) { @($liteBuilt) } else { @() })) {
            if (-not (Test-Path -LiteralPath $apkFile -PathType Leaf)) { throw "Missing $apkFile (a signed build that finds only an -unsigned one means the key was not passed in)." }
        }
        $aapt = Join-Path $env:ANDROID_HOME 'build-tools/36.0.0/aapt2.exe'
        # A website APK carries its own updater; without it, the installed app could never update in place again.
        foreach ($apkFile in @($built) + $(if ($Lite) { @($liteBuilt) } else { @() })) {
            $siteTree = Invoke-Native $aapt @('dump', 'xmltree', '--file', 'AndroidManifest.xml', $apkFile)
            if ($siteTree.code -ne 0) { throw "aapt2 could not read the manifest of $apkFile." }
            if (-not ($siteTree.output -match 'REQUEST_INSTALL_PACKAGES') -or -not ($siteTree.output -match 'UpdateReceiver')) { throw "$apkFile lacks its own updater (REQUEST_INSTALL_PACKAGES, UpdateReceiver)." }
            # Without it Android 12+ asks the person at every update, whatever SelfUpdate requests.
            if (-not ($siteTree.output -match 'UPDATE_PACKAGES_WITHOUT_USER_ACTION')) { throw "$apkFile lacks UPDATE_PACKAGES_WITHOUT_USER_ACTION: Android would ask at every update." }
            Add-Type -AssemblyName System.IO.Compression.FileSystem
            $zip = [IO.Compression.ZipFile]::OpenRead($apkFile)
            try {
                $hasUi = @($zip.Entries | Where-Object { $_.FullName -eq 'assets/ui/index.html' -or $_.FullName -eq 'assets/ui/ui.json' }).Count -eq 2
                $entries = @($zip.Entries.FullName)
            } finally { $zip.Dispose() }
            if (-not $hasUi) { throw "$apkFile lacks assets/ui/index.html or its list ui.json (the app's own interface)." }
            # A 32-bit phone takes this APK only for the empty libraries in its own folders; the emulator test's way in is in no release.
            $missing = @($phonePcFiles | Where-Object { $entries -cnotcontains $_ })
            if ($missing) { throw "$apkFile lacks parts of the phone as a PC: $($missing -join ', ')." }
            if (-not ($siteTree.output -cmatch 'PhonePcService')) { throw "$apkFile does not declare the phone as a PC (PhonePcService)." }
            if (($entries -clike 'assets/phonepc/tools/*') -or ($siteTree.output -cmatch 'TestShellService')) { throw "$apkFile carries the emulator test's way in." }
            # The two website APKs differ in phone use: only the full one declares the AccessibilityService.
            if ($apkFile -eq $liteBuilt) {
                if ($siteTree.output -match 'BIND_ACCESSIBILITY_SERVICE|accessibilityservice|UseService|UseDisclosure') { throw 'The lite APK still declares phone use (AccessibilityService).' }
                if ($siteTree.output -match 'BIND_NOTIFICATION_LISTENER_SERVICE') { throw 'The lite APK still declares the call notification listener.' }
            } elseif (-not ($siteTree.output -match 'BIND_ACCESSIBILITY_SERVICE')) { throw 'The full APK lacks phone use (AccessibilityService).' }
        }
        $handTree = Invoke-Native $aapt @('dump', 'xmltree', '--file', 'AndroidManifest.xml', $handBuilt)
        foreach ($service in 'BIND_ACCESSIBILITY_SERVICE', 'BIND_NOTIFICATION_LISTENER_SERVICE') {
            if (-not ($handTree.output -match $service)) { throw "The control add-on lacks $service." }
        }
        if ($handTree.output -match 'android.permission.INTERNET|REQUEST_INSTALL_PACKAGES') { throw 'The control add-on must neither reach the internet nor install anything.' }
        if ($Unsigned) {
            $unsignedApks = [ordered]@{ 'autark-android-unsigned.apk' = $built }
            if ($Lite) { $unsignedApks['autark-android-lite-unsigned.apk'] = $liteBuilt }
            foreach ($name in $unsignedApks.Keys) {
                if ((Invoke-Native $signer @('verify', $unsignedApks[$name])).code -eq 0) { throw "$name already carries a signature." }
                $target = Join-Path $outputs $name
                Copy-Item -LiteralPath $unsignedApks[$name] -Destination $target -Force
                Write-Output "$name sha256 $((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant()) (unsigned)"
            }
            return
        }
        $check = Invoke-Native $signer @('verify', '--verbose', '--print-certs', $built)
        $check.output | ForEach-Object { $_ }
        if ($check.code -ne 0) { throw 'APK signature verification failed.' }
        $line = $check.output | Where-Object { $_ -match 'certificate SHA-256 digest: ([0-9a-f]{64})' } | Select-Object -First 1
        if (-not $line -or $line -notmatch 'certificate SHA-256 digest: ([0-9a-f]{64})') { throw 'apksigner printed no certificate digest.' }
        $certificate = $Matches[1]
        if ($certificate.StartsWith($debugSigner)) { throw 'The release APK carries the debug key.' }
        $gradleText = Get-Content -LiteralPath (Join-Path $root 'app/build.gradle') -Raw
        if ($gradleText -notmatch "(?m)^\s*versionCode = (\d+)\s*$") { throw 'versionCode not found in build.gradle.' }
        $versionCode = [int]$Matches[1]
        if ($gradleText -notmatch "(?m)^\s*versionName = '([^']+)'\s*$") { throw 'versionName not found in build.gradle.' }
        $versionName = $Matches[1]
        $apk = Join-Path $outputs 'autark-android.apk'
        Copy-Item -LiteralPath $built -Destination $apk -Force
        $sha = (Get-FileHash -LiteralPath $apk -Algorithm SHA256).Hash.ToLowerInvariant()
        $record = [ordered]@{
            versionCode = $versionCode; versionName = $versionName; sha256 = $sha; bytes = (Get-Item -LiteralPath $apk).Length
            signer = $certificate; debugSigner = $debugSigner; signatureVerified = $true; builtAt = (Get-Date).ToUniversalTime().ToString('o')
        }
        # UTF-8 without BOM and LF: python's json reads it either way, the repo keeps LF.
        [IO.File]::WriteAllText((Join-Path $outputs 'autark-android.json'), (($record | ConvertTo-Json) -replace "`r`n", "`n") + "`n", [Text.UTF8Encoding]::new($false))
        Write-Output "autark-android.apk $versionName (versionCode $versionCode) sha256 $sha signer $certificate"
        if ($Lite) {
            $liteCheck = Invoke-Native $signer @('verify', '--verbose', '--print-certs', $liteBuilt)
            if ($liteCheck.code -ne 0) { throw 'Lite APK signature verification failed.' }
            if (-not ($liteCheck.output -match "certificate SHA-256 digest: $certificate")) { throw 'The lite APK carries another certificate than the full APK.' }
            $liteApk = Join-Path $outputs 'autark-android-lite.apk'
            Copy-Item -LiteralPath $liteBuilt -Destination $liteApk -Force
            $liteSha = (Get-FileHash -LiteralPath $liteApk -Algorithm SHA256).Hash.ToLowerInvariant()
            $liteRecord = [ordered]@{
                versionCode = $versionCode; versionName = $versionName; channel = 'lite'; buildType = 'playLite'; accessibilityService = $false
                sha256 = $liteSha; bytes = (Get-Item -LiteralPath $liteApk).Length; signer = $certificate; signatureVerified = $true
                builtAt = (Get-Date).ToUniversalTime().ToString('o')
            }
            [IO.File]::WriteAllText((Join-Path $outputs 'autark-android-lite.json'), (($liteRecord | ConvertTo-Json) -replace "`r`n", "`n") + "`n", [Text.UTF8Encoding]::new($false))
            Write-Output "autark-android-lite.apk $versionName (versionCode $versionCode) sha256 $liteSha signer $certificate (no AccessibilityService)"
        }
        if ($Bundle) {
            $jarsigner = Join-Path $env:JAVA_HOME 'bin/jarsigner.exe'
            $keytool = Join-Path $env:JAVA_HOME 'bin/keytool.exe'
            $bundles = [ordered]@{}
            foreach ($entry in @(@('full', 'bundle/playRelease/app-play-release.aab', 'autark-android-play.aab'), @('lite', 'bundle/playPlayLite/app-play-playLite.aab', 'autark-android-play-lite.aab'))) {
                $source = Join-Path $root ('app/build/outputs/' + $entry[1])
                if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { throw "No bundle $($entry[1])." }
                # Play forbids an app to fetch programs, so its bundles hold neither the phone's Linux part nor a way to it.
                $zip = [IO.Compression.ZipFile]::OpenRead($source)
                try { $linux = @($zip.Entries.FullName | Where-Object { $_ -match 'phonepc|libproot|libnone|libcodegate' }) } finally { $zip.Dispose() }
                if ($linux) { throw "Bundle $($entry[2]) holds the phone as a PC, which only the website's app may: $($linux -join ', ')." }
                $verify = Invoke-Native $jarsigner @('-verify', $source)
                if ($verify.code -ne 0 -or -not ($verify.output -match 'jar verified')) { throw "Bundle $($entry[2]) is not signed or fails jarsigner." }
                $print = Invoke-Native $keytool @('-printcert', '-jarfile', $source)
                $fingerprint = ($print.output | Where-Object { $_ -match 'SHA256:\s*([0-9A-F:]{95})' } | Select-Object -First 1)
                if (-not $fingerprint -or $fingerprint -notmatch 'SHA256:\s*([0-9A-F:]{95})') { throw "keytool printed no certificate digest for $($entry[2])." }
                $bundleSigner = ($Matches[1] -replace ':', '').ToLowerInvariant()
                if ($bundleSigner -ne $certificate) { throw "Bundle $($entry[2]) carries another certificate than the APK." }
                $target = Join-Path $outputs $entry[2]
                Copy-Item -LiteralPath $source -Destination $target -Force
                $bundles[$entry[0]] = [ordered]@{ file = $entry[2]; sha256 = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant(); bytes = (Get-Item -LiteralPath $target).Length; signer = $bundleSigner; jarsignerVerified = $true }
            }
            $bundleRecord = [ordered]@{ versionCode = $versionCode; versionName = $versionName; bundles = $bundles; builtAt = (Get-Date).ToUniversalTime().ToString('o') }
            [IO.File]::WriteAllText((Join-Path $outputs 'autark-android-play.json'), (($bundleRecord | ConvertTo-Json -Depth 4) -replace "`r`n", "`n") + "`n", [Text.UTF8Encoding]::new($false))
            foreach ($name in $bundles.Keys) { Write-Output "$($bundles[$name].file) sha256 $($bundles[$name].sha256) signer $($bundles[$name].signer)" }
        }
    } else {
        $run = Invoke-Native $gradle @('-p', $root, ':app:assembleSiteDebug', ':app:lintSiteDebug', '--no-daemon', '--max-workers=1')
        $run.output | ForEach-Object { $_ }
        if ($run.code -ne 0) { throw "Android build or lint failed (exit $($run.code))." }
        $apk = Join-Path $root 'app/build/outputs/apk/site/debug/app-site-debug.apk'
        $check = Invoke-Native $signer @('verify', '--verbose', '--print-certs', $apk)
        $check.output | ForEach-Object { $_ }
        if ($check.code -ne 0) { throw 'APK signature verification failed.' }
        Get-FileHash -LiteralPath $apk -Algorithm SHA256
    }
} finally {
    # This lock is the exact directory created above; it contains no files.
    Remove-Item -LiteralPath $lock -ErrorAction Stop
}

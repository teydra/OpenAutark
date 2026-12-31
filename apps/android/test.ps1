# Owns: small host-side Java tests. Never: substitutes for a real Android device test.
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$java = if ($env:JAVA_HOME) { Join-Path $env:JAVA_HOME 'bin' } else { '' }
$javac = if ($java) { Join-Path $java 'javac.exe' } else { (Get-Command javac -CommandType Application -TotalCount 1).Source }
$runtime = if ($java) { Join-Path $java 'java.exe' } else { (Get-Command java -CommandType Application -TotalCount 1).Source }
# The same BouncyCastle the app bundles (app/build.gradle), from Gradle's cache after the first build resolved it, else
# the identical 1.79 jar the Android SDK's command-line tools carry (a cleaned Gradle cache, 16.11.2026).
$bc = Get-ChildItem -Path (Join-Path $env:USERPROFILE '.gradle/caches/modules-2/files-2.1/org.bouncycastle/bcprov-jdk18on/1.79') -Recurse -Filter 'bcprov-jdk18on-1.79.jar' -ErrorAction SilentlyContinue | Select-Object -First 1
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { $env:ANDROID_SDK_ROOT }
if (-not $bc -and $sdk) { $bc = Get-Item (Join-Path $sdk 'cmdline-tools/latest/lib/external/org/bouncycastle/bcprov-jdk18on/1.79/bcprov-jdk18on-1.79.jar') -ErrorAction SilentlyContinue }
if (-not $bc) { throw 'bcprov-jdk18on-1.79.jar is neither in the Gradle cache nor in the Android SDK''s cmdline-tools; run the Gradle build once.' }
# ZXing core for pair/QrDecode (app/build.gradle): Gradle's cache after a build, else build/test-libs/core-3.5.3.jar
# (fetched once from https://repo1.maven.org/maven2/com/google/zxing/core/3.5.3/core-3.5.3.jar, sha1 ca1349214a356cd7958651b2d5a0e1f3811a9c4b).
$zx = Get-ChildItem -Path (Join-Path $env:USERPROFILE '.gradle/caches/modules-2/files-2.1/com.google.zxing/core/3.5.3') -Recurse -Filter 'core-3.5.3.jar' -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $zx) { $zx = Get-Item (Join-Path $root 'build/test-libs/core-3.5.3.jar') -ErrorAction SilentlyContinue }
if (-not $zx) { throw 'core-3.5.3.jar (ZXing) is neither in the Gradle cache nor in apps/android/build/test-libs; run the Gradle build once.' }
$out = Join-Path $root 'app/build/host-tests'
New-Item -ItemType Directory -Force $out | Out-Null
$libs = "$($bc.FullName);$($zx.FullName)"
# Top-level relay/ is pure Java except NetworkWake (Android's network callback), and person/ except KeystoreSeal and Start (Android's key store and life): a phone exercises both.
$sources = @(Get-ChildItem (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/relay') -Filter '*.java' | Where-Object Name -ne 'NetworkWake.java' | ForEach-Object FullName) +
    @(Get-ChildItem (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/relay/find') -Filter '*.java' | ForEach-Object FullName) +
    @(Get-ChildItem (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/person') -Filter '*.java' | Where-Object Name -notin 'KeystoreSeal.java', 'Start.java' | ForEach-Object FullName) +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/ConnectionAddress.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/Companies.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/ForgetJournal.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/ForgetTargets.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/LeaveWishes.java') + (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/HeldCompanies.java') + (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/OfferRows.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/LinkRule.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/CompanyLinks.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/NoticeTag.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/DiskCommit.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/PartFiles.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/OldFiles.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/OpenTypes.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/CssColor.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/PastedPicture.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/VolumePair.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/FeedbackKeys.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/FeedbackLeft.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/PhoneUseAskRule.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/AgentsRule.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/UpdateIdle.java'), (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/PageAwake.java') +
    (Join-Path $root 'app/src/site/java/com/teydralab/autark/android/UpdateConfirmation.java') +
    (Join-Path $root 'app/src/site/java/com/teydralab/autark/android/UpdateFetch.java') +
    @('TarGz', 'LinuxImage', 'LinuxCommand', 'LinuxFiles', 'LinuxFailure', 'LinuxHome', 'NetList', 'EndedNets', 'PcRun', 'BackRule', 'Leftovers', 'KeyBox', 'OwnCompany', 'OwnWords', 'Hosts', 'WorkFolders' | ForEach-Object { Join-Path $root "app/src/site/java/com/teydralab/autark/android/phonepc/$_.java" }) + # its other tests need Linux: phone-pc.yml
    (Join-Path $root 'test/phonepc/NetListTest.java') + (Join-Path $root 'test/phonepc/PcRunTest.java') + (Join-Path $root 'test/phonepc/WorkFoldersTest.java') +
    @('AdbFailure', 'Spake2', 'AdbPairingTalk', 'AdbWire', 'AdbPacket', 'AdbServer', 'AdbServerServices', 'AdbServerShell', 'AdbServerStream', 'AdbServerSync', 'AdbServerSystem', 'AdbServerTerminal', 'AgentProcesses', 'ShellStream', 'ShellWhy', 'ShellGiveBack', 'ShellWords', 'ShellTwoSteps', 'ShellPorts', 'ShellRule' | ForEach-Object { Join-Path $root "app/src/site/java/com/teydralab/autark/android/shell/$_.java" }) + # the rest of the adb client needs Android
    @('AdbPairingTest', 'AdbWireTest', 'AdbServerPc', 'AdbServerPlain', 'AdbServerTest', 'AgentProcessesTest', 'ShellStreamTest', 'ShellWhyTest', 'ShellGiveBackTest', 'ShellWordsTest', 'ShellTwoStepsTest', 'ShellPortsTest', 'ShellRuleTest' | ForEach-Object { Join-Path $root "test/shell/$_.java" }) +
    (Join-Path $root 'test/phonepc/own/PendingOwnTest.java') +
    (Join-Path $root 'test/phonepc/own/KeyBoxTest.java') + # in a folder of their own: phone-pc.yml compiles the one above without the relay
    (Join-Path $root 'test/phonepc/own/BackRuleTest.java') +
    (Join-Path $root 'test/phonepc/own/LeftoversTest.java') +
    (Join-Path $root 'test/phonepc/own/OwnCompanyTest.java') +
    (Join-Path $root 'test/phonepc/own/OwnWordsTest.java') +
    (Join-Path $root 'app/src/site/java/com/teydralab/autark/android/code/CodeRules.java') + (Join-Path $root 'test/code/CodeRulesTest.java') +
    (Join-Path $root 'app/src/site/java/com/teydralab/autark/android/code/CodeAttempt.java') + (Join-Path $root 'test/code/CodeAttemptTest.java') +
    (Join-Path $root 'app/src/site/java/com/teydralab/autark/android/code/CodeWords.java') + (Join-Path $root 'test/code/CodeWordsTest.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/UpdatePhoneGate.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/PhoneRoutes.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/NoticeLine.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/OpenedCall.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/Arrivals.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/UsedOnce.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/PageEnds.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/CallRingPlan.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/IncomingCalls.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/CallAudioRouteRule.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/InstallHint.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/WebViewAge.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/WaitingLink.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/HomeRule.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/LateLink.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/RemovedMark.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/OfferAsks.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/LastTap.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/PageHello.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/FileTransfer.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/FolderFiles.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/Again.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/ScreenTree.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/MoonScreen.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/MoonStep.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/Gestures.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/DisclosureText.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/UseGuide.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/StepThread.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/StepOrder.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/OneScreen.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/TypedText.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/UseState.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/UseStack.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/SayChoices.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/TypeTarget.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/TodoPlace.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/TodoHold.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/HoldWords.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/ScreenAwake.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/SpeechLang.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/TodoPost.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/BubbleChat.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/BubbleTarget.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/BubbleCaret.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/BubbleAnswer.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/BubbleLock.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/HeyHint.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/SoonMeetings.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/RelockRule.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/LockedTouch.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/CoverTouch.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/BubbleQuick.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/BubbleNow.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/BubbleMedia.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/CameraSettings.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/AppNames.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/ShortcutRule.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/StepDeadline.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/RecordRule.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/RecordSession.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/RecordPlace.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/PatternDots.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/PatternGrid.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/PatternFit.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/EndSignal.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/WakeWord.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/DotDodge.java'), (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/DotCall.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/BubbleCapture.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/ShotFail.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/ShotWait.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/SendNotice.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/SentPage.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/BubbleSound.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/NoteCall.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/SpokenAudio.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/LiveMic.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/MicSource.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/MicRun.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/WakeEar.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/WakeCheck.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/WakeProof.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/NameHearer.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/Addressed.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/VoiceStart.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/WakePace.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/WakeRest.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/WakeLook.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/WakeWhen.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/MicWatch.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/SpokenTurn.java') +
(Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/SpokenRead.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/WordEar.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/SoundGate.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/VoiceEar.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/VoiceGate.java') +
(Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/Lift.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/WakeSignal.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/TakeSound.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/PhoneMix.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/PhoneAudioText.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/ProjectionHold.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/ScreenSize.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/ShareWait.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/PlanHearing.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/AccountFill.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/HearingModel.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/HeldAudio.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/MoonEar.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/NewWords.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/MoonLine.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/FluxPieces.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/FluxPass.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/MoonTalk.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/LaterTake.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/Outbox.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/MoonWay.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/BubbleDraft.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/DraftHandover.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/DraftHome.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/LogTail.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/PhoneFacts.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/NoticeBuffer.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/phoneuse/ConsentRule.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/InstallSource.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/CallWatchRule.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/PlayLinks.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/UpdateRelease.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/pair/QrDecode.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/pair/PairWords.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/usage/UsageSignal.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/usage/UsageCounter.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/feedback/FeedbackRedact.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/feedback/FeedbackReport.java') +
    (Join-Path $root 'app/src/main/java/com/teydralab/autark/android/feedback/FeedbackOutbox.java') +
    @(Get-ChildItem (Join-Path $root 'test') -Filter '*.java' | ForEach-Object FullName) +
    @(Get-ChildItem (Join-Path $root 'test/phoneuse') -Filter '*.java' | ForEach-Object FullName) +
    @(Get-ChildItem (Join-Path $root 'test/pair') -Filter '*.java' | ForEach-Object FullName) +
    @(Get-ChildItem (Join-Path $root 'test/usage') -Filter '*.java' | ForEach-Object FullName) +
    @(Get-ChildItem (Join-Path $root 'test/feedback') -Filter '*.java' | ForEach-Object FullName) +
    @(Get-ChildItem (Join-Path $root 'test/routes') -Filter '*.java' | ForEach-Object FullName) +
    @(Get-ChildItem (Join-Path $root 'test/calls') -Filter '*.java' | ForEach-Object FullName) +
    @(Get-ChildItem (Join-Path $root 'test/person') -Filter '*.java' | ForEach-Object FullName) +
    @(Get-ChildItem (Join-Path $root 'test/relay') -Filter '*.java' -ErrorAction SilentlyContinue | ForEach-Object FullName) +
    @(Get-ChildItem (Join-Path $root 'test/relay/find') -Filter '*.java' | ForEach-Object FullName)
# The sources reach javac in a file, not as words of its command line: together they are longer than the 32,767 characters Windows
# allows there. Relative to this folder, so that neither a space nor an umlaut in the checkout's own path matters.
$list = Join-Path $out 'sources.txt'
$sources | ForEach-Object { '"' + $_.Substring($root.Length + 1).Replace('\', '/') + '"' } | Set-Content -LiteralPath $list -Encoding ascii
Push-Location $root
try { & $javac -encoding UTF-8 -Xlint:all -cp $libs -d $out "@$list" } finally { Pop-Location }
if ($LASTEXITCODE -ne 0) { throw 'Host test compilation failed.' }
$classpath = "$out;$libs"
# B-078: the SAS interop vectors (desktop shared/link/sas.ts) and phone use's screen tree and gestures run here too; identity-sync P3:
# the link wire's vectors (apps/desktop/test/link-vectors/link-v1.json) against PeerChannel, Tunnel, the seal and RemotePair; P5: the company's
# (company-v1.json: the codes, the certificate, the sealed grant, the roles, the hello's row) against Crypto, Proofs and PeerChannel, the re-enrolment (Enrol)
# and the protocol-2 registration with the company's presence (RelayLink, Presence, PhonePairing.order); P8: the one frame set
# (frames-v1.json) through PeerChannel and PageLink; My ID: the two digits a joining device proves (proof-v1.json) against DigitProof,
# and the person's device list (person-v1.json, the desktop's shared/person) with the rules that file holds no case for; the phone's own
# record, key, lines, notes (also ones that cannot be read or written for a while) and what the page sees, and with whom it keeps a line (person-line-v1.json, the desktop's runtime/person);
# the code to scan (person-join-v1.json, group `code`); which user of this phone each saved company belongs to, also beside the saved list itself.
# Finding each other without our server (find-v1.json, proof-v2.json, row-v1.json): FindVectorsTest computes all of it with the Find* files beside it,
# written from the design and the vectors alone, as a second opinion beside the app's own classes (relay/find, FindClassesTest); FindTest lets them meet over small relays in this process, PairingTest lets two phones pair over them.
foreach ($test in 'ConnectionAddressTest', 'LastTapTest', 'RelayCryptoTest', 'relay.RtcIntroTest', 'relay.ShiftedCompanyTest', 'phonepc.PendingOwnTest', 'person.DirectJoinTest', 'relay.RemotePairTest', 'relay.PairLanesTest', 'relay.InviteTest', 'relay.PairCancelTest', 'relay.PairTargetTest', 'relay.PairMeantTest', 'relay.PairWayTest', 'relay.PairPaceTest', 'relay.TypedAgainTest', 'relay.LinkVectorsTest', 'relay.FrameVectorsTest', 'relay.CompanyVectorsTest', 'relay.ProofVectorsTest', 'relay.PairingVectorsTest', 'relay.FindVectorsTest', 'relay.find.FindClassesTest', 'relay.find.FindTest', 'relay.find.PairingTest', 'relay.FoundTest', 'relay.TextsTest', 'relay.PageTextsTest', 'person.PersonFoundTest', 'person.PersonVectorsTest', 'person.LoadVectorsTest', 'person.PersonLoadTest', 'person.PersonRulesTest', 'person.PersonLooksTest', 'person.PersonRecordTest', 'person.PersonSpeakerTest', 'person.PersonLineTest', 'person.PersonLinksTest', 'person.PersonAnswerTest', 'person.PersonNearTest', 'person.PersonPlacesTest', 'person.PersonKnocksTest', 'person.PersonSmallTest', 'person.PersonMeetingTest', 'person.PersonTalkTest', 'person.PersonServiceTest', 'person.LinkedTest', 'person.PersonShutTest', 'person.PersonLeftTest', 'person.PersonRunningTest', 'person.PersonBesideTest', 'person.PersonFirstUserTest', 'person.PersonPageTest', 'person.PersonRingTest', 'person.PersonScreenTest', 'person.PersonNotesTest', 'person.PersonMissedTest', 'person.PersonHealTest', 'person.PersonScanCodeTest', 'person.PersonJoinWordsTest', 'person.PersonJoinCasesTest', 'person.PersonDeskTest', 'person.PersonLetsInTest', 'person.PersonJoinTest', 'person.PersonJoinSilentTest', 'person.PersonJoinKeysTest', 'person.PersonJoinSearchTest', 'person.PersonLanesTest', 'person.PersonWayTest', 'person.PersonLocalUsersTest', 'person.PersonUsersFileTest', 'person.FriendsTest', 'person.FriendMeetTest', 'person.FriendTextsTest', 'PersonCompaniesTest', 'relay.EnrolTest', 'relay.OffersTest', 'relay.CompanyRelayTest', 'relay.DoorTest', 'relay.LeavingTest', 'relay.EndedTest', 'phoneuse.FileTransferTest', 'phoneuse.FolderFilesTest', 'phoneuse.ScreenTreeTest', 'phoneuse.DisclosureTest', 'phoneuse.UseGuideTest', 'phoneuse.ConsentVersionTest', 'phoneuse.UseLinkThreadTest', 'phoneuse.TypedTextTest', 'phoneuse.UseStateTest', 'phoneuse.UseLineTest', 'phoneuse.SayChoicesTest', 'phoneuse.TypeTargetTest', 'phoneuse.TodoTest', 'phoneuse.HoldWordsTest', 'phoneuse.BubbleTargetTest', 'phoneuse.BubbleWaitTest', 'phoneuse.BubbleCaretTest', 'phoneuse.BubbleAnswerTest', 'phoneuse.BubbleCallHeadTest', 'phoneuse.BubbleCallLanguageTest', 'phoneuse.AgainTest', 'phoneuse.AppNamesTest', 'phoneuse.ShortcutRuleTest', 'phoneuse.StepDeadlineTest', 'phoneuse.RecordRuleTest', 'phoneuse.RecordSessionTest', 'phoneuse.RecordPlaceTest', 'phoneuse.PatternDotsTest', 'phoneuse.PatternGridTest', 'phoneuse.PatternFitTest', 'phoneuse.EndSignalTest', 'phoneuse.DotDodgeTest', 'phoneuse.WakeWordTest', 'phoneuse.WakeEarTest', 'phoneuse.WakeCheckTest', 'phoneuse.WakeProofTest', 'phoneuse.NameHearerTest', 'phoneuse.AddressedTest', 'phoneuse.WakePaceTest', 'phoneuse.WakeRestTest', 'phoneuse.WakeLookTest', 'phoneuse.SoundGateTest', 'phoneuse.VoiceGateTest', 'phoneuse.LiftTest', 'phoneuse.EarPaceTest', 'phoneuse.WakeWhenTest', 'phoneuse.MicWatchTest', 'phoneuse.SpokenTurnTest', 'phoneuse.WordEarTest', 'phoneuse.VoiceEarTest', 'phoneuse.WakeSignalTest', 'phoneuse.TakeSoundTest', 'phoneuse.DotCallTest', 'phoneuse.ShotWaitTest', 'phoneuse.SentPageTest', 'phoneuse.BubbleFoldTest', 'phoneuse.ShotFailTest', 'phoneuse.FloatBubbleTest', 'phoneuse.SpokenAudioTest', 'phoneuse.PlanHearingTest', 'phoneuse.HeldAudioTest', 'phoneuse.MoonTalkTest', 'phoneuse.MoonFluxTest', 'phoneuse.LaterTakeTest', 'phoneuse.BubbleSoundTest', 'phoneuse.OutboxTest', 'phoneuse.BubbleDraftTest', 'phoneuse.BubbleNowTest', 'phoneuse.BubbleMediaTest', 'phoneuse.CameraSettingsTest', 'phoneuse.DraftHandoverTest', 'phoneuse.DraftHomeTest', 'phoneuse.PanelDragTest', 'phoneuse.LiveMicTest', 'phoneuse.PhoneMixTest', 'phoneuse.ScreenShareTest', 'phoneuse.ShareWaitTest', 'phoneuse.LogTailTest', 'phoneuse.PhoneFactsTest', 'phoneuse.NoticeBufferTest', 'PlayLinksTest', 'PlayWayOutTest', 'UpdateReleaseTest', 'UpdateFetchTest', 'UpdateIdleTest', 'PageAwakeTest', 'pair.QrDecodeTest', 'pair.PairWordsTest', 'CompaniesTest', 'CssColorTest', 'relay.ReconnectTest', 'relay.LinkDownTest', 'relay.FloorTest', 'relay.LinksTest', 'relay.OwnUiTest', 'relay.UiUpdateTest', 'relay.DirectRouteTest', 'relay.DirectAgainTest', 'relay.LanFirstTest', 'relay.AddedPcTest', 'relay.ProbeTest', 'relay.WakeTest', 'relay.SignInReturnTest', 'PhoneRoutesTest', 'CallRingPlanTest', 'IncomingCallsTest', 'CallAudioRouteRuleTest', 'ShellWiringTest', 'VolumePairTest', 'NoticeLineTest', 'FeedbackKeysTest', 'FeedbackLeftTest', 'PhoneUseAskRuleTest', 'usage.UsageCounterTest', 'feedback.FeedbackRedactTest', 'feedback.FeedbackOutboxTest', 'KeyboardContentTest', 'ClipPictureTest', 'ForgetWipeTest', 'ForgetJournalTest', 'ForgetTargetsTest', 'ForgetEndTest', 'ForgetRetryTest', 'ForgetBeginTest', 'LeaveTest', 'LeaveWishesTest', 'OfferRowsTest', 'relay.LeaveTellerTest', 'PartFilesTest', 'OldFilesTest', 'OpenTypesTest', 'relay.OnThisPhoneTest', 'PageHelloTest', 'phoneuse.NewWordsTest') {
    # autark.android: UpdateReleaseTest and UpdateFetchTest read UpdateCheck/SelfUpdate's wiring from the sources.
    & $runtime "-Dautark.android=$root" -cp $classpath "com.teydralab.autark.android.$test"
    if ($LASTEXITCODE -ne 0) { throw "Host test $test failed." }
}
# Build A1: the bubble's gear strip (R27) and the other A1 checks.
foreach ($test in 'phoneuse.BubbleLockTest', 'phoneuse.MoonWayTest', 'phoneuse.HeyHintTest', 'phoneuse.SoonMeetingsTest', 'phoneuse.RelockRuleTest', 'phoneuse.LockedTouchTest', 'phoneuse.CoverTouchTest', 'InstallHintTest', 'WebViewAgeTest', 'WaitingLinkTest', 'LateLinkTest', 'RemovedMarkTest', 'OfferAsksTest', 'HomeRuleTest', 'phonepc.NetListTest', 'phonepc.PcRunTest', 'phonepc.BackRuleTest', 'phonepc.LeftoversTest', 'phonepc.WorkFoldersTest', 'AgentsRuleTest', 'LinkRuleTest', 'CompanyLinksTest', 'phoneuse.OneScreenTest', 'shell.AdbPairingTest', 'shell.AdbWireTest', 'shell.AdbServerTest', 'shell.AgentProcessesTest', 'shell.ShellStreamTest', 'shell.ShellWhyTest', 'shell.ShellGiveBackTest', 'shell.ShellWordsTest', 'shell.ShellTwoStepsTest', 'shell.ShellPortsTest', 'shell.ShellRuleTest', 'phonepc.KeyBoxTest', 'phonepc.OwnCompanyTest', 'phonepc.OwnWordsTest', 'code.CodeRulesTest', 'code.CodeAttemptTest', 'code.CodeWordsTest', 'CallWatchRuleTest', 'phoneuse.MoonScreenTest', 'phoneuse.MoonStepTest') {
    & $runtime "-Dautark.android=$root" -cp $classpath "com.teydralab.autark.android.$test"
    if ($LASTEXITCODE -ne 0) { throw "Host test $test failed." }
}
# Keep the fixtures' Android stand-ins off the shared host classpath.
& python (Join-Path $root 'test/phoneuse/reattach/run.py') --java $runtime --javac $javac
if ($LASTEXITCODE -ne 0) { throw 'Host test ConsentReattachTest failed.' }
& python (Join-Path $root 'test/phoneuse/share/run.py') --java $runtime --javac $javac
if ($LASTEXITCODE -ne 0) { throw 'Host test ShareEndsTest failed.' }
& python (Join-Path $root 'test/code/kept/run.py') --java $runtime --javac $javac
if ($LASTEXITCODE -ne 0) { throw 'Host test CodeSwitchTest failed.' }
& python (Join-Path $root 'test/person/loaded/run.py') --java $runtime --javac $javac --libs $bc.FullName
if ($LASTEXITCODE -ne 0) { throw 'Host test LoadedCompaniesTest failed.' }

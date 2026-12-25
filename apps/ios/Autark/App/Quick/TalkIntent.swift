// Owns: the action "Talk to Autark" (iOS 18+) for Vocal Shortcuts ("Hey Autark"), Siri, the Action button and the Shortcuts app. iOS runs
// it in the app's process without opening the app, also on a locked iPhone; Apple asks an audio recording intent for a Live Activity
// while it records, and where iOS refuses one TalkCenter shows a notice. It takes nothing in and sends nothing itself: what it records goes through VoiceInbox, whose rule decides
// what a locked iPhone may send.
// Never: opens the app, or records without the consent and the microphone permission given in the app.
import AppIntents
import AutarkCore

/// Also listed on iOS 17, where it says what is missing: below iOS 17.4 Apple's list of App Shortcuts takes no entry for newer systems only.
struct TalkIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "Talk to Autark"
    static let description = IntentDescription("Records what you say next and sends it to Autark when you stop talking.")
    static let openAppWhenRun = false
    static var authenticationPolicy: IntentAuthenticationPolicy { .alwaysAllowed }

    init() {}

    func perform() async throws -> some IntentResult {
        guard #available(iOS 18.0, *) else {
            throw AutarkError(TalkWords.german ? "„Talk to Autark“ braucht iOS 18 oder neuer." : "“Talk to Autark” needs iOS 18 or later.")
        }
        try await TalkCenter.shared.talk()
        return .result()
    }
}

/// What lets iOS give the microphone to an action that runs without opening the app. The build checks that it reached the app's metadata.
@available(iOS 18.0, *)
extension TalkIntent: AudioRecordingIntent {}

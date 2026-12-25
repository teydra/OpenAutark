// Owns: the action "Talk to Autark" (iOS 18+) for Vocal Shortcuts ("Hey Autark"), Siri, the Action button and the Shortcuts app. iOS runs
// it in the app's process without opening the app, also on a locked iPhone; an audio recording intent must show a Live Activity as long
// as it records (TalkCenter). It takes nothing in and sends nothing itself: what it records goes through VoiceInbox, whose rule decides
// what a locked iPhone may send.
// Never: opens the app, or records without the consent and the microphone permission given in the app.
import AppIntents

@available(iOS 18.0, *)
struct TalkIntent: AudioRecordingIntent, LiveActivityIntent {
    static let title: LocalizedStringResource = "Talk to Autark"
    static let description = IntentDescription("Records what you say next and sends it to Autark when you stop talking.")
    static let openAppWhenRun = false
    static var authenticationPolicy: IntentAuthenticationPolicy { .alwaysAllowed }

    init() {}

    func perform() async throws -> some IntentResult {
        try await TalkCenter.shared.talk()
        return .result()
    }
}

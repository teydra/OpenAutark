// Owns: Autark's App Intents for the Shortcuts app, the Action button, Back Tap (Settings › Accessibility › Touch › Back Tap runs a
// shortcut), Spotlight and Siri – "Screenshot an Autark senden" (an image in, e.g. from "Take Screenshot"; without one the newest
// screenshot of the photo library), "Antwort an Autark senden" (text), "Diktat an Autark" (opens the dictation) and "Autark öffnen"
// (a chat or home) – each with the chat as a parameter (ChatEntity: the PC's chats.list, kept in the App Group folder; a saved
// Shortcut keeps the chat's number with its lasting reference, ChatRef.key), and the
// AppShortcutsProvider that lists them under "Autark" without any setup. The sending ones run in the app's process without opening
// it: QuickCenter starts the connection, waits for the PC and sends (QuickSend). Einfach-Runde 2 point 23: a screenshot without a
// chosen chat is a task (tasks.addLine, kept in the inbox until it went); with a chat, and a reply, it stays a chat line.
// "Talk to Autark" (TalkIntent.swift, iOS 18) is listed here too; it is the one action that also goes out from the App Store build.
// Never: sends to a chat the person did not pick or use last.
// App Store build (APP_STORE, 03.12.2026): the screenshot and reply intents only stage a draft – they open the app (openAppWhenRun),
// need the device's own unlock (requiresLocalDeviceAuthentication) and hand a validated image / text and an explicitly picked chat
// to QuickCenter.stageStoreDraft / stageStoreLatestScreenshot (local, no connection); the person taps Send in the app. A reply needs
// a chat; a screenshot without one is a visible new task. A given image that does not decode is an error, never replaced by another photo.
import AppIntents
import Foundation
import ImageIO
import UniformTypeIdentifiers
import AutarkCore

struct ChatEntity: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Chat"
    static let defaultQuery = ChatQuery()

    /// ChatRef.key.
    let id: String
    let title: String

    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(title)") }

    init(_ chat: ChatRef) { id = chat.key; title = chat.title }

    /// A saved one: it keeps the key the Shortcut has, also when the chat has another number by now.
    init(saved key: String) { id = key; title = ChatRef.of(key: key, among: QuickCenter.inbox.chats()).title }

    /// The chat as the phone has it now.
    var chat: ChatRef { ChatRef.of(key: id, among: QuickCenter.inbox.chats(), title: title) }
}

struct ChatQuery: EntityQuery {
    func entities(for identifiers: [ChatEntity.ID]) async throws -> [ChatEntity] {
        identifiers.map { ChatEntity(saved: $0) }
    }

    func suggestedEntities() async throws -> [ChatEntity] {
#if APP_STORE
        // the pick of a shortcut never starts the connection: only the chat list the app kept on the phone
        return QuickCenter.inbox.chats().map { ChatEntity($0) }
#else
        return await QuickCenter.chats().map { ChatEntity($0) }
#endif
    }
}

#if APP_STORE
/// The App Store build: a shortcut, Siri or the Action button only stages a draft. The intent opens Autark, which shows the draft
/// (QuickCenter.stageStoreDraft / stageStoreLatestScreenshot, local, no connection); the person taps Send there. Nothing leaves
/// the phone from an intent, and the system asks for the device's own unlock first (not from the lock screen alone).
enum StoreStaging {
    /// What the intent hands over, checked here: a real image (the bytes decode, the type is the bytes' own, not the file name's).
    static func image(_ file: IntentFile) throws -> OutFile {
        let data = file.data
        guard !data.isEmpty, let source = CGImageSourceCreateWithData(data as CFData, nil),
              CGImageSourceGetStatus(source) == .statusComplete, CGImageSourceGetCount(source) > 0,
              let identifier = CGImageSourceGetType(source) as String?, let type = UTType(identifier), type.conforms(to: .image),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = (properties[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue, width > 0,
              let height = (properties[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue, height > 0
        else { throw AutarkError("Das übergebene Bild konnte nicht gelesen werden. Es wurde nichts abgelegt.") }
        let ext = type.preferredFilenameExtension ?? "png"
        let given = (file.filename as NSString).deletingPathExtension
        let name = (given.isEmpty ? "screenshot" : given) + "." + ext
        return OutFile(name: name, mime: type.preferredMIMEType ?? "image/png", data: Bytes(data))
    }

    /// The chat the person picked, as it is on the phone (title from the kept list); nil for no chat.
    static func chat(_ picked: ChatEntity?) -> ChatRef? { picked?.chat }

    static let doneDialog: IntentDialog = "Entwurf in Autark abgelegt – bitte dort prüfen und auf Senden tippen."
}
#endif

struct SendScreenshotIntent: AppIntent {
#if APP_STORE
    static let title: LocalizedStringResource = "Screenshot als Entwurf in Autark ablegen"
    static let openAppWhenRun = true
    static var authenticationPolicy: IntentAuthenticationPolicy { .requiresLocalDeviceAuthentication }
#else
    static let title: LocalizedStringResource = "Screenshot an Autark senden"
    static let openAppWhenRun = false
#endif

    @Parameter(title: "Bild")
    var image: IntentFile?

    @Parameter(title: "Chat")
    var chat: ChatEntity?

    @Parameter(title: "Text")
    var text: String?

    // AppIntents metadata extraction needs a single static Summary expression per build.
#if APP_STORE
    static var parameterSummary: some ParameterSummary {
        Summary("\(\.$image) als Entwurf für \(\.$chat) ablegen") { \.$text }
    }
#else
    static var parameterSummary: some ParameterSummary {
        Summary("\(\.$image) an \(\.$chat) senden") { \.$text }
    }
#endif

    init() {}

#if APP_STORE
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let note = text ?? ""
        let target = StoreStaging.chat(chat) // no chat: the app shows a new task as the draft
        if let given = image { // a given image that is no image is an error – never swapped for another photo
            let file = try StoreStaging.image(given)
            try await QuickCenter.stageStoreDraft(chat: target, text: note, files: [file])
        } else {
            await QuickCenter.stageStoreLatestScreenshot(chat: target, text: note)
            return .result(dialog: "Autark zum Prüfen des Screenshots geöffnet.")
        }
        return .result(dialog: StoreStaging.doneDialog)
    }
#else
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let file: OutFile
        if let image = image {
            let type = image.type ?? UTType(filenameExtension: (image.filename as NSString).pathExtension) ?? .png
            let ext = type.preferredFilenameExtension ?? "png"
            file = OutFile(name: image.filename.isEmpty ? "screenshot." + ext : image.filename, mime: type.preferredMIMEType ?? "image/png", data: Bytes(image.data))
        } else {
            file = try await QuickCenter.newestScreenshot()
        }
        if let chosen = chat { // a share into a chosen chat stays a chat line
            let target = try await QuickCenter.sendTarget(chosen.id)
            try await QuickCenter.send(chat: target, text: text ?? "", files: [file])
            return .result(dialog: "Für \(target.title) auf dem Handy gespeichert. Autark kümmert sich um den Versand. Bitte nicht noch einmal senden.")
        }
        // else a task through the one task door
        if try await QuickCenter.post(text: text ?? "", files: [file]) { return .result(dialog: "Als Aufgabe an Autark gesendet.") }
        guard await MainActor.run(body: { AppModel.shared.aiConsent.agreed }) else {
            return .result(dialog: "Auf dem Handy gesichert – geht an Autark, sobald du in der App der KI-Datennutzung zustimmst.")
        }
        return .result(dialog: "Auf dem Handy gesichert – geht an Autark, sobald die App verbunden ist.")
    }
#endif
}

struct QuickReplyIntent: AppIntent {
#if APP_STORE
    static let title: LocalizedStringResource = "Antwort als Entwurf in Autark ablegen"
    static let openAppWhenRun = true
    static var authenticationPolicy: IntentAuthenticationPolicy { .requiresLocalDeviceAuthentication }
#else
    static let title: LocalizedStringResource = "Antwort an Autark senden"
    static let openAppWhenRun = false
#endif

    // The parameters stay outside #if (same shape as SendScreenshotIntent): Xcode's AppIntents
    // metadata extraction rejected the Store summary while they were declared per build.
    @Parameter(title: "Text")
    var text: String

    @Parameter(title: "Chat")
    var chat: ChatEntity?

#if APP_STORE
    static var parameterSummary: some ParameterSummary {
        Summary("\(\.$text) als Entwurf für \(\.$chat) ablegen")
    }
#else
    static var parameterSummary: some ParameterSummary {
        Summary("\(\.$text) an \(\.$chat) senden")
    }
#endif

    init() {}

#if APP_STORE
    func perform() async throws -> some IntentResult & ProvidesDialog {
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw AutarkError("Die Antwort ist leer. Es wurde nichts abgelegt.") }
        // Still required in the Store build: a reply never goes to the "last" or "first" chat by itself –
        // without a chat, Shortcuts asks the person for one and nothing is staged.
        guard let target = StoreStaging.chat(chat) else { throw $chat.needsValueError("Für welchen Chat ist die Antwort?") }
        try await QuickCenter.stageStoreDraft(chat: target, text: text, files: [])
        return .result(dialog: StoreStaging.doneDialog)
    }
#else
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let target = try await QuickCenter.sendTarget(chat?.id)
        try await QuickCenter.send(chat: target, text: text, files: [])
        return .result(dialog: "Für \(target.title) auf dem Handy gespeichert. Autark kümmert sich um den Versand. Bitte nicht noch einmal senden.")
    }
#endif
}

#if !APP_STORE
struct DictateIntent: AppIntent {
    static let title: LocalizedStringResource = "Diktat an Autark"
    static let openAppWhenRun = true

    init() {}

    func perform() async throws -> some IntentResult {
        await QuickCenter.handle(.dictate)
        return .result()
    }
}
#endif

struct OpenChatIntent: AppIntent {
    static let title: LocalizedStringResource = "Autark öffnen"
    static let openAppWhenRun = true

    @Parameter(title: "Chat")
    var chat: ChatEntity?

    init() {}

    func perform() async throws -> some IntentResult {
        await QuickCenter.handle(.open(chat: chat?.chat.id))
        return .result()
    }
}

struct AutarkShortcuts: AppShortcutsProvider {
#if APP_STORE
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: SendScreenshotIntent(), phrases: ["Screenshot in \(.applicationName) vorbereiten", "Prepare screenshot in \(.applicationName)"],
                    shortTitle: "Screenshot vorbereiten", systemImageName: "camera.viewfinder")
        AppShortcut(intent: QuickReplyIntent(), phrases: ["Antwort in \(.applicationName) vorbereiten", "Prepare reply in \(.applicationName)"],
                    shortTitle: "Antwort vorbereiten", systemImageName: "text.bubble")
        AppShortcut(intent: OpenChatIntent(), phrases: ["\(.applicationName) öffnen", "Open \(.applicationName)"],
                    shortTitle: "Autark öffnen", systemImageName: "bubble.left.and.text.bubble.right")
        AppShortcut(intent: TalkIntent(), phrases: ["Talk to \(.applicationName)", "Mit \(.applicationName) sprechen"],
                    shortTitle: "Talk to Autark", systemImageName: "mic.circle")
    }
#else
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: SendScreenshotIntent(), phrases: ["Screenshot an \(.applicationName) senden", "Send screenshot to \(.applicationName)"],
                    shortTitle: "Screenshot senden", systemImageName: "camera.viewfinder")
        AppShortcut(intent: QuickReplyIntent(), phrases: ["Antwort an \(.applicationName) senden", "Reply in \(.applicationName)"],
                    shortTitle: "Antwort senden", systemImageName: "text.bubble")
        AppShortcut(intent: DictateIntent(), phrases: ["Diktat an \(.applicationName)", "Dictate to \(.applicationName)"],
                    shortTitle: "Diktat", systemImageName: "mic.fill")
        AppShortcut(intent: OpenChatIntent(), phrases: ["\(.applicationName) öffnen", "Open \(.applicationName)"],
                    shortTitle: "Autark öffnen", systemImageName: "bubble.left.and.text.bubble.right")
        AppShortcut(intent: TalkIntent(), phrases: ["Talk to \(.applicationName)", "Mit \(.applicationName) sprechen"],
                    shortTitle: "Talk to Autark", systemImageName: "mic.circle")
    }
#endif
}

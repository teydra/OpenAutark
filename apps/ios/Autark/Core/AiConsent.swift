// Owns: the person's one answer to "may what I send here reach the AI providers connected in my Autark?" (Apple 5.1.2(i)) and which
// calls wait for it. The answer is kept once per phone, for every company; without an answer, after "Not now" and after a withdrawal
// only the calls named here leave the phone: reading, the link itself, stopping and removing. Every other call – also one a newer
// interface adds – is refused before it leaves (PageLink asks for the page's calls and the app's own alike).
// Never: shows a screen, or reads or keeps the content of a call.
import Foundation

public final class AiConsent {
    public enum Answer: String { case agreed, declined }

    /// The stored answer carries the version of the text it was given to: a text that says something new asks again.
    static let key = "ai.consent"
    /// "2": the text names the voice recordings of "Talk to Autark". "3": and the live voice of a call.
    static let version = "3"

    public static let refused = "Agree to AI data use first, in Settings › Devices on this phone"

    /// What passes without consent, checked against the desktop's contract (src/shared/api). None of these hands new content to an agent.
    static let free: Set<String> = [
        // the link, the terms of use, this phone's own row, notifications
        "rpc.methods", "session.info", "terms.state", "terms.accept", "events.subscribe", "events.unsubscribe", "feed.pull", "sync.receipts", "sync.seen", "direct.open",
        "phone.forget", "phone.leave", "phone.liveToken", "phoneUse.attach", "phoneUse.attached", "phoneUse.control",
        "pwa.state", "pwa.pushConfig", "pwa.pushSubscribe", "pwa.pushUnsubscribe",
        "devices.list", "devices.bye", "devices.rename", "devices.revoke", "devices.wake", "devices.commOnly",
        "remote.state", "remote.relay", "remote.qr", "remote.decide", "remote.cancel",
        // reading
        "accounts.list", "agents.activity", "agents.context", "agents.follow", "agents.get", "agents.instructions", "agents.list", "agents.log",
        "agents.runs", "agents.voices", "apps.list", "blocks.appHtml", "blocks.file", "blocks.sandboxDoc", "blocks.sandboxUrl",
        "blocks.state", "browser.list", "calendar.list", "calendar.sources", "calls.live", "calls.recent", "calls.state", "chats.get", "chats.list",
        "chats.members", "chats.search", "chats.thread", "chats.threadNews", "companies.list", "computer.activity", "files.get",
        "files.listPath", "files.piece", "files.piecePath", "files.read", "files.readPath", "github.status", "knowledge.list", "media.list", "media.thumb",
        "media.uses", "messages.list", "models.list", "models.runnable", "models.uses", "modes.list", "notes.get", "notes.meta",
        "pages.list", "pages.read", "people.list", "plugins.list", "plugins.open", "plugins.state", "pointers.list", "runs.items", "security.apps", "security.requests",
        "security.topics", "settings.get", "settings.securityLog", "skills.list", "spaces.list", "splits.get", "splits.list",
        "system.info", "tabs.get", "tabs.position", "tabs.positions", "tasks.get", "tasks.list", "theme.get", "todos.list", "ui.state",
        "usage.list", "work.state",
        // where Apple reaches this phone for a ring
        "phone.ringToken",
        // marks, stopping, hanging up, removing
        "chats.archive", "chats.delete", "chats.markRead", "chats.unarchive", "ui.opened", "tabs.set",
        "calls.clear", "calls.decline", "calls.end", "computer.stop", "messages.delete", "messages.stop", "runs.cancel", "splits.stop", "work.stop",
        "browser.unsubscribe", "media.delete", "tasks.delete", "todos.remove", "todos.snooze", "todos.stopRepeating",
        "accounts.logout", "accounts.remove", "privacy.purgeProviderHistory",
    ]

    /// Sends the person taps: refused, they bring the question back. Saves in the background (a draft) are refused in silence.
    static let asks: Set<String> = [
        "messages.send", "messages.edit", "messages.retry", "tasks.addLine", "tasks.create", "tasks.update", "chats.create",
        "files.upload", "files.uploadChunk", "blocks.answer", "voice.transcribe", "calls.start", "calls.realtimeOpen",
    ]

    private let store: StringStore
    private let lock = NSLock()
    private var current: Answer?

    public init(store: StringStore) {
        self.store = store
        let parts = (store.get(AiConsent.key) ?? "").split(separator: ":")
        if parts.count == 2, parts[0] == AiConsent.version { current = Answer(rawValue: String(parts[1])) }
    }

    /// nil: this phone was never asked (or only with an older text).
    public var answer: Answer? { lock.lock(); defer { lock.unlock() }; return current }

    public var agreed: Bool { answer == .agreed }

    /// Holds at once, for the next call on.
    public func set(_ next: Answer) {
        lock.lock(); defer { lock.unlock() }
        current = next
        store.put(AiConsent.key, AiConsent.version + ":" + next.rawValue)
    }

    public func allows(_ method: String) -> Bool { AiConsent.free.contains(method) || agreed }

    public static func asksAgain(_ method: String) -> Bool { asks.contains(method) }
}

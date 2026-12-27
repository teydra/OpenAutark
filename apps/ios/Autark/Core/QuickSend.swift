// Owns: what the iPhone's quick ways in (App Intents "Screenshot an Autark senden" / "Antwort an Autark senden" / "Diktat an Autark",
// the share extension, the Control Center button) send to the company, as the app's own calls on the one link (UseLink over PageLink, a RpcCaller):
// the chat list for the pick (`chats.list` → ChatRef: not archived, no threads, pinned first, then the newest), a file up (`files.upload`
// for up to 2 MiB, else `files.uploadChunk` in 2 MiB pieces of one upload id "up_…", as the web composer does), and then either a
// task or a chat line. Einfach-Runde 2 point 23 (30.11.2026): a quick way in without a chosen chat – the dictation, a screenshot –
// is a TASK through the one task door, `tasks.addLine {text, clientId, attachments}` (apps/desktop runtime/tasks/line.ts, the Tasks
// page's line and the Android bubble's door: one to-do per line, the files on the first); a dictation without words (its only file
// the 16 kHz WAV) is heard first (`voice.transcribe`) and goes as its words, heard by nobody it goes as the recording. A reply and a
// share into a chosen chat stay chat lines (`messages.send {conversationId, body, attachments, clientId}`). The client id is made
// once per post – for a dictation when it is recorded – and the PC answers a repeat with the first to-do or message, so a retry
// after a lost answer makes nothing twice. A chat's number can change when PCs are joined, so a line stays with its chat by the chat's
// lasting reference (`chatRef`, from chats.list): the chat is looked up by it first (place) and the line and its files name both. A
// chat that is not found, or one an older app kept without a reference, holds the line (HeldLine) until the person sends it himself;
// only a PC in the same pairing that knows no references takes the number alone. The same calls and limits as the phone page (apps/desktop: methods.ts chats.list /
// chats.get / files.upload / files.uploadChunk / tasks.addLine / messages.send, rpc/uploads.ts CHUNK_MAX_BYTES 4 MB). Pure Foundation (Linux tests).
// Never: sends a chat line without a chat or into one that is not surely its own, or puts the person's text anywhere but tasks.addLine's text or messages.send's body.
import Foundation

/// A chat the person can send to.
public struct ChatRef: Codable, Hashable, Identifiable, Sendable {
    public let id: String
    public let title: String
    public let pinned: Bool
    /// Milliseconds since 1970 of its last message (0: none).
    public let lastAt: Int64
    /// What stays the same when the chat gets another number (`id`); nil: the PC gave none, or an older app kept this chat.
    public let chatRef: String?
    /// The local pairing this pick came from. Missing on old posts and Shortcuts.
    public let company: String?

    public init(id: String, title: String, pinned: Bool = false, lastAt: Int64 = 0, chatRef: String? = nil, company: String? = nil) {
        self.company = company
        self.id = id; self.title = title; self.pinned = pinned; self.lastAt = lastAt; self.chatRef = chatRef
    }

    /// A Shortcut keeps the pairing tag with the number and (when available) the lasting reference.
    public var key: String { (company.map { $0 + ":" } ?? "") + id + (chatRef.map { "#" + $0 } ?? "") }

    /// A saved number must not borrow a reference or a pairing from today's pick list.
    public static func of(key: String, among known: [ChatRef], title: String = "Chat") -> ChatRef {
        let parts = key.split(separator: "#", maxSplits: 1, omittingEmptySubsequences: false)
        let pick = parts[0].split(separator: ":", maxSplits: 1, omittingEmptySubsequences: false)
        let company = pick.count == 2 ? String(pick[0]) : nil
        let id = String(pick.last ?? "")
        if parts.count == 2 {
            let ref = String(parts[1])
            return known.first { $0.company == company && $0.chatRef == ref }
                ?? ChatRef(id: id, title: title, chatRef: ref, company: company)
        }
        return known.first { $0.company == company && $0.chatRef == nil && $0.id == id }
            ?? ChatRef(id: id, title: title, company: company)
    }
}

/// Why a line waits for the person's own tap instead of going out.
public struct HeldLine: Error, Codable, Equatable, Sendable {
    /// What it says to him.
    public let why: String
    /// The chat that has the line's number now: his Send takes it. nil: there is none to offer.
    public let offer: ChatRef?
    /// The PC refused the line itself; else only its chat was not found, and it goes by itself once the chat is there.
    public let refused: Bool
    /// It went out once and nobody knows whether the PC took it: a new line could be there twice.
    public let maybe: Bool

    public init(why: String, offer: ChatRef? = nil, refused: Bool = false, maybe: Bool = false) {
        self.why = why; self.offer = offer; self.refused = refused; self.maybe = maybe
    }

    /// Why it waits, and what to look at first when it may be there already.
    public var line: String {
        guard maybe else { return why }
        return why + (why.last.map { ".!?".contains($0) } ?? true ? " " : ". ") + "It may already be in the chat: look there before you send it again."
    }
}

/// One file to send: its bytes, name and type.
public struct OutFile: Equatable {
    public let name: String
    public let mime: String
    public let data: Bytes
    public init(name: String, mime: String, data: Bytes) { self.name = name; self.mime = mime; self.data = data }
}

public enum QuickSend {
    /// Up to this size one files.upload carries the file; above it goes in pieces of this size (the PC takes ≤ 4 MB each).
    public static let pieceBytes = 2 * 1024 * 1024
    /// The most chats the pick shows.
    public static let chatsMax = 60
    public static let callMs = 30_000

    /// The chats of chats.list's result for the pick: not archived, no threads (settings.anchorId), pinned first, then the newest.
    public static func chats(_ result: Any?, company: String? = nil) -> [ChatRef] {
        guard let rows = result as? [Any] else { return [] }
        var out = [ChatRef]()
        for case let row as JSONObject in rows {
            guard let chat = chat(row, company: company) else { continue }
            if row["archivedAt"] is Double || row["archivedAt"] is Int { continue }
            if let settings = row["settings"] as? JSONObject, let anchor = Json.str(settings, "anchorId"), !anchor.isEmpty { continue }
            out.append(chat)
        }
        out.sort { a, b in a.pinned != b.pinned ? a.pinned : (a.lastAt != b.lastAt ? a.lastAt > b.lastAt : a.title < b.title) }
        return Array(out.prefix(chatsMax))
    }

    /// One row of chats.list, or chats.get's answer; nil without an id. Its name is the one the app shows (`displayTitle`: whom it is
    /// with), else its own title.
    static func chat(_ row: JSONObject, company: String? = nil) -> ChatRef? {
        guard let id = Json.str(row, "id"), !id.isEmpty else { return nil }
        let title = ["displayTitle", "title"].map { LiveState.oneLine(Json.str(row, $0) ?? "") }.first { !$0.isEmpty } ?? ""
        let last = (row["lastMessageAt"] as? Double).map { Int64($0) } ?? (row["lastMessageAt"] as? Int).map { Int64($0) } ?? 0
        let lasting = Json.str(row, "chatRef") ?? ""
        return ChatRef(id: id, title: title.isEmpty ? "Chat" : title, pinned: row["pinned"] as? Bool ?? false, lastAt: last, chatRef: lasting.isEmpty ? nil : lasting, company: company)
    }

    /// files.upload's params.
    public static func upload(_ file: OutFile) -> JSONObject {
        ["name": file.name, "mime": file.mime, "dataBase64": Crypto.b64Std(file.data)]
    }

    /// The files.uploadChunk params of `file` into `chat`: pieces of pieceBytes, in order, the last with final: true.
    public static func pieces(_ file: OutFile, uploadId: String, chat: ChatRef?) -> [JSONObject] {
        var out = [JSONObject]()
        var start = 0
        var index = 0
        repeat {
            let end = min(file.data.count, start + pieceBytes)
            var piece: JSONObject = ["uploadId": uploadId, "index": index, "dataBase64": Crypto.b64Std(Array(file.data[start..<end])), "name": file.name, "mime": file.mime]
            if end >= file.data.count { piece["final"] = true }
            if let chat = chat { piece["conversationId"] = chat.id }
            if let lasting = chat?.chatRef { piece["chatRef"] = lasting }
            out.append(piece)
            start = end
            index += 1
        } while start < file.data.count
        return out
    }

    /// A new upload id the PC accepts (`up_` and 24 lowercase letters/digits).
    public static func uploadId() -> String {
        let alphabet = Array("0123456789abcdefghijklmnopqrstuvwxyz")
        return "up_" + String(Crypto.random(24).map { alphabet[Int($0) % alphabet.count] })
    }

    /// The attachment for messages.send from a stored file (FileRef {id, name, mime, size, width?, height?, durationMs?}); nil without id.
    public static func attachment(_ fileRef: Any?) -> JSONObject? {
        guard let ref = fileRef as? JSONObject, let id = Json.str(ref, "id") ?? Json.str(ref, "fileId"), !id.isEmpty else { return nil }
        var out: JSONObject = ["fileId": id, "name": Json.str(ref, "name") ?? "file", "mime": Json.str(ref, "mime") ?? "application/octet-stream",
                               "size": Json.num(ref, "size", 0)]
        for key in ["width", "height", "durationMs"] where Json.num(ref, key, -1) >= 0 { out[key] = Json.num(ref, key, 0) }
        return out
    }

    /// messages.send's params.
    public static func message(chat: ChatRef, text: String, attachments: [JSONObject], clientId: String) -> JSONObject {
        var out: JSONObject = ["conversationId": chat.id, "body": text, "clientId": clientId]
        if let lasting = chat.chatRef { out["chatRef"] = lasting }
        if !attachments.isEmpty { out["attachments"] = attachments as [Any] }
        return out
    }

    /// tasks.addLine's params (the keys its handler takes: text, clientId, attachments).
    public static func line(text: String, attachments: [JSONObject], clientId: String) -> JSONObject {
        var out: JSONObject = ["text": text, "clientId": clientId]
        if !attachments.isEmpty { out["attachments"] = attachments as [Any] }
        return out
    }

    /// The dictation's name for the agent (as the Android bubble's BubbleChat.dictationName): "Dictation, 42 s.wav".
    public static func dictationName(seconds: Int) -> String {
        let s = max(1, seconds)
        let length = s < 60 ? "\(s) s" : s % 60 == 0 ? "\(s / 60) min" : "\(s / 60) min \(s % 60) s"
        return "Dictation, \(length).wav"
    }

    /// A client id for one post (made once, the same on every retry of it). A chat line's is its message's id on the PC ("msg_…"), so a
    /// repeat is the same line under any number of the chat.
    public static func clientId(chat: Bool = false) -> String {
        chat ? "msg_" + Crypto.random(16).map { String(format: "%02x", $0) }.joined() : "ios-" + Crypto.b64url(Crypto.random(12))
    }

    /// The chats for the pick, from the PC.
    public static func fetchChats(_ caller: RpcCaller) throws -> [ChatRef] {
        chats(try caller.request("chats.list", [:], timeoutMs: callMs), company: caller.chatCompany)
    }

    /// `chat` as the PC has it now, found by its reference. One without a reference goes by its number only to a PC that knows no
    /// references: on any other the number may be another chat's by now. Throws HeldLine when the person has to say where the line goes.
    static func place(_ caller: RpcCaller, _ chat: ChatRef) throws -> ChatRef {
        if let company = chat.company, company.isEmpty || company != caller.chatCompany {
            throw HeldLine(why: "This chat belongs to another company. Switch back to send it.")
        }
        guard let lasting = chat.chatRef else {
            guard let info = try caller.request("session.info", [:], timeoutMs: callMs) as? JSONObject else { throw AutarkError("The PC did not answer.") }
            if info["chatRefs"] == nil {
                guard let kind = Json.str(info, "kind"), ["device", "owner", "person"].contains(kind)
                else { throw HeldLine(why: "Could not check the chat.") }
                // An older app saved a number but not whose it was. Only a fresh pick or a reviewed offer can bind it.
                if chat.company == nil {
                    let held = try unsure(caller, chat, legacy: true)
                    throw held
                }
                return chat
            }
            let held = try unsure(caller, chat)
            throw held
        }
        guard !lasting.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw HeldLine(why: "Could not check the chat.") }
        do {
            // The same lookup as the Android outbox. Do not apply the picker's sidebar or size limits here.
            guard let rows = try caller.request("chats.list", ["chatRef": lasting], timeoutMs: callMs) as? [JSONObject]
            else { throw AutarkError("The PC did not answer.") }
            let matches = rows.filter { Json.str($0, "chatRef") == lasting }
            if matches.isEmpty { throw AutarkError("Chat not found.", code: "not_found") }
            guard matches.count == 1, let now = self.chat(matches[0], company: caller.chatCompany), now.chatRef == lasting
            else { throw HeldLine(why: "Could not check the chat.") }
            return now
        } catch let gone as AutarkError where gone.code == "not_found" || gone.code == "bad_request" { // bad_request: a PC from before the reference
            let held = try unsure(caller, chat)
            throw held
        }
    }

    /// What a line whose chat cannot be told for sure is held with: what to ask the person, and the chat that has its number now.
    private static func unsure(_ caller: RpcCaller, _ chat: ChatRef, legacy: Bool = false) throws -> HeldLine {
        let named = chat.title != "Chat" // a Shortcut from before kept no name
        let was = named ? "“" + chat.title + "”" : "The chat"
        var found: ChatRef?
        do {
            let row = try caller.request("chats.get", ["id": chat.id], timeoutMs: callMs) as? JSONObject
            found = row.flatMap { self.chat($0, company: caller.chatCompany) }
        } catch let gone as AutarkError where gone.code == "not_found" || gone.code == "forbidden" || gone.code == "bad_request" { found = nil }
        guard let offer = found, offer.id == chat.id,
              offer.chatRef != nil || (legacy && offer.company?.isEmpty == false)
        else { return HeldLine(why: was + " was not found." + (legacy ? " Please pick the chat again." : "")) }
        let there = "“" + offer.title + "” (" + offer.id + ")"
        return HeldLine(why: named && offer.title != chat.title ? "Written for " + was + ". Send would go to " + there + "."
                            : "Is " + there + " the right chat? Then tap Send.", offer: offer)
    }

    /// What a line (`chat`), or a task, that failed with `error` waits for the person with; nil: it is worth another try as it is. The PC
    /// refuses a bad_request, a forbidden and a missing or archived chat every time.
    public static func held(_ error: Error, chat: Bool) -> HeldLine? {
        if let line = error as? HeldLine { return line }
        guard let refusal = error as? AutarkError, refusal.code == "bad_request" || refusal.code == "forbidden" || (chat && (refusal.code == "not_found" || refusal.code == "conflict"))
        else { return nil }
        return HeldLine(why: refusal.message, refused: true)
    }

    /// Reject before ANY file is uploaded or queued (including legacy dictation WAVs).
    fileprivate static func validateFiles(_ files: [OutFile]) throws {
        #if APP_STORE
        if files.contains(where: { StoreVoicePolicy.isAudio(name: $0.name, mime: $0.mime) }) {
            throw AutarkError(StoreVoicePolicy.unavailable)
        }
        #endif
    }

    /// Stores `file` on the PC (one call or pieces; `chat`: the chat it is for, nil for a task) and returns its attachment.
    public static func store(_ caller: RpcCaller, _ file: OutFile, chat: ChatRef?) throws -> JSONObject {
        try validateFiles([file])
        return try keep(caller, file, chat: chat)
    }

    private static func keep(_ caller: RpcCaller, _ file: OutFile, chat: ChatRef?) throws -> JSONObject {
        var ref: Any?
        // Even a single piece must name the chat: a member can attach a file uploaded for that chat.
        if file.data.count <= pieceBytes && chat?.chatRef == nil {
            ref = try caller.request("files.upload", upload(file), timeoutMs: callMs * 2)
        } else {
            for piece in pieces(file, uploadId: uploadId(), chat: chat) {
                let answer = try caller.request("files.uploadChunk", piece, timeoutMs: callMs * 2)
                if piece["final"] as? Bool == true { ref = (answer as? JSONObject)?["file"] }
            }
        }
        guard let attachment = attachment(ref) else { throw AutarkError("The PC did not keep the file.") }
        return attachment
    }

    /// Sends `text` with `files` into `chat` wherever it is now (place): every file up, then one message; returns the message id ("" when
    /// the PC named none). Throws HeldLine, with nothing sent, when only the person can say which chat it is. All of it goes to one
    /// device (pinned). `asking` runs right before the message itself goes out; when it throws, the message does not.
    @discardableResult
    public static func send(_ caller: RpcCaller, chat: ChatRef, text: String, files: [OutFile], clientId: String, asking: () throws -> Void = {}) throws -> String {
        let body = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if body.isEmpty && files.isEmpty { throw AutarkError("Nothing to send.", code: "bad_request") }
        try validateFiles(files)
        let caller = caller.pinned()
        let now = try place(caller, chat)
        var attachments = [JSONObject]()
        for file in files { attachments.append(try store(caller, file, chat: now)) }
        try asking()
        let sent = try caller.request("messages.send", message(chat: now, text: body, attachments: attachments, clientId: clientId), timeoutMs: callMs)
        return (sent as? JSONObject).flatMap { Json.str($0, "id") } ?? ""
    }

    /// How long the PC may take to hear a dictation (a minute of speech on a slow PC's local model).
    public static let hearMs = 120_000

    /// One task through the one task door: every file up, then tasks.addLine with `text` and the files; a line of only a WAV
    /// recording is heard first and goes as its words (the recording stays out), else as the recording. Returns the PC's answer.
    @discardableResult
    public static func post(_ caller: RpcCaller, text: String, files: [OutFile], clientId: String) throws -> Any? {
        let body = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if body.isEmpty && files.isEmpty { throw AutarkError("Nothing to send.", code: "bad_request") }
        try validateFiles(files)
        let caller = caller.pinned()
        var attachments = [JSONObject]()
        for file in files { attachments.append(try store(caller, file, chat: nil)) }
        #if !APP_STORE
        if body.isEmpty, files.count == 1, files[0].mime == "audio/wav", let words = heard(caller, attachments[0]) {
            return try caller.request("tasks.addLine", line(text: words, attachments: [], clientId: clientId), timeoutMs: callMs)
        }
        #endif
        return try caller.request("tasks.addLine", line(text: body, attachments: attachments, clientId: clientId), timeoutMs: callMs)
    }

    /// The words of a stored recording as the PC heard them; nil when it heard none.
    private static func heard(_ caller: RpcCaller, _ stored: JSONObject) -> String? {
        guard let fileId = Json.str(stored, "fileId"),
              let answer = (try? caller.request("voice.transcribe", ["fileId": fileId], timeoutMs: hearMs)) as? JSONObject,
              let words = Json.str(answer, "text")?.trimmingCharacters(in: .whitespacesAndNewlines), !words.isEmpty else { return nil }
        return words
    }

    /// A request spoken to "Talk to Autark" as one task: its words, or the recording when nobody could hear them. The one way a
    /// recording leaves the App Store build; only VoiceInbox can make a `Recording`, so no other draft gets here.
    @discardableResult
    static func postSpoken(_ caller: RpcCaller, _ spoken: VoiceInbox.Recording) throws -> Any? {
        let caller = caller.pinned()
        let stored = try keep(caller, spoken.file, chat: nil)
        let words = heard(caller, stored)
        var params = line(text: words ?? "", attachments: words == nil ? [stored] : [], clientId: spoken.clientId)
        params["from"] = "phone"
        return try caller.request("tasks.addLine", params, timeoutMs: callMs)
    }

    /// The same request when Siri asked for it instead of a recording: only its words go, no file. Only VoiceInbox can make `Words`.
    @discardableResult
    static func postWords(_ caller: RpcCaller, _ said: VoiceInbox.Words) throws -> Any? {
        var params = line(text: said.text, attachments: [], clientId: said.clientId)
        params["from"] = "phone"
        return try caller.request("tasks.addLine", params, timeoutMs: callMs)
    }
}

/// One post kept in the App Group folder until the PC took it: what the share extension leaves (the chat picked, the text, the files)
/// and what the app's quick ways in made (the dictation's WAV, a screenshot – a task, `chat` nil), sent by the app over its own
/// connection as soon as it is up (the extension has no channel to the PC of its own).
public struct SharedPost: Codable, Equatable, Identifiable {
    public struct File: Codable, Equatable {
        public let name: String
        public let mime: String
        /// The file's name in the inbox folder.
        public let stored: String
        public init(name: String, mime: String, stored: String) { self.name = name; self.mime = mime; self.stored = stored }
    }

    public let id: String
    /// The chat it goes into (a share into a chosen chat: messages.send); nil: a task (tasks.addLine).
    public let chat: ChatRef?
    public let text: String
    public let files: [File]
    public let at: Int64
    public let clientId: String
    /// It waits for the person's own tap, and why; nil: it goes as soon as it can.
    public let hold: HeldLine?

    public init(id: String, chat: ChatRef?, text: String, files: [File], at: Int64, clientId: String, hold: HeldLine? = nil) {
        self.id = id; self.chat = chat; self.text = text; self.files = files; self.at = at; self.clientId = clientId; self.hold = hold
    }

    fileprivate func waiting(_ line: HeldLine) -> SharedPost {
        SharedPost(id: id, chat: chat, text: text, files: files, at: at, clientId: clientId, hold: line)
    }

    /// The line above a held post: whom it is for (with "?" when his Send would take the offered chat), and how much goes along.
    public var title: String {
        let to = hold?.offer.map { " · to " + $0.title + "?" } ?? chat.map { " · to " + $0.title } ?? ""
        return (hold?.maybe == true ? "Maybe not sent" : "Not sent") + to + (files.isEmpty ? "" : files.count == 1 ? " · 1 file" : " · \(files.count) files")
    }
}

/// The App Group folder the app and its extensions share: the chat list for the pick (chats.json) and the shared posts (inbox/).
public final class ShareInbox {
    public let folder: URL
    private let fm = FileManager.default
    /// One sendAll at a time (the link coming up and a quick way in may both start one).
    private static let sending = NSLock()

    public init(folder: URL) { self.folder = folder }

    private var inbox: URL { folder.appendingPathComponent("inbox", isDirectory: true) }

    /// The chats the app last read from the PC (the extension's pick works without a connection).
    public func saveChats(_ chats: [ChatRef]) {
        try? fm.createDirectory(at: folder, withIntermediateDirectories: true)
        if let data = try? JSONEncoder().encode(chats) { try? data.write(to: folder.appendingPathComponent("chats.json"), options: .atomic) }
    }

    public func chats() -> [ChatRef] {
        guard let data = try? Data(contentsOf: folder.appendingPathComponent("chats.json")) else { return [] }
        return (try? JSONDecoder().decode([ChatRef].self, from: data)) ?? []
    }

    /// Leaves a post: its files beside it, then the post (a post never names a file that is not there yet). `chat` nil: a task;
    /// `clientId`: made once for the post (the dictation makes it when it is recorded; nil: made here); `hold`: it waits for the
    /// person's own tap from the start.
    @discardableResult
    public func put(chat: ChatRef?, text: String, files: [OutFile], now: Int64 = Clock.nowMs(), clientId: String? = nil, hold: HeldLine? = nil) throws -> SharedPost {
        if files.isEmpty && text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { throw AutarkError("Nothing to send.") }
        try QuickSend.validateFiles(files)
        let id = "s" + String(now) + "-" + Crypto.b64url(Crypto.random(6))
        let dir = inbox.appendingPathComponent(id, isDirectory: true)
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        var stored = [SharedPost.File]()
        for (index, file) in files.enumerated() {
            let name = "\(index)-" + ShareInbox.safe(file.name)
            try Data(file.data).write(to: dir.appendingPathComponent(name), options: ShareInbox.writing)
            stored.append(SharedPost.File(name: file.name, mime: file.mime, stored: name))
        }
        let post = SharedPost(id: id, chat: chat, text: text, files: stored, at: now, clientId: clientId ?? QuickSend.clientId(chat: chat != nil), hold: hold)
        try save(post)
        return post
    }

#if APP_STORE && os(iOS)
    private static let writing: Data.WritingOptions = [.atomic, .completeFileProtection]
#else
    private static let writing: Data.WritingOptions = .atomic
#endif

    /// Writes `post` into its folder (a folder that is gone stays gone: the write fails).
    private func save(_ post: SharedPost) throws {
        try JSONEncoder().encode(post).write(to: inbox.appendingPathComponent(post.id).appendingPathComponent("post.json"), options: ShareInbox.writing)
    }

    /// Whether `post` is still exactly what the inbox holds.
    private func holds(_ post: SharedPost) -> Bool { posts().first(where: { $0.id == post.id }) == post }

    /// `post` waits for the person's own tap from now on, and why. When that cannot be written it stays as it was, and the next run asks
    /// the PC again.
    public func hold(_ post: SharedPost, _ line: HeldLine) {
        guard holds(post) else { return }
        try? save(post.waiting(line))
    }

    /// The posts that wait for the person's own tap, oldest first.
    public func held() -> [SharedPost] { posts().filter { $0.hold != nil } }

    /// The person sends a held post himself, as he saw it: it goes with the next run, into the chat it was offered (title). nil when it is
    /// another one by now, or gone. A chat line the PC refused, or one for the offered chat, is a line he looked at anew: a new client id.
    /// Waits for a run under way, so not on the main thread while one may be.
    @discardableResult
    public func release(_ post: SharedPost) -> SharedPost? {
        ShareInbox.sending.lock()
        defer { ShareInbox.sending.unlock() }
        guard let hold = post.hold, holds(post) else { return nil }
        let anew = post.chat != nil && (hold.offer != nil || hold.refused)
        let next = SharedPost(id: post.id, chat: hold.offer ?? post.chat, text: post.text, files: post.files, at: post.at,
                              clientId: anew ? QuickSend.clientId(chat: true) : post.clientId)
        guard (try? save(next)) != nil else { return nil }
        if next.clientId != post.clientId { try? fm.removeItem(at: out(post)) }
        return next
    }

    /// Beside a post whose chat line went out to the PC and whose answer never came. Written before the line goes.
    private func out(_ post: SharedPost) -> URL { inbox.appendingPathComponent(post.id).appendingPathComponent("out") }

    /// Sends `post` with `files`, all it names, over `caller`. Throws HeldLine when it has to wait for the person (its chat is not sure, a
    /// file is gone, or the PC refuses it), which also says when it may be in the chat already: an earlier try of it stayed without an
    /// answer, or an older app, which kept no note of its tries, left it.
    private func deliver(_ post: SharedPost, _ files: [OutFile], _ caller: RpcCaller, dispatch: () throws -> Void = {}) throws {
        let note = out(post)
        let tried = post.chat != nil && fm.fileExists(atPath: note.path)
        do {
            guard files.count == post.files.count else { throw HeldLine(why: "A file of it can no longer be read. Please share it again.", refused: true) }
            guard let chat = post.chat else { try QuickSend.post(caller, text: post.text, files: files, clientId: post.clientId); return }
            try QuickSend.send(caller, chat: chat, text: post.text, files: files, clientId: post.clientId) {
                try dispatch()
                try Data().write(to: note, options: ShareInbox.writing)
            }
        } catch {
            // The final confirmation can end between the upload and the line. In that case the
            // confirmed caller never forwarded this request. Preserve only a previous attempt's note.
            if !tried, error as? AutarkError == ShareInbox.notConfirmed { try? fm.removeItem(at: note) }
            guard let line = QuickSend.held(error, chat: post.chat != nil) else { throw error }
            if !tried { try? fm.removeItem(at: note) } // the PC refused the only try there was
            let older = post.chat != nil && !post.clientId.hasPrefix("msg_")
            throw HeldLine(why: line.why, offer: line.offer, refused: line.refused, maybe: tried || older)
        }
    }

    /// The person deletes a held post (waits for a run under way, as release does).
    public func discard(_ post: SharedPost) {
        ShareInbox.sending.lock()
        defer { ShareInbox.sending.unlock() }
        if holds(post) { remove(post) }
    }

    private static let unconfirmed = HeldLine(why: "Waiting for confirmation from the PC.", maybe: true)

    /// The posts left, oldest first.
    public func posts() -> [SharedPost] {
        guard let names = try? fm.contentsOfDirectory(atPath: inbox.path) else { return [] }
        return names.compactMap { name -> SharedPost? in
            guard let data = try? Data(contentsOf: inbox.appendingPathComponent(name).appendingPathComponent("post.json")) else { return nil }
            guard let post = try? JSONDecoder().decode(SharedPost.self, from: data) else { return nil }
            // An earlier build may have left an old offer beside a later, unanswered attempt.
            if post.chat != nil, post.hold?.maybe == false, fm.fileExists(atPath: out(post).path) {
                return post.waiting(ShareInbox.unconfirmed)
            }
            return post
        }.sorted { $0.at < $1.at }
    }

    /// A post's files with their bytes.
    public func files(of post: SharedPost) -> [OutFile] {
        post.files.compactMap { file in data(of: file, in: post).map { OutFile(name: file.name, mime: file.mime, data: Bytes($0)) } }
    }

    /// One file of a post; nil when it cannot be read.
    public func data(of file: SharedPost.File, in post: SharedPost) -> Data? {
        try? Data(contentsOf: inbox.appendingPathComponent(post.id).appendingPathComponent(file.stored))
    }

    /// The post went through (or the person dropped it): its folder goes.
    public func remove(_ post: SharedPost) { try? fm.removeItem(at: inbox.appendingPathComponent(post.id)) }

    /// Sends every post left (oldest first, also one put while it runs) over `caller` – into its chat, or as a task – with its own
    /// client id; a post that fails stays for the next time, the rest behind it. One the PC refuses for good, or whose chat is not
    /// found, is held for the person and the rest goes on; the chat of a held one is looked for again in every run. One run at a
    /// time: a second call waits for the first and sends what is left. Returns how many went.
    /// App Store build: a no-op that returns 0 and touches nothing – no call on `caller`, no file or row removed. A post left in
    /// the inbox cannot be told from an old one (an external intent, the share extension or an earlier build left it), so it
    /// goes only through `sendConfirmed`, after the person saw it and agreed.
    @discardableResult
    public func sendAll(_ caller: RpcCaller) -> Int {
        #if APP_STORE
        _ = caller
        return 0
        #else
        ShareInbox.sending.lock()
        defer { ShareInbox.sending.unlock() }
        var tried = Set<String>() // a folder that would not go is not sent twice in one run
        var went = 0
        while let post = posts().first(where: { !tried.contains($0.id) && ShareInbox.goes($0) }) {
            tried.insert(post.id)
            if let company = post.chat?.company, company != caller.chatCompany { continue }
            var current = post
            do {
                try deliver(post, files(of: post), caller) {
                    // Invalidate even a previously offered destination before the PC can take the line.
                    current = post.waiting(ShareInbox.unconfirmed)
                    try save(current)
                }
                went += 1
                remove(post)
            } catch let line as HeldLine {
                hold(current, line)
            } catch {
                break // the link is gone, or the PC cannot take it now: the rest waits too, in order
            }
        }
        return went
        #endif
    }

    /// Whether a run takes `post`: every one that is not held, and a held one whose own chat may be there again.
    private static func goes(_ post: SharedPost) -> Bool {
        guard let hold = post.hold else { return true }
        return hold == unconfirmed || (!hold.refused && post.chat?.chatRef != nil)
    }

    /// What `sendConfirmed` throws when `allowed` said no (the person cancelled, the confirmation ended, the app left the
    /// foreground …): nothing further was sent, the post stays in the inbox.
    public static let notConfirmed = AutarkError("Nicht bestätigt – es wurde nichts (mehr) gesendet.")
    /// What `sendConfirmed` throws when the saved post is no longer the one that was shown (changed, gone, a file missing).
    public static let postChanged = AutarkError("Der Beitrag hat sich geändert oder ist nicht mehr da – es wurde nichts gesendet.")

    /// Sends exactly `post` – the one the person saw and confirmed – over `caller`: into its chat, or as a task, under its own
    /// stable client id (a repeat after a lost answer makes nothing twice). Only this send touches the inbox in the App Store build.
    /// - The post must still be the same saved post (all of id, chat, text, files, time and client id equal to what is in the inbox now,
    ///   every file there and readable, no file name leaving the post's folder) and, in the App Store build, carry no audio.
    ///   Else it throws `postChanged` (or the voice policy's text) before any call.
    /// - `allowed` is asked before the first call and again before EACH RPC (every upload piece, the final line): the first `false`
    ///   throws `notConfirmed` and nothing more goes out. No retry, nothing queued: a stopped or failed send leaves the post and
    ///   its files in the inbox (files the PC already took stay there; a later confirmed send with the same client id sends it whole).
    /// - It throws HeldLine when only the person can say which chat it is now (nothing was sent), or the PC refused it for good: hold()
    ///   keeps that for him to see.
    /// - Only after the last call succeeded is this post's folder removed – never another post.
    /// Runs on the caller's (non-main) thread and blocks until it ends, as `RpcCaller.request` does; one send at a time.
    /// - `expectedFiles` (optional): the exact files (name, type, bytes, in order) the person's preview was made from; the files reloaded
    ///   from the inbox must equal them, else `postChanged` before any call. nil: only the saved post itself is compared.
    public func sendConfirmed(_ post: SharedPost, expectedFiles: [OutFile]? = nil, using caller: RpcCaller, allowed: @escaping @Sendable () -> Bool) throws {
        ShareInbox.sending.lock()
        defer { ShareInbox.sending.unlock() }
        guard allowed() else { throw ShareInbox.notConfirmed }
        let outFiles = try confirmedFiles(post)
        if let expected = expectedFiles, expected != outFiles { throw ShareInbox.postChanged }
        guard allowed() else { throw ShareInbox.notConfirmed }
        try deliver(post, outFiles, ConfirmedCaller(caller, allowed: allowed))
        remove(post)
    }

    /// The post's files, only if `post` is still exactly what the inbox holds and all of it is readable.
    private func confirmedFiles(_ post: SharedPost) throws -> [OutFile] {
        func plain(_ name: String) -> Bool { !name.isEmpty && name != "." && name != ".." && !name.contains("/") && !name.contains("\\") }
        guard plain(post.id), !post.clientId.isEmpty, post.files.allSatisfy({ plain($0.stored) }), post.chat.map({ !$0.id.isEmpty }) ?? true,
              holds(post)
        else { throw ShareInbox.postChanged }
        #if APP_STORE
        if post.files.contains(where: { StoreVoicePolicy.isAudio(name: $0.name, mime: $0.mime) }) { throw AutarkError(StoreVoicePolicy.unavailable) }
        #endif
        let loaded = files(of: post)
        guard loaded.count == post.files.count else { throw ShareInbox.postChanged }
        return loaded
    }

    /// Asks `allowed` before every request and fails (no call) the moment it says no.
    private final class ConfirmedCaller: RpcCaller {
        private let inner: RpcCaller
        var chatCompany: String? { inner.chatCompany }
        private let allowed: @Sendable () -> Bool
        init(_ inner: RpcCaller, allowed: @escaping @Sendable () -> Bool) { self.inner = inner; self.allowed = allowed }
        func request(_ method: String, _ params: JSONObject, timeoutMs: Int) throws -> Any? {
            guard allowed() else { throw ShareInbox.notConfirmed }
            return try inner.request(method, params, timeoutMs: timeoutMs)
        }
        func pinned() -> RpcCaller { ConfirmedCaller(inner.pinned(), allowed: allowed) }
    }

    static func safe(_ name: String) -> String {
        let allowed = Set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-")
        let cleaned = String(name.map { allowed.contains($0) ? $0 : "_" }.prefix(80))
        return cleaned.isEmpty ? "file" : cleaned
    }
}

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
// after a lost answer makes nothing twice. The same calls and limits as the phone page (apps/desktop: methods.ts chats.list /
// files.upload / files.uploadChunk / tasks.addLine / messages.send, rpc/uploads.ts CHUNK_MAX_BYTES 4 MB). Pure Foundation (Linux tests).
// Never: sends a chat line without a chat, or puts the person's text anywhere but tasks.addLine's text or messages.send's body.
import Foundation

/// A chat the person can send to.
public struct ChatRef: Codable, Hashable, Identifiable, Sendable {
    public let id: String
    public let title: String
    public let pinned: Bool
    /// Milliseconds since 1970 of its last message (0: none).
    public let lastAt: Int64

    public init(id: String, title: String, pinned: Bool = false, lastAt: Int64 = 0) {
        self.id = id; self.title = title; self.pinned = pinned; self.lastAt = lastAt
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
    public static func chats(_ result: Any?) -> [ChatRef] {
        guard let rows = result as? [Any] else { return [] }
        var out = [ChatRef]()
        for case let row as JSONObject in rows {
            guard let id = Json.str(row, "id"), !id.isEmpty else { continue }
            if row["archivedAt"] is Double || row["archivedAt"] is Int { continue }
            if let settings = row["settings"] as? JSONObject, let anchor = Json.str(settings, "anchorId"), !anchor.isEmpty { continue }
            let title = LiveState.oneLine(Json.str(row, "title") ?? "")
            let last = (row["lastMessageAt"] as? Double).map { Int64($0) } ?? (row["lastMessageAt"] as? Int).map { Int64($0) } ?? 0
            out.append(ChatRef(id: id, title: title.isEmpty ? "Chat" : title, pinned: row["pinned"] as? Bool ?? false, lastAt: last))
        }
        out.sort { a, b in a.pinned != b.pinned ? a.pinned : (a.lastAt != b.lastAt ? a.lastAt > b.lastAt : a.title < b.title) }
        return Array(out.prefix(chatsMax))
    }

    /// files.upload's params.
    public static func upload(_ file: OutFile) -> JSONObject {
        ["name": file.name, "mime": file.mime, "dataBase64": Crypto.b64Std(file.data)]
    }

    /// The files.uploadChunk params of `file` into `chat`: pieces of pieceBytes, in order, the last with final: true.
    public static func pieces(_ file: OutFile, uploadId: String, chat: String?) -> [JSONObject] {
        var out = [JSONObject]()
        var start = 0
        var index = 0
        repeat {
            let end = min(file.data.count, start + pieceBytes)
            var piece: JSONObject = ["uploadId": uploadId, "index": index, "dataBase64": Crypto.b64Std(Array(file.data[start..<end])), "name": file.name, "mime": file.mime]
            if end >= file.data.count { piece["final"] = true }
            if let chat = chat { piece["conversationId"] = chat }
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
    public static func message(chat: String, text: String, attachments: [JSONObject], clientId: String) -> JSONObject {
        var out: JSONObject = ["conversationId": chat, "body": text, "clientId": clientId]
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

    /// A client id for one post (made once, the same on every retry of it).
    public static func clientId() -> String { "ios-" + Crypto.b64url(Crypto.random(12)) }

    /// The chats for the pick, from the PC.
    public static func fetchChats(_ caller: RpcCaller) throws -> [ChatRef] {
        chats(try caller.request("chats.list", [:], timeoutMs: callMs))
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
    public static func store(_ caller: RpcCaller, _ file: OutFile, chat: String?) throws -> JSONObject {
        try validateFiles([file])
        return try keep(caller, file, chat: chat)
    }

    private static func keep(_ caller: RpcCaller, _ file: OutFile, chat: String?) throws -> JSONObject {
        var ref: Any?
        if file.data.count <= pieceBytes {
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

    /// Sends `text` with `files` into `chat`: every file up, then one message; returns the message id ("" when the PC named none).
    @discardableResult
    public static func send(_ caller: RpcCaller, chat: String, text: String, files: [OutFile], clientId: String) throws -> String {
        let body = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if body.isEmpty && files.isEmpty { throw AutarkError("Nothing to send.") }
        try validateFiles(files)
        var attachments = [JSONObject]()
        for file in files { attachments.append(try store(caller, file, chat: chat)) }
        let sent = try caller.request("messages.send", message(chat: chat, text: body, attachments: attachments, clientId: clientId), timeoutMs: callMs)
        return (sent as? JSONObject).flatMap { Json.str($0, "id") } ?? ""
    }

    /// How long the PC may take to hear a dictation (a minute of speech on a slow PC's local model).
    public static let hearMs = 120_000

    /// One task through the one task door: every file up, then tasks.addLine with `text` and the files; a line of only a WAV
    /// recording is heard first and goes as its words (the recording stays out), else as the recording. Returns the PC's answer.
    @discardableResult
    public static func post(_ caller: RpcCaller, text: String, files: [OutFile], clientId: String) throws -> Any? {
        let body = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if body.isEmpty && files.isEmpty { throw AutarkError("Nothing to send.") }
        try validateFiles(files)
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

    public init(id: String, chat: ChatRef?, text: String, files: [File], at: Int64, clientId: String) {
        self.id = id; self.chat = chat; self.text = text; self.files = files; self.at = at; self.clientId = clientId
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
    /// `clientId`: made once for the post (the dictation makes it when it is recorded).
    @discardableResult
    public func put(chat: ChatRef?, text: String, files: [OutFile], now: Int64 = Clock.nowMs(), clientId: String = QuickSend.clientId()) throws -> SharedPost {
        try QuickSend.validateFiles(files)
        let id = "s" + String(now) + "-" + Crypto.b64url(Crypto.random(6))
        let dir = inbox.appendingPathComponent(id, isDirectory: true)
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)
#if APP_STORE && os(iOS)
        let options: Data.WritingOptions = [.atomic, .completeFileProtection]
#else
        let options: Data.WritingOptions = .atomic
#endif
        var stored = [SharedPost.File]()
        for (index, file) in files.enumerated() {
            let name = "\(index)-" + ShareInbox.safe(file.name)
            try Data(file.data).write(to: dir.appendingPathComponent(name), options: options)
            stored.append(SharedPost.File(name: file.name, mime: file.mime, stored: name))
        }
        let post = SharedPost(id: id, chat: chat, text: text, files: stored, at: now, clientId: clientId)
        try JSONEncoder().encode(post).write(to: dir.appendingPathComponent("post.json"), options: options)
        return post
    }

    /// The posts left, oldest first.
    public func posts() -> [SharedPost] {
        guard let names = try? fm.contentsOfDirectory(atPath: inbox.path) else { return [] }
        return names.compactMap { name -> SharedPost? in
            guard let data = try? Data(contentsOf: inbox.appendingPathComponent(name).appendingPathComponent("post.json")) else { return nil }
            return try? JSONDecoder().decode(SharedPost.self, from: data)
        }.sorted { $0.at < $1.at }
    }

    /// A post's files with their bytes.
    public func files(of post: SharedPost) -> [OutFile] {
        post.files.compactMap { file in
            guard let data = try? Data(contentsOf: inbox.appendingPathComponent(post.id).appendingPathComponent(file.stored)) else { return nil }
            return OutFile(name: file.name, mime: file.mime, data: Bytes(data))
        }
    }

    /// The post went through (or the person dropped it): its folder goes.
    public func remove(_ post: SharedPost) { try? fm.removeItem(at: inbox.appendingPathComponent(post.id)) }

    /// Sends every post left (oldest first, also one put while it runs) over `caller` – into its chat, or as a task – with its own
    /// client id; a post that fails stays for the next time, the rest behind it. One run at a time: a second call waits for the
    /// first and sends what is left. Returns how many went.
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
        var went = Set<String>()
        while let post = posts().first, !went.contains(post.id) { // a folder that would not go is not sent twice in one run
            do {
                if let chat = post.chat { try QuickSend.send(caller, chat: chat.id, text: post.text, files: files(of: post), clientId: post.clientId) }
                else { try QuickSend.post(caller, text: post.text, files: files(of: post), clientId: post.clientId) }
                went.insert(post.id)
                remove(post)
            } catch {
                break // the link is gone or the PC refused: the rest waits too, in order
            }
        }
        return went.count
        #endif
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
        let guarded = ConfirmedCaller(caller, allowed: allowed)
        if let chat = post.chat { try QuickSend.send(guarded, chat: chat.id, text: post.text, files: outFiles, clientId: post.clientId) }
        else { try QuickSend.post(guarded, text: post.text, files: outFiles, clientId: post.clientId) }
        remove(post)
    }

    /// The post's files, only if `post` is still exactly what the inbox holds and all of it is readable.
    private func confirmedFiles(_ post: SharedPost) throws -> [OutFile] {
        func plain(_ name: String) -> Bool { !name.isEmpty && name != "." && name != ".." && !name.contains("/") && !name.contains("\\") }
        guard plain(post.id), !post.clientId.isEmpty, post.files.allSatisfy({ plain($0.stored) }), post.chat.map({ !$0.id.isEmpty }) ?? true,
              posts().first(where: { $0.id == post.id }) == post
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
        private let allowed: @Sendable () -> Bool
        init(_ inner: RpcCaller, allowed: @escaping @Sendable () -> Bool) { self.inner = inner; self.allowed = allowed }
        func request(_ method: String, _ params: JSONObject, timeoutMs: Int) throws -> Any? {
            guard allowed() else { throw ShareInbox.notConfirmed }
            return try inner.request(method, params, timeoutMs: timeoutMs)
        }
    }

    static func safe(_ name: String) -> String {
        let allowed = Set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-")
        let cleaned = String(name.map { allowed.contains($0) ? $0 : "_" }.prefix(80))
        return cleaned.isEmpty ? "file" : cleaned
    }
}

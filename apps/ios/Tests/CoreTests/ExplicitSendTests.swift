// The explicit, confirmed send of one saved post (ShareInbox.sendConfirmed) and, in the App Store build, the no-op sendAll.
// Invented contents only; everything runs on Linux too.
import XCTest
@testable import AutarkCore

/// The answer of a confirmation the test turns off by hand or after a number of questions.
final class Gate: @unchecked Sendable {
    private let lock = NSLock()
    private var open: Bool
    private var left: Int?
    private(set) var asked = 0

    init(open: Bool = true, allowing: Int? = nil) { self.open = open; self.left = allowing }

    func close() { lock.lock(); open = false; lock.unlock() }

    /// True for the first `allowing` questions (all of them without a number) while it is open.
    func ask() -> Bool {
        lock.lock(); defer { lock.unlock() }
        asked += 1
        guard open else { return false }
        if let left = left {
            if left <= 0 { return false }
            self.left = left - 1
        }
        return true
    }
}

/// Records the calls; `failOn` refuses one method; `during` runs inside a call (to change things while a send runs).
final class RecordingCaller: RpcCaller {
    let chatCompany: String? = "demo"
    var calls = [(String, JSONObject)]()
    var failOn: String?
    var during: ((String) -> Void)?

    func request(_ method: String, _ params: JSONObject, timeoutMs: Int) throws -> Any? {
        calls.append((method, params))
        during?(method)
        if method == failOn { throw AutarkError("refused") }
        if method == "session.info" { return ["kind": "device"] as JSONObject }
        if method == "files.upload" { return ["id": "f\(calls.count)", "name": Json.str(params, "name") ?? "", "mime": Json.str(params, "mime") ?? "", "size": 3] as JSONObject }
        if method == "files.uploadChunk" {
            return params["final"] as? Bool == true ? ["received": 1, "file": ["id": "big", "name": "big.png", "mime": "image/png", "size": 5_000_000] as JSONObject] as JSONObject : ["received": 1] as JSONObject
        }
        return ["id": "m1"] as JSONObject
    }
    var methods: [String] { calls.map { $0.0 } }
}

final class ExplicitSendTests: XCTestCase {
    private var folders = [URL]()

    override func tearDown() {
        for folder in folders { try? FileManager.default.removeItem(at: folder) }
        folders = []
        super.tearDown()
    }

    private func inbox() -> ShareInbox {
        let folder = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("autark-explicit-\(UUID().uuidString)")
        folders.append(folder)
        return ShareInbox(folder: folder)
    }

    private let image = OutFile(name: "shot.png", mime: "image/png", data: [1, 2, 3])
    private let chat = ChatRef(id: "c_1", title: "Test chat", company: "demo")

    private func postDir(_ box: ShareInbox, _ post: SharedPost) -> URL { box.folder.appendingPathComponent("inbox").appendingPathComponent(post.id) }

    private func storedBytes(_ box: ShareInbox, _ post: SharedPost) -> [String: Data] {
        var out = [String: Data]()
        let dir = postDir(box, post)
        for name in (try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? [] { out[name] = try? Data(contentsOf: dir.appendingPathComponent(name)) }
        return out
    }

    // MARK: a confirmed send

    func testConfirmedSendGoesIntoItsChatWithItsOwnClientIdAndRemovesOnlyThatPost() throws {
        let box = inbox()
        let other = try box.put(chat: nil, text: "Other task", files: [], now: 1, clientId: "ios-other")
        let post = try box.put(chat: chat, text: "  Hello  ", files: [image], now: 2, clientId: "ios-chat-1")
        let caller = RecordingCaller()
        let gate = Gate()
        try box.sendConfirmed(post, using: caller, allowed: { gate.ask() })
        XCTAssertEqual(caller.methods, ["session.info", "files.upload", "messages.send"])
        XCTAssertEqual(Json.str(caller.calls[2].1, "clientId"), "ios-chat-1")
        XCTAssertEqual(Json.str(caller.calls[2].1, "conversationId"), "c_1")
        XCTAssertEqual(Json.str(caller.calls[2].1, "body"), "Hello")
        XCTAssertGreaterThanOrEqual(gate.asked, caller.calls.count, "asked at least before each call")
        XCTAssertEqual(box.posts(), [other], "only the selected post went")
    }

    func testConfirmedSendOfATaskUsesTheTaskDoor() throws {
        let box = inbox()
        let post = try box.put(chat: nil, text: "Do this", files: [image], now: 1, clientId: "ios-task-1")
        let caller = RecordingCaller()
        try box.sendConfirmed(post, using: caller, allowed: { true })
        XCTAssertEqual(caller.methods, ["files.upload", "tasks.addLine"])
        XCTAssertEqual(Json.str(caller.calls[1].1, "clientId"), "ios-task-1")
        XCTAssertEqual(box.posts(), [])
    }

    // MARK: cancel, no auto send

    func testCancelBeforeStartCallsNothingAndKeepsEverything() throws {
        let box = inbox()
        let post = try box.put(chat: chat, text: "Keep me", files: [image], now: 1, clientId: "ios-keep")
        let before = storedBytes(box, post)
        let caller = RecordingCaller()
        XCTAssertThrowsError(try box.sendConfirmed(post, using: caller, allowed: { false })) { XCTAssertEqual($0 as? AutarkError, ShareInbox.notConfirmed) }
        XCTAssertTrue(caller.calls.isEmpty)
        XCTAssertEqual(box.posts(), [post])
        XCTAssertEqual(storedBytes(box, post), before)
    }

    #if APP_STORE
    func testStoreSendAllIsANoOpThatKeepsEveryFileAndRow() throws {
        let box = inbox()
        let first = try box.put(chat: chat, text: "One", files: [image], now: 1)
        let second = try box.put(chat: nil, text: "Two", files: [], now: 2)
        let before = [first, second].map { storedBytes(box, $0) }
        let caller = RecordingCaller()
        XCTAssertEqual(box.sendAll(caller), 0)
        XCTAssertEqual(box.sendAll(caller), 0)
        XCTAssertTrue(caller.calls.isEmpty, "no RPC without a confirmation")
        XCTAssertEqual(box.posts(), [first, second])
        XCTAssertEqual([first, second].map { storedBytes(box, $0) }, before)
    }

    func testStoreConfirmedSendRefusesAnOldRecordingBeforeAnyCall() throws {
        let box = inbox()
        let wav = OutFile(name: "Dictation, 3 s.wav", mime: "audio/wav", data: [0, 0, 0])
        let legacy = SharedPost(id: "old", chat: nil, text: "", files: [.init(name: wav.name, mime: wav.mime, stored: "0.wav")], at: 1, clientId: "ios-old")
        let dir = box.folder.appendingPathComponent("inbox/old")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try JSONEncoder().encode(legacy).write(to: dir.appendingPathComponent("post.json"))
        try Data(wav.data).write(to: dir.appendingPathComponent("0.wav"))
        let caller = RecordingCaller()
        XCTAssertThrowsError(try box.sendConfirmed(legacy, using: caller, allowed: { true }))
        XCTAssertTrue(caller.calls.isEmpty)
        XCTAssertEqual(box.posts(), [legacy])
        XCTAssertEqual(try Data(contentsOf: dir.appendingPathComponent("0.wav")), Data(wav.data))
    }
    #endif

    // MARK: a blocked RPC, a partial stop

    func testAConfirmationThatEndsBetweenUploadAndLineStopsBeforeTheLine() throws {
        let box = inbox()
        let post = try box.put(chat: chat, text: "Hello", files: [image], now: 1, clientId: "ios-stop")
        let before = storedBytes(box, post)
        let caller = RecordingCaller()
        let gate = Gate()
        caller.during = { method in if method == "files.upload" { gate.close() } }
        XCTAssertThrowsError(try box.sendConfirmed(post, using: caller, allowed: { gate.ask() })) { XCTAssertEqual($0 as? AutarkError, ShareInbox.notConfirmed) }
        XCTAssertEqual(caller.methods, ["session.info", "files.upload"], "the line never went")
        XCTAssertEqual(box.posts(), [post], "the post stays")
        XCTAssertEqual(storedBytes(box, post), before)
        // no queued retry: nothing runs by itself, and a later confirmed send starts again with the same client id
        XCTAssertEqual(caller.calls.count, 2)
        let again = RecordingCaller()
        try box.sendConfirmed(post, using: again, allowed: { true })
        XCTAssertEqual(again.methods, ["session.info", "files.upload", "messages.send"])
        XCTAssertEqual(Json.str(again.calls[2].1, "clientId"), "ios-stop")
        XCTAssertEqual(box.posts(), [])
    }

    func testAConfirmationIsAskedBeforeEveryUploadPiece() throws {
        let box = inbox()
        let big = OutFile(name: "big.png", mime: "image/png", data: Bytes(repeating: 7, count: QuickSend.pieceBytes * 2 + 5))
        let post = try box.put(chat: nil, text: "", files: [big], now: 1, clientId: "ios-big")
        let caller = RecordingCaller()
        let gate = Gate(allowing: 4) // the two checks before the send, then pieces 1 and 2 only
        XCTAssertThrowsError(try box.sendConfirmed(post, using: caller, allowed: { gate.ask() })) { XCTAssertEqual($0 as? AutarkError, ShareInbox.notConfirmed) }
        XCTAssertEqual(caller.methods, ["files.uploadChunk", "files.uploadChunk"], "stopped before the third piece, no line")
        XCTAssertEqual(box.posts(), [post])
        XCTAssertEqual(box.files(of: post), [big])
    }

    func testARefusedLineIsNotRetriedAndKeepsThePost() throws {
        let box = inbox()
        let post = try box.put(chat: chat, text: "Hello", files: [], now: 1, clientId: "ios-refused")
        let caller = RecordingCaller()
        caller.failOn = "messages.send"
        XCTAssertThrowsError(try box.sendConfirmed(post, using: caller, allowed: { true }))
        XCTAssertEqual(caller.methods, ["session.info", "messages.send"], "one attempt, no queued retry")
        XCTAssertEqual(box.posts(), [post])
    }

    // MARK: the post is what was shown

    func testAPostThatChangedAfterThePreviewIsNotSent() throws {
        let box = inbox()
        let post = try box.put(chat: chat, text: "Shown text", files: [image], now: 1, clientId: "ios-shown")
        let other = try box.put(chat: nil, text: "Untouched", files: [], now: 2, clientId: "ios-untouched")
        let caller = RecordingCaller()
        // the preview shows another text than the saved post
        let stalePreview = SharedPost(id: post.id, chat: post.chat, text: "Other text", files: post.files, at: post.at, clientId: post.clientId)
        XCTAssertThrowsError(try box.sendConfirmed(stalePreview, using: caller, allowed: { true })) { XCTAssertEqual($0 as? AutarkError, ShareInbox.postChanged) }
        // the saved post was rewritten after the preview
        let rewritten = SharedPost(id: post.id, chat: ChatRef(id: "c_other", title: "Elsewhere"), text: post.text, files: post.files, at: post.at, clientId: post.clientId)
        try JSONEncoder().encode(rewritten).write(to: postDir(box, post).appendingPathComponent("post.json"), options: .atomic)
        XCTAssertThrowsError(try box.sendConfirmed(post, using: caller, allowed: { true })) { XCTAssertEqual($0 as? AutarkError, ShareInbox.postChanged) }
        XCTAssertTrue(caller.calls.isEmpty)
        XCTAssertEqual(box.posts(), [rewritten, other])
    }

    func testAMissingFileOrAGonePostSendsNothing() throws {
        let box = inbox()
        let post = try box.put(chat: chat, text: "Hello", files: [image], now: 1, clientId: "ios-missing")
        let caller = RecordingCaller()
        try FileManager.default.removeItem(at: postDir(box, post).appendingPathComponent(try XCTUnwrap(post.files.first?.stored)))
        XCTAssertThrowsError(try box.sendConfirmed(post, using: caller, allowed: { true })) { XCTAssertEqual($0 as? AutarkError, ShareInbox.postChanged) }
        XCTAssertTrue(caller.calls.isEmpty)
        XCTAssertEqual(box.posts(), [post], "the row stays")
        box.remove(post)
        XCTAssertThrowsError(try box.sendConfirmed(post, using: caller, allowed: { true })) { XCTAssertEqual($0 as? AutarkError, ShareInbox.postChanged) }
        XCTAssertTrue(caller.calls.isEmpty)
    }

    func testExpectedFilesMustEqualTheReloadedBytesBeforeAnyCall() throws {
        let box = inbox()
        let post = try box.put(chat: chat, text: "Hello", files: [image], now: 1, clientId: "ios-expected")
        let caller = RecordingCaller()
        let changed = OutFile(name: image.name, mime: image.mime, data: [1, 2, 4])
        XCTAssertThrowsError(try box.sendConfirmed(post, expectedFiles: [changed], using: caller, allowed: { true })) { XCTAssertEqual($0 as? AutarkError, ShareInbox.postChanged) }
        XCTAssertThrowsError(try box.sendConfirmed(post, expectedFiles: [], using: caller, allowed: { true })) { XCTAssertEqual($0 as? AutarkError, ShareInbox.postChanged) }
        XCTAssertTrue(caller.calls.isEmpty)
        XCTAssertEqual(box.posts(), [post])
        try box.sendConfirmed(post, expectedFiles: [image], using: caller, allowed: { true })
        XCTAssertEqual(caller.methods, ["session.info", "files.upload", "messages.send"])
        XCTAssertEqual(box.posts(), [])
    }

    func testAFileNameLeavingThePostFolderIsRefused() throws {
        let box = inbox()
        let secret = box.folder.appendingPathComponent("outside.txt")
        try FileManager.default.createDirectory(at: box.folder, withIntermediateDirectories: true)
        try Data("invented".utf8).write(to: secret)
        let post = try box.put(chat: nil, text: "Hello", files: [], now: 1, clientId: "ios-escape")
        let escaping = SharedPost(id: post.id, chat: nil, text: "Hello", files: [.init(name: "x.txt", mime: "text/plain", stored: "../../outside.txt")], at: 1, clientId: "ios-escape")
        try JSONEncoder().encode(escaping).write(to: postDir(box, post).appendingPathComponent("post.json"), options: .atomic)
        let caller = RecordingCaller()
        XCTAssertThrowsError(try box.sendConfirmed(escaping, using: caller, allowed: { true })) { XCTAssertEqual($0 as? AutarkError, ShareInbox.postChanged) }
        XCTAssertTrue(caller.calls.isEmpty)
    }

    func testTheSameClientIdOnEveryAttempt() throws {
        let box = inbox()
        let post = try box.put(chat: chat, text: "Hello", files: [], now: 1, clientId: "ios-same")
        var ids = [String?]()
        for attempt in 0..<2 {
            let caller = RecordingCaller()
            caller.failOn = attempt == 0 ? "messages.send" : nil
            _ = try? box.sendConfirmed(post, using: caller, allowed: { true })
            ids.append(Json.str(caller.calls.last?.1 ?? [:], "clientId"))
        }
        XCTAssertEqual(ids, ["ios-same", "ios-same"])
        XCTAssertEqual(box.posts(), [])
    }
}

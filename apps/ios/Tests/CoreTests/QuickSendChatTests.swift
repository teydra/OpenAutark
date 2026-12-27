// A waiting chat line stays with its chat: it is looked up by its lasting reference before anything goes out (QuickSend.send), and a
// line whose chat only the person can name waits for him in the inbox (ShareInbox: hold, held, release, discard).
// Invented contents only; everything runs on Linux too.
import XCTest
@testable import AutarkCore

/// A PC with chats, each a number, a lasting reference and a name. `knows` false: a PC from before the references.
private final class ChatPc: RpcCaller {
    var chatCompany: String?
    struct Row { var id: String; var ref: String; var title: String; var shown: String? }
    var rows: [Row]
    var knows = true
    var refuse = [String: AutarkError]()
    /// The device a whole line goes to; nil: this one.
    var one: ChatPc?
    private(set) var calls = [(String, JSONObject)]()

    init(_ rows: [Row]) { self.rows = rows }

    func pinned() -> RpcCaller { one ?? self }

    func request(_ method: String, _ params: JSONObject, timeoutMs: Int) throws -> Any? {
        calls.append((method, params))
        if let refusal = refuse[method] { throw refusal }
        switch method {
        case "session.info":
            return (knows ? ["chatRefs": true] : ["kind": "device"]) as JSONObject
        case "chats.list":
            guard knows, let ref = Json.str(params, "chatRef") else { throw AutarkError("Bad request", code: "bad_request") }
            return rows.filter { $0.ref == ref }.map { ["id": $0.id, "title": $0.title, "chatRef": $0.ref] as JSONObject }
        case "chats.get":
            guard let row = rows.first(where: { $0.id == Json.str(params, "id") }) else { throw AutarkError("Chat not found", code: "not_found") }
            var out: JSONObject = ["id": row.id, "title": row.title]
            if knows { out["chatRef"] = row.ref }
            if let shown = row.shown { out["displayTitle"] = shown }
            return out
        case "files.upload":
            return ["id": "f1", "name": "shot.png", "mime": "image/png", "size": 3] as JSONObject
        case "files.uploadChunk":
            guard params["final"] as? Bool == true else { return ["received": 1] as JSONObject }
            return ["received": 1, "file": ["id": "big", "name": "big.png", "mime": "image/png", "size": 5] as JSONObject] as JSONObject
        default:
            return ["id": "m1"] as JSONObject
        }
    }

    var methods: [String] { calls.map { $0.0 } }
    var sent: [JSONObject] { calls.filter { $0.0 == "messages.send" }.map { $0.1 } }
}

final class QuickSendChatTests: XCTestCase {
    private var folders = [URL]()

    override func tearDown() {
        for folder in folders { try? FileManager.default.removeItem(at: folder) }
        folders = []
        super.tearDown()
    }

    private func inbox() -> ShareInbox {
        let folder = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("autark-chats-\(UUID().uuidString)")
        folders.append(folder)
        return ShareInbox(folder: folder)
    }

    private let paint = ChatRef(id: "1.1.5", title: "Paint", chatRef: "7_a")
    /// The same chat as an app from before the references kept it.
    private let oldPaint = ChatRef(id: "1.1.5", title: "Paint")
    /// "Paint" has another number now, and its old number is another chat's.
    private let moved = [ChatPc.Row(id: "1.2.5", ref: "7_a", title: "Paint"), ChatPc.Row(id: "1.1.5", ref: "9_b", title: "Money")]
    /// "Paint" is not on this PC; its old number is another chat's.
    private let gone = [ChatPc.Row(id: "1.1.5", ref: "9_b", title: "Money")]

    // MARK: its own chat

    func testALineAndItsFilesGoToTheirChatUnderItsNewNumber() throws {
        let box = inbox()
        let big = OutFile(name: "big.png", mime: "image/png", data: Bytes(repeating: 7, count: QuickSend.pieceBytes * 2 + 5))
        let post = try box.put(chat: paint, text: "Two coats", files: [big], now: 1)
        XCTAssertNotNil(post.clientId.range(of: "^msg_[0-9a-f]{32}$", options: .regularExpression), "the line's own id on the PC: the same under any number of the chat")
        let pc = ChatPc(moved)
        try box.sendConfirmed(post, using: pc, allowed: { true })
        XCTAssertEqual(pc.methods, ["chats.list", "files.uploadChunk", "files.uploadChunk", "files.uploadChunk", "messages.send"])
        XCTAssertEqual(Json.write(pc.calls[0].1), #"{"chatRef":"7_a"}"#)
        for (_, params) in pc.calls.dropFirst() {
            XCTAssertEqual(Json.str(params, "conversationId"), "1.2.5")
            XCTAssertEqual(Json.str(params, "chatRef"), "7_a")
        }
        XCTAssertEqual(Json.str(pc.sent[0], "clientId"), post.clientId)
        XCTAssertEqual(box.posts(), [])
    }

    func testAPcFromBeforeTheReferencesTakesTheNumberOnlyForALineWithoutOne() throws {
        let pc = ChatPc(gone)
        pc.knows = false
        pc.chatCompany = "demo"
        let picked = ChatRef(id: oldPaint.id, title: oldPaint.title, company: pc.chatCompany)
        try QuickSend.send(pc, chat: picked, text: "Hello", files: [], clientId: "ios-1")
        XCTAssertEqual(pc.methods, ["session.info", "messages.send"])
        XCTAssertEqual(Json.write(pc.sent[0]), #"{"body":"Hello","clientId":"ios-1","conversationId":"1.1.5"}"#, "no key it would refuse")
        XCTAssertThrowsError(try QuickSend.send(pc, chat: paint, text: "Hello", files: [], clientId: "ios-2")) {
            XCTAssertEqual($0 as? HeldLine, HeldLine(why: "“Paint” was not found."))
        }
        XCTAssertEqual(pc.sent.count, 1)
    }

    func testTwoRowsWithTheSameReferenceHoldTheLineBeforeUpload() throws {
        let pc = ChatPc(moved + [.init(id: "1.1.9", ref: "7_a", title: "Other")])
        let image = OutFile(name: "shot.png", mime: "image/png", data: [1, 2, 3])
        XCTAssertThrowsError(try QuickSend.send(pc, chat: paint, text: "Hello", files: [image], clientId: "x")) {
            XCTAssertNotNil($0 as? HeldLine)
        }
        XCTAssertEqual(pc.methods, ["chats.list"])
    }

    func testAnAnswerThatIsNotTheChatSendsNothing() {
        final class Odd: RpcCaller {
            let ref: String?
            var calls = [String]()
            init(_ ref: String?) { self.ref = ref }
            func request(_ method: String, _ params: JSONObject, timeoutMs: Int) throws -> Any? {
                calls.append(method)
                var row: JSONObject = ["id": "1.1.5", "title": "Paint"]
                if let ref = ref { row["chatRef"] = ref }
                return row
            }
        }
        for ref in [nil, "9_b"] {
            let odd = Odd(ref)
            XCTAssertThrowsError(try QuickSend.send(odd, chat: paint, text: "Hello", files: [], clientId: "x")) { XCTAssertNotNil($0 as? AutarkError) }
            XCTAssertEqual(odd.calls, ["chats.list"])
            XCTAssertThrowsError(try QuickSend.send(odd, chat: oldPaint, text: "Hello", files: [], clientId: "x")) { XCTAssertNotNil($0 as? HeldLine) }
            XCTAssertEqual(odd.calls, ["chats.list", "session.info"], "not an older PC's answer")
        }
    }

    /// The link may move to another device of the company in the middle: what one device said about the chat does not hold on the other.
    func testAWholeLineGoesToOneDevice() throws {
        let box = inbox()
        let image = OutFile(name: "shot.png", mime: "image/png", data: [1, 2, 3])
        let post = try box.put(chat: paint, text: "Two coats", files: [image], now: 1)
        let link = ChatPc(gone)
        link.one = ChatPc(moved)
        try box.sendConfirmed(post, using: link, allowed: { true })
        XCTAssertEqual(link.one?.methods, ["chats.list", "files.uploadChunk", "messages.send"])
        let piece = try XCTUnwrap(link.one?.calls.first { $0.0 == "files.uploadChunk" }?.1)
        XCTAssertEqual(Json.str(piece, "conversationId"), "1.2.5")
        XCTAssertEqual(Json.str(piece, "chatRef"), "7_a")
        XCTAssertEqual(piece["final"] as? Bool, true)
        let task = try box.put(chat: nil, text: "A task", files: [image], now: 2)
        try box.sendConfirmed(task, using: link, allowed: { true })
        XCTAssertEqual(link.one?.methods.suffix(2), ["files.upload", "tasks.addLine"])
        XCTAssertEqual(link.methods, [], "nothing on the link's next device")
        let asked = Locked(0)
        let last = try box.put(chat: paint, text: "Two coats", files: [], now: 3)
        XCTAssertThrowsError(try box.sendConfirmed(last, using: link, allowed: { asked.with { $0 += 1 }; return asked.value < 4 }))
        XCTAssertEqual(link.one?.methods.last, "chats.list")
        XCTAssertEqual(link.one?.sent.count, 1, "the person's no holds on the one device too")
    }

    func testAChatIsCalledWhatTheAppCallsIt() {
        XCTAssertEqual(QuickSend.chat(["id": "1.1.5", "title": "How do I mix this?", "displayTitle": "Paint", "chatRef": "7_a"]), paint)
        XCTAssertEqual(QuickSend.chat(["id": "1.1.5", "title": "Paint", "displayTitle": " ", "chatRef": "7_a"]), paint)
        XCTAssertEqual(QuickSend.chat(["id": "1.1.5"])?.title, "Chat")
    }

    // MARK: the person says where

    func testAConfirmedLineWithoutItsChatIsHeldAndGoesWhereThePersonSends() throws {
        let box = inbox()
        let image = OutFile(name: "shot.png", mime: "image/png", data: [1, 2, 3])
        let post = try box.put(chat: paint, text: "Two coats", files: [image], now: 1)
        let pc = ChatPc(gone)
        var line: HeldLine?
        XCTAssertThrowsError(try box.sendConfirmed(post, using: pc, allowed: { true })) { line = $0 as? HeldLine }
        XCTAssertEqual(pc.methods, ["chats.list", "chats.get"], "no file and no line went")
        XCTAssertEqual(box.posts(), [post])
        box.hold(post, try XCTUnwrap(line))
        let held = try XCTUnwrap(box.held().first)
        XCTAssertEqual(held.hold?.why, "Written for “Paint”. Send would go to “Money” (1.1.5).")
        XCTAssertEqual(held.hold?.maybe, false)
        XCTAssertEqual(held.title, "Not sent · to Money? · 1 file")
        XCTAssertNil(box.release(post), "not the post as it is now")
        let released = try XCTUnwrap(box.release(held))
        XCTAssertNil(released.hold)
        XCTAssertEqual(released.chat?.chatRef, "9_b")
        XCTAssertNotEqual(released.clientId, post.clientId, "a line he looked at anew")
        XCTAssertNil(box.release(held), "one tap, one line")
        try box.sendConfirmed(released, using: pc, allowed: { true })
        XCTAssertEqual(Json.str(pc.sent[0], "chatRef"), "9_b")
        XCTAssertEqual(box.posts(), [])
    }

    func testWhatAHeldLineAsks() throws {
        func why(_ chat: ChatRef, _ rows: [ChatPc.Row]) -> HeldLine? {
            do { try QuickSend.send(ChatPc(rows), chat: chat, text: "Hello", files: [], clientId: "x"); return nil } catch { return error as? HeldLine }
        }
        let same = [ChatPc.Row(id: "1.1.5", ref: "9_b", title: "Paint")]
        XCTAssertEqual(why(oldPaint, same)?.why, "Is “Paint” (1.1.5) the right chat? Then tap Send.")
        XCTAssertEqual(why(oldPaint, same)?.offer?.chatRef, "9_b")
        XCTAssertEqual(why(oldPaint, gone)?.why, "Written for “Paint”. Send would go to “Money” (1.1.5).")
        XCTAssertEqual(why(oldPaint, [ChatPc.Row(id: "1.1.5", ref: "9_b", title: "", shown: "Ana")])?.why, "Written for “Paint”. Send would go to “Ana” (1.1.5).")
        XCTAssertEqual(why(ChatRef(id: "1.1.5", title: "Chat"), gone)?.why, "Is “Money” (1.1.5) the right chat? Then tap Send.", "a shortcut from before kept no name")
        XCTAssertEqual(why(ChatRef(id: "1.1.6", title: "Chat"), gone), HeldLine(why: "The chat was not found."))
        XCTAssertEqual(why(ChatRef(id: "1.1.6", title: "Paint", chatRef: "7_a"), gone), HeldLine(why: "“Paint” was not found."))
    }

    func testAHeldPostCanBeDeletedAsItWasSeen() throws {
        let box = inbox()
        let post = try box.put(chat: paint, text: "Two coats", files: [], now: 1)
        let other = try box.put(chat: nil, text: "A task", files: [], now: 2)
        box.hold(post, HeldLine(why: "“Paint” was not found."))
        box.discard(post)
        XCTAssertEqual(box.posts().count, 2, "not the post as it is now")
        box.discard(try XCTUnwrap(box.held().first))
        XCTAssertEqual(box.posts(), [other])
        box.hold(post, HeldLine(why: "late"))
        XCTAssertEqual(box.posts(), [other], "a deleted post does not come back")
    }

    func testReleaseKeepsTheClientIdOfALineNobodyAnswered() throws {
        let box = inbox()
        let post = try box.put(chat: paint, text: "Two coats", files: [], now: 1)
        box.hold(post, HeldLine(why: "“Paint” was not found."))
        XCTAssertEqual(box.release(try XCTUnwrap(box.held().first)), post)
        box.hold(post, HeldLine(why: "refused", refused: true))
        let anew = try XCTUnwrap(box.release(try XCTUnwrap(box.held().first)))
        XCTAssertEqual(anew.chat, paint)
        XCTAssertNotEqual(anew.clientId, post.clientId)
        XCTAssertNotNil(anew.clientId.range(of: "^msg_[0-9a-f]{32}$", options: .regularExpression))
    }

    // MARK: it may be there already

    func testALineWhoseAnswerWasLostSaysThatItMayBeThere() throws {
        let box = inbox()
        let post = try box.put(chat: paint, text: "Two coats", files: [], now: 1)
        let pc = ChatPc(moved)
        func go() throws -> HeldLine? {
            let now = try XCTUnwrap(box.posts().first)
            do { try box.sendConfirmed(now, using: pc, allowed: { true }); return nil } catch let line as HeldLine { box.hold(now, line); return line } catch { return nil }
        }
        pc.refuse["messages.send"] = AutarkError("timeout")
        XCTAssertNil(try go())
        XCTAssertEqual(box.posts(), [post], "it goes again as the same line")
        pc.refuse["messages.send"] = AutarkError("Not this one", code: "forbidden")
        XCTAssertEqual(try go(), HeldLine(why: "Not this one", refused: true, maybe: true))
        XCTAssertEqual(pc.sent.map { Json.str($0, "clientId") }, [post.clientId, post.clientId])
        let held = try XCTUnwrap(box.held().first)
        XCTAssertEqual(held.title, "Maybe not sent · to Paint")
        XCTAssertEqual(held.hold?.line, "Not this one. It may already be in the chat: look there before you send it again.")
        XCTAssertNotNil(box.release(held))
        XCTAssertEqual(try go(), HeldLine(why: "Not this one", refused: true), "the new line's only try was refused")
        XCTAssertEqual(box.held().first?.title, "Not sent · to Paint")
        XCTAssertEqual(box.held().first?.hold?.line, "Not this one")
    }

    func testALineAnOlderAppLeftMayBeThere() throws {
        let box = inbox()
        let post = try box.put(chat: oldPaint, text: "Two coats", files: [], now: 1, clientId: "ios-old")
        var line: HeldLine?
        XCTAssertThrowsError(try box.sendConfirmed(post, using: ChatPc(moved), allowed: { true })) { line = $0 as? HeldLine }
        XCTAssertEqual(line?.maybe, true)
        XCTAssertEqual(line?.offer?.chatRef, "9_b")
        let task = try box.put(chat: nil, text: "A task", files: [], now: 2)
        let pc = ChatPc(moved)
        pc.refuse["tasks.addLine"] = AutarkError("Not this one", code: "bad_request")
        XCTAssertThrowsError(try box.sendConfirmed(task, using: pc, allowed: { true })) { line = $0 as? HeldLine }
        XCTAssertEqual(line, HeldLine(why: "Not this one", refused: true), "a task keeps its id, so a repeat makes nothing twice")
    }

    // MARK: what an older app left

    func testWhatAnOlderAppLeftIsStillRead() throws {
        let box = inbox()
        let dir = box.folder.appendingPathComponent("inbox/s1-old")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try Data(#"[{"id":"1.1.5","title":"Paint","pinned":true,"lastAt":9}]"#.utf8).write(to: box.folder.appendingPathComponent("chats.json"))
        try Data(#"{"id":"s1-old","chat":{"id":"1.1.5","title":"Paint","pinned":false,"lastAt":0},"text":"Two coats","files":[],"at":1,"clientId":"ios-old"}"#.utf8)
            .write(to: dir.appendingPathComponent("post.json"))
        XCTAssertEqual(box.chats(), [ChatRef(id: "1.1.5", title: "Paint", pinned: true, lastAt: 9)])
        XCTAssertEqual(box.posts(), [SharedPost(id: "s1-old", chat: oldPaint, text: "Two coats", files: [], at: 1, clientId: "ios-old")])
        XCTAssertEqual(box.held(), [])
    }

    func testAShortcutKeepsItsChatByTheReference() {
        let known = [ChatRef(id: "1.2.5", title: "Paint", chatRef: "7_a"), ChatRef(id: "1.1.5", title: "Money", chatRef: "9_b"), ChatRef(id: "1.1.9", title: "Old PC")]
        XCTAssertEqual(paint.key, "1.1.5#7_a")
        XCTAssertEqual(ChatRef.of(key: paint.key, among: known), known[0])
        XCTAssertEqual(ChatRef.of(key: paint.key, among: []), ChatRef(id: "1.1.5", title: "Chat", chatRef: "7_a"))
        XCTAssertEqual(oldPaint.key, "1.1.5")
        XCTAssertEqual(ChatRef.of(key: oldPaint.key, among: known, title: "Paint"), oldPaint, "the number alone is not the chat that has it now")
        XCTAssertEqual(ChatRef.of(key: "1.1.9", among: known), known[2])
    }

    // MARK: every post left (the App Store build sends each by its own tap only)

    #if !APP_STORE
    func testALineWithoutItsChatWaitsAloneAndGoesOnceTheChatIsThere() throws {
        let box = inbox()
        let post = try box.put(chat: paint, text: "Two coats", files: [], now: 1)
        try box.put(chat: nil, text: "A task", files: [], now: 2)
        let pc = ChatPc(gone)
        XCTAssertEqual(box.sendAll(pc), 1, "the task behind it goes")
        XCTAssertEqual(pc.sent.count, 0)
        XCTAssertEqual(box.held().map { $0.hold?.offer?.title }, ["Money"])
        pc.rows = moved
        XCTAssertEqual(box.sendAll(pc), 1)
        XCTAssertEqual(pc.sent.map { Json.str($0, "conversationId") }, ["1.2.5"])
        XCTAssertEqual(Json.str(pc.sent[0], "clientId"), post.clientId, "still the same line")
        XCTAssertEqual(box.posts(), [])
    }

    func testARetryWithoutAnAnswerRetiresTheOldOfferBeforeSending() throws {
        let box = inbox()
        let post = try box.put(chat: paint, text: "Two coats", files: [], now: 1)
        let pc = ChatPc(gone)
        XCTAssertEqual(box.sendAll(pc), 0)
        let stale = try XCTUnwrap(box.held().first)
        XCTAssertEqual(stale.hold?.offer?.chatRef, "9_b")
        pc.rows = moved
        pc.refuse["messages.send"] = AutarkError("timeout")
        XCTAssertEqual(box.sendAll(pc), 0)
        let back = ShareInbox(folder: box.folder)
        XCTAssertNil(back.release(stale))
        let waiting = try XCTUnwrap(back.held().first)
        XCTAssertEqual(waiting.hold?.maybe, true)
        XCTAssertNil(waiting.hold?.offer)
        pc.refuse.removeAll()
        XCTAssertEqual(back.sendAll(pc), 1)
        XCTAssertEqual(pc.sent.map { Json.str($0, "clientId") }, [post.clientId, post.clientId])
        XCTAssertEqual(pc.sent.map { Json.str($0, "chatRef") }, ["7_a", "7_a"])
    }

    func testAnEmptyShareCannotBlockOtherPosts() throws {
        let box = inbox()
        XCTAssertThrowsError(try box.put(chat: paint, text: "  \n", files: []))
        let first = try box.put(chat: paint, text: "Blank", files: [], now: 1)
        let url = box.folder.appendingPathComponent("inbox/\(first.id)/post.json")
        let empty = SharedPost(id: first.id, chat: paint, text: "  ", files: [], at: 1, clientId: first.clientId)
        try JSONEncoder().encode(empty).write(to: url)
        try box.put(chat: paint, text: "Two coats", files: [], now: 2)
        let pc = ChatPc(moved)
        XCTAssertEqual(box.sendAll(pc), 1)
        XCTAssertEqual(box.held().first?.hold?.refused, true)
        XCTAssertEqual(pc.sent.map { Json.str($0, "body") }, ["Two coats"])
    }

    func testALineFromBeforeTheReferencesWaitsForOneTap() throws {
        let box = inbox()
        try box.put(chat: oldPaint, text: "Two coats", files: [], now: 1, clientId: "ios-old")
        let pc = ChatPc(gone)
        XCTAssertEqual(box.sendAll(pc), 0)
        XCTAssertEqual(pc.methods, ["session.info", "chats.get"])
        XCTAssertEqual(box.sendAll(pc), 0)
        XCTAssertEqual(pc.calls.count, 2, "it is not asked for again: only he can say")
        XCTAssertNotNil(box.release(try XCTUnwrap(box.held().first)))
        XCTAssertEqual(box.sendAll(pc), 1)
        XCTAssertEqual(pc.sent.map { Json.str($0, "chatRef") }, ["9_b"])
        XCTAssertNotEqual(Json.str(pc.sent[0], "clientId"), "ios-old")
    }

    func testAPostWithoutItsFileWaits() throws {
        let box = inbox()
        let post = try box.put(chat: paint, text: "Two coats", files: [OutFile(name: "shot.png", mime: "image/png", data: [1, 2, 3])], now: 1)
        try FileManager.default.removeItem(at: box.folder.appendingPathComponent("inbox/\(post.id)/\(post.files[0].stored)"))
        let pc = ChatPc(moved)
        XCTAssertEqual(box.sendAll(pc), 0)
        XCTAssertEqual(pc.methods, [])
        XCTAssertEqual(box.held().map { $0.hold?.refused }, [true])
    }

    func testARefusalForGoodHoldsTheLineAndAnyOtherErrorStopsTheRun() throws {
        for code in ["bad_request", "forbidden", "not_found", "conflict"] {
            let box = inbox()
            try box.put(chat: paint, text: "Two coats", files: [], now: 1)
            try box.put(chat: nil, text: "A task", files: [], now: 2)
            let pc = ChatPc(moved)
            pc.refuse["messages.send"] = AutarkError("Not this one", code: code)
            XCTAssertEqual(box.sendAll(pc), 1, code)
            XCTAssertEqual(box.held().map { $0.hold }, [HeldLine(why: "Not this one", refused: true)], code)
            XCTAssertEqual(box.sendAll(pc), 0)
            XCTAssertEqual(pc.sent.count, 1, "a refused line does not go again by itself")
        }
        for code in ["unavailable", nil] {
            let box = inbox()
            let post = try box.put(chat: paint, text: "Two coats", files: [], now: 1)
            let task = try box.put(chat: nil, text: "A task", files: [], now: 2)
            let pc = ChatPc(moved)
            pc.refuse["messages.send"] = AutarkError("Not now", code: code)
            XCTAssertEqual(box.sendAll(pc), 0)
            XCTAssertEqual(box.posts().map { $0.clientId }, [post.clientId, task.clientId], "both wait, in order")
            XCTAssertEqual(box.held().first?.hold?.maybe, true)
            XCTAssertFalse(pc.methods.contains("tasks.addLine"))
        }
    }
    #endif
}

// An old PC accepts a chat number without a reference. A Share or Shortcut must still know which company gave it that number.
import XCTest
@testable import AutarkCore

private final class NumberedChatPC: RpcCaller {
    let chatCompany: String?
    let ref: String?
    var calls = [String]()

    init(_ company: String?, ref: String? = nil) { chatCompany = company; self.ref = ref }

    func request(_ method: String, _ params: JSONObject, timeoutMs: Int) throws -> Any? {
        calls.append(method)
        var row: JSONObject = ["id": "1.1.5", "title": "Notes", "company": "not the local tag"]
        if let ref { row["chatRef"] = ref }
        switch method {
        case "chats.list": return [row]
        case "chats.get": return row
        case "session.info":
            var info: JSONObject = ["kind": "device"]
            if ref != nil { info["chatRefs"] = true }
            return info
        case "files.upload": return ["id": "file1"] as JSONObject
        case "files.uploadChunk":
            XCTAssertEqual(Json.str(params, "conversationId"), "1.1.5")
            XCTAssertEqual(Json.str(params, "chatRef"), ref)
            return ["file": ["id": "file1"] as JSONObject] as JSONObject
        case "messages.send":
            XCTAssertNil(params["company"])
            XCTAssertEqual(Json.str(params, "conversationId"), "1.1.5")
            return ["id": "message1"] as JSONObject
        default: throw AutarkError("Unexpected call")
        }
    }
}

final class QuickSendCompanyTests: XCTestCase {
    private let image = OutFile(name: "demo.png", mime: "image/png", data: [1, 2, 3])
    private let folder = FileManager.default.temporaryDirectory.appendingPathComponent("autark-companies-\(UUID().uuidString)")

    override func tearDown() {
        try? FileManager.default.removeItem(at: folder)
        super.tearDown()
    }

    func testCompanyStaysOnThePinnedLink() {
        let link = UseLink(link: PageLink { nil }, model: "Demo", screen: (1, 1), chatCompany: "x")
        XCTAssertEqual(link.pinned().chatCompany, "x")
    }

    func testAChosenChatKeepsItsCompanyEvenWhenTheListIsReplaced() throws {
        for ref: String? in [nil, "7_a"] {
            let x = NumberedChatPC("x", ref: ref)
            let pick = try XCTUnwrap(QuickSend.fetchChats(x).first)
            XCTAssertEqual(pick.company, "x")
            let y = NumberedChatPC("y", ref: ref)
            let other = try XCTUnwrap(QuickSend.fetchChats(y).first)
            XCTAssertNotEqual(pick.key, other.key)
            let saved = ChatRef.of(key: pick.key, among: [other], title: pick.title)
            XCTAssertEqual(saved, pick)
            let box = ShareInbox(folder: folder)
            let post = try box.put(chat: saved, text: "For X", files: [image])
            XCTAssertThrowsError(try box.sendConfirmed(post, using: y, allowed: { true })) {
                XCTAssertNotNil($0 as? HeldLine)
            }
            XCTAssertEqual(y.calls, ["chats.list"], "not even a lookup on another company")
            XCTAssertEqual(box.posts(), [post])
            try box.sendConfirmed(post, using: x, allowed: { true })
            XCTAssertEqual(x.calls, ["chats.list", ref == nil ? "session.info" : "chats.list",
                                     ref == nil ? "files.upload" : "files.uploadChunk", "messages.send"])
            XCTAssertTrue(box.posts().isEmpty)
        }
    }

    func testOldShortcutNumberNeedsReviewEvenOnAnOldPC() throws {
        let pc = NumberedChatPC("y")
        let current = try QuickSend.fetchChats(pc)
        let old = ChatRef.of(key: "1.1.5", among: current)
        XCTAssertNil(old.company)
        XCTAssertNil(old.chatRef)
        let box = ShareInbox(folder: folder)
        let post = try box.put(chat: old, text: "Review me", files: [image])
        var held: HeldLine?
        XCTAssertThrowsError(try box.sendConfirmed(post, using: pc, allowed: { true })) { held = $0 as? HeldLine }
        XCTAssertEqual(pc.calls, ["chats.list", "session.info", "chats.get"])
        XCTAssertEqual(held?.offer, current.first)
        box.hold(post, try XCTUnwrap(held))
        let released = try XCTUnwrap(box.release(try XCTUnwrap(box.held().first)))
        let other = NumberedChatPC("x")
        XCTAssertThrowsError(try box.sendConfirmed(released, using: other, allowed: { true }))
        XCTAssertTrue(other.calls.isEmpty)
        try box.sendConfirmed(released, using: pc, allowed: { true })
        XCTAssertEqual(pc.calls.suffix(3), ["session.info", "files.upload", "messages.send"])
    }

    func testTwoUnknownCompaniesAreNotAMatch() {
        let pc = NumberedChatPC(nil)
        XCTAssertThrowsError(try QuickSend.send(pc, chat: ChatRef(id: "1.1.5", title: "Chat"), text: "Review", files: [image], clientId: "demo")) {
            XCTAssertNotNil($0 as? HeldLine)
            XCTAssertNil(($0 as? HeldLine)?.offer)
        }
        XCTAssertEqual(pc.calls, ["session.info", "chats.get"])
    }

    #if !APP_STORE
    func testSwitchWhileOfflineSkipsAnUnrelatedPostAndResumesItBackHome() throws {
        let box = ShareInbox(folder: folder)
        let x = NumberedChatPC("x")
        let y = NumberedChatPC("y")
        box.saveChats(try QuickSend.fetchChats(x))
        let post = try box.put(chat: XCTUnwrap(box.chats().first), text: "For X", files: [image], now: 1)
        box.saveChats(try QuickSend.fetchChats(y))
        try box.put(chat: XCTUnwrap(box.chats().first), text: "For Y", files: [], now: 2)
        let back = ShareInbox(folder: folder)
        XCTAssertEqual(back.sendAll(y), 1)
        XCTAssertEqual(y.calls, ["chats.list", "session.info", "messages.send"])
        XCTAssertEqual(back.posts(), [post])
        XCTAssertEqual(back.sendAll(x), 1)
        XCTAssertEqual(x.calls, ["chats.list", "session.info", "files.upload", "messages.send"])
        XCTAssertTrue(back.posts().isEmpty)
    }
    #endif
}

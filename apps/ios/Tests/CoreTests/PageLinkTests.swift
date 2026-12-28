// Owns: the one frame set between the page, the app and the device (PageLink, as Android's LinksTest runs it): the page's calls go to the
// device and their answers back by id; the app's own calls take negative ids; a call of the device is served by the app when it
// registered the method, else by the page (its answer goes back on the channel the call came on), with no page it is refused; live
// frames reach the page and the app's listeners, beats the page; the topics are the union of the page's and the app's; a channel that
// ends fails the app's calls on it; a move to another device tells the page down and up, a better way to the same device nothing. The
// device is the stand-in of TestSupport (devices/phones/link.ts).
// Never: a network test.
import Foundation
import XCTest
@testable import AutarkCore

final class PageLinkTests: XCTestCase {
    /// A line that takes several calls (QuickSend) stays with the device its first call went to.
    func testAPinnedCallerStaysOnItsDevice() throws {
        let a = try makeLinkRig()
        let b = try makeLinkRig()
        let active = Locked<PeerChannel?>(nil)
        let link = PageLink(channels: { active.value })
        let use = UseLink(link: link, model: "Phone", screen: (1, 1))
        let none = use.pinned()
        active.value = a.channel
        func asks(_ rig: LinkRig, _ methods: Locked<[String]>) {
            rig.pc.onMessage = { frame in
                if let method = frame["method"] as? String { methods.with { $0.append(method) } }
                rig.pc.send(["id": frame["id"] ?? 0, "result": "answer"])
            }
        }
        let onA = Locked([String]())
        let onB = Locked([String]())
        asks(a, onA)
        asks(b, onB)
        let caller = use.pinned()
        active.value = b.channel
        XCTAssertThrowsError(try none.request("a.zero", [:], timeoutMs: 200), "there was no device when it was pinned") { XCTAssertEqual(($0 as? AutarkError)?.code, "unavailable") }
        XCTAssertThrowsError(try caller.request("a.one", [:], timeoutMs: 200), "the answer of this device is not read by this link")
        eventually(1, "the call is on the first device") { onA.value.contains("a.one") }
        XCTAssertThrowsError(try use.request("b.one", [:], timeoutMs: 200))
        eventually(1, "a caller that is not pinned follows the link") { onB.value.contains("b.one") }
        a.channel.close()
        XCTAssertThrowsError(try caller.request("a.two", [:], timeoutMs: 200)) { XCTAssertEqual(($0 as? AutarkError)?.message, UseLink.unlinked) }
        XCTAssertFalse(onB.value.contains("a.one") || onB.value.contains("a.two") || onB.value.contains("a.zero"))
    }

    func testAReplyForAClosedChannelIsNotSentOnItsReplacement() throws {
        let older = try makeLinkRig()
        let newer = try makeLinkRig()
        XCTAssertEqual(older.pc.publicKey, newer.pc.publicKey)
        let active = Locked<PeerChannel?>(older.channel)
        let link = PageLink(channels: { active.value })
        let page = FakePage()
        link.attach(page)
        link.linked(older.channel, pc: "Synthetic PC", otherPc: true)
        let oldReceipts = Locked([Int64]())
        let newReceipts = Locked([Int64]())
        older.pc.onMessage = { frame in
            if let id = PageLink.id(frame["id"]) { oldReceipts.with { $0.append(id) } }
        }
        newer.pc.onMessage = { frame in
            if let id = PageLink.id(frame["id"]) { newReceipts.with { $0.append(id) } }
        }
        let result: JSONObject = ["users": [Any](), "devices": [Any]()]
        link.fromPc(older.channel, ["id": 810, "method": "sync.lists"])
        link.fromPage(["id": try XCTUnwrap(ids(page.frames).last), "result": result])
        eventually(1, "initial sync.lists is answered") { oldReceipts.value == [810] }

        link.fromPc(older.channel, ["id": 811, "method": "sync.lists"])
        let delayed = try XCTUnwrap(ids(page.frames).last)
        active.value = newer.channel
        link.linked(newer.channel, pc: "Synthetic PC", otherPc: false)
        older.channel.close()
        link.channelClosed(older.channel)
        link.fromPage(["id": delayed, "result": result])
        link.fromPc(newer.channel, ["id": 812, "method": "sync.lists"])
        link.fromPage(["id": try XCTUnwrap(ids(page.frames).last), "result": result])
        // The output queue is serial: once 812 arrived, any stray 811 is observable, without a sleep.
        eventually(1, "new sync.lists answered") { newReceipts.value.contains(812) }
        XCTAssertEqual(oldReceipts.value, [810])
        XCTAssertEqual(newReceipts.value, [812], "a late reply cannot follow the active channel")
    }


    func testChannelHandoffKeepsRepliesDistinctWhenWireIdIsReused() throws {
        let a = try makeLinkRig()
        let b = try makeLinkRig()
        let active = Locked<PeerChannel?>(a.channel)
        let link = PageLink(channels: { active.value })
        let page = FakePage()
        link.attach(page)
        link.linked(a.channel, pc: "Synthetic PC", otherPc: true)
        let seenA = Locked([String]())
        let seenB = Locked([String]())
        a.pc.onMessage = { frame in
            if let result = frame["result"] as? String { seenA.with { $0.append(result) } }
        }
        b.pc.onMessage = { frame in
            if let id = PageLink.id(frame["id"]), let result = frame["result"] as? String {
                seenB.with { $0.append("\(id):\(result)") }
            }
        }

        link.fromPc(a.channel, ["id": 811, "method": "sync.lists"])
        let pageA = try XCTUnwrap(ids(page.frames).last)
        active.value = b.channel
        link.linked(b.channel, pc: "Synthetic PC", otherPc: false)
        link.fromPc(b.channel, ["id": 811, "method": "sync.lists"])
        let pageB = try XCTUnwrap(ids(page.frames).last)
        XCTAssertNotEqual(pageA, pageB, "page correlation must not reuse wire IDs")

        a.channel.close()
        link.channelClosed(a.channel)
        link.fromPage(["id": pageA, "result": "A late"])
        link.fromPage(["id": pageB, "result": "B valid"])
        link.fromPage(["id": pageB, "result": "B duplicate"])
        // A final answer on B lets the serial queue drain deterministically.
        link.fromPc(b.channel, ["id": 812, "method": "sync.have"])
        link.fromPage(["id": try XCTUnwrap(ids(page.frames).last), "result": "drained"])
        eventually(3, "replies drained on B") { seenB.value.last == "812:drained" }
        XCTAssertEqual(seenA.value, [])
        XCTAssertEqual(seenB.value, ["811:B valid", "812:drained"])
    }

    private func ids(_ frames: [JSONObject]) -> [Int64] { frames.compactMap { PageLink.id($0["id"]) } }

    func testThePagesCallGoesToTheDeviceAndItsAnswerComesBack() throws {
        let r = try makeLinkRig()
        let page = FakePage()
        r.link.attach(page)
        r.link.linked(r.channel, pc: "Studio PC", otherPc: true)
        r.link.fromPage(["id": 41.0, "method": "ping", "params": [:] as JSONObject])
        eventually(3, "the answer") { !page.frames.isEmpty }
        XCTAssertEqual(r.frames.calls.map { $0.id }, [41], "the page's call keeps its id")
        XCTAssertEqual(PageLink.id(page.frames[0]["id"]), 41)
        XCTAssertEqual(((page.frames[0]["result"] as? JSONObject)?["pong"] as? Bool), true)
        XCTAssertEqual(page.states.map { $0.up }, [false, true], "the page heard no link at its port, then its link up once")
        XCTAssertEqual(page.states.last?.pc, "Studio PC")
    }

    func testWithoutAChannelThePageHearsUnavailable() {
        let link = PageLink(channels: { nil })
        let page = FakePage()
        link.attach(page)
        XCTAssertEqual(page.states.map { $0.up }, [false], "a new page hears the link's state at once")
        link.fromPage(["id": 3.0, "method": "chats.list"])
        let error = page.frames.first?["error"] as? JSONObject
        XCTAssertEqual(Json.str(error ?? [:], "code"), "unavailable")
        XCTAssertEqual(Json.str(error ?? [:], "message"), PageLink.unlinked)
        let answered = Future<LinkRefusal>()
        link.appCall("phone.forget", [:]) { if case .failure(let refusal) = $0 { answered.complete(refusal) } }
        XCTAssertEqual(try answered.get(timeout: 1).code, "unavailable")
        XCTAssertFalse(link.linked)
    }

    func testTheAppsCallsTakeNegativeIdsAndHearTheirAnswerOrRefusal() throws {
        let r = try makeLinkRig()
        r.frames.answers["phone.liveToken"] = { _ in nil } // refused
        let ok = Future<Any?>(), refused = Future<LinkRefusal>()
        r.link.appCall("ping", [:]) { if case .success(let value) = $0 { ok.complete(value) } }
        r.link.appCall("phone.liveToken", ["kind": "start"]) { if case .failure(let error) = $0 { refused.complete(error) } }
        XCTAssertEqual(((try ok.get(timeout: 3)) as? JSONObject)?["pong"] as? Bool, true)
        XCTAssertEqual(try refused.get(timeout: 3), LinkRefusal("Not allowed here.", code: "forbidden"))
        XCTAssertTrue(r.frames.calls.allSatisfy { $0.id < 0 }, "the app's own ids are negative: \(r.frames.calls.map { $0.id })")
        XCTAssertEqual(Set(r.frames.calls.map { $0.id }).count, 2)
    }

    func testACallOfTheDeviceIsServedByTheAppOrThePageOrRefused() throws {
        let r = try makeLinkRig()
        // no app server, no page: refused
        let none = r.frames.call("sync.have", ["seen": [:] as JSONObject])
        XCTAssertEqual(Json.str((none?["error"] as? JSONObject) ?? [:], "code"), "unavailable")
        // the app serves phoneUse.request
        r.link.serve("phoneUse.request") { params, reply in reply.result(["answer": Json.str(params, "op") ?? ""] as JSONObject); reply.result("twice") }
        let served = r.frames.call("phoneUse.request", ["id": "pu_1", "op": "say"])
        XCTAssertEqual(((served?["result"] as? JSONObject)?["answer"] as? String), "say", "answered once, on the call's id")
        // the page serves the sync's call and its answer goes back
        let page = FakePage()
        r.link.attach(page)
        let asked = Future<JSONObject?>()
        spawn("pc-call") { asked.complete(r.frames.call("sync.have", ["seen": [:] as JSONObject])) }
        eventually(3, "the call at the page") { !page.frames.isEmpty }
        let call = page.frames[0]
        XCTAssertEqual(Json.str(call, "method"), "sync.have")
        r.link.fromPage(["id": call["id"]!, "result": ["seen": ["1.1": 8] as JSONObject] as JSONObject])
        let answer = try asked.get(timeout: 3)
        XCTAssertNotNil((answer?["result"] as? JSONObject)?["seen"], "the page's answer reached the device")
    }

    func testLiveFramesReachThePageAndTheAppBeatsThePage() throws {
        let r = try makeLinkRig()
        let page = FakePage()
        r.link.attach(page)
        let heard = Locked([String]())
        r.link.onLive { event, data in heard.with { $0.append(event + ":" + (Json.str(data, "title") ?? "")) } }
        r.frames.live("notify", ["title": "Mara"])
        r.frames.beat()
        eventually(3, "both frames at the page") { page.frames.count == 2 }
        XCTAssertEqual(heard.value, ["notify:Mara"])
        XCTAssertEqual(Json.str(page.frames[0], "event"), "notify")
        XCTAssertEqual(Json.str(page.frames[1], "t"), "beat")
    }

    func testTopicsAreTheUnionOfThePagesAndTheApps() throws {
        let r = try makeLinkRig()
        let page = FakePage()
        r.link.attach(page)
        r.link.appCall("events.subscribe", ["topics": ["system"] as [Any]], nil)
        r.link.fromPage(["id": 1.0, "method": "events.subscribe", "params": ["topics": ["chats", "system"] as [Any]] as JSONObject])
        r.link.fromPage(["id": 2.0, "method": "events.unsubscribe", "params": ["topics": ["system"] as [Any]] as JSONObject])
        eventually(3, "the page's answer for the kept topic") { page.frames.contains { PageLink.id($0["id"]) == 2 } }
        XCTAssertEqual(r.frames.calls("events.unsubscribe").count, 0, "the app still holds 'system': nothing goes to the device")
        r.link.fromPage(["id": 3.0, "method": "events.unsubscribe", "params": ["topics": ["chats"] as [Any]] as JSONObject])
        eventually(3, "the unsubscribe of 'chats'") { r.frames.calls("events.unsubscribe").count == 1 }
        XCTAssertEqual(Json.write(r.frames.calls("events.unsubscribe")[0]), Json.write(["topics": ["chats"] as [Any]] as JSONObject))
        r.link.fromPage(["id": 4.0, "method": "events.subscribe", "params": ["topics": ["tasks"] as [Any]] as JSONObject])
        eventually(3, "subscribe tasks") { r.frames.calls("events.subscribe").count == 3 }
        r.link.detach(page)
        eventually(3, "the topics only the page held go when it goes") { r.frames.calls("events.unsubscribe").count == 2 }
        XCTAssertEqual(Json.write(r.frames.calls("events.unsubscribe")[1]), Json.write(["topics": ["tasks"] as [Any]] as JSONObject))
    }

    func testAChannelThatEndsFailsTheAppsCallsOnIt() throws {
        let r = try makeLinkRig()
        r.frames.hold = ["chats.list"]
        let failed = Future<LinkRefusal>()
        r.link.appCall("chats.list", [:]) { if case .failure(let error) = $0 { failed.complete(error) } }
        eventually(3, "the call at the device") { r.frames.calls("chats.list").count == 1 }
        r.channel.close()
        r.link.channelClosed(r.channel)
        XCTAssertEqual(try failed.get(timeout: 3).code, "unavailable")
    }

    // #351, 10.12.2026: the shown device went (a restart) and another channel was open, so no one said unlinked() – the page
    // kept the first device's name, version and data.
    func testTheShownChannelsEndWithAnotherDeviceCarryingOnTellsThePageDownAndUp() throws {
        let first = try makeLinkRig()
        let second = try makeLinkRig(pcSeed: Bytes(repeating: 0x23, count: 32))
        let link = first.link
        let page = FakePage()
        link.attach(page)
        link.linked(first.channel, pc: "A", otherPc: true)
        first.channel.close()
        link.channelClosed(first.channel)
        link.linked(second.channel, pc: "B", otherPc: true)
        XCTAssertEqual(page.states.map { $0.up }, [false, true, false, true], "down, then up: the page starts a new session there")
        XCTAssertEqual(page.states.last?.pc, "B")
    }

    func testAMoveToAnotherDeviceTellsThePageDownAndUpAndABetterWayNothing() throws {
        let first = try makeLinkRig()
        let second = try makeLinkRig(pcSeed: Bytes(repeating: 0x23, count: 32))
        let link = first.link
        let page = FakePage()
        link.attach(page)
        var relinks = 0
        link.onLinked { relinks += 1 }
        link.appCall("events.subscribe", ["topics": ["system"] as [Any]], nil)
        link.linked(first.channel, pc: "A", otherPc: true)
        XCTAssertEqual(page.states.map { $0.up }, [false, true])
        link.linked(second.channel, pc: "A", otherPc: false) // a better way to the same device while the first is open
        XCTAssertEqual(page.states.map { $0.up }, [false, true], "the page hears nothing")
        link.linked(first.channel, pc: "B", otherPc: true) // another device
        XCTAssertEqual(page.states.map { $0.up }, [false, true, false, true], "down, then up: the page starts a new session there")
        XCTAssertEqual(page.states.last?.pc, "B")
        XCTAssertEqual(relinks, 2, "the app attaches again at each new device")
        eventually(3, "the app's topics follow to the new device") { first.frames.calls("events.subscribe").count >= 2 }
        link.unlinked()
        XCTAssertEqual(page.states.last?.up, false)
    }
}

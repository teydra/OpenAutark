// Owns: the proof that the core's public surface is complete – this file imports AutarkCore WITHOUT @testable, so it only compiles
// when everything the app target (AppModel, PageBridge, QuickCenter, the views, URLSessionSocket, KeychainStore) calls is public. It
// uses the core exactly the way the app does and checks nothing about behaviour that the other tests do not.
import XCTest
import Foundation
import AutarkCore

private struct NoConnector: WebSocketConnector {
    func connect(url: String, listener: WebSocketListener) throws -> WebSocketLink { throw AutarkError("no network in this test") }
}

private final class StoreLikeKeychain: StringStore {
    var values = [String: String]()
    func get(_ key: String) -> String? { values[key] }
    func put(_ key: String, _ value: String?) { values[key] = value }
}

/// The page's end as PageBridge implements it.
private final class BridgeSink: PageSink {
    var frames = [JSONObject](), states = [Bool]()
    func frame(_ frame: JSONObject) { frames.append(frame) }
    func state(up: Bool, pc: String?) { states.append(up) }
}

private final class NoUi: UiSource {
    func read(_ path: String) -> Bytes? { nil }
    func pageStarts() {}
}

final class PublicApiTests: XCTestCase {
    func testTheSurfaceTheAppUses() throws {
        let store = StoreLikeKeychain()
        let companies = Companies(store: store)
        XCTAssertNil(companies.currentPaired)
        XCTAssertEqual(companies.port, 47920)
        let pub = Crypto.ed25519Public(seed: Bytes(repeating: 3, count: 32))
        let pc = Pc(fingerprint: Crypto.fingerprint(pub), publicKey: Crypto.b64url(pub), name: "Studio PC", deviceId: "dev_x")
        let paired = Paired(relay: ConnectionAddress.defaultRelay, seed: Crypto.b64url(Crypto.newSeed()), deviceId: "dev_p", pcs: [pc])
        XCTAssertNil(paired.company)
        let id = companies.add(paired)
        XCTAssertEqual(companies.currentId, id)
        XCTAssertEqual(companies.count, 1)
        XCTAssertEqual(companies.ports, [47920])
        XCTAssertTrue(companies.setCurrent(id))
        companies.setCard(name: "Teydra", avatar: nil)
        companies.setPcs(company: id, [pc])
        companies.setCompany(company: id, paired)
        XCTAssertTrue(companies.listJson(pcName: "Studio PC").contains("Teydra"))
        XCTAssertEqual(companies.currentPaired?.pcs.first?.name, "Studio PC")

        XCTAssertEqual(PairRun.Wait(line: "x", code: nil), PairRun.Wait(line: "x", code: nil, asks: false))
        XCTAssertTrue(PairRun.Wait(line: PairRun.question, code: nil, asks: true).asks)
        XCTAssertFalse([PairRun.hint, PairRun.wrong, PairRun.notSame].contains(""))
        let wait = PairRun.Wait(line: "x", code: "45368127", there: true, pcName: "Studio PC")
        XCTAssertFalse([CodeWords.spaced(wait.code), CodeWords.spoken(wait.code), CodeWords.again("Teydra")].contains(""))
        XCTAssertEqual(CodeWords.keyed("", NSRange(location: 0, length: 0), "4"), "4")
        var sheet = OfferCode()
        sheet.starts("key", name: "Teydra", again: true)
        XCTAssertTrue(sheet.hears("key", wait) && OfferCode.quiet > 0)
        sheet.due("key")
        XCTAssertEqual([sheet.card?.key, sheet.card?.code], ["key", "45368127"])
        XCTAssertNotEqual(sheet.card?.line, "")
        sheet.ends("key")
        XCTAssertEqual(sheet, OfferCode())
        XCTAssertEqual(try ConnectionAddress.code("147 902 985").digits, "147902985")
        XCTAssertNil(try ConnectionAddress.code("147 902 985").company)
        XCTAssertEqual(try ConnectionAddress.fromLink("autark://pair/147902985"), PairCode(digits: "147902985", company: nil))
        XCTAssertNil(try ConnectionAddress.scanned("nope"))
        XCTAssertTrue(ConnectionAddress.sameOrigin("http://127.0.0.1:1", "http://127.0.0.1:1/x"))
        XCTAssertEqual(CssColor.parse("#202020", fallback: 0), 0xFF202020)
        XCTAssertFalse(CssColor.isLight(0xFF202020))
        let parsed = try Json.parse("{\"t\":\"x\"}") as? JSONObject
        XCTAssertEqual(Json.str(parsed ?? [:], "t"), "x")
        XCTAssertEqual(Json.num(["n": 3.0], "n", 0), 3)
        XCTAssertEqual(Json.write(["a": 1] as JSONObject), "{\"a\":1}")
        XCTAssertEqual(Entrance.gateCookie, "autark_gate")
        XCTAssertEqual(Entrance.originOf(47921), "http://127.0.0.1:47921")
        XCTAssertEqual(Crypto.b64url(Crypto.random(32)).count, 43)
        XCTAssertTrue(RelayLink.limitText(RelayLink.limitEnds(0)).contains("daily limit"))

        // the connection the model owns, the page's frames and the app's calls on it
        let connection = PhoneConnection(paired: paired, connector: NoConnector(), status: { _, _ in })
        connection.onLinked {}
        connection.onEnrolled { _ in }
        let origin = try connection.start(port: 0, gate: "gate", ui: UiFiles(source: NoUi()))
        XCTAssertTrue(origin.hasPrefix("http://127.0.0.1:"))
        XCTAssertEqual(connection.pcs.first?.fingerprint, pc.fingerprint)
        XCTAssertFalse(connection.online(pc.fingerprint))
        XCTAssertNil(connection.pc)
        XCTAssertNil(connection.pcName)
        XCTAssertEqual(connection.linkedCount, 0)
        XCTAssertEqual(connection.limitUntil, 0)
        XCTAssertNil(connection.paired.company)
        XCTAssertFalse(connection.selfFingerprint.isEmpty)
        XCTAssertEqual(connection.frame(key: "k1", html: "<p>x</p>", policy: "default-src 'none'"), "/sandbox/frame/k1")
        let sink = BridgeSink()
        connection.pageLink.attach(sink)
        XCTAssertEqual(sink.states, [false])
        connection.pageLink.fromPage(["id": 1.0, "method": "chats.list"])
        XCTAssertEqual(sink.frames.count, 1, "no channel: the page hears unavailable")
        connection.pageLink.detach(sink)
        let use = UseLink(link: connection.pageLink, model: "iPhone17,1", screen: (1206, 2622))
        use.onRequest = { _ in }
        use.onLinked = { _ in }
        use.onEvent = { _, _ in }
        use.onPcs = { _ in }
        use.start()
        XCTAssertFalse(use.isLinked)
        XCTAssertFalse(use.waitLinked(timeoutMs: 10))
        XCTAssertFalse(use.send("phoneUse.control", ["job": "j", "action": "stop"]))
        use.reply(["id": "r1", "result": [:] as JSONObject])
        use.call("chats.list", [:]) { _ in }
        XCTAssertThrowsError(try use.request("chats.list", [:], timeoutMs: 100))
        XCTAssertFalse(use.forgetHere(timeoutMs: 100))
        let caller: RpcCaller = use
        _ = caller
        use.stop()
        connection.front(false)
        connection.front(true)
        connection.refused()
        connection.check()
        connection.nudge()
        connection.probe()
        _ = connection.updatePcs([pc])
        connection.closeEntrance()
        connection.stop()

        // a pairing the model starts and cancels
        let started = Locked(false)
        let running: Pairing = PairRun.start(code: "147902985", name: "iPhone", connector: NoConnector(), status: { _ in started.value = true }, done: { _, _ in })
        running.resumed()
        let typed: Pairing.Typed? = running.typed("1234")
        XCTAssertNil(typed, "nothing was asked")
        running.cancel()
        XCTAssertTrue(running.cancelled)
        XCTAssertTrue(started.value)
        XCTAssertEqual(companies.remove(id), nil)
    }

    func testTheStoreProtocolAndTheMemoryStoreAreUsableOutside() {
        let memory = MemoryStore()
        memory.put("a", "b")
        XCTAssertEqual(memory.get("a"), "b")
    }
}

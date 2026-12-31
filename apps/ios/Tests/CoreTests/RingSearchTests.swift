// Owns: the direct way to a ring and the ring's token, through the meeting server and the devices of TestSupport: every company is asked on
// its own devices, a "no" reaches the right one, nothing stays connected, and each connect hears the token.
import XCTest
@testable import AutarkCore

final class RingSearchTests: XCTestCase {
    private let relay = FakeRelay()
    private let lab = FakeCompany(), orchard = FakeCompany(name: "Orchard")
    private lazy var labPc = FakeRelay.Pc(seed: Bytes(repeating: 0x07, count: 32), company: lab)
    private lazy var orchardPc = FakeRelay.Pc(seed: Bytes(repeating: 0x08, count: 32), company: orchard)

    private func paired(_ company: FakeCompany, _ pc: FakeRelay.Pc, _ key: UInt8) -> Paired {
        let seed = Bytes(repeating: key, count: 32)
        return Paired(relay: "wss://relay.test/autark", seed: Crypto.b64url(seed), deviceId: "dev_phone",
                      pcs: Paired.pcsOf([pc.attachRow] as [Any]), company: company.membership(phoneSeed: seed))
    }

    private var pairings: [(id: String, paired: Paired)] { [("c1", paired(lab, labPc, 0x11)), ("c2", paired(orchard, orchardPc, 0x12))] }

    private static let live: JSONObject = ["calls": [["callId": "call_1", "conversationId": "3.1.9", "state": "ringing", "agentName": "Jonas"] as JSONObject] as [Any]]

    func testEveryCompanyIsAskedAndTheNoReachesTheOneThatRings() {
        let declined = Locked([String]())
        labPc.onPeer = { _, frames in frames.answers["calls.live"] = { _ in ["calls": [Any]()] as JSONObject } }
        orchardPc.onPeer = { _, frames in
            frames.answers["calls.live"] = { _ in RingSearchTests.live }
            frames.answers["calls.decline"] = { params in declined.with { $0.append(Json.str(params, "callId") ?? "") }; return ["ok": true] as JSONObject }
        }
        relay.addPc(labPc)
        relay.addPc(orchardPc)
        let lists = Locked([String: RingList]()), all = pairings
        let search = RingSearch(connector: relay, pairings: { all }, heard: { list in lists.with { $0[list.company] = list } })
        let ring = LiveRing(company: "c2", callId: "call_1", chat: "3.1.9", name: "Jonas", until: 0), early = Locked<Bool?>(nil), taken = Locked<Bool?>(nil)
        search.decline(ring) { done in early.with { $0 = done } }
        XCTAssertEqual(early.value, false, "nobody is there yet")
        search.ask()
        eventually(10, "both answered") { lists.value.count == 2 }
        XCTAssertEqual(lists.value["c1"]?.rings, [])
        XCTAssertEqual(lists.value["c2"]?.rings, [ring])
        search.ask()
        XCTAssertEqual(search.connections, 2, "one connection for each company, however often it is asked")
        search.decline(ring) { done in taken.with { $0 = done } }
        eventually(10, "declined") { taken.value == true }
        XCTAssertEqual(declined.value, ["call_1"])
        search.stop(inFront: false)
        XCTAssertEqual(search.connections, 0)
    }

    func testTheCompanyInFrontIsAskedOnTheAppsOwnConnection() {
        labPc.onPeer = { _, frames in frames.answers["calls.live"] = { _ in RingSearchTests.live } }
        relay.addPc(labPc)
        let own = PhoneConnection(paired: pairings[0].paired, connector: relay, status: { _, _ in }), lists = Locked([RingList]())
        let only = [pairings[0]]
        let search = RingSearch(connector: relay, pairings: { only }, heard: { list in lists.with { $0.append(list) } })
        search.use("c1", own)
        search.ask()
        XCTAssertEqual(search.connections, 0, "never two connections for one company")
        own.startQuiet() // it links while the ring is looked for
        eventually(10, "asked as it linked") { lists.value.first?.rings.first?.callId == "call_1" }
        search.stop(inFront: false)
        let before = lists.value.count
        search.use("c1", nil)
        own.stop()
        XCTAssertEqual(lists.value.count, before)
    }

    func testTheTokenGoesToThePcAtEachConnectAndWhenItChanges() {
        relay.addPc(labPc)
        let token = RingToken(environment: .sandbox)
        let own = PhoneConnection(paired: pairings[0].paired, connector: relay, status: { _, _ in })
        token.tell(own)
        own.startQuiet()
        eventually(10, "linked") { own.linkedCount == 1 }
        let sent = { [relay] in relay.frameSides.flatMap { $0.calls("phone.ringToken") } }
        XCTAssertTrue(sent().isEmpty, "nothing before Apple gave a token")
        token.changed([0xAB, 0x01])
        eventually(10, "told") { sent().count == 1 }
        XCTAssertEqual(Json.write(sent()[0]), #"{"env":"sandbox","token":"ab01"}"#)
        own.openChannels.first?.channel.close()
        eventually(20, "told again on the next connect") { sent().count == 2 }
        token.changed(nil)
        eventually(10, "no rings any more") { sent().last.map { Json.write($0) } == #"{"token":null}"# }
        own.stop()
    }
}

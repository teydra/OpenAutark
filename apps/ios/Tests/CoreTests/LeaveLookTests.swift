// Owns: the short look at a company that is not in front (LeaveLook), through the meeting server and the devices of TestSupport.
import XCTest
@testable import AutarkCore

final class LeaveLookTests: XCTestCase {
    private let relay = FakeRelay()
    private let company = FakeCompany()
    private lazy var pc = FakeRelay.Pc(seed: Bytes(repeating: 0x07, count: 32), company: company)

    private var paired: Paired {
        let seed = Bytes(repeating: 0x09, count: 32)
        return Paired(relay: "wss://relay.test/autark", seed: Crypto.b64url(seed), deviceId: "dev_phone",
                      pcs: Paired.pcsOf([pc.attachRow] as [Any]), company: company.membership(phoneSeed: seed))
    }

    private func hear(_ heard: Locked<Int>) -> (PhoneConnection) -> Void {
        { link in link.onLeft { answer in heard.with { $0 += 1 }; answer() } }
    }

    func testAPcThatKnowsOfTheLeaveIsHeardAndTheLookEnds() {
        pc.onPeer = { peer, _ in spawn("says-left") { if (try? peer.authenticated.get(timeout: 10)) == true { peer.send(["t": "left"]) } } }
        relay.addPc(pc)
        let look = LeaveLook(connector: relay, linkMs: 10_000, hearMs: 300), heard = Locked(0)
        look.look(paired, now: 1_000_000, hear: hear(heard))
        eventually(10, "heard") { heard.value == 1 }
        eventually(10, "ended") { look.running == 0 }
    }

    func testACompanyThatStaysIsLeftAloneAndAskedAtMostOnceAMinute() {
        relay.addPc(pc)
        let look = LeaveLook(connector: relay, linkMs: 10_000, hearMs: 300), heard = Locked(0)
        look.look(paired, now: 1_000_000, hear: hear(heard))
        look.look(paired, now: 1_000_001, hear: hear(heard))
        eventually(10, "ended after the link") { relay.connects == 1 && look.running == 0 }
        look.look(paired, now: 1_000_000 + LeaveLook.againMs - 1, hear: hear(heard))
        XCTAssertEqual(look.running, 0, "too soon")
        look.look(paired, now: 1_000_000 + LeaveLook.againMs, hear: hear(heard))
        eventually(10, "looked again") { relay.connects == 2 && look.running == 0 }
        XCTAssertEqual(heard.value, 0)
        XCTAssertTrue(relay.frameSides.allSatisfy { $0.calls(LeaveTeller.method).isEmpty && $0.calls("phone.forget").isEmpty }, "it asks a device nothing")
    }

    func testWithoutADeviceItEndsByItself() {
        let look = LeaveLook(connector: relay, linkMs: 300, hearMs: 300)
        look.look(paired, now: 1_000_000, hear: hear(Locked(0)))
        XCTAssertEqual(look.running, 1)
        eventually(10, "ended") { look.running == 0 }
    }

    func testTheCompanyThatComesToTheFrontIsNoLongerLookedAt() {
        let look = LeaveLook(connector: relay, linkMs: 10_000, hearMs: 300)
        look.look(paired, now: 1_000_000, hear: hear(Locked(0)))
        look.stop(paired)
        XCTAssertEqual(look.running, 0, "never two connections for one company")
    }
}

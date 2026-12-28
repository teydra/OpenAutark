// Host tests of a channel whose place a better one took (Replaced, PageLink.whenQuiet): a call that runs while the phone moves from the
// tunnel to the direct way gets its answer, in both directions, the page hears nothing of the move, and the old way ends once nothing
// runs on it any more. The Swift side of apps/android/test/relay/LeavingTest.java. Never a real network.
import Foundation
import XCTest
@testable import AutarkCore

final class ReplacedTests: XCTestCase {
    private let hosted = "192.168.1.20:47812"
    private let onTunnel = "+Connected to Studio PC."
    private let directly = "+Connected to Studio PC directly."

    /// A page on the tunnel to a PC that does not answer at its address yet; a try every 150 ms.
    private func onTheTunnel(_ stays: Replaced.Times) throws -> (DirectRig, PhoneConnection, Locked<[String]>, FakePage) {
        let r = DirectRig(addresses: ["http://" + hosted])
        let (connection, statuses) = try r.start { PhoneConnection(paired: $0, connector: $1, again: DirectAgain(steps: [150]), door: Door(nets: { [] }), stays: stays, status: $2) }
        let page = FakePage()
        connection.pageLink.attach(page)
        eventually(10, "connected through the tunnel") { statuses.value.last == self.onTunnel }
        return (r, connection, statuses, page)
    }

    /// The PC answers at its address now: the page moves there.
    private func move(_ r: DirectRig, _ statuses: Locked<[String]>) {
        r.direct.host(hosted, pc: r.pc)
        eventually(5, "moved to the direct way") { statuses.value.last == self.directly }
    }

    /// The PC calls the phone on its tunnel; the phone's answer, empty when none came.
    private func called(_ r: DirectRig, _ method: String) -> Future<JSONObject> {
        let answer = Future<JSONObject>()
        let tunnel = r.relay.frameSides[0]
        spawn("test-call") { _ = answer.complete(tunnel.call(method, [:], timeout: 10) ?? [:]) }
        return answer
    }

    private func done(_ frame: JSONObject?) -> Bool { (frame?["result"] as? JSONObject)?["done"] as? Bool == true }

    func testACallTheAppServesIsAnsweredOnTheWayItCameOn() throws {
        let (r, connection, statuses, page) = try onTheTunnel(Replaced.Times(graceMs: 200))
        defer { connection.stop() }
        let asked = Locked<PageLink.Reply?>(nil)
        connection.pageLink.serve("test.slow") { _, reply in asked.with { $0 = reply } }
        let answer = called(r, "test.slow")
        guard eventually(5, "the app has the call", { asked.value != nil }) else { return }
        let states = page.states.count
        move(r, statuses)
        Thread.sleep(forTimeInterval: 0.8)
        XCTAssertFalse(r.relay.peers[0].pipe.isClosed, "the tunnel waits for the answer, long after the grace")
        asked.value?.result(["done": true] as JSONObject)
        XCTAssertTrue(done(try? answer.get(timeout: 5)), "the PC has its answer")
        eventually(5, "then the tunnel ended") { r.relay.peers[0].pipe.isClosed }
        XCTAssertEqual(page.states.count, states, "the page hears nothing of it")
        XCTAssertEqual(statuses.value.last, directly)
    }

    func testACallTheAppMadeIsAnsweredAfterTheMove() throws {
        let (r, connection, statuses, _) = try onTheTunnel(Replaced.Times(graceMs: 200))
        defer { connection.stop() }
        let tunnel = r.relay.frameSides[0]
        tunnel.hold.insert("test.made")
        let said = Locked<String?>(nil)
        connection.pageLink.appCall("test.made", [:]) { result in
            if case .success(let value) = result { said.with { $0 = (value as? JSONObject)?["done"] as? Bool == true ? "answered" : "something else" } } else { said.with { $0 = "refused" } }
        }
        guard eventually(5, "the PC has the call", { tunnel.calls("test.made").count == 1 }), let call = tunnel.calls.last(where: { $0.method == "test.made" }) else { return }
        move(r, statuses)
        Thread.sleep(forTimeInterval: 0.8)
        XCTAssertNil(said.value, "the move refuses no call")
        XCTAssertFalse(r.relay.peers[0].pipe.isClosed, "the tunnel waits for it")
        r.direct.frameSides.last?.peer.send(["id": call.id, "result": ["done": true] as JSONObject]) // a PC answers on its newest channel
        eventually(5, "the answer came") { said.value == "answered" }
        eventually(5, "then the tunnel ended") { r.relay.peers[0].pipe.isClosed }
        let reached = (r.relay.frameSides + r.direct.frameSides).map { $0.calls("test.made").count }.reduce(0, +)
        XCTAssertEqual(reached, 1, "the call reached the PC exactly once")
    }

    func testAnAnswerThatNeverComesHoldsTheTunnelOnlyToTheLimit() throws {
        let (r, connection, statuses, _) = try onTheTunnel(Replaced.Times(graceMs: 100, limitMs: 2_000))
        defer { connection.stop() }
        let tunnel = r.relay.frameSides[0]
        tunnel.hold.insert("test.made")
        connection.pageLink.appCall("test.made", [:]) { _ in } // one that waits for its answer: without a handler nothing is owed
        eventually(5, "the PC has the call") { tunnel.calls("test.made").count == 1 }
        move(r, statuses)
        Thread.sleep(forTimeInterval: 1)
        XCTAssertFalse(r.relay.peers[0].pipe.isClosed)
        eventually(5, "the limit ended it") { r.relay.peers[0].pipe.isClosed }
    }

    func testWhatThePcStillSendsOnTheTunnelIsServedThenItEnds() throws {
        let (r, connection, statuses, _) = try onTheTunnel(Replaced.Times(graceMs: 1_500))
        defer { connection.stop() }
        connection.pageLink.serve("test.quick") { _, reply in reply.result(["done": true] as JSONObject) }
        move(r, statuses)
        XCTAssertFalse(r.relay.peers[0].pipe.isClosed, "until the PC has checked the phone's proof it goes on on the tunnel")
        XCTAssertTrue(done(try? called(r, "test.quick").get(timeout: 5)))
        XCTAssertEqual(DirectRig.ping(connection), "Studio PC")
        XCTAssertEqual(r.relay.frameSides[0].calls("ping").count, 0, "the app's own calls take the direct way")
        eventually(5, "with nothing left it ends after the grace") { r.relay.peers[0].pipe.isClosed }
    }

    func testWhenTheDirectWayEndsMeanwhileThePageGetsANewTunnelAndTheHeldOneGoesOn() throws {
        let (r, connection, statuses, _) = try onTheTunnel(Replaced.Times(graceMs: 200))
        defer { connection.stop() }
        let asked = Locked<PageLink.Reply?>(nil)
        connection.pageLink.serve("test.slow") { _, reply in asked.with { $0 = reply } }
        let answer = called(r, "test.slow")
        guard eventually(5, "the app has the call", { asked.value != nil }) else { return }
        move(r, statuses)
        r.direct.unhost(hosted)
        r.direct.sockets.last?.kill()
        eventually(10, "the page is on a tunnel again") { statuses.value.last == self.onTunnel }
        XCTAssertEqual(r.relay.peers.count, 2, "a new one: the PC answers on its newest channel")
        XCTAssertFalse(r.relay.peers[0].pipe.isClosed)
        asked.value?.result(["done": true] as JSONObject)
        XCTAssertTrue(done(try? answer.get(timeout: 5)))
        eventually(5, "then the held one ended") { r.relay.peers[0].pipe.isClosed }
        XCTAssertFalse(r.relay.peers[1].pipe.isClosed)
    }

    func testStopEndsAHeldTunnel() throws {
        let (r, connection, statuses, _) = try onTheTunnel(Replaced.Times(graceMs: 60_000))
        move(r, statuses)
        XCTAssertFalse(r.relay.peers[0].pipe.isClosed)
        connection.stop()
        eventually(5, "nothing stays") { r.relay.peers[0].pipe.isClosed }
    }

    func testADeviceThatIsLetGoLosesItsHeldChannelToo() throws {
        let rig = try makeLinkRig()
        let replaced = Replaced(calls: rig.link, times: Replaced.Times(graceMs: 60_000, limitMs: 60_000))
        replaced.hold("one", rig.channel)
        replaced.prune(["one", "two"])
        XCTAssertFalse(rig.channel.isClosed)
        replaced.prune(["two"])
        XCTAssertTrue(rig.channel.isClosed)
    }
}

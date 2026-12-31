// Host tests of "the same Wi-Fi talks directly to the PC" (PhoneConnection.openDirect, reach, standIns): the meeting server is off, hangs,
// or does not list the PC; one of two PCs is off; the server link ends while the page is on the direct way; a PC or server that answers
// late; Wi-Fi to mobile data and back. The Swift side of apps/android/test/relay/LanFirstTest.java and ProbeTest.java. Never a real network.
import Foundation
import XCTest
@testable import AutarkCore

/// A meeting server that takes the connection and never says a word.
final class SilentServer: WebSocketConnector {
    let connects = Locked(0)
    func connect(url: String, listener: WebSocketListener) throws -> WebSocketLink {
        connects.with { $0 += 1 }
        return PipeSocket(pipe: MemoryPipe(), listener: listener)
    }
}

/// A meeting server whose address answers nothing: the connect itself hangs for `seconds`, then goes to `relay` (nil: fails).
final class SlowServer: WebSocketConnector {
    let seconds: Locked<TimeInterval>
    let connects = Locked(0)
    private let relay: FakeRelay?
    init(_ seconds: TimeInterval, relay: FakeRelay? = nil) { self.seconds = Locked(seconds); self.relay = relay }
    func connect(url: String, listener: WebSocketListener) throws -> WebSocketLink {
        connects.with { $0 += 1 }
        let wait = seconds.value
        if wait > 0 { Thread.sleep(forTimeInterval: wait) }
        guard let relay = relay else { throw AutarkError("The meeting server did not answer.") }
        return try relay.connect(url: url, listener: listener)
    }
}

final class LanFirstTests: XCTestCase {
    private let address = "http://192.168.1.20:47812"
    private let hosted = "192.168.1.20:47812"
    private let directly = "+Connected to Studio PC directly."

    private func net(_ own: String) throws -> Net {
        try XCTUnwrap(Net(address: try XCTUnwrap(Net.ipv4(Substring(own))), prefix: 24))
    }

    private struct Phone {
        let connection: PhoneConnection
        let statuses: Locked<[String]>
        let page: FakePage
        let nets: Locked<[Net]>
        /// How often the page was told to resume.
        let resumed: Locked<Int>
        func ping() -> String { DirectRig.ping(connection) }
        func said(_ line: String) -> Bool { statuses.value.contains(line) }
    }

    /// The phone in the network of `own` ("192.168.1.5": the PC's Wi-Fi; "10.7.0.5": elsewhere), in front, with a page.
    private func start(_ r: DirectRig, own: String = "192.168.1.5", server: WebSocketConnector? = nil, paired: Paired? = nil) throws -> Phone {
        let nets = Locked([try net(own)])
        let connector = CombinedConnector(relay: server ?? r.relay, direct: r.direct)
        let (connection, statuses) = try r.start { kept, _, status in
            PhoneConnection(paired: paired ?? kept, connector: connector, again: DirectAgain(), door: Door(nets: { nets.value }), status: status)
        }
        let resumed = Locked(0)
        connection.onLinked { resumed.with { $0 += 1 } }
        let page = FakePage()
        connection.pageLink.attach(page)
        return Phone(connection: connection, statuses: statuses, page: page, nets: nets, resumed: resumed)
    }

    /// A second PC of the company beside the rig's.
    private func second(_ r: DirectRig, _ address: String) -> (FakeRelay.Pc, Paired) {
        let pc = FakeRelay.Pc(seed: Bytes(repeating: 0x33, count: 32), company: nil, device: 2, name: "Laptop")
        pc.peers.insert(Crypto.fingerprint(Crypto.ed25519Public(seed: Bytes(repeating: 0x11, count: 32))))
        let row = Pc(fingerprint: pc.fingerprint, publicKey: Crypto.b64url(pc.publicKey), name: "Laptop", deviceId: "dev_fakepc0000000002", addresses: [address])
        return (pc, Paired(relay: r.paired.relay, seed: r.paired.seed, deviceId: r.paired.deviceId, pcs: r.paired.pcs + [row]))
    }

    // MARK: the meeting server is off or hangs

    func testWithTheServerOffThePcInTheSameWifiServes() throws {
        let r = DirectRig(addresses: [address])
        r.relay.down = true
        r.direct.host(hosted, pc: r.pc)
        let phone = try start(r)
        defer { phone.connection.stop() }
        eventually(5, "connected directly without the server") { phone.said(self.directly) }
        XCTAssertEqual(phone.ping(), "Studio PC", "the phone's word reaches the PC")
        let heard = phone.page.frames.count
        r.direct.frameSides[0].peer.send(["event": "test", "data": [:] as JSONObject] as JSONObject)
        eventually(5, "and the PC's word reaches the page") { phone.page.frames.count > heard }
        let states = phone.page.states.count, dials = r.direct.attempts.count, resumed = phone.resumed.value
        Thread.sleep(forTimeInterval: 5) // the server is tried again meanwhile
        XCTAssertGreaterThan(r.relay.connects, 1)
        XCTAssertEqual(phone.page.states.count, states, "a failed try to reach the server is nothing to the page")
        XCTAssertEqual(phone.resumed.value, resumed)
        XCTAssertEqual(r.direct.attempts.count, dials, "a PC that is reached is not dialed again")
        XCTAssertTrue(phone.statuses.value.last?.hasPrefix("+") ?? false, "the last line still says connected")
        XCTAssertEqual(phone.ping(), "Studio PC")
    }

    func testWithTheServerOffAKnownPcInAnotherNetworkIsTriedToo() throws {
        let r = DirectRig(addresses: [address])
        r.relay.down = true
        r.direct.host(hosted, pc: r.pc)
        let phone = try start(r, own: "10.7.0.5") // a router between the two, or a VPN
        defer { phone.connection.stop() }
        eventually(8, "connected directly") { phone.said(self.directly) }
        XCTAssertEqual(phone.ping(), "Studio PC")
    }

    func testAServerThatNeverAnswersHoldsNothingUp() throws {
        for silent in [true, false] { // it takes the connection and says nothing; its address does not answer at all
            let r = DirectRig(addresses: [address])
            r.direct.host(hosted, pc: r.pc)
            let server: WebSocketConnector = silent ? SilentServer() : SlowServer(12)
            let phone = try start(r, server: server)
            defer { phone.connection.stop() }
            eventually(3, "connected directly while the server hangs (\(silent))") { phone.said(self.directly) }
            XCTAssertEqual(phone.ping(), "Studio PC")
        }
    }

    func testElsewhereAServerThatNeverAnswersIsWaitedForOnlyAMoment() throws {
        let r = DirectRig(addresses: [address])
        r.direct.host(hosted, pc: r.pc)
        let phone = try start(r, own: "10.7.0.5", server: SilentServer())
        defer { phone.connection.stop() }
        Thread.sleep(forTimeInterval: 1.5)
        XCTAssertEqual(r.direct.attempts.count, 0, "in another network nothing goes before the server")
        eventually(7, "then the known PC is dialed") { phone.said(self.directly) }
        XCTAssertEqual(phone.ping(), "Studio PC")
    }

    func testAChannelThatEndsWhileTheServerHangsComesBack() throws {
        let r = DirectRig(addresses: [address])
        r.direct.host(hosted, pc: r.pc)
        let phone = try start(r, server: SlowServer(14))
        defer { phone.connection.stop() }
        eventually(3, "connected directly") { phone.said(self.directly) }
        Thread.sleep(forTimeInterval: 0.5)
        r.direct.sockets[0].kill()
        eventually(8, "and again, with the server still hanging") { r.direct.sockets.count >= 2 && phone.connection.linkedCount == 1 }
        XCTAssertEqual(phone.ping(), "Studio PC")
    }

    func testWithoutTheServerAndThePcTheTriesKeepTheirPauses() throws {
        let r = DirectRig(addresses: [address])
        r.relay.down = true
        let phone = try start(r)
        defer { phone.connection.stop() }
        Thread.sleep(forTimeInterval: 8)
        XCTAssertGreaterThan(r.direct.attempts.count, 1, "the PC is tried again and again")
        XCTAssertLessThan(r.direct.attempts.count, 30, "but never in a tight loop")
        XCTAssertLessThan(r.relay.connects, 15)
        XCTAssertFalse(phone.statuses.value.contains { $0.hasPrefix("+") })
        r.direct.host(hosted, pc: r.pc) // it was switched on
        eventually(8, "connected without a touch") { phone.said(self.directly) }
    }

    func testAStrangerAtTheAddressLearnsNothingAndServesNobody() throws {
        let r = DirectRig(addresses: [address])
        r.relay.down = true
        r.direct.host(hosted, pc: r.pc, impostorSeed: Bytes(repeating: 0x77, count: 32))
        let phone = try start(r)
        defer { phone.connection.stop() }
        eventually(5, "the stranger was tried") { r.direct.peers.contains { $0.hello != nil } }
        Thread.sleep(forTimeInterval: 1.5)
        XCTAssertFalse(phone.statuses.value.contains { $0.hasPrefix("+") })
        XCTAssertEqual(phone.connection.linkedCount, 0)
        for peer in r.direct.peers { if let hello = peer.hello { XCTAssertNil(hello["rows"], "no word of the company goes to an address nobody vouched for") } }
    }

    func testStopEndsATryThatHangs() throws {
        let r = DirectRig(addresses: [address])
        let phone = try start(r, server: SilentServer())
        eventually(3, "the PC was dialed beside it") { r.direct.attempts.count >= 1 }
        phone.connection.stop()
        Thread.sleep(forTimeInterval: 2)
        let dials = r.direct.attempts.count
        r.direct.host(hosted, pc: r.pc)
        Thread.sleep(forTimeInterval: 3)
        XCTAssertEqual(r.direct.attempts.count, dials, "a stopped connection dials nobody")
    }

    // MARK: the meeting server is there

    func testAPcTheServerDoesNotListServes() throws {
        let r = DirectRig(addresses: [address])
        r.relay.removePcOnline(r.pc) // it has no way to the server, or is in another server's list
        r.direct.host(hosted, pc: r.pc)
        let phone = try start(r)
        defer { phone.connection.stop() }
        eventually(5, "connected directly") { phone.said(self.directly) }
        XCTAssertEqual(phone.ping(), "Studio PC")
        XCTAssertEqual(r.relay.peers.count, 0)
    }

    func testAnUnlistedPcThatComesLaterIsFoundWithoutATouch() throws {
        let r = DirectRig(addresses: [address])
        r.relay.removePcOnline(r.pc)
        let phone = try start(r)
        defer { phone.connection.stop() }
        eventually(5, "dialed once in vain") { r.direct.attempts.count >= 1 }
        Thread.sleep(forTimeInterval: 1)
        r.direct.host(hosted, pc: r.pc)
        eventually(20, "found by one of the next tries") { phone.said(self.directly) }
    }

    func testOfTwoPcsTheOneThatIsOnServesWithTheServerOff() throws {
        let r = DirectRig(addresses: [address])
        r.relay.down = true
        r.direct.failDelay = 1 // the first PC is off: its address stays silent
        let (laptop, both) = second(r, "http://192.168.1.21:47812")
        r.direct.host("192.168.1.21:47812", pc: laptop)
        let phone = try start(r, paired: both)
        defer { phone.connection.stop() }
        eventually(8, "the second one took the page") { phone.said("+Connected to Laptop directly.") }
        XCTAssertEqual(phone.ping(), "Laptop")
        let states = phone.page.states.count
        r.direct.host(hosted, pc: r.pc) // the first one is switched on
        eventually(20, "and is linked beside it") { phone.connection.linkedCount == 2 }
        XCTAssertEqual(phone.connection.pc, laptop.fingerprint, "the page stays where it is")
        XCTAssertEqual(phone.page.states.count, states)
    }

    func testThePageStaysOnTheDirectWayWhenTheServerGoesAway() throws {
        let r = DirectRig(addresses: [address])
        r.direct.host(hosted, pc: r.pc)
        let phone = try start(r)
        defer { phone.connection.stop() }
        eventually(10, "connected directly") { phone.said(self.directly) }
        eventually(5, "the server link stands") { r.relay.helloCount == 1 }
        Thread.sleep(forTimeInterval: 0.5)
        let states = phone.page.states.count, resumed = phone.resumed.value, lines = phone.statuses.value.count
        r.relay.down = true
        r.relay.killAllSockets()
        Thread.sleep(forTimeInterval: 4)
        XCTAssertEqual(phone.page.states.count, states, "the page hears nothing of it")
        XCTAssertEqual(phone.resumed.value, resumed)
        XCTAssertFalse(phone.statuses.value.dropFirst(lines).contains { $0.hasPrefix("-") }, "and no line says that the connection is gone")
        XCTAssertEqual(phone.ping(), "Studio PC")
        r.relay.down = false
        eventually(8, "the server is linked again") { r.relay.helloCount == 2 }
        Thread.sleep(forTimeInterval: 1)
        XCTAssertEqual(r.direct.sockets.count, 1, "over all of it one and the same channel")
        XCTAssertEqual(phone.page.states.count, states)
    }

    func testADirectChannelEndsTheShownDailyLimit() throws {
        let r = DirectRig(addresses: [address])
        r.relay.held = "quota"
        let phone = try start(r)
        defer { phone.connection.stop() }
        eventually(10, "legacy low-capacity fixture is linked") { phone.connection.linkedCount == 1 }
        phone.connection.limit(at: Clock.nowMs())
        eventually(10, "the limit is shown on the small tunnel") { phone.connection.linkedCount == 1 && phone.connection.limitUntil > 0 }
        r.direct.host(hosted, pc: r.pc)
        phone.connection.check()
        eventually(10, "directly") { phone.said(self.directly) }
        XCTAssertEqual(phone.connection.limitUntil, 0, "nothing of the page goes through the server now")
    }

    func testAfterAMissedTryTheNextOneComesSoonInThePcsOwnWifi() throws {
        let r = DirectRig(addresses: [address])
        let phone = try start(r)
        defer { phone.connection.stop() }
        eventually(10, "through the tunnel") { phone.said("+Connected to Studio PC.") }
        phone.connection.check()
        eventually(5, "the direct way was tried and missed") { r.direct.attempts.count >= 2 }
        Thread.sleep(forTimeInterval: 1.5)
        r.direct.host(hosted, pc: r.pc) // the PC woke up a moment later
        eventually(20, "the page goes direct without waiting half a minute") { phone.said(self.directly) }
    }

    // MARK: a late answer

    func testABusyPcKeepsItsChannel() throws {
        let r = DirectRig(addresses: [address])
        r.direct.host(hosted, pc: r.pc)
        let phone = try start(r)
        defer { phone.connection.stop() }
        eventually(10, "connected directly") { phone.said(self.directly) }
        eventually(5, "the enrolment asked and answered") { r.direct.frameSides.first?.enrolAsked == 1 }
        Thread.sleep(forTimeInterval: 0.3)
        let states = phone.page.states.count, resumed = phone.resumed.value
        r.direct.openDelay = 1.5 // whoever takes three seconds for a ping takes a new socket no faster
        r.direct.sockets[0].answerPings = false
        phone.connection.check()
        Thread.sleep(forTimeInterval: 3)
        XCTAssertFalse(r.direct.sockets[0].isClosed, "three seconds of silence end nothing")
        r.direct.sockets[0].answerPings = true
        XCTAssertEqual(phone.ping(), "Studio PC", "the answer comes now")
        Thread.sleep(forTimeInterval: 4)
        XCTAssertFalse(r.direct.sockets[0].isClosed, "the channel stayed")
        XCTAssertEqual(phone.connection.linkedCount, 1)
        XCTAssertEqual(phone.page.states.count, states, "and the page heard nothing")
        XCTAssertEqual(phone.resumed.value, resumed)
    }

    func testABusyServerKeepsItsLinkAndTheTunnel() throws {
        let r = DirectRig(addresses: [])
        let server = SlowServer(0, relay: r.relay)
        let phone = try start(r, server: server)
        defer { phone.connection.stop() }
        eventually(10, "through the tunnel") { phone.said("+Connected to Studio PC.") }
        eventually(5, "the enrolment asked and answered") { r.relay.frameSides.first?.enrolAsked == 1 }
        Thread.sleep(forTimeInterval: 0.3)
        let states = phone.page.states.count
        let socket = try XCTUnwrap(r.relay.lastSocket)
        server.seconds.with { $0 = 3 }
        socket.answerPings = false
        phone.connection.check()
        Thread.sleep(forTimeInterval: 3)
        XCTAssertFalse(socket.isClosed, "three seconds of silence end nothing")
        socket.answerPings = true // the server's own late answer: the PC's words come on another way and say nothing about the server
        XCTAssertEqual(phone.ping(), "Studio PC")
        Thread.sleep(forTimeInterval: 4)
        XCTAssertFalse(socket.isClosed, "the link stayed")
        XCTAssertEqual(r.relay.peers.count, 1, "with its tunnel")
        XCTAssertEqual(phone.page.states.count, states, "and the page heard nothing")
    }

    func testAServerThatStaysSilentIsReplacedAndTheDirectChannelStays() throws {
        let r = DirectRig(addresses: [])
        r.relay.rtcStatus = true // the channel is its own connection, as in the app (RTCLink): it does not end with the server's socket
        let phone = try start(r)
        defer { phone.connection.stop() }
        eventually(10, "connected directly") { phone.said(self.directly) }
        eventually(5, "the enrolment asked and answered") { r.relay.frameSides.first?.enrolAsked == 1 }
        Thread.sleep(forTimeInterval: 0.3)
        let states = phone.page.states.count, resumed = phone.resumed.value, lines = phone.statuses.value.count
        let socket = try XCTUnwrap(r.relay.lastSocket)
        socket.answerPings = false
        phone.connection.check()
        eventually(8, "a new server link took the silent one's place") { socket.isClosed && r.relay.helloCount == 2 }
        Thread.sleep(forTimeInterval: 1)
        XCTAssertEqual(r.relay.peers.count, 1, "over all of it one and the same channel")
        XCTAssertEqual(phone.connection.linkedCount, 1)
        XCTAssertEqual(phone.ping(), "Studio PC")
        XCTAssertEqual(phone.page.states.count, states, "and the page heard nothing")
        XCTAssertEqual(phone.resumed.value, resumed)
        XCTAssertFalse(phone.statuses.value.dropFirst(lines).contains { $0.hasPrefix("-") }, "no line says that the connection is gone")
    }

    // MARK: Wi-Fi to mobile data and back

    func testOutOfTheWifiTheTunnelTakesOverAndBackAtHomeTheDirectWay() throws {
        let r = DirectRig(addresses: [address])
        r.direct.host(hosted, pc: r.pc)
        let phone = try start(r)
        defer { phone.connection.stop() }
        eventually(10, "connected directly") { phone.said(self.directly) }
        eventually(5, "the enrolment asked and answered") { r.direct.frameSides.first?.enrolAsked == 1 }
        eventually(5, "the server link stands") { r.relay.helloCount == 1 }
        Thread.sleep(forTimeInterval: 0.3)
        phone.nets.with { $0 = [] } // mobile data: no network of its own, the PC's address leads nowhere
        r.direct.unhost(hosted)
        r.direct.sockets[0].answerPings = false
        phone.connection.check()
        eventually(8, "the tunnel serves") { phone.said("+Connected to Studio PC.") }
        XCTAssertEqual(phone.ping(), "Studio PC")
        let home = try net("192.168.1.5")
        let before = phone.statuses.value.count
        phone.nets.with { $0 = [home] }
        r.direct.host(hosted, pc: r.pc)
        phone.connection.check()
        eventually(8, "directly again") { phone.statuses.value.dropFirst(before).contains(self.directly) }
        XCTAssertEqual(phone.ping(), "Studio PC")
    }
}

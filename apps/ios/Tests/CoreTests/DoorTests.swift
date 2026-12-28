// Host tests of the question for a port (Door, OwnNets, PhoneConnection.upgrade): a page on the tunnel to a device without an address asks
// once and moves to the port it is told, hearing nothing of it; an empty answer, an older runtime, an address elsewhere and silence leave
// it on the tunnel; three questions without a link end the asking until the networks or the tunnel change; a small tunnel carries the
// question before anything of the page; a port that opens and stays silent holds nobody for long, nor does a clock that is set back or a
// second device that is online and silent.
// The Swift side of apps/android/test/relay/DoorTest.java. Never a real network.
import Foundation
import XCTest
@testable import AutarkCore

final class DoorTests: XCTestCase {
    private let hosted = "192.168.1.23:41234"
    private let onTunnel = "+Connected to Studio PC."
    private let directly = "+Connected to Studio PC directly."

    private func net(_ address: String, _ prefix: Int = 24) throws -> Net {
        let ip = try XCTUnwrap(Net.ipv4(Substring(address)))
        return try XCTUnwrap(Net(address: ip, prefix: prefix))
    }

    private func start(_ r: DirectRig, _ door: Door, steps: [Int64] = [60_000]) throws -> (PhoneConnection, Locked<[String]>) {
        try r.start { PhoneConnection(paired: $0, connector: $1, again: DirectAgain(steps: steps), door: door, stays: Replaced.Times(graceMs: 100), status: $2) }
    }

    private func answer(_ addresses: [String], forMs: Int = 20_000) -> JSONObject { ["addresses": addresses as [Any], "forMs": forMs] }

    /// The device answers every question with `addresses`; what it was asked, over all its channels.
    private func answering(_ r: DirectRig, _ addresses: [String]) -> Locked<[JSONObject]> {
        let asked = Locked([JSONObject]())
        let result = answer(addresses)
        r.pc.onPeer = { _, frames in
            frames.answers[Door.method] = { params in
                asked.with { $0.append(params) }
                return result
            }
        }
        return asked
    }

    /// The device hears the question and says nothing until `reply`.
    private func silent(_ r: DirectRig) { r.pc.onPeer = { _, frames in frames.hold.insert(Door.method) } }

    private func reply(_ frames: FakePcFrames, _ result: JSONObject) throws {
        let question = try XCTUnwrap(frames.calls.last { $0.method == Door.method })
        frames.peer.send(["id": question.id, "result": result])
    }

    private func nets(_ question: JSONObject?) -> [String] { (question?["nets"] as? [Any] ?? []).compactMap { $0 as? String } }

    // MARK: asked and linked

    func testAPageOnTheTunnelAsksOnceAndMovesToThePort() throws {
        let r = DirectRig(addresses: [])
        silent(r)
        r.direct.host(hosted, pc: r.pc)
        let home = try net("192.168.1.77")
        let (connection, statuses) = try start(r, Door(nets: { [home] }))
        defer { connection.stop() }
        let linked = Locked(0)
        connection.onLinked { linked.with { $0 += 1 } }
        let page = FakePage()
        connection.pageLink.attach(page)
        eventually(10, "the page works on the tunnel while the question is out") { statuses.value.contains(self.onTunnel) }
        eventually(5, "asked as soon as the tunnel stands") { r.relay.frameSides.first?.calls(Door.method).count == 1 }
        XCTAssertEqual(DirectRig.ping(connection), "Studio PC", "nothing waits for the answer")
        let question = r.relay.frameSides[0].calls(Door.method)[0]
        XCTAssertEqual(nets(question), ["192.168.1.0/24"])
        XCTAssertEqual(question.keys.sorted(), ["nets"])
        XCTAssertEqual(r.direct.attempts, [])
        let before = linked.value
        let states = page.states.count
        try reply(r.relay.frameSides[0], answer(["http://" + hosted]))
        eventually(3, "moved as soon as the answer came") { statuses.value.contains(self.directly) }
        eventually(5, "the tunnel ended after the direct channel stood") { r.relay.peers[0].pipe.isClosed }
        Thread.sleep(forTimeInterval: 0.3)
        XCTAssertEqual(r.direct.attempts, ["ws://" + hosted + "/peer/phone"])
        XCTAssertEqual(r.relay.frameSides[0].calls(Door.method).count, 1, "asked once")
        XCTAssertEqual(linked.value, before, "the page hears no resume")
        XCTAssertEqual(page.states.count, states, "and no link state")
        XCTAssertEqual(connection.linkedCount, 1)
        XCTAssertEqual(DirectRig.ping(connection), "Studio PC")
        XCTAssertEqual(r.direct.frameSides.first?.calls("ping").count, 1, "the frames take the port's link now")
        XCTAssertEqual(connection.paired.pcs.first?.addresses, [], "the address is not kept with the pairing")
        XCTAssertFalse(statuses.value.contains { $0.contains("192.168") }, "nor said")
    }

    /// The direct link ends: the page is back on the tunnel, and what happens next depends on how long the link held.
    private func dropsTheLink(calmMs: Int64) throws -> (questions: Int, dials: Int) {
        let r = DirectRig(addresses: [])
        let asked = answering(r, ["http://" + hosted])
        r.direct.host(hosted, pc: r.pc)
        let home = try net("192.168.1.77")
        let (connection, statuses) = try start(r, Door(nets: { [home] }, calmMs: calmMs))
        defer { connection.stop() }
        eventually(10, "linked at the port") { statuses.value.last == self.directly }
        r.direct.peers[0].close()
        eventually(10, "a new tunnel") { r.relay.peers.count == 2 }
        eventually(5, "the page works again") { statuses.value.last?.hasPrefix("+") == true && statuses.value.filter { $0 == self.onTunnel }.count == 2 }
        Thread.sleep(forTimeInterval: 1)
        return (asked.value.count, r.direct.attempts.count)
    }

    func testAfterTheLinkEndedTheTunnelIsBackAndAsksAgain() throws {
        let after = try dropsTheLink(calmMs: 0)
        XCTAssertEqual(after.questions, 2)
        XCTAssertEqual(after.dials, 2)
    }

    func testALinkThatEndedSoonIsAskedForOnTheStepsOnly() throws {
        let after = try dropsTheLink(calmMs: 60_000)
        XCTAssertEqual(after.questions, 1, "a Wi-Fi that drops each link must not move the page back and forth")
        XCTAssertEqual(after.dials, 1)
    }

    // MARK: no way

    func testAnEmptyAnswerLeavesThePageOnTheTunnel() throws {
        let r = DirectRig(addresses: [])
        let asked = answering(r, [])
        let home = try net("192.168.1.77")
        let (connection, statuses) = try start(r, Door(nets: { [home] }))
        defer { connection.stop() }
        eventually(10, "asked") { asked.value.count == 1 }
        Thread.sleep(forTimeInterval: 0.6)
        XCTAssertEqual(asked.value.count, 1, "the next question waits for its step")
        XCTAssertEqual(r.direct.attempts, [])
        XCTAssertEqual(statuses.value.last, onTunnel)
        XCTAssertFalse(r.relay.peers[0].pipe.isClosed)
        XCTAssertEqual(DirectRig.ping(connection), "Studio PC")
    }

    func testAnOlderRuntimeIsAskedOncePerTunnel() throws {
        let r = DirectRig(addresses: []) // FakePcFrames knows no direct.open: not_found, "Unknown method"
        let home = try net("192.168.1.77")
        let (connection, statuses) = try start(r, Door(nets: { [home] }), steps: [100])
        defer { connection.stop() }
        eventually(10, "asked") { r.relay.frameSides.first?.calls(Door.method).count == 1 }
        Thread.sleep(forTimeInterval: 0.8)
        XCTAssertEqual(r.relay.frameSides[0].calls(Door.method).count, 1, "no step asks it again")
        XCTAssertEqual(statuses.value.last, onTunnel)
        r.relay.closeTunnels()
        eventually(10, "the next tunnel may lead to a newer runtime") { r.relay.frameSides.count == 2 && r.relay.frameSides[1].calls(Door.method).count == 1 }
    }

    func testThreeQuestionsWithoutALinkEndTheAskingUntilTheNetworksOrTheTunnelChange() throws {
        let r = DirectRig(addresses: [])
        let asked = answering(r, [])
        let own = Locked([try net("192.168.1.77")])
        let other = try net("10.0.4.9")
        let (connection, _) = try start(r, Door(nets: { own.value }), steps: [100])
        defer { connection.stop() }
        eventually(10, "three questions") { asked.value.count == 3 }
        Thread.sleep(forTimeInterval: 0.8)
        XCTAssertEqual(asked.value.count, 3, "then no step asks")
        connection.check()
        Thread.sleep(forTimeInterval: 0.6)
        XCTAssertEqual(asked.value.count, 3, "a resume in the same networks changes nothing")
        own.with { $0 = [other] }
        eventually(5, "another network asks again") { asked.value.count == 6 }
        XCTAssertEqual(nets(asked.value.last), ["10.0.4.0/24"])
        Thread.sleep(forTimeInterval: 0.6)
        XCTAssertEqual(asked.value.count, 6, "three times there too")
        r.relay.closeTunnels()
        eventually(10, "a new tunnel asks again") { asked.value.count == 9 }
        Thread.sleep(forTimeInterval: 0.6)
        XCTAssertEqual(asked.value.count, 9)
        XCTAssertEqual(r.direct.attempts, [])
    }

    func testAPortThatDoesNotAnswerCountsAsATry() throws {
        let r = DirectRig(addresses: [])
        let asked = answering(r, ["http://" + hosted]) // nothing listens there (a Wi-Fi that keeps its guests apart)
        let home = try net("192.168.1.77")
        let (connection, statuses) = try start(r, Door(nets: { [home] }), steps: [100])
        defer { connection.stop() }
        eventually(10, "three questions, three dials") { asked.value.count == 3 && r.direct.attempts.count == 3 }
        Thread.sleep(forTimeInterval: 0.8)
        XCTAssertEqual(asked.value.count, 3)
        XCTAssertEqual(r.direct.attempts.count, 3)
        XCTAssertEqual(statuses.value.last, onTunnel)
        XCTAssertEqual(r.relay.peers.count, 1, "the tunnel stayed all the time")
    }

    /// The loop opens no other device while it waits for the port's handshake.
    func testAPortThatOpensAndStaysSilentHoldsTheLoopForThreeSecondsOnly() throws {
        let r = DirectRig(addresses: [])
        let asked = answering(r, ["http://" + hosted])
        r.direct.mute(hosted)
        let home = try net("192.168.1.77")
        let (connection, statuses) = try start(r, Door(nets: { [home] }))
        defer { connection.stop() }
        eventually(10, "the port is dialed") { r.direct.sockets.count == 1 }
        XCTAssertEqual(DirectRig.ping(connection), "Studio PC", "the page works on")
        eventually(8, "given up long before the 15 s of any other dial") { r.direct.sockets[0].isClosed }
        XCTAssertEqual(DirectRig.ping(connection), "Studio PC")
        XCTAssertEqual(asked.value.count, 1)
        XCTAssertEqual(statuses.value.last, onTunnel)
        XCTAssertEqual(r.relay.peers.count, 1, "the tunnel stayed all the time")
    }

    func testAnAddressOutsideTheAskedNetworksIsNotDialed() throws {
        let r = DirectRig(addresses: [])
        let asked = answering(r, ["http://192.168.2.23:41234"])
        r.direct.host("192.168.2.23:41234", pc: r.pc)
        let home = try net("192.168.1.77")
        let (connection, statuses) = try start(r, Door(nets: { [home] }))
        defer { connection.stop() }
        eventually(10, "asked") { asked.value.count == 1 }
        Thread.sleep(forTimeInterval: 0.6)
        XCTAssertEqual(r.direct.attempts, [])
        XCTAssertEqual(statuses.value.last, onTunnel)
    }

    func testWhatOfAnAnswerMayBeDialed() throws {
        let own = [try net("192.168.1.77"), try net("172.20.10.1", 28)]
        let good = "http://192.168.1.23:41234"
        for bad in ["http://192.168.2.23:41234", "http://172.20.10.16:41234", "http://8.8.8.8:41234",
                    "http://192.168.1.0:41234", "http://192.168.1.255:41234", "http://172.20.10.15:41234", "http://192.168.1.77:41234", "http://172.20.10.1:41234",
                    "https://192.168.1.23:41234", "ws://192.168.1.23:41234",
                    "http://192.168.1.23", "http://192.168.1.23:", "http://192.168.1.23:0", "http://192.168.1.23:70000", "http://192.168.1.23:+80",
                    "http://192.168.1.23:41234/x", "http://a@192.168.1.23:41234", "http://192.168.1.23:1:2", "http://192.168.001.23:41234",
                    "http://3232235799:41234", "http://phone.local:41234", "http://[fe80::1]:41234", " " + good, ""] {
            XCTAssertEqual(Door.addresses(answer([bad]), in: own), [], bad)
        }
        XCTAssertEqual(Door.addresses(answer([good, "http://172.20.10.14:5000"]), in: own), [good, "http://172.20.10.14:5000"])
        XCTAssertEqual(Door.addresses(["addresses": [7, good, good, NSNull()] as [Any]] as JSONObject, in: own), [good])
        let many = (1...6).map { "http://192.168.1.\($0):41234" }
        XCTAssertEqual(Door.addresses(answer(many), in: own), Array(many.prefix(4)))
        XCTAssertEqual(Door.addresses(answer([good]), in: []), [])
        for nothing in [nil, "x", ["addresses": good] as JSONObject, [:] as JSONObject] as [Any?] { XCTAssertEqual(Door.addresses(nothing, in: own), []) }
    }

    // MARK: nobody is asked

    func testWithoutANetworkOfItsOwnThePhoneAsksNothing() throws {
        let r = DirectRig(addresses: [])
        let asked = answering(r, ["http://" + hosted])
        let (connection, statuses) = try start(r, Door(nets: { [] }), steps: [100])
        defer { connection.stop() }
        eventually(10, "on the tunnel") { statuses.value.contains(self.onTunnel) }
        Thread.sleep(forTimeInterval: 0.6)
        XCTAssertEqual(asked.value.count, 0)
    }

    /// The tunnel stood over mobile data before the Wi-Fi did, and the loop comes round without a resume.
    func testANetworkThatComesLaterIsAskedWithOnce() throws {
        let r = DirectRig(addresses: [])
        let asked = answering(r, [])
        let own = Locked([Net]())
        let home = try net("192.168.1.77")
        let (connection, statuses) = try start(r, Door(nets: { own.value }))
        defer { connection.stop() }
        eventually(10, "on the tunnel") { statuses.value.contains(self.onTunnel) }
        connection.nudge()
        Thread.sleep(forTimeInterval: 0.4)
        XCTAssertEqual(asked.value.count, 0)
        own.with { $0 = [home] }
        connection.nudge()
        eventually(5, "asked with the first network") { asked.value.count == 1 }
        connection.nudge()
        Thread.sleep(forTimeInterval: 0.4)
        XCTAssertEqual(asked.value.count, 1, "the next question waits for its step")
    }

    func testADeviceWithAnAddressIsNotAsked() throws {
        let r = DirectRig(addresses: ["http://192.168.1.20:47812"])
        let asked = answering(r, ["http://" + hosted])
        let home = try net("192.168.1.77")
        let (connection, statuses) = try start(r, Door(nets: { [home] }), steps: [100])
        defer { connection.stop() }
        eventually(10, "on the tunnel") { statuses.value.contains(self.onTunnel) }
        eventually(5, "its own address is tried on the steps") { r.direct.attempts.count >= 3 }
        XCTAssertEqual(asked.value.count, 0)
        XCTAssertEqual(Set(r.direct.attempts), ["ws://192.168.1.20:47812/peer/phone"])
    }

    func testTheQuestionPassesBeforeThePersonAgreedToTheAi() {
        XCTAssertTrue(AiConsent(store: MemoryStore()).allows(Door.method), "it carries no content")
    }

    // MARK: the small tunnel

    func testASmallTunnelCarriesTheQuestionAndItsAnswerBeforeThePage() throws {
        let r = DirectRig(addresses: [])
        silent(r)
        r.relay.held = "quota"
        r.direct.host(hosted, pc: r.pc)
        let home = try net("192.168.1.77")
        let (connection, statuses) = try start(r, Door(nets: { [home] }, answerMs: 20_000))
        defer { connection.stop() }
        connection.onLinked { connection.pageLink.appCall("ping", [:], nil) } // what the app sends as soon as it can
        eventually(10, "asked") { r.relay.frameSides.first?.calls(Door.method).count == 1 }
        Thread.sleep(forTimeInterval: 0.6)
        let tunnel = r.relay.frameSides[0]
        XCTAssertEqual(tunnel.calls.map { $0.method }, [Door.method], "the server counts every frame: nothing else goes out")
        XCTAssertEqual(tunnel.enrolAsked, 0)
        XCTAssertFalse(statuses.value.contains { $0.hasPrefix("+") }, "the page waits")
        try reply(tunnel, answer(["http://" + hosted]))
        eventually(3, "the page starts on the direct way") { statuses.value.last == self.directly }
        eventually(5, "the page's frames take it") { r.direct.frameSides.first?.calls("ping").count == 1 }
        eventually(5, "the small tunnel ended") { r.relay.peers[0].pipe.isClosed }
        XCTAssertEqual(tunnel.calls.map { $0.method }, [Door.method])
        XCTAssertEqual(tunnel.enrolAsked, 0)
        XCTAssertFalse(statuses.value.contains(onTunnel))
    }

    func testAnEmptyAnswerGivesThePageTheSmallTunnelAtOnce() throws {
        let r = DirectRig(addresses: [])
        let asked = answering(r, [])
        r.relay.held = "quota"
        let home = try net("192.168.1.77")
        let (connection, statuses) = try start(r, Door(nets: { [home] }, answerMs: 30_000))
        defer { connection.stop() }
        eventually(5, "the page has the tunnel long before the time limit") { statuses.value.last == self.onTunnel }
        XCTAssertEqual(asked.value.count, 1)
        XCTAssertEqual(DirectRig.ping(connection), "Studio PC")
        XCTAssertEqual(r.relay.peers.count, 1)
    }

    func testASilentRuntimeDoesNotHoldThePage() throws {
        let r = DirectRig(addresses: [])
        silent(r)
        r.relay.held = "quota"
        let home = try net("192.168.1.77")
        let (connection, statuses) = try start(r, Door(nets: { [home] }, answerMs: 700))
        defer { connection.stop() }
        eventually(10, "asked") { r.relay.frameSides.first?.calls(Door.method).count == 1 }
        XCTAssertFalse(statuses.value.contains { $0.hasPrefix("+") })
        eventually(4, "the page takes the tunnel when the time is up, long before the loop's own 15 s") { statuses.value.last == self.onTunnel }
        XCTAssertEqual(DirectRig.ping(connection), "Studio PC")
        XCTAssertEqual(r.relay.peers.count, 1)
    }

    /// Answer, dial and handshake share the one time limit.
    func testASilentPortDoesNotHoldThePageOnASmallTunnel() throws {
        let r = DirectRig(addresses: [])
        let asked = answering(r, ["http://" + hosted])
        r.direct.mute(hosted)
        r.relay.held = "quota"
        let home = try net("192.168.1.77")
        let (connection, statuses) = try start(r, Door(nets: { [home] }, answerMs: 2_000))
        defer { connection.stop() }
        eventually(10, "the port is dialed") { r.direct.sockets.count == 1 }
        eventually(2.6, "the page has the tunnel before the handshake's own 3 s") { statuses.value.last == self.onTunnel }
        XCTAssertEqual(DirectRig.ping(connection), "Studio PC")
        XCTAssertEqual(asked.value.count, 1)
        XCTAssertEqual(r.relay.peers.count, 1)
    }

    func testASmallTunnelThatEndsDuringTheQuestionIsReplaced() throws {
        let r = DirectRig(addresses: [])
        silent(r)
        r.relay.held = "quota"
        let home = try net("192.168.1.77")
        let (connection, statuses) = try start(r, Door(nets: { [home] }, answerMs: 60_000))
        defer { connection.stop() }
        eventually(10, "asked") { r.relay.frameSides.first?.calls(Door.method).count == 1 }
        r.relay.closeTunnels()
        eventually(10, "asked on the next one") { r.relay.frameSides.count == 2 && r.relay.frameSides[1].calls(Door.method).count == 1 }
        try reply(r.relay.frameSides[1], answer([]))
        eventually(5, "the page has it") { statuses.value.last == self.onTunnel }
    }

    /// An answer at the last moment: the page has the tunnel, then the port gets the time of any other dial.
    func testALateAnswerIsDialedWithItsFullTime() throws {
        let r = DirectRig(addresses: [])
        silent(r)
        r.relay.held = "quota"
        r.direct.host(hosted, pc: r.pc)
        r.direct.openDelay = 1
        let home = try net("192.168.1.77")
        let (connection, statuses) = try start(r, Door(nets: { [home] }, answerMs: 3_000))
        defer { connection.stop() }
        eventually(10, "asked") { r.relay.frameSides.first?.calls(Door.method).count == 1 }
        Thread.sleep(forTimeInterval: 2.4)
        XCTAssertFalse(statuses.value.contains { $0.hasPrefix("+") }, "the page still waits")
        try reply(r.relay.frameSides[0], answer(["http://" + hosted]))
        eventually(5, "the port opens after a second") { statuses.value.last == self.directly }
        XCTAssertEqual(statuses.value.filter { $0.hasPrefix("+") }, [onTunnel, directly], "the page did not wait for the dial")
        XCTAssertEqual(r.relay.frameSides[0].calls(Door.method).count, 1, "asked once")
        XCTAssertEqual(r.direct.attempts.count, 1, "dialed once")
    }

    func testASmallTunnelThatEndsDuringTheDialIsReplacedAfterAPause() throws {
        let r = DirectRig(addresses: [])
        _ = answering(r, ["http://" + hosted])
        r.direct.mute(hosted)
        r.relay.held = "quota"
        let home = try net("192.168.1.77")
        let (connection, _) = try start(r, Door(nets: { [home] }, answerMs: 2_500))
        defer { connection.stop() }
        connection.front(false) // the longer pause: 1 s
        eventually(10, "the port is dialed") { r.direct.sockets.count == 1 }
        r.relay.closeTunnels()
        eventually(5, "the dial is over") { r.direct.sockets[0].isClosed }
        Thread.sleep(forTimeInterval: 0.5)
        XCTAssertEqual(r.relay.peers.count, 1, "not at once")
        eventually(5, "after its pause") { r.relay.peers.count == 2 }
    }

    /// The second PC counts as online and never answers: opening it would hold the loop for 10 s, and the page with it.
    func testASilentSecondDeviceDoesNotHoldThePage() throws {
        let company = FakeCompany(), relay = FakeRelay()
        let pc = FakeRelay.Pc(seed: Bytes(repeating: 0x22, count: 32), company: company)
        let laptop = FakeRelay.Pc(seed: Bytes(repeating: 0x27, count: 32), company: company, device: 4, name: "Laptop")
        pc.onPeer = { _, frames in frames.hold.insert(Door.method) }
        laptop.frozen = true
        relay.held = "quota"
        relay.addPc(pc)
        relay.addPc(laptop)
        let seed = Bytes(repeating: 0x11, count: 32), statuses = Locked([String]()), home = try net("192.168.1.77")
        let paired = Paired(relay: "wss://relay.test/autark", seed: Crypto.b64url(seed), deviceId: "dev_phone",
                            pcs: Paired.pcsOf([pc.attachRow, laptop.attachRow] as [Any]), company: company.membership(phoneSeed: seed))
        let connection = PhoneConnection(paired: paired, connector: CombinedConnector(relay: relay, direct: FakeDirect()), again: DirectAgain(steps: [60_000]),
                                         door: Door(nets: { [home] }, answerMs: 2_000)) { text, connected in statuses.with { $0.append((connected ? "+" : "-") + text) } }
        _ = try connection.start(port: 0, gate: "gate-secret", ui: UiFiles(source: MemoryUi([:])))
        defer { connection.stop() }
        eventually(10, "the first PC is asked") { relay.frameSides.first?.calls(Door.method).count == 1 }
        connection.nudge() // the loop comes round while the question is out
        Thread.sleep(forTimeInterval: 0.5)
        XCTAssertEqual(relay.openAttempts(to: laptop.fingerprint), 0, "the second one waits")
        eventually(4, "the page has the first PC when its time is up") { statuses.value.last == self.onTunnel }
        eventually(4, "then the second one is opened, long before the loop's own 15 s") { relay.openAttempts(to: laptop.fingerprint) == 1 }
        XCTAssertEqual(connection.pc, pc.fingerprint)
    }

    /// The company's laptop, which this phone does not pin, is asked while the pinned PC is offline; the PC is back before the answer.
    func testASmallTunnelToADeviceThatLeftTheOrderIsClosedNotTaken() throws {
        let company = FakeCompany(), relay = FakeRelay(), direct = FakeDirect()
        let pc = FakeRelay.Pc(seed: Bytes(repeating: 0x22, count: 32), company: company)
        let laptop = FakeRelay.Pc(seed: Bytes(repeating: 0x27, count: 32), company: company, device: 4, name: "Laptop")
        laptop.onPeer = { _, frames in frames.hold.insert(Door.method) }
        let none = answer([])
        pc.onPeer = { _, frames in frames.answers[Door.method] = { _ in none } }
        relay.held = "quota"
        relay.addPc(laptop)
        direct.host(hosted, pc: laptop)
        let seed = Bytes(repeating: 0x11, count: 32), statuses = Locked([String]()), home = try net("192.168.1.77")
        let paired = Paired(relay: "wss://relay.test/autark", seed: Crypto.b64url(seed), deviceId: "dev_phone",
                            pcs: Paired.pcsOf([pc.attachRow] as [Any]), company: company.membership(phoneSeed: seed))
        let connection = PhoneConnection(paired: paired, connector: CombinedConnector(relay: relay, direct: direct), again: DirectAgain(steps: [60_000]),
                                         door: Door(nets: { [home] }, answerMs: 60_000)) { text, connected in statuses.with { $0.append((connected ? "+" : "-") + text) } }
        _ = try connection.start(port: 0, gate: "gate-secret", ui: UiFiles(source: MemoryUi([:])))
        defer { connection.stop() }
        eventually(10, "the laptop is asked") { relay.frameSides.first?.calls(Door.method).count == 1 }
        relay.pcCameOnline(pc)
        eventually(10, "the page has the pinned PC") { statuses.value.last == self.onTunnel }
        try reply(relay.frameSides[0], answer(["http://" + hosted]))
        eventually(5, "the laptop's tunnel ended") { relay.peers[0].pipe.isClosed }
        XCTAssertEqual(direct.attempts, [], "its port is not dialed")
        XCTAssertEqual(connection.linkedCount, 1)
        XCTAssertEqual(statuses.value.last, onTunnel)
    }

    // MARK: Door alone

    /// No test can set the time of day back, so this shows that Door never reads it: its own clock is another one, and with a clock
    /// given by hand every time follows that.
    func testAClockThatIsSetBackDoesNotHoldThePage() throws {
        let before = Door.upMs()
        Thread.sleep(forTimeInterval: 0.05)
        XCTAssertGreaterThanOrEqual(Door.upMs() - before, 49)
        XCTAssertGreaterThan(Clock.nowMs() - Door.upMs(), 365 * 86_400_000, "not the time of day")
        XCTAssertLessThan(abs(Door().dialBy() - Door.upMs() - 4_500), 1_000, "what the app's Door counts on")
        let rig = try makeLinkRig(), home = try net("192.168.1.77"), clock = Locked<Int64>(1_000)
        let door = Door(nets: { [home] }, answerMs: 5_000, now: { clock.value })
        XCTAssertTrue(door.keep("fp", rig.channel))
        XCTAssertEqual(door.waitMs(), 5_000)
        clock.value = 5_999
        XCTAssertEqual(door.waitMs(), 1)
        XCTAssertEqual(door.through().count, 0, "the question is still out")
        clock.value = 6_000
        XCTAssertEqual(door.waitMs(), 0)
        XCTAssertEqual(door.through().map { $0.by }, [6_000], "the page gets the tunnel")
        XCTAssertFalse(door.keeps("fp"))
    }

    func testAnAnswerCountsForItsQuestionOnceAndOnlyWhileThePortIsOpen() throws {
        let rig = try makeLinkRig()
        let own = Locked([try net("192.168.1.77")])
        let other = [try net("10.0.4.9"), try net("192.168.1.77")]
        let answers = Locked([(Result<Any?, LinkRefusal>) -> Void]())
        let wakes = Locked(0)
        let door = Door(nets: { own.value }, answerMs: 60_000)
        door.connect(calls: { _, _, _, answer in answers.with { $0.append(answer) } }, wake: { wakes.with { $0 += 1 } })
        XCTAssertTrue(door.ask(rig.channel, due: false), "a new tunnel")
        XCTAssertFalse(door.ask(rig.channel, due: false))
        XCTAssertFalse(door.ask(rig.channel, due: true), "the first question is still out")
        own.with { $0 = other }
        XCTAssertTrue(door.ask(rig.channel, due: true), "other networks: asked again without its answer")
        let near = "http://" + hosted
        answers.value[0](.success(answer([near])))
        XCTAssertEqual(door.open(rig.channel), [], "the answer to the earlier question is passed over")
        XCTAssertEqual(wakes.value, 0)
        answers.value[1](.success(answer([near])))
        XCTAssertEqual(wakes.value, 1, "the loop looks again")
        XCTAssertEqual(door.open(rig.channel), [near])
        XCTAssertEqual(door.open(rig.channel), [], "dialed once")
        XCTAssertTrue(door.ask(rig.channel, due: true))
        answers.value[2](.success(answer([near], forMs: 50)))
        Thread.sleep(forTimeInterval: 0.2)
        XCTAssertEqual(door.open(rig.channel), [], "the port is closed by now")
    }

    // MARK: the phone's networks

    func testTheNetworksThisPhoneNames() throws {
        func face(_ name: String, _ address: String, _ mask: String, up: Bool = true) throws -> OwnNets.Face {
            OwnNets.Face(name: name, address: try XCTUnwrap(Net.ipv4(Substring(address))), mask: try XCTUnwrap(Net.ipv4(Substring(mask))), up: up)
        }
        let picked = OwnNets.pick([
            try face("lo0", "127.0.0.1", "255.0.0.0"), try face("pdp_ip0", "10.120.3.4", "255.255.255.255"), try face("utun3", "10.8.0.2", "255.255.255.0"),
            try face("ipsec0", "192.168.50.2", "255.255.255.0"), try face("awdl0", "192.168.60.2", "255.255.255.0"),
            try face("en0", "192.168.1.77", "255.255.255.0"), try face("en2", "169.254.10.1", "255.255.0.0"), try face("en3", "10.1.2.3", "255.255.255.0", up: false),
            try face("en4", "10.9.9.9", "255.0.255.0"), try face("bridge100", "172.20.10.1", "255.255.255.240")])
        XCTAssertEqual(picked.map { $0.text }, ["192.168.1.0/24", "172.20.10.0/28"], "Wi-Fi, cable and its own hotspot; never mobile data or a VPN")
        XCTAssertTrue(picked[1].contains(try XCTUnwrap(Net.ipv4("172.20.10.14"))))
        XCTAssertFalse(picked[1].contains(try XCTUnwrap(Net.ipv4("172.20.10.15"))), "everybody's address")
        XCTAssertTrue(try net("10.0.0.2", 31).contains(try XCTUnwrap(Net.ipv4("10.0.0.3"))), "a network of two has no such address")
        XCTAssertFalse(picked[1].contains(try XCTUnwrap(Net.ipv4("172.20.10.16"))))
        XCTAssertNil(Net(address: 0, prefix: 0), "a network that holds every address is none")
        for bad in ["1.2.3", "1.2.3.4.5", "1.2.3.256", "01.2.3.4", "1.2.3.", "a.b.c.d", "+1.2.3.4", ""] { XCTAssertNil(Net.ipv4(Substring(bad)), bad) }
    }
}

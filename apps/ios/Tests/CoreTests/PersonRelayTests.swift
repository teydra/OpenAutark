// Owns: the tests of the person's own connection to the meeting server (My ID): when it is dialled again, what a server hears that gives out no
// numbers, whose tunnels it takes and how long a message on them may be (PersonRelay, RelayPerson), and the handshake from either side
// (PeerSides). What a single tunnel or a socket in the own network takes is in PersonSmallTests. Never: the rounds for the number
// (PersonMeetingCaseTests), what is said on a line.
import Foundation
import XCTest
@testable import AutarkCore

final class PersonRelayTests: XCTestCase {
    private let minute: Int64 = 60_000
    private let server = TestServer(TestTime(TestPhone.begin))
    private var time: TestTime { server.time }

    // MARK: dialled again

    func testAServerThatIsDownIsAskedLessAndLessOften() throws {
        let a = try phones(server, 1)[0]
        server.down = true
        a.service.front(true)
        time.run(3 * minute)
        XCTAssertEqual(server.tries.prefix(8).map { $0 - TestPhone.begin }, [0, 1_000, 3_000, 7_000, 15_000, 31_000, 61_000, 91_000])
    }

    func testAConnectionThatBreaksComesBackWithItsLines() throws {
        let all = try phones(server, 2), (a, b) = (all[0], all[1])
        for one in all { one.service.front(true) }
        time.run(minute)
        let tries = server.tries.count
        server.breaks(try a.phone.me)
        time.run(0)
        XCTAssertFalse(try b.online(a))
        XCTAssertEqual(server.tries.count, tries)
        time.run(30_000)
        XCTAssertEqual(server.tries.count, tries + 1)
        XCTAssertTrue(try b.online(a))
        XCTAssertTrue(try a.online(b))
        XCTAssertEqual(server.tunnelsOpen, 1)
    }

    /// Two apps with one key would otherwise throw each other out for ever.
    func testAConnectionThatWasTakenOverIsInNoHurry() throws {
        let a = try phones(server, 1)[0]
        a.service.front(true)
        time.run(minute)
        let tries = server.tries.count
        server.breaks(try a.phone.me, "another connection of this device (4009)")
        time.run(15_000)
        XCTAssertEqual(server.tries.count, tries)
        time.run(2_000)
        XCTAssertEqual(server.tries.count, tries + 1)
    }

    func testAServerThatNeverRegistersIsGivenUpAndTriedAgain() throws {
        let a = try phones(server, 1)[0]
        server.silent = true
        a.service.front(true)
        time.run(29_000)
        XCTAssertEqual([server.tries.count, server.open], [1, 1])
        time.run(3_000)
        XCTAssertEqual([server.tries.count, server.open], [2, 1])
    }

    func testAServerWithoutNumbersHearsNotEvenAHello() throws {
        let a = try phones(server, 1)[0]
        server.numbers = false
        a.service.front(true)
        time.run(10 * minute)
        XCTAssertTrue(server.said.isEmpty)
        XCTAssertGreaterThan(server.tries.count, 5)
    }

    func testATunnelThatComesTooLateIsClosed() throws {
        let all = try phones(server, 2)
        server.opensAfter = 11_000
        for one in all { one.service.front(true) }
        time.run(10 * minute)
        XCTAssertFalse(try all[0].online(all[1]))
        XCTAssertLessThan(server.tunnelsOpen, 5)
        server.opensAfter = 0
        time.run(30 * minute)
        XCTAssertTrue(try all[0].online(all[1]))
        XCTAssertEqual(server.tunnelsOpen, 1, "none is left behind")
    }

    // MARK: whose tunnels it takes

    /// A connection of somebody who keeps to nothing but the server's words.
    private final class Knocker: RelayPerson {
        let seed = Crypto.random(32)
        var pub: Bytes { Crypto.ed25519Public(seed: seed) }
        private(set) var link: RelayLink!
        private(set) var came = [Tunnel]()
        private var pins = [(String, Bytes)]()

        init(_ server: TestServer) { link = RelayLink(person: self, publicKey: pub, connector: server) }

        func begins(_ pins: [Bytes]) throws {
            self.pins = pins.map { (Crypto.fingerprint($0), $0) }
            link.keep(self.pins)
            try link.begin(url: "ws://test")
        }
        func signs(_ text: String) -> String { Crypto.b64url(Crypto.sign(seed: seed, message: Crypto.utf8(text))) }
        func challenge(_ frame: JSONObject, on link: RelayLink) {
            let n = frame["n"] as? String ?? ""
            link.sendJson(["t": "hello", "v": 1, "pub": Crypto.b64url(pub), "sig": signs("wf-relay-v1|hello|" + n), "box": link.boxPub,
                           "boxSig": signs("wf-relay-v1|box|" + link.boxPub), "peers": pins.map(\.0), "findable": false])
        }
        func ready(on link: RelayLink) {}
        func incoming(_ tunnel: Tunnel, on link: RelayLink) { came.append(tunnel) }
        func presence(online: Bool) {}
        func down(reason: String) {}
    }

    private func meets(_ one: Knocker, _ two: Knocker) throws {
        try one.begins([two.pub])
        try two.begins([one.pub])
        time.run(0)
    }

    private func opens(_ from: Knocker, _ to: Knocker, signs: ((String) -> String)? = nil) -> Tunnel? {
        var opened: Tunnel?
        from.link.open(Crypto.fingerprint(to.pub), sign: signs ?? from.signs) { opened = $0 }
        time.run(0)
        return opened.flatMap { $0.isClosed ? nil : $0 }
    }

    func testAStrangerWhoKnowsTheDeviceGetsNoWordOutOfIt() throws {
        let a = try phones(server, 1)[0], one = Knocker(server)
        server.showsAll = true
        a.service.front(true)
        time.run(minute)
        try one.begins([try a.phone.me.bytes])
        time.run(1_000)
        XCTAssertTrue(one.link.online(fingerprint(try a.phone.me)), "a server that shows it to everybody")
        var opened: Tunnel?
        one.link.open(fingerprint(try a.phone.me), sign: one.signs) { opened = $0 }
        time.run(minute)
        XCTAssertEqual(try found(opened).isClosed, true)
        XCTAssertNil(server.carried[try a.phone.me.text])
        XCTAssertEqual(a.devices.count, 1)
    }

    func testAPinnedDeviceGetsTwoTunnelsAndNoThird() throws {
        let one = Knocker(server), two = Knocker(server)
        try meets(one, two)
        let first = opens(one, two)
        XCTAssertNotNil(first)
        XCTAssertNotNil(opens(one, two))
        XCTAssertNil(opens(one, two))
        XCTAssertEqual(two.came.count, 2)
        first?.close()
        time.run(0)
        XCTAssertNotNil(opens(one, two), "one that ended makes room")
    }

    func testATunnelNeedsTheSignatureOfThatDeviceOverThisConnection() throws {
        let one = Knocker(server), two = Knocker(server), other = Knocker(server)
        try meets(one, two)
        XCTAssertNil(opens(one, two) { other.signs($0) })
        XCTAssertNil(opens(one, two) { one.signs($0 + " ") })
        XCTAssertNil(opens(one, two) { _ in "" })
        XCTAssertTrue(two.came.isEmpty)
        XCTAssertNotNil(opens(one, two))
    }

    func testATunnelOfferedASecondTimeIsNotTaken() throws {
        let one = Knocker(server), two = Knocker(server)
        try meets(one, two)
        XCTAssertNotNil(opens(one, two))
        let offer = try found(server.offered.last)
        server.says(two.pub, offer.merging(["tid": 77]) { $1 })
        time.run(0)
        XCTAssertEqual(two.came.count, 1)
        XCTAssertEqual(server.said[Crypto.b64url(two.pub)]?.last?["t"] as? String, "close")
    }

    func testWhoeverIsNotPinnedAnyMoreLosesItsTunnels() throws {
        let one = Knocker(server), two = Knocker(server)
        try meets(one, two)
        let tunnel = try found(opens(one, two))
        two.link.keep([])
        time.run(0)
        XCTAssertTrue(tunnel.isClosed)
        XCTAssertNil(opens(one, two))
    }

    /// The same class carries a company's connection, and that one takes no tunnel from anybody.
    func testACompanysConnectionStillTakesNoTunnel() throws {
        let one = Knocker(server), seed = Crypto.random(32)
        let company = RelayLink(seed: seed, pins: [(Crypto.fingerprint(one.pub), one.pub)], connector: server, events: nil)
        try company.begin(url: "ws://test")
        try one.begins([company.publicKey])
        time.run(0)
        XCTAssertTrue(one.link.online(company.fingerprint))
        var opened: Tunnel?
        one.link.open(company.fingerprint, sign: one.signs) { opened = $0 }
        time.run(0)
        XCTAssertEqual(try found(opened).isClosed, true)
        XCTAssertTrue(company.openTunnels.isEmpty)
        XCTAssertEqual(server.said[Crypto.b64url(company.publicKey)]?.compactMap { $0["t"] as? String }, ["hello", "close"])
    }

    // MARK: small until proved

    func testThirtyTwoTunnelsWithLongFirstMessagesEndAndKeepNothing() throws {
        let two = Knocker(server), others = (0..<16).map { _ in Knocker(server) }
        try two.begins(others.map(\.pub))
        for one in others { try one.begins([two.pub]) }
        time.run(0)
        var opened = [Tunnel]()
        for one in others { for _ in 0..<2 { opened.append(try found(opens(one, two))) } }
        XCTAssertEqual(two.came.count, RelayOwn.most)
        for tunnel in opened { tunnel.sendBinary(Bytes(repeating: 7, count: 3 * Tunnel.chunk)) }
        time.run(0)
        XCTAssertTrue(two.came.allSatisfy { $0.isClosed && $0.joined == 0 })
        XCTAssertTrue(opened.allSatisfy { $0.isClosed })
        XCTAssertEqual(server.tunnelsOpen, 0)
        XCTAssertTrue(two.link.openTunnels.isEmpty)
        XCTAssertTrue(two.link.isUp, "the connection itself stands")
    }

    func testALongMessageBeforeTheProofEndsATunnelOnEitherSide() throws {
        let one = Knocker(server), two = Knocker(server)
        try meets(one, two)
        for dialled in [true, false] {
            let mine = try found(opens(one, two)), other = try found(two.came.last)
            let from = dialled ? other : mine, to = dialled ? mine : other
            from.sendText(String(repeating: "x", count: 4_096))
            time.run(0)
            XCTAssertFalse(to.isClosed)
            from.sendText(String(repeating: "x", count: 4_097))
            time.run(0)
            XCTAssertTrue(to.isClosed && from.isClosed, dialled ? "one it dialled" : "one that came in")
        }
    }

    /// Each side says the longest there can be with the proof just given.
    func testTheLongestListRightAfterTheProofArrivesOverATunnel() throws {
        let one = Knocker(server), two = Knocker(server), long = String(repeating: "x", count: 8 * 1024 * 1024 - 1_024)
        try meets(one, two)
        let tunnel = try found(opens(one, two)), knows = one.pub
        var lines = [StolenPhone.Line]()
        let says: (PeerChannel.Open) -> Void = { result in
            guard let channel = try? result.get() else { return }
            lines.append(StolenPhone.Line(channel))
            channel.send(["x": long])
        }
        PeerChannel.answer(try found(two.came.last), as: side(two.seed), knows: { $0 == knows }, says)
        PeerChannel.dial(tunnel, as: side(one.seed), to: two.pub, says)
        time.run(0)
        XCTAssertEqual(lines.count, 2)
        for line in lines { XCTAssertEqual((line.heard.first?["x"] as? String)?.utf8.count, long.utf8.count) }
    }

    /// The same class carries a company's connection, and its tunnels have one bound all along.
    func testACompanysTunnelsDoNotBeginSmall() {
        let company = RelayLink(seed: Crypto.random(32), pins: [], connector: server, events: nil)
        let tunnel = company.tunnel(1, "pc", sendKey: Crypto.random(32), receiveKey: Crypto.random(32))
        tunnel.receive([0, 0, 0, 1, 2] + Bytes(repeating: 1, count: Tunnel.chunk))
        XCTAssertFalse(tunnel.isClosed)
        XCTAssertEqual(tunnel.joined, Tunnel.chunk)
    }

    // MARK: the handshake from either side

    private func side(_ seed: Bytes, signs: Bytes? = nil) -> PeerSelf {
        PeerSelf(deviceId: "my-id", pub: Crypto.ed25519Public(seed: seed)) { Crypto.sign(seed: signs ?? seed, message: $0) }
    }

    /// Two sides over one pipe: what came of it for each, and the code each was closed with.
    private func shakes(_ dials: PeerSelf, to key: Bytes, _ answers: PeerSelf, knows: Bytes? = nil, twice: Bool = false) -> (dial: PeerChannel?, answer: PeerChannel?, codes: [Int?]) {
        let (one, two) = TestPipe.pair(time)
        var out: (dial: PeerChannel?, answer: PeerChannel?, codes: [Int?]) = (nil, nil, [])
        PeerChannel.answer(two, as: answers, knows: { $0 == knows ?? dials.pub }) { out.answer = try? $0.get() }
        PeerChannel.dial(twice ? Twice(one) : one, as: dials, to: key) { out.dial = try? $0.get() }
        time.run(0)
        out.codes = [one.code, two.code]
        return out
    }

    /// Says its first word two times, as a sender that got no answer yet.
    private final class Twice: LinkPipe {
        private let pipe: TestPipe
        private var first = true
        init(_ pipe: TestPipe) { self.pipe = pipe }
        func listen(_ listener: PipeListener) { pipe.listen(listener) }
        var isClosed: Bool { pipe.isClosed }
        func sendText(_ text: String) {
            pipe.sendText(text)
            if first { pipe.sendText(text) }
            first = false
        }
        func sendBinary(_ data: Bytes) { pipe.sendBinary(data) }
        func close() { pipe.close() }
        func close(code: Int) { pipe.close(code: code) }
        var direct: Bool { false }
        func probe() {}
        func checkAlive() {}
    }

    func testTheHandshakeGoesThroughOnlyBetweenTheTwoThatAreMeant() {
        let one = Crypto.random(32), two = Crypto.random(32), other = Crypto.random(32), key = Crypto.ed25519Public(seed: two)
        let good = shakes(side(one), to: key, side(two))
        XCTAssertTrue(good.dial != nil && good.answer != nil)
        let again = shakes(side(one), to: key, side(two), twice: true)
        XCTAssertTrue(again.dial != nil && again.answer != nil, "the same hello once more is no second beginning")

        let unknown = shakes(side(one), to: key, side(two), knows: Crypto.ed25519Public(seed: other))
        XCTAssertTrue(unknown.dial == nil && unknown.answer == nil)
        XCTAssertEqual(unknown.codes, [4003, nil])
        let forged = shakes(side(one, signs: other), to: key, side(two))
        XCTAssertNil(forged.answer, "it names a key it does not have")
        XCTAssertEqual(forged.codes[0], 4003)
        let wrong = shakes(side(one), to: key, side(other))
        XCTAssertTrue(wrong.dial == nil && wrong.answer == nil, "somebody else answered")
        XCTAssertEqual(wrong.codes, [nil, 4003])
        let posing = shakes(side(one), to: key, side(two, signs: other))
        XCTAssertTrue(posing.dial == nil && posing.answer == nil, "it answers with a key it does not have")
        let itself = shakes(side(two), to: key, side(two))
        XCTAssertTrue(itself.dial == nil && itself.answer == nil)
        XCTAssertEqual(itself.codes, [4000, nil])
    }
}

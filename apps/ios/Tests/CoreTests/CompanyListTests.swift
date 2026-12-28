// Host tests of "the phone's channels follow the company's PC list" (PhoneConnection.update, take, heard, Replaced, UseLink.attach): a PC
// that the list no longer names loses its channel at once, also with the meeting server off, one that is just being made and one that is
// only held for a running call too; nothing it says is heard, the page never moves there and it is not dialed again; a PC that stays
// keeps its very same channel. Never a real network.
import Foundation
import XCTest
@testable import AutarkCore

/// The phone's socket to a PC that speaks at once: right behind the phone's proof the PC says `words`, and the proof returns only once the
/// phone's end has read them all. The channel has no listener by then, so they wait for it, every time.
private final class EagerSocket: WebSocketLink {
    private let socket: PipeSocket
    private let pc: FakePcFrames
    private let words: [JSONObject]
    private let said: Locked<Bool>
    init(_ socket: PipeSocket, pc: FakePcFrames, words: [JSONObject], said: Locked<Bool>) {
        self.socket = socket
        self.pc = pc
        self.words = words
        self.said = said
    }

    func sendText(_ text: String) throws {
        try socket.sendText(text)
        guard let frame = try? Json.object(text), Json.str(frame, "t") == "auth",
              (try? pc.peer.authenticated.get(timeout: 2)) == true else { return }
        let all = socket.frames + words.count + 1
        for word in words { pc.peer.send(word) }
        pc.beat() // the last frame: once it is counted, every word before it was handed on
        let end = Date().addingTimeInterval(2)
        while socket.frames < all && Date() < end { Thread.sleep(forTimeInterval: 0.002) }
        said.value = socket.frames >= all
    }

    func start() { socket.start() }
    func sendBinary(_ data: Bytes) throws { try socket.sendBinary(data) }
    func ping() throws { try socket.ping() }
    func close() { socket.close() }
    func kill() { socket.kill() }
    var isClosed: Bool { socket.isClosed }
    var lastFrameAt: TimeInterval { socket.lastFrameAt }
    var frames: Int { socket.frames }
}

/// Passes connects on to `next`; one to `address` waits at the gate until the test opens it.
private final class GatedConnector: WebSocketConnector {
    let reached = Locked(false)
    let opened = Locked(false)
    /// What the PC at `address` says as soon as it knows the phone (EagerSocket); `said`: it did, before the channel had a listener.
    let firstWords = Locked([JSONObject]())
    let said = Locked(false)
    private let next: FakeDirect
    private let address: String
    init(_ next: FakeDirect, at address: String) { self.next = next; self.address = address }

    func connect(url: String, listener: WebSocketListener) throws -> WebSocketLink {
        try connect(url: url, listener: listener, options: .relay)
    }

    func connect(url: String, listener: WebSocketListener, options: WebSocketOptions) throws -> WebSocketLink {
        if url.contains(address) {
            reached.value = true
            let end = Date().addingTimeInterval(5)
            while !opened.value && Date() < end { Thread.sleep(forTimeInterval: 0.005) }
        }
        let link = try next.connect(url: url, listener: listener, options: options)
        let words = firstWords.value
        guard url.contains(address), !words.isEmpty, let at = next.sockets.firstIndex(where: { $0 === link }) else { return link }
        return EagerSocket(next.sockets[at], pc: next.frameSides[at], words: words, said: said)
    }
}

final class CompanyListTests: XCTestCase {
    private let studioAt = "192.168.1.20:47812"
    private let laptopAt = "192.168.1.21:47812"

    /// A phone in the Wi-Fi of its two PCs, the meeting server off, the page on the Studio PC.
    private struct Phone {
        let rig: DirectRig
        let laptop: FakeRelay.Pc
        let connection: PhoneConnection
        let statuses: Locked<[String]>
        let page: FakePage

        /// The places of a PC's sockets, oldest first.
        func places(_ name: String) -> [Int] { rig.direct.frameSides.enumerated().filter { $0.element.name == name }.map { $0.offset } }
        func sockets(_ name: String) -> [PipeSocket] { places(name).map { rig.direct.sockets[$0] } }
        func dials(_ address: String) -> Int { rig.direct.attempts.filter { $0.contains(address) }.count }
        var studioRow: Pc { rig.paired.pcs[0] }
    }

    /// `gated`: the Laptop's connect waits at the gate; otherwise the Laptop is linked beside the Studio PC.
    private func start(gated: Bool = false) throws -> (Phone, GatedConnector) {
        let r = DirectRig(addresses: ["http://" + studioAt])
        r.relay.down = true
        r.direct.host(studioAt, pc: r.pc)
        let laptop = FakeRelay.Pc(seed: Bytes(repeating: 0x33, count: 32), company: nil, device: 2, name: "Laptop")
        laptop.peers.insert(Crypto.fingerprint(Crypto.ed25519Public(seed: Bytes(repeating: 0x11, count: 32))))
        let row = Pc(fingerprint: laptop.fingerprint, publicKey: Crypto.b64url(laptop.publicKey), name: "Laptop", deviceId: "dev_fakepc0000000002", addresses: ["http://" + laptopAt])
        let both = Paired(relay: r.paired.relay, seed: r.paired.seed, deviceId: r.paired.deviceId, pcs: r.paired.pcs + [row])
        if gated { r.direct.host(laptopAt, pc: laptop) }
        let gate = GatedConnector(r.direct, at: laptopAt)
        gate.opened.value = !gated
        let connector = CombinedConnector(relay: r.relay, direct: gate)
        let home = Net(address: try XCTUnwrap(Net.ipv4(Substring("192.168.1.5"))), prefix: 24)
        let nets = [try XCTUnwrap(home)]
        let (connection, statuses) = try r.start { _, _, status in
            PhoneConnection(paired: both, connector: connector, again: DirectAgain(), door: Door(nets: { nets }), status: status)
        }
        let page = FakePage()
        connection.pageLink.attach(page)
        let phone = Phone(rig: r, laptop: laptop, connection: connection, statuses: statuses, page: page)
        eventually(5, "the page is on the Studio PC") { connection.pc == r.pc.fingerprint }
        if gated { return (phone, gate) }
        r.direct.host(laptopAt, pc: laptop) // it comes second, so the page is on the Studio PC for certain
        connection.check()
        eventually(8, "the Laptop is linked beside it") { connection.linkedCount == 2 }
        return (phone, gate)
    }

    /// The Studio PC goes too: the phone has nobody left, and in particular not the Laptop.
    private func neverToTheLaptop(_ phone: Phone, file: StaticString = #filePath, line: UInt = #line) {
        let dials = phone.dials(laptopAt)
        phone.rig.direct.unhost(studioAt)
        phone.sockets("Studio PC").last?.kill()
        Thread.sleep(forTimeInterval: 3)
        XCTAssertFalse(phone.statuses.value.contains { $0.hasPrefix("+Connected to Laptop") }, "the page never moved to the Laptop", file: file, line: line)
        XCTAssertNotEqual(phone.connection.pc, phone.laptop.fingerprint, "nor is it there now", file: file, line: line)
        XCTAssertEqual(phone.connection.linkedCount, 0, "no channel is left", file: file, line: line)
        XCTAssertEqual(phone.dials(laptopAt), dials, "the Laptop is not dialed again", file: file, line: line)
    }

    private func row(_ pc: FakeRelay.Pc, _ name: String, _ address: String) -> JSONObject {
        ["fingerprint": pc.fingerprint, "publicKey": Crypto.b64url(pc.publicKey), "name": name, "addresses": ["http://" + address] as [Any]]
    }

    /// A call and a live frame of the PC `name`.
    private func words(_ name: String) -> [JSONObject] {
        [["id": 1, "method": "test.first", "params": ["from": name] as JSONObject], ["event": "test.live", "data": ["from": name] as JSONObject]]
    }

    /// Whose `words` the app heard, in their order.
    private func listen(_ connection: PhoneConnection) -> Locked<[String]> {
        let heard = Locked([String]())
        connection.pageLink.serve("test.first") { params, reply in
            heard.with { $0.append("call " + (Json.str(params, "from") ?? "?")) }
            reply.result(nil)
        }
        connection.pageLink.onLive { event, data in
            if event == "test.live" { heard.with { $0.append("live " + (Json.str(data, "from") ?? "?")) } }
        }
        return heard
    }

    /// Whose live frame of `words` the page got; it gets one after the app's own listeners.
    private func lives(_ page: FakePage) -> [String] {
        page.frames.filter { Json.str($0, "event") == "test.live" }.map { Json.str($0["data"] as? JSONObject ?? [:], "from") ?? "?" }
    }

    func testAPcThatTheAttachAnswerNoLongerNamesLosesItsChannel() throws {
        let (phone, _) = try start()
        let connection = phone.connection
        defer { connection.stop() }
        guard let studio = phone.places("Studio PC").last, let laptop = phone.sockets("Laptop").last else { return XCTFail("both are linked") }
        let kept = phone.rig.direct.sockets[studio], count = phone.rig.direct.sockets.count, states = phone.page.states.count
        phone.rig.direct.frameSides[studio].attachPcs = [row(phone.rig.pc, "Studio PC", studioAt)]
        let use = UseLink(link: connection.pageLink, model: "iPhone17,1", screen: (1206, 2622))
        use.onPcs = { pcs in _ = connection.updatePcs(pcs) }
        use.start()
        defer { use.stop() }
        eventually(5, "the answer took the Laptop off the list") { connection.pcs.map { $0.fingerprint } == [phone.rig.pc.fingerprint] }
        eventually(3, "the Laptop's channel ended") { laptop.isClosed }
        Thread.sleep(forTimeInterval: 1)
        XCTAssertEqual(connection.linkedCount, 1)
        XCTAssertFalse(kept.isClosed, "the Studio PC keeps its very same channel")
        XCTAssertEqual(phone.rig.direct.sockets.count, count, "and nothing new was opened")
        XCTAssertEqual(phone.page.states.count, states, "the page heard nothing of it")
        XCTAssertEqual(DirectRig.ping(connection), "Studio PC")
        neverToTheLaptop(phone)
    }

    func testAPcThatLeavesTheListWhileItIsDialedServesNothing() throws {
        let (phone, gate) = try start(gated: true)
        let connection = phone.connection
        defer { connection.stop() }
        guard eventually(5, "the Laptop is being dialed", { gate.reached.value }) else { return }
        XCTAssertEqual(phone.sockets("Laptop").count, 0)
        XCTAssertNotNil(connection.updatePcs([phone.studioRow]), "the list changed")
        gate.opened.value = true
        guard eventually(5, "the dial went through all the same", { phone.sockets("Laptop").count == 1 }) else { return }
        XCTAssertEqual(try phone.rig.direct.peers[phone.places("Laptop")[0]].authenticated.get(timeout: 2), true, "up to a whole channel")
        eventually(3, "its channel ended at once") { phone.sockets("Laptop").allSatisfy { $0.isClosed } }
        Thread.sleep(forTimeInterval: 0.5)
        XCTAssertEqual(connection.linkedCount, 1, "only the Studio PC is linked")
        XCTAssertEqual(phone.sockets("Studio PC").count, 1)
        XCTAssertEqual(DirectRig.ping(connection), "Studio PC")
        neverToTheLaptop(phone)
    }

    func testWhatAPcSaidFirstIsNotHeardOnceItLeftTheList() throws {
        let (phone, gate) = try start(gated: true)
        let connection = phone.connection
        defer { connection.stop() }
        let heard = listen(connection)
        gate.firstWords.value = words("Laptop")
        guard eventually(5, "the Laptop is being dialed", { gate.reached.value }) else { return }
        XCTAssertNotNil(connection.updatePcs([phone.studioRow]), "the list changed")
        gate.opened.value = true
        guard eventually(5, "the Laptop spoke before its channel had a listener", { gate.said.value }) else { return }
        guard eventually(3, "its channel ended", { phone.sockets("Laptop").allSatisfy { $0.isClosed } }) else { return }
        guard let studio = phone.places("Studio PC").last else { return XCTFail("the Studio PC is linked") }
        for word in words("Studio PC") { phone.rig.direct.frameSides[studio].peer.send(word) }
        eventually(5, "the page heard the PC that stays") { lives(phone.page).contains("Studio PC") }
        XCTAssertEqual(heard.value, ["call Studio PC", "live Studio PC"], "the app heard the PC that stays, and only that one")
        XCTAssertEqual(lives(phone.page), ["Studio PC"], "and so did the page")
    }

    func testWhatAPcSaidFirstIsHeardWhenItStaysOrIsNamedAgain() throws {
        for again in [false, true] {
            let (phone, gate) = try start(gated: true)
            let connection = phone.connection
            defer { connection.stop() }
            let heard = listen(connection), both = connection.pcs, which = again ? "named again" : "it stays"
            gate.firstWords.value = words("Laptop")
            guard eventually(5, "the Laptop is being dialed, \(which)", { gate.reached.value }) else { return }
            if again {
                XCTAssertNotNil(connection.updatePcs([phone.studioRow]), "it left the list")
                XCTAssertNotNil(connection.updatePcs(both), "and is on it again")
            }
            gate.opened.value = true
            guard eventually(5, "the Laptop spoke before its channel had a listener, \(which)", { gate.said.value }) else { return }
            eventually(5, "the page heard it, \(which)") { lives(phone.page) == ["Laptop"] }
            XCTAssertEqual(heard.value, ["call Laptop", "live Laptop"], "the app heard every word, \(which)")
            eventually(3, "both are linked, \(which)") { connection.linkedCount == 2 }
            XCTAssertEqual(phone.sockets("Laptop").map { $0.isClosed }, [false], "on that very channel, \(which)")
        }
    }

    func testAChannelHeldForAPcThatLeavesTheListEndsToo() throws {
        let (phone, _) = try start()
        let connection = phone.connection
        defer { connection.stop() }
        guard let first = phone.places("Laptop").last, let studio = phone.sockets("Studio PC").last else { return XCTFail("both are linked") }
        let old = phone.rig.direct.sockets[first]
        Thread.sleep(forTimeInterval: 0.5) // the first words on a new channel are over: they would answer the question below
        old.answerPings = false
        connection.check()
        guard eventually(5, "a new channel was made beside the late one", { phone.places("Laptop").count == 2 }) else { return }
        let newer = phone.rig.direct.sockets[phone.places("Laptop")[1]]
        XCTAssertEqual(try phone.rig.direct.peers[phone.places("Laptop")[1]].authenticated.get(timeout: 2), true)
        Thread.sleep(forTimeInterval: 0.3)
        phone.rig.direct.frameSides[first].beat() // it was only busy: the old channel is alive, and held
        old.answerPings = true
        Thread.sleep(forTimeInterval: 0.3)
        XCTAssertFalse(old.isClosed, "held for what still runs on it")
        XCTAssertFalse(newer.isClosed)
        XCTAssertNotNil(connection.updatePcs([phone.studioRow]), "the list changed")
        eventually(3, "the channel in use ended") { newer.isClosed }
        eventually(3, "and the held one") { old.isClosed }
        XCTAssertFalse(studio.isClosed)
        XCTAssertEqual(DirectRig.ping(connection), "Studio PC")
    }

    func testAnOlderAttachAnswerThatComesLateChangesNothing() throws {
        let rig = try makeLinkRig()
        let studio = FakeRelay.Pc(seed: Bytes(repeating: 0x22, count: 32), company: nil)
        let laptop = FakeRelay.Pc(seed: Bytes(repeating: 0x33, count: 32), company: nil, device: 2, name: "Laptop")
        let one = [row(studio, "Studio PC", studioAt)], two = one + [row(laptop, "Laptop", laptopAt)]
        rig.frames.hold.insert("phoneUse.attach")
        rig.link.linked(rig.channel, pc: "Studio PC", otherPc: true)
        let use = UseLink(link: rig.link, model: "iPhone17,1", screen: (1206, 2622))
        let heard = Locked([[String]]())
        use.onPcs = { pcs in heard.with { $0.append(pcs.map { $0.name }) } }
        use.start()
        defer { use.stop() }
        eventually(5, "asked once") { rig.frames.calls("phoneUse.attach").count == 1 }
        rig.link.linked(rig.channel, pc: "Studio PC", otherPc: true) // the page took another way meanwhile: asked again
        eventually(5, "and again") { rig.frames.calls("phoneUse.attach").count == 2 }
        let ids = rig.frames.calls.filter { $0.method == "phoneUse.attach" }.map { $0.id }
        guard ids.count == 2 else { return }
        rig.pc.send(["id": ids[1], "result": ["pcs": one as [Any]] as JSONObject])
        eventually(5, "the newer answer counts") { heard.value == [["Studio PC"]] }
        rig.pc.send(["id": ids[0], "result": ["pcs": two as [Any]] as JSONObject])
        Thread.sleep(forTimeInterval: 0.5)
        XCTAssertEqual(heard.value, [["Studio PC"]], "the older one names the PCs of before")
        XCTAssertTrue(use.isLinked)
    }
}

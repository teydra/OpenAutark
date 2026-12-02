// Owns: the phone's direct way to a PC (F29) in this process, as Android's DirectRouteTest.java and ReconnectTest.java run it on a host
// JVM – a PC's addresses become ws(s)://…/peer/phone and survive storage; Route takes the first direct pipe that opens and closes the
// late ones; it falls back to the tunnel when no address answers, when the handshake over the direct pipe fails (another device on that
// address) or when the PC lists none; the real pinned handshake and encrypted frames run over DirectPipe against a stand-in of the PC's
// /peer/phone and the tunnel is never opened then; a PhoneConnection goes direct, falls back, upgrades a tunnel after check() (the page
// hears nothing), takes a PC's addresses from attach's answer and replaces a direct socket that stopped answering. The PC and the meeting server are
// stand-ins (TestSupport, DirectSupport); a real network, router, Wi-Fi or tailnet is not involved.
import XCTest
@testable import AutarkCore

final class DirectUrlTests: XCTestCase {
    func testUrlsOfAddresses() {
        XCTAssertEqual(DirectPipe.url("http://192.168.1.20:47812"), "ws://192.168.1.20:47812/peer/phone")
        XCTAssertEqual(DirectPipe.url("https://desk.tail1234.ts.net/"), "wss://desk.tail1234.ts.net/peer/phone")
        XCTAssertEqual(DirectPipe.url("HTTP://Desk.local:47812"), "ws://Desk.local:47812/peer/phone")
        XCTAssertEqual(DirectPipe.url("http://[2001:db8::7]:47812"), "ws://[2001:db8::7]:47812/peer/phone")
        XCTAssertEqual(DirectPipe.url("http://100.64.0.7"), "ws://100.64.0.7/peer/phone")
        XCTAssertNil(DirectPipe.url("relay:abc"))
        XCTAssertNil(DirectPipe.url("ftp://h:1"))
        XCTAssertNil(DirectPipe.url("http://u:p@h:1"))
        XCTAssertNil(DirectPipe.url("http://h:99999"))
        XCTAssertNil(DirectPipe.url("http://h:12x"))
        XCTAssertNil(DirectPipe.url("http://"))
        XCTAssertNil(DirectPipe.url("http://[::1"))
        XCTAssertNil(DirectPipe.url("http://a b:1"))
        XCTAssertNil(DirectPipe.url("http://" + String(repeating: "a", count: 300)))
        XCTAssertNil(DirectPipe.url(nil))
    }

    /// The addresses of a PC are kept with it (storage JSON) – at most 8 usable ones, in the PC's order.
    func testStoredAddresses() throws {
        let pub = Crypto.ed25519Public(seed: Crypto.newSeed())
        var given: [Any] = ["http://203.0.113.7:47812", "http://192.168.1.20:47812", "relay:abc", "http://192.168.1.20:47812"]
        for i in 0..<10 { given.append("http://10.0.0.\(i):47812") }
        let row: JSONObject = ["fingerprint": Crypto.fingerprint(pub), "publicKey": Crypto.b64url(pub), "name": "Desk", "deviceId": "dev_desk", "addresses": given]
        let pcs = Paired.pcsOf([row])
        XCTAssertEqual(pcs.count, 1)
        XCTAssertEqual(pcs[0].addresses.count, 8, "at most 8, invalid and repeated ones skipped")
        XCTAssertEqual(pcs[0].addresses.first, "http://203.0.113.7:47812")
        XCTAssertFalse(pcs[0].addresses.contains("relay:abc"))
        let paired = Paired(relay: "wss://relay.test", seed: Crypto.b64url(Crypto.newSeed()), deviceId: "dev_phone", pcs: pcs)
        XCTAssertEqual(Paired.pcsOf(try Json.parse(paired.pcsJson))[0].addresses, pcs[0].addresses, "the addresses survive storage")
        let old = Paired.pcsOf([["fingerprint": Crypto.fingerprint(pub), "publicKey": Crypto.b64url(pub), "name": "Desk"] as JSONObject])[0]
        XCTAssertTrue(old.addresses.isEmpty)
        XCTAssertFalse(Paired(relay: "r", seed: "s", deviceId: "d", pcs: [old]).pcsJson.contains("addresses"), "a PC without addresses stays as it was stored")
    }
}

final class RouteTests: XCTestCase {
    private func after(_ ms: Int, _ pipe: LinkPipe) -> Route.Opener { { Thread.sleep(forTimeInterval: Double(ms) / 1000); return pipe } }
    private func failing(_ ms: Int) -> Route.Opener { { Thread.sleep(forTimeInterval: Double(ms) / 1000); throw AutarkError("refused") } }

    /// The first pipe that opens wins; a slower one is closed when it opens; a failing one does not matter.
    func testTheFirstThatOpensWins() {
        let slow = FakePipe("slow", direct: true), fast = FakePipe("fast", direct: true)
        let start = Date()
        let won = Route.first([after(800, slow), after(20, fast), failing(5)], windowMs: 3_000)
        XCTAssertTrue(won === fast, "the first pipe that opens wins")
        XCTAssertLessThan(Date().timeIntervalSince(start), 0.7, "at once, not after the slow one")
        eventually(5, "the later pipe closed as it opened") { slow.isClosed }
        XCTAssertFalse(fast.isClosed)
        let all = Date()
        XCTAssertNil(Route.first([failing(5), failing(10)], windowMs: 3_000))
        XCTAssertLessThan(Date().timeIntervalSince(all), 1.5, "every address failing ends the wait at once")
    }

    /// Nothing within the window: nil after the window; a pipe opening later is closed.
    func testNothingWithinTheWindow() {
        let late = FakePipe("late", direct: true)
        let start = Date()
        XCTAssertNil(Route.first([after(900, late)], windowMs: 200))
        let took = Date().timeIntervalSince(start)
        XCTAssertGreaterThanOrEqual(took, 0.19)
        XCTAssertLessThan(took, 0.8)
        eventually(5, "a pipe opening after the window is closed") { late.isClosed }
    }

    func testFallsBackToTheTunnel() throws {
        let tunnels = Locked(0)
        let tunnel: Route.Opener = { tunnels.with { $0 += 1 }; return FakePipe("tunnel", direct: false) }
        let named: (LinkPipe) throws -> String = { ($0 as! FakePipe).name }
        XCTAssertEqual(try Route.open(direct: [after(10, FakePipe("direct", direct: true))], windowMs: 500, tunnel: tunnel, handshake: named), "direct")
        XCTAssertEqual(tunnels.value, 0, "a direct address that answers is used, the tunnel never opened")
        XCTAssertEqual(try Route.open(direct: [failing(5)], windowMs: 500, tunnel: tunnel, handshake: named), "tunnel")
        XCTAssertEqual(tunnels.value, 1, "no direct answer: the tunnel")
        let stranger = FakePipe("stranger", direct: true)
        let refusing: (LinkPipe) throws -> String = { pipe in if pipe.direct { throw AutarkError("This is not the paired device.") }; return (pipe as! FakePipe).name }
        XCTAssertEqual(try Route.open(direct: [after(5, stranger)], windowMs: 500, tunnel: tunnel, handshake: refusing), "tunnel")
        XCTAssertTrue(stranger.isClosed)
        XCTAssertEqual(tunnels.value, 2, "a failed handshake on the direct pipe closes it and takes the tunnel")
        XCTAssertEqual(try Route.open(direct: [], windowMs: 500, tunnel: tunnel, handshake: named), "tunnel")
        XCTAssertEqual(tunnels.value, 3, "a PC without addresses: the tunnel at once")
        XCTAssertThrowsError(try Route.open(direct: [failing(5)], windowMs: 300, tunnel: nil, handshake: named)) // direct only (the upgrade after a resume)
        XCTAssertEqual(tunnels.value, 3, "direct only throws and opens no tunnel")
        XCTAssertThrowsError(try Route.open(direct: [after(5, FakePipe("x", direct: true))], windowMs: 300, tunnel: nil, handshake: { (_: LinkPipe) throws -> String in throw AutarkError("handshake failed") })) {
            XCTAssertEqual(($0 as? AutarkError)?.message, "handshake failed", "direct only reports why the handshake failed")
        }
    }
}

final class DirectPipeTests: XCTestCase {
    /// The real handshake and encrypted frames run over DirectPipe against a stand-in of the PC's /peer/phone; the tunnel stays shut.
    func testTheHandshakeAndFramesRunOverTheDirectPipe() throws {
        let pc = FakeRelay.Pc(seed: Bytes(repeating: 0x22, count: 32), company: nil)
        let direct = FakeDirect()
        direct.host("127.0.0.1:47812", pc: pc)
        let tunnels = Locked(0)
        let messages = BlockingQueue<JSONObject>()
        final class Listener: PeerListener {
            let messages: BlockingQueue<JSONObject>
            let closedFuture = Future<Bool>()
            init(_ messages: BlockingQueue<JSONObject>) { self.messages = messages }
            func message(_ message: JSONObject) { messages.offer(message) }
            func closed() { closedFuture.complete(true) }
        }
        let listener = Listener(messages)
        let seed = Bytes(repeating: 0x11, count: 32)
        let openers = DirectPipe.openers(["http://127.0.0.1:1", "http://127.0.0.1:47812"], connector: direct)
        XCTAssertEqual(openers.count, 2)
        let channel = try Route.open(direct: openers, windowMs: Route.directMs, tunnel: { tunnels.with { $0 += 1 }; throw AutarkError("no tunnel in this test") }) { pipe in
            try PeerChannel.connect(tunnel: pipe, seed: seed, deviceId: "dev_phone", pcPublicKey: pc.publicKey, listener: listener)
        }
        XCTAssertTrue(channel.direct)
        XCTAssertEqual(tunnels.value, 0, "the handshake ran over the direct pipe, no tunnel opened")
        XCTAssertEqual(direct.options.last, DirectPipe.options, "a short connect and 8 MiB frames")
        XCTAssertEqual(DirectPipe.options.connectTimeoutMs, 1_500)
        XCTAssertEqual(DirectPipe.options.maxMessage, 8 * 1024 * 1024 + 1024)
        let peer = direct.peers[0]
        XCTAssertEqual(try peer.authenticated.get(timeout: 5), true, "the PC saw the phone's key and its signed auth")
        // a call through the channel reaches the PC and its answer comes back encrypted
        channel.send(["id": 5, "method": "ping"] as JSONObject)
        let answer = messages.poll(timeout: 5)
        XCTAssertEqual(PageLink.id(answer?["id"]), 5)
        XCTAssertEqual((answer?["result"] as? JSONObject)?["pong"] as? Bool, true)
        peer.close()
        XCTAssertEqual(try listener.closedFuture.get(timeout: 5), true, "the PC closing the socket closes the channel")
        XCTAssertTrue(channel.isClosed)
    }

    func testAnotherKeyOnTheAddressFailsTheHandshake() {
        let pc = FakeRelay.Pc(seed: Bytes(repeating: 0x22, count: 32), company: nil)
        let direct = FakeDirect()
        direct.host("192.168.1.20:47812", pc: pc, impostorSeed: Bytes(repeating: 0x77, count: 32))
        XCTAssertThrowsError(try Route.open(direct: DirectPipe.openers(["http://192.168.1.20:47812"], connector: direct), windowMs: 1_500, tunnel: nil) { pipe in
            try PeerChannel.connect(tunnel: pipe, seed: Bytes(repeating: 0x11, count: 32), deviceId: "dev_phone", pcPublicKey: pc.publicKey, listener: nil)
        }) { XCTAssertEqual(($0 as? AutarkError)?.message, "This is not the paired device.") }
    }

    func testARefusedAddressFailsFastAndASilentOneWithinTheWindow() {
        let direct = FakeDirect()
        let started = Date()
        XCTAssertNil(Route.first(DirectPipe.openers(["http://127.0.0.1:9"], connector: direct), windowMs: 1_500))
        XCTAssertLessThan(Date().timeIntervalSince(started), 1.0, "a closed port fails at once")
        direct.failDelay = 3
        let silent = Date()
        XCTAssertNil(Route.first(DirectPipe.openers(["http://127.0.0.1:9"], connector: direct), windowMs: 400))
        XCTAssertLessThan(Date().timeIntervalSince(silent), 1.5, "a silent address costs the window, not its own timeout")
    }

    func testQuietSocketIsPingedAndADeadOneEnds() throws {
        let pc = FakeRelay.Pc(seed: Bytes(repeating: 0x22, count: 32), company: nil)
        let direct = FakeDirect()
        direct.host("192.168.1.20:47812", pc: pc)
        let pipe = try DirectPipe.open(url: "ws://192.168.1.20:47812/peer/phone", connector: direct)
        let socket = direct.sockets[0]
        final class Sink: PipeListener { var heardClosed = false; func message(_ data: Bytes, text: Bool) {}; func closed() { heardClosed = true } }
        let sink = Sink()
        pipe.listen(sink)
        pipe.checkAlive()
        XCTAssertEqual(socket.pings, 0, "a socket that was heard of lately is not pinged")
        socket.backdate(40)
        pipe.checkAlive()
        XCTAssertEqual(socket.pings, 1, "after 25 s of quiet checkAlive pings (URLSession hides the PC's own pings)")
        Thread.sleep(forTimeInterval: 2.5)
        XCTAssertFalse(pipe.isClosed, "a socket that answers stays")
        socket.answerPings = false
        pipe.probe()
        eventually(6, "a probe on a socket that does not answer ends it within seconds") { pipe.isClosed }
        eventually(3, "the listener heard it") { sink.heardClosed }
    }
}

final class DirectConnectionTests: XCTestCase {
    private struct Rig {
        let relay: FakeRelay
        let direct: FakeDirect
        let pc: FakeRelay.Pc
        let paired: Paired
        let connector: CombinedConnector
    }

    private let address = "http://192.168.1.20:47812"
    private let hosted = "192.168.1.20:47812"

    private func rig(addresses: [String]) -> Rig {
        let relay = FakeRelay()
        let direct = FakeDirect()
        let pc = FakeRelay.Pc(seed: Bytes(repeating: 0x22, count: 32), company: nil)
        let seed = Bytes(repeating: 0x11, count: 32)
        pc.peers.insert(Crypto.fingerprint(Crypto.ed25519Public(seed: seed))) // the PC pinned the phone when the person accepted
        relay.addPc(pc)
        let paired = Paired(relay: "wss://relay.test/autark", seed: Crypto.b64url(seed), deviceId: "dev_phoneaccepted0001",
                            pcs: [Pc(fingerprint: pc.fingerprint, publicKey: Crypto.b64url(pc.publicKey), name: "Studio PC", deviceId: "dev_fakepc0000000001", addresses: addresses)])
        return Rig(relay: relay, direct: direct, pc: pc, paired: paired, connector: CombinedConnector(relay: relay, direct: direct))
    }

    private func start(_ r: Rig, paired: Paired? = nil) throws -> (PhoneConnection, Locked<[String]>) {
        let statuses = Locked([String]())
        let connection = PhoneConnection(paired: paired ?? r.paired, connector: r.connector, status: { text, connected in statuses.with { $0.append((connected ? "+" : "-") + text) } })
        _ = try connection.start(port: 0, gate: "gate-secret", ui: UiFiles(source: MemoryUi([:])))
        return (connection, statuses)
    }

    /// One app call over the page's channel; the answering PC's name, or why not.
    private func ping(_ connection: PhoneConnection) -> String {
        let answer = Future<String>()
        connection.pageLink.appCall("ping", [:]) { result in
            if case .success(let value) = result { answer.complete((value as? JSONObject).flatMap { Json.str($0, "pc") } ?? "?") } else { answer.complete("refused") }
        }
        return (try? answer.get(timeout: 5)) ?? "no answer"
    }

    func testTheDirectAddressServesAndTheTunnelIsNeverOpened() throws {
        let r = rig(addresses: [address])
        r.direct.host(hosted, pc: r.pc)
        let (connection, statuses) = try start(r)
        defer { connection.stop() }
        eventually(10, "connected directly") { statuses.value.contains("+Connected to Studio PC directly.") }
        XCTAssertEqual(r.relay.peers.count, 0, "no tunnel was opened for the PC")
        XCTAssertEqual(connection.pc, r.pc.fingerprint)
        XCTAssertEqual(ping(connection), "Studio PC")
        XCTAssertEqual(r.direct.frameSides.first?.calls("ping").count, 1, "the call went over the direct socket")
    }

    func testWithoutAnAnswerTheTunnelServes() throws {
        let r = rig(addresses: [address])
        let (connection, statuses) = try start(r)
        defer { connection.stop() }
        eventually(10, "connected through the tunnel") { statuses.value.contains("+Connected to Studio PC.") }
        XCTAssertTrue(r.direct.attempts.contains("ws://192.168.1.20:47812/peer/phone"), "the address was tried first")
        XCTAssertEqual(r.relay.peers.count, 1)
        XCTAssertFalse(statuses.value.contains { $0.contains("directly") })
        XCTAssertEqual(ping(connection), "Studio PC")
    }

    func testAnotherDeviceOnTheAddressIsRefusedAndTheTunnelServes() throws {
        let r = rig(addresses: [address])
        r.direct.host(hosted, pc: r.pc, impostorSeed: Bytes(repeating: 0x77, count: 32)) // someone else's PC at the old address
        let (connection, statuses) = try start(r)
        defer { connection.stop() }
        eventually(10, "connected through the tunnel") { statuses.value.contains("+Connected to Studio PC.") }
        XCTAssertEqual(r.direct.peers.count, 1, "the impostor was tried (and failed the pinned handshake)")
        XCTAssertEqual(r.relay.peers.count, 1)
        XCTAssertEqual(ping(connection), "Studio PC")
    }

    func testCheckMovesAPageOnTheTunnelToTheDirectChannelAndThePageHearsNothing() throws {
        let r = rig(addresses: [address])
        let (connection, statuses) = try start(r)
        defer { connection.stop() }
        let linked = Locked(0)
        connection.onLinked { linked.with { $0 += 1 } }
        let page = FakePage()
        connection.pageLink.attach(page)
        eventually(10, "connected through the tunnel") { statuses.value.contains("+Connected to Studio PC.") }
        Thread.sleep(forTimeInterval: 0.4)
        let before = linked.value
        let states = page.states.count
        r.direct.host(hosted, pc: r.pc) // home Wi-Fi came back
        connection.check() // the app came forward
        eventually(10, "moved to the direct channel") { statuses.value.contains("+Connected to Studio PC directly.") }
        eventually(5, "the old tunnel ended") { r.relay.peers[0].pipe.isClosed }
        Thread.sleep(forTimeInterval: 0.3)
        XCTAssertEqual(linked.value, before, "a better way to the same PC is no move: the page hears no resume")
        XCTAssertEqual(page.states.count, states, "and no link state")
        XCTAssertEqual(connection.linkedCount, 1, "one pipe per PC: the direct socket replaced the tunnel")
        XCTAssertEqual(ping(connection), "Studio PC")
        XCTAssertEqual(r.direct.frameSides.first?.calls("ping").count, 1, "the frames take the direct channel now")
    }

    func testAttachsAnswerGivesTheAddressesAndTheNextCheckGoesDirect() throws {
        let r = rig(addresses: []) // paired before this PC had any address
        r.direct.host(hosted, pc: r.pc)
        r.relay.attachPcs = [["deviceId": "dev_fakepc0000000001", "name": "Studio PC", "fingerprint": r.pc.fingerprint, "publicKey": Crypto.b64url(r.pc.publicKey), "addresses": [address] as [Any]] as JSONObject]
        let (connection, statuses) = try start(r)
        defer { connection.stop() }
        let use = UseLink(link: connection.pageLink, model: "iPhone17,1", screen: (1206, 2622))
        let kept = Locked([[Pc]]())
        use.onPcs = { pcs in if let next = connection.updatePcs(pcs) { kept.with { $0.append(next.pcs) } } }
        use.start()
        defer { use.stop() }
        eventually(10, "connected through the tunnel first") { statuses.value.contains("+Connected to Studio PC.") }
        eventually(10, "the addresses arrived with attach's answer") { connection.pcs.first?.addresses == [self.address] }
        XCTAssertEqual(kept.value.last?.first?.addresses, [address], "the caller stores the list with its addresses")
        connection.check()
        eventually(15, "then directly") { statuses.value.contains("+Connected to Studio PC directly.") }
        XCTAssertEqual(connection.linkedCount, 1)
    }

    func testADirectSocketThatStoppedAnsweringIsReplaced() throws {
        let r = rig(addresses: [address])
        r.direct.host(hosted, pc: r.pc)
        let (connection, statuses) = try start(r)
        defer { connection.stop() }
        eventually(10, "connected directly") { statuses.value.contains("+Connected to Studio PC directly.") }
        // a phone paired before asks the device once to enrol: its answer is a frame, and a frame within the probe's 2 s proves the
        // socket alive – the silence starts after it
        eventually(5, "the enrolment asked and answered") { r.direct.frameSides.first?.enrolAsked == 1 }
        Thread.sleep(forTimeInterval: 0.3)
        r.direct.sockets[0].answerPings = false // Wi-Fi gone silently
        connection.check()
        eventually(15, "the dead socket was found and a new direct channel made") { r.direct.sockets.count >= 2 && connection.linkedCount == 1 && connection.pc != nil }
        eventually(10, "served again") { self.ping(connection) == "Studio PC" }
    }
}
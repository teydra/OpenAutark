// Owns: the tests that a line of My ID is small until the other side has proved its key (Tunnel, PeerChannel, PeerSides): how long a message may be
// before, that the longest list arrives right afterwards, and that a company's connection has the one bound it always had. In the own network
// PeerChannel holds it alone, because the system's socket keeps the bound it starts with (PersonNear.options, PersonSocketTests). The two tunnels over
// a meeting server are in PersonRelayTests. Never: what is said on a line.
import Foundation
import XCTest
@testable import AutarkCore

final class PersonSmallTests: XCTestCase {
    private let mega = 1024 * 1024

    // MARK: a tunnel

    /// What goes into one end comes out of the other at once.
    private final class Wire: TunnelLink {
        var to: Tunnel?
        private(set) var ended = false
        func send(_ frame: Bytes) { to?.receive(frame) }
        func close(_ tid: Int) { ended = true }
    }

    private final class Ear: PipeListener {
        private(set) var heard = [Int]()
        private(set) var over = false
        func message(_ data: Bytes, text: Bool) { heard.append(data.count) }
        func closed() { over = true }
    }

    private struct Pair {
        let from: Tunnel
        let to: Tunnel
        let ear: Ear
        let back: Wire
        var ended: Bool { ear.over && back.ended && to.isClosed && to.joined == 0 }
    }

    private func pair(small: Int?) -> Pair {
        let key = Crypto.random(32), other = Crypto.random(32), wire = Wire(), back = Wire(), ear = Ear()
        let from = Tunnel(tid: 7, peer: "a", link: wire, sendKey: key, receiveKey: other)
        let to = Tunnel(tid: 7, peer: "b", link: back, sendKey: other, receiveKey: key, small: small)
        wire.to = to
        to.listen(ear)
        return Pair(from: from, to: to, ear: ear, back: back)
    }

    private func text(_ count: Int) -> String { String(repeating: "x", count: count) }

    func testATunnelTakesNoLongerMessageBeforeTheProof() {
        let words = pair(small: PeerChannel.small)
        words.from.sendText(text(4_096))
        XCTAssertEqual(words.ear.heard, [4_096])
        XCTAssertFalse(words.to.isClosed)
        words.from.sendText(text(4_097))
        XCTAssertTrue(words.ended)
        XCTAssertEqual(words.ear.heard, [4_096])

        let bytes = pair(small: PeerChannel.small)
        bytes.from.sendBinary(Bytes(repeating: 1, count: 4_096))
        bytes.from.sendBinary(Bytes(repeating: 1, count: 4_097))
        XCTAssertTrue(bytes.ended)
        XCTAssertEqual(bytes.ear.heard, [4_096])
    }

    /// It comes in as many pieces as the sender likes; the one that would make it too long is not kept.
    func testALongMessageInPiecesEndsATunnelAtThePieceThatIsTooMuch() {
        let small = pair(small: PeerChannel.small), piece: Bytes = [0, 0, 0, 7, 2] + Bytes(repeating: 1, count: 1_000)
        for _ in 0..<4 { small.to.receive(piece) }
        XCTAssertEqual(small.to.joined, 4_000)
        XCTAssertFalse(small.to.isClosed)
        small.to.receive([0, 0, 0, 7, 2] + Bytes(repeating: 1, count: 97))
        XCTAssertTrue(small.ended)
        XCTAssertTrue(small.ear.heard.isEmpty)

        let long = pair(small: PeerChannel.small)
        long.to.receive([0, 0, 0, 7, 2] + Bytes(repeating: 1, count: Tunnel.chunk))
        XCTAssertTrue(long.ended)
    }

    func testAfterTheProofATunnelTakesALongList() {
        let one = pair(small: PeerChannel.small)
        one.from.sendText(text(300))
        one.to.proved()
        one.from.sendBinary(Bytes(repeating: 1, count: 8 * mega))
        XCTAssertEqual(one.ear.heard, [300, 8 * mega])
        XCTAssertFalse(one.to.isClosed)
        one.from.sendBinary(Bytes(repeating: 1, count: 8 * mega + 1_025))
        XCTAssertTrue(one.ear.over, "the bound of every tunnel")
    }

    func testACompanysTunnelHasOneBoundAllAlong() {
        let one = pair(small: nil)
        one.from.sendBinary(Bytes(repeating: 1, count: 8 * mega))
        one.from.sendText(text(5_000))
        XCTAssertEqual(one.ear.heard, [8 * mega, 5_000])
        XCTAssertFalse(one.to.isClosed)
    }

    // MARK: the handshake says when

    /// A pipe that writes down what was said on it and when it was told that the other side had proved its key. `adds`: so much longer it makes
    /// each message of the handshake; `long`: so long it makes it.
    private final class Watched: LinkPipe {
        private let pipe: LinkPipe
        private let adds: Int
        private let long: Int?
        private(set) var log = [String]()
        init(_ pipe: LinkPipe, adds: Int = 0, long: Int? = nil) { self.pipe = pipe; self.adds = adds; self.long = long }
        func listen(_ listener: PipeListener) { pipe.listen(listener) }
        var isClosed: Bool { pipe.isClosed }
        var direct: Bool { pipe.direct }
        func sendText(_ text: String) {
            var said = (try? Json.object(text)) ?? [:]
            log.append(said["t"] as? String ?? "?")
            if adds == 0 && long == nil { pipe.sendText(text); return }
            said["more"] = ""
            let more = long.map { $0 - Json.write(said).utf8.count } ?? adds
            said["more"] = String(repeating: "x", count: more)
            pipe.sendText(Json.write(said))
        }
        func sendBinary(_ data: Bytes) { pipe.sendBinary(data) }
        func close() { pipe.close() }
        func close(code: Int) { pipe.close(code: code) }
        func proved() { log.append("proved") }
    }

    private func side(_ seed: Bytes, signs: Bytes? = nil) -> PeerSelf {
        PeerSelf(deviceId: "my-id", pub: Crypto.ed25519Public(seed: seed)) { Crypto.sign(seed: signs ?? seed, message: $0) }
    }

    private func shakes(_ dials: PeerSelf, to key: Bytes, _ answers: PeerSelf, knows: Bytes, adds: (dial: Int, answer: Int) = (0, 0)) -> (dial: [String], answer: [String]) {
        let time = TestTime(TestPhone.begin), (one, two) = TestPipe.pair(time)
        let mine = Watched(one, adds: adds.dial), other = Watched(two, adds: adds.answer)
        PeerChannel.answer(other, as: answers, knows: { $0 == knows }) { _ in }
        PeerChannel.dial(mine, as: dials, to: key) { _ in }
        time.run(0)
        return (mine.log, other.log)
    }

    /// The side that dials has its pipe ready before its last word: the answer to that one may be the longest list there is.
    func testAPipeGrowsWithTheProofAndNotBefore() {
        let one = Crypto.random(32), two = Crypto.random(32), other = Crypto.random(32)
        let pub = Crypto.ed25519Public(seed: one), key = Crypto.ed25519Public(seed: two)
        let good = shakes(side(one), to: key, side(two), knows: pub)
        XCTAssertEqual(good.dial, ["hello", "proved", "auth"])
        XCTAssertEqual(good.answer, ["welcome", "proved"])
        let forged = shakes(side(one, signs: other), to: key, side(two), knows: pub)
        XCTAssertEqual(forged.answer, ["welcome"], "the last word was not signed with the key it names")
        let wrong = shakes(side(one), to: key, side(two, signs: other), knows: pub)
        XCTAssertEqual(wrong.dial, ["hello"], "the answer was not signed with the key it names")
        let unknown = shakes(side(one), to: key, side(two), knows: key)
        XCTAssertEqual(unknown.dial, ["hello"])
        XCTAssertEqual(unknown.answer, [])
    }

    /// The handshake has the bound by itself, whatever the pipe under it takes.
    func testALongMessageEndsAHandshakeOnEitherSide() {
        let one = Crypto.random(32), two = Crypto.random(32)
        let pub = Crypto.ed25519Public(seed: one), key = Crypto.ed25519Public(seed: two)
        func adds(_ dial: Int, _ answer: Int) -> (dial: [String], answer: [String]) {
            shakes(side(one), to: key, side(two), knows: pub, adds: (dial: dial, answer: answer))
        }
        let short = adds(1_000, 1_000)
        XCTAssertEqual(short.dial, ["hello", "proved", "auth"])
        XCTAssertEqual(short.answer, ["welcome", "proved"])
        let hello = adds(4_096, 0)
        XCTAssertEqual(hello.dial, ["hello"])
        XCTAssertEqual(hello.answer, [], "nobody answers it")
        let welcome = adds(0, 4_096)
        XCTAssertEqual(welcome.dial, ["hello"], "nobody goes on with it")
        XCTAssertEqual(welcome.answer, ["welcome"])
    }

    // MARK: the socket in the own network

    /// A socket as the system has it: a message longer than the bound it starts with ends it.
    private final class BoundSocket: WebSocketLink, PipeListener {
        private let pipe: TestPipe
        private weak var listener: WebSocketListener?
        private let most: Int
        private(set) var frames = 0
        private(set) var tooLong = 0
        init(_ pipe: TestPipe, _ listener: WebSocketListener, _ options: WebSocketOptions) {
            self.pipe = pipe
            self.listener = listener
            most = options.maxMessage
        }
        func start() { pipe.listen(self) }
        func sendText(_ text: String) throws { pipe.sendText(text) }
        func sendBinary(_ data: Bytes) throws { pipe.sendBinary(data) }
        func ping() throws {}
        func close() { pipe.close() }
        func close(code: Int) { pipe.close(code: code) }
        func kill() { pipe.close() }
        var isClosed: Bool { pipe.isClosed }
        var lastFrameAt: TimeInterval { 0 }

        func message(_ data: Bytes, text: Bool) {
            if data.count > most { tooLong += 1; pipe.close(); return }
            frames += 1
            if text { listener?.text(Crypto.string(data)) } else { listener?.binary(data) }
        }
        func closed() { listener?.closed("closed") }
    }

    private final class OwnNetwork: WebSocketConnector {
        private let time: TestTime
        private let answers: (TestPipe) -> Void
        private(set) var sockets = [BoundSocket]()
        init(_ time: TestTime, _ answers: @escaping (TestPipe) -> Void) { self.time = time; self.answers = answers }
        func connect(url: String, listener: WebSocketListener) throws -> WebSocketLink { throw AutarkError("not this way") }
        func connect(url: String, listener: WebSocketListener, options: WebSocketOptions) throws -> WebSocketLink {
            let (mine, other) = TestPipe.pair(time), socket = BoundSocket(mine, listener, options)
            sockets.append(socket)
            answers(other)
            return socket
        }
    }

    /// The way of PersonNear as the app has it: the queue's sockets, the options, a DirectPipe.
    private func way(_ net: OwnNetwork) -> PersonLinks.Way {
        let sockets = PersonSockets(inner: net, hears: { $0() })
        return { _ in { then in
            then(try? DirectPipe.over { try sockets.connect(url: "ws://192.168.1.21:50321/", listener: $0, options: PersonNear.options, gone: {}) })
        } }
    }

    private struct Dialled {
        let sockets: [BoundSocket]
        /// The first one had ended before anybody closed it.
        let ended: Bool
        let takes: Int
        let online: Bool
    }

    /// The office finds the phone in the own network. The phone's welcome is `welcome` bytes long (nil: as it is), and then it says its list, by
    /// `more` bytes longer than it is.
    private func dials(welcome: Int? = nil, more: Int = 0) throws -> Dialled {
        let net = TestNet(), all = try net.people(("office", nil), ("phone", "office"))
        let office = try found(all["office"]), phone = try found(all["phone"]), his = try office.me
        let other = StolenPhone(net, phone)
        var list = other.says(try other.list())
        if more > 0 { list["cards"] = ["x": text(more)] as JSONObject }
        let me = PeerSelf(deviceId: "my-id", pub: try phone.me.bytes) { try found(Crypto.fromB64url(try phone.speaker.sign($0))) }
        var line: PeerChannel?
        let near = OwnNetwork(net.time) { pipe in
            PeerChannel.answer(Watched(pipe, long: welcome), as: me, knows: { $0 == his.bytes }) { result in
                line = try? result.get()
                line?.send(list)
            }
        }
        let a = try LineSite(net, office, ways: [way(near)])
        a.links.reach()
        net.pass(3_000) // the device with the smaller fingerprint dials at once, the other one after two seconds
        let so = Dialled(sockets: near.sockets, ended: near.sockets.first?.isClosed == true, takes: a.takes, online: try a.online(phone))
        line?.close()
        net.settle()
        return so
    }

    /// The socket takes it, the channel does not: nothing of it is read, and the line is over.
    func testALongMessageBeforeTheProofEndsALineInTheOwnNetwork() throws {
        let most = try dials(welcome: 4_096)
        XCTAssertEqual(most.sockets.count, 1)
        XCTAssertEqual(most.takes, 1)
        XCTAssertFalse(most.ended)
        XCTAssertTrue(most.online)

        let long = try dials(welcome: 4_097), socket = try found(long.sockets.first)
        XCTAssertEqual(socket.frames, 1)
        XCTAssertEqual(socket.tooLong, 0)
        XCTAssertTrue(long.ended)
        XCTAssertEqual(long.takes, 0)
        XCTAssertFalse(long.online)
    }

    func testTheLongestListRightAfterTheProofArrivesInTheOwnNetwork() throws {
        let long = try dials(more: 8 * mega - 64 * 1024)
        XCTAssertEqual(long.sockets.count, 1)
        XCTAssertEqual(long.sockets.first?.tooLong, 0)
        XCTAssertEqual(long.takes, 1, "it was read")
        XCTAssertTrue(long.online)
    }
}

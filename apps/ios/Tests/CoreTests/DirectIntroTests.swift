import XCTest
@testable import AutarkCore

final class DirectIntroTests: XCTestCase {
    private let seed = Bytes(repeating: 11, count: 32)

    func testDescriptionRejectsOtherRoutesAndRemovesExtensions() throws {
        let s = FakeSocket.sdp("actpass")
        XCTAssertEqual(try DirectSDP.parse(s, offer: true), s)
        XCTAssertEqual(try DirectSDP.parse(s.replacingOccurrences(of: "typ host", with: "typ host generation 0 network-id 2"), offer: true), s)
        XCTAssertThrowsError(try DirectSDP.parse(s, offer: false))
        for (old, new) in [("udp", "tcp"), ("typ host", "typ relay"), ("5000 typ", "80 typ"),
                           ("a=mid:0", "a=mid:0\r\na=mid:0"), ("a=mid:0", "a=mid:0\r\nm=audio 9 RTP/AVP 0")] {
            XCTAssertThrowsError(try DirectSDP.parse(s.replacingOccurrences(of: old, with: new), offer: true))
        }
        for host in ["localhost", "0.0.0.0", "127.0.0.1", "169.254.1.1", "::ffff:127.0.0.1", "fe80::1", "::1", "ff02::1"] {
            XCTAssertThrowsError(try DirectSDP.parse(s.replacingOccurrences(of: "192.0.2.1", with: host), offer: true))
        }
    }

    func testFramingAndBounds() throws {
        var stream = DirectFrames(pairing: false)
        XCTAssertThrowsError(try stream.receive([0, 3], text: false))
        XCTAssertEqual(try stream.receive([123, 125], text: true), [123, 125])
        let data = Bytes(repeating: 29, count: DirectFrames.piece + 3)
        var pieces = [Bytes]()
        XCTAssertTrue(DirectFrames.send(data) { pieces.append($0); return true })
        XCTAssertEqual(pieces.map { $0.count }, [16_385, 4])
        XCTAssertNil(try stream.receive(pieces[0], text: false))
        XCTAssertEqual(try stream.receive(pieces[1], text: false), data)
        XCTAssertThrowsError(try stream.receive([1, 2], text: false))
        XCTAssertThrowsError(try stream.receive([2, 0], text: false))
        XCTAssertThrowsError(try stream.receive([1], text: true))
        var single = DirectFrames(pairing: true)
        XCTAssertThrowsError(try single.receive(Bytes(repeating: 0, count: 16_385), text: true))
        XCTAssertEqual(try single.receive([1], text: true), [1])
        XCTAssertThrowsError(try single.receive([0, 1], text: false))
    }

    func testSealedExchangeRenewsGrantButSendsNoBodyThroughServer() throws {
        let server = FakeRelay()
        let pc = FakeRelay.Pc(seed: Bytes(repeating: 22, count: 32), company: nil)
        pc.wakeHandler = { body, _ in ["echo": Json.str(body, "marker") ?? ""] }
        server.addPc(pc)
        let link = RelayLink(seed: seed, pins: [], connector: server, events: nil)
        try link.connect(url: "wss://relay.test/autark")
        defer { link.close() }
        let found = try XCTUnwrap(link.findKey(pc.publicKey))
        for marker in ["first-marker", "second-marker"] {
            let reply = try link.request(found, body: ["op": "wake", "marker": marker], timeoutMs: 2000)
            XCTAssertEqual(Json.str(reply, "echo"), marker)
        }
        let sent = server.controls.value
        XCTAssertEqual(sent.compactMap { Json.str($0, "t") }, ["hello", "find", "intro", "find", "intro"])
        for frame in sent where Json.str(frame, "t") == "intro" {
            XCTAssertEqual(Set(frame.keys), ["t", "ref", "to", "op", "sdp"])
            XCTAssertEqual(Json.str(frame, "sdp"), FakeSocket.sdp("actpass"))
        }
    }

    func testNoLegacyFallbackOrSubstitutedAnswer() throws {
        for old in [true, false] {
            let server = FakeRelay()
            server.directOnly = !old
            server.wrongAnswer = !old
            let pc = FakeRelay.Pc(seed: Bytes(repeating: 22, count: 32), company: nil)
            let link = RelayLink(seed: seed, pins: [(pc.fingerprint, pc.publicKey)], connector: server, events: nil)
            pc.peers.insert(link.fingerprint)
            server.addPc(pc)
            defer { link.close() }
            if old {
                XCTAssertThrowsError(try link.connect(url: "wss://relay.test/autark")) {
                    XCTAssertEqual($0 as? AutarkError, RelayLink.updateServer)
                }
                XCTAssertFalse(link.isUp)
                XCTAssertFalse(link.online(pc.fingerprint))
            } else {
                try link.connect(url: "wss://relay.test/autark")
                XCTAssertThrowsError(try link.open(pc.fingerprint))
            }
            XCTAssertEqual(server.controls.value.first?["directOnly"] as? Bool, true)
            XCTAssertTrue(server.peers.isEmpty)
            XCTAssertEqual(server.controls.value.compactMap { Json.str($0, "t") }, old ? ["hello"] : ["hello", "intro"])
        }
    }

    func testPinnedChannelOutlivesIntroducer() throws {
        let server = FakeRelay()
        server.rtcStatus = true
        let pc = FakeRelay.Pc(seed: Bytes(repeating: 22, count: 32), company: nil)
        let link = RelayLink(seed: seed, pins: [(pc.fingerprint, pc.publicKey)], connector: server, events: nil)
        pc.peers.insert(link.fingerprint)
        server.addPc(pc)
        try link.connect(url: "wss://relay.test/autark")
        let channel = try PeerChannel.connect(tunnel: link.open(pc.fingerprint), seed: seed, deviceId: "dev_phone", pcPublicKey: pc.publicKey, listener: nil)
        defer { channel.close() }
        server.killAllSockets()
        eventually(2, "server disconnected") { !link.isUp }
        XCTAssertFalse(channel.isClosed)
        XCTAssertTrue(channel.direct)
    }
}

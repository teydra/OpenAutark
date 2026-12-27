// Owns: the protocol pieces against stand-ins for the other device: Tunnel framing, the peer handshake and channel (PeerChannel vs the
// PC's side written from handshake.ts/channel.ts: link protocol 3, the hello's row) and the pairing request by code (RemotePair vs the
// PC's side from runtime/remote/requests.ts and shared/link/sas.ts: the certificate that proves the code, the sealed grant). In-process;
// a real PC and device are not involved.
import XCTest
@testable import AutarkCore

final class TunnelTests: XCTestCase {
    private final class Wire: TunnelLink {
        var other: Tunnel?
        var frames = [Bytes]()
        var closedTids = [Int]()
        func send(_ frame: Bytes) { frames.append(frame); other?.receive(frame) }
        func close(_ tid: Int) { closedTids.append(tid) }
    }
    private final class Collector: PipeListener {
        var messages = [(Bytes, Bool)]()
        var closedCount = 0
        func message(_ data: Bytes, text: Bool) { messages.append((data, text)) }
        func closed() { closedCount += 1 }
    }

    private func pair() -> (a: Tunnel, b: Tunnel, wireA: Wire, wireB: Wire, ca: Collector, cb: Collector) {
        let k1 = Crypto.random(32), k2 = Crypto.random(32)
        let wa = Wire(), wb = Wire()
        let a = Tunnel(tid: 0x01020304, peer: "b", link: wa, sendKey: k1, receiveKey: k2)
        let b = Tunnel(tid: 0x01020304, peer: "a", link: wb, sendKey: k2, receiveKey: k1)
        wa.other = b
        wb.other = a
        let ca = Collector(), cb = Collector()
        a.listen(ca)
        b.listen(cb)
        return (a, b, wa, wb, ca, cb)
    }

    func testBigBinaryMessageIsChunkedAndJoined() {
        let p = pair()
        let big = Bytes((0..<200_000).map { UInt8(truncatingIfNeeded: $0) })
        p.a.sendBinary(big)
        XCTAssertEqual(p.wireA.frames.count, 4) // 60 KiB chunks
        for (i, frame) in p.wireA.frames.enumerated() {
            XCTAssertEqual(Array(frame[0..<4]), [1, 2, 3, 4])
            XCTAssertEqual(frame[4], i < 3 ? 2 : 0, "MORE on all but the last chunk")
            XCTAssertLessThanOrEqual(frame.count, 5 + 60 * 1024)
        }
        XCTAssertEqual(p.cb.messages.count, 1)
        XCTAssertEqual(p.cb.messages[0].0, big)
        XCTAssertFalse(p.cb.messages[0].1)
    }

    func testEmptyAndExactChunkMessages() {
        let p = pair()
        p.a.sendBinary([])
        XCTAssertEqual(p.wireA.frames.count, 1)
        p.a.sendBinary(Bytes(repeating: 5, count: 60 * 1024))
        XCTAssertEqual(p.wireA.frames.count, 2)
        XCTAssertEqual(p.cb.messages.map { $0.0.count }, [0, 60 * 1024])
    }

    func testTextFramesAreSealedWithCounters() {
        let p = pair()
        p.a.sendText("one")
        p.a.sendText("two")
        XCTAssertEqual(p.cb.messages.map { Crypto.string($0.0) }, ["one", "two"])
        XCTAssertTrue(p.cb.messages.allSatisfy { $0.1 })
        XCTAssertEqual(p.wireA.frames[0][4], 1)
        XCTAssertEqual(p.wireA.frames[0].count, 5 + 3 + 16)
        // a replayed text frame does not open under the next counter: the tunnel ends
        p.b.receive(p.wireA.frames[0])
        XCTAssertTrue(p.b.isClosed)
        XCTAssertEqual(p.cb.closedCount, 1)
        XCTAssertEqual(p.wireB.closedTids, [0x01020304])
    }

    func testCloseTellsTheLinkOnceAndStopsSending() {
        let p = pair()
        p.a.close()
        p.a.close()
        XCTAssertEqual(p.wireA.closedTids, [0x01020304])
        XCTAssertEqual(p.ca.closedCount, 1)
        p.a.sendBinary([1])
        XCTAssertEqual(p.wireA.frames.count, 0)
    }

    func testTooLongMessageEndsTheTunnel() {
        let p = pair()
        let frame: Bytes = [1, 2, 3, 4, 2] + Bytes(repeating: 0, count: 60 * 1024)
        for _ in 0..<((8 * 1024 * 1024 + 1024) / (60 * 1024) + 2) { p.b.receive(frame) }
        XCTAssertTrue(p.b.isClosed)
    }
}

final class PeerChannelTests: XCTestCase {
    final class Collector: PeerListener {
        let lock = NSLock()
        var messages = [JSONObject]()
        var closedCount = 0
        func message(_ message: JSONObject) { lock.lock(); messages.append(message); lock.unlock() }
        func closed() { lock.lock(); closedCount += 1; lock.unlock() }
        var count: Int { lock.lock(); defer { lock.unlock() }; return messages.count }
        var closes: Int { lock.lock(); defer { lock.unlock() }; return closedCount }
    }

    let phoneSeed = Bytes(repeating: 0x11, count: 32)
    let pcSeed = Bytes(repeating: 0x22, count: 32)

    func testHandshakeAndEncryptedFramesBothWays() throws {
        let (phonePipe, pcPipe) = MemoryPipe.pair()
        let pc = FakePcPeer(pipe: pcPipe, seed: pcSeed, trustedPhone: Crypto.ed25519Public(seed: phoneSeed))
        let atPc = Locked([JSONObject]())
        pc.onMessage = { m in atPc.with { $0.append(m) } }
        let collector = Collector()
        let channel = try PeerChannel.connect(tunnel: phonePipe, seed: phoneSeed, deviceId: "dev_phone0000000000001", pcPublicKey: pc.publicKey, listener: collector)
        XCTAssertEqual(try pc.authenticated.get(timeout: 5), true)
        XCTAssertEqual(pc.helloPhone, "dev_phone0000000000001")
        XCTAssertEqual(Json.num(pc.hello ?? [:], "p", 0), 3, "the hello names link protocol 3: the one frame set")
        XCTAssertNil(pc.hello?["rows"], "no row: no rows field at all")
        XCTAssertEqual(channel.peerProtocol, 3)
        channel.send(["id": 1, "method": "ping"])
        channel.send(["id": -1, "method": "phoneUse.attach", "params": [:] as JSONObject])
        eventually(3, "PC frames") { atPc.value.count == 2 }
        XCTAssertEqual(atPc.value.map { Json.str($0, "method") }, ["ping", "phoneUse.attach"])
        pc.send(["id": 1, "result": ["pong": true] as JSONObject])
        pc.send(["t": "beat"])
        eventually(3, "phone frames") { collector.count == 2 }
        XCTAssertEqual(Json.num(collector.messages[0], "id", 0), 1)
        XCTAssertFalse(channel.direct)
        channel.close()
        XCTAssertTrue(channel.isClosed)
        XCTAssertEqual(collector.closes, 1)
    }

    func testTheHelloCarriesThePhonesRow() throws {
        let (phonePipe, pcPipe) = MemoryPipe.pair()
        let pc = FakePcPeer(pipe: pcPipe, seed: pcSeed, trustedPhone: nil)
        let row: JSONObject = ["device": ["key": Crypto.b64url(Crypto.ed25519Public(seed: phoneSeed))] as JSONObject, "by": "k", "sig": "s"]
        _ = try PeerChannel.connect(tunnel: phonePipe, seed: phoneSeed, deviceId: "dev_x", pcPublicKey: pc.publicKey, listener: nil, row: row)
        XCTAssertEqual(try pc.authenticated.get(timeout: 5), true)
        XCTAssertEqual((pc.hello?["rows"] as? [Any]).map { Json.write($0) }, Json.write([row] as [Any]), "rows: [row] – not in the transcript, a device from before ignores it")
    }

    func testAnOlderDeviceSaysItsProtocol() throws {
        let (phonePipe, pcPipe) = MemoryPipe.pair()
        let pc = FakePcPeer(pipe: pcPipe, seed: pcSeed, trustedPhone: nil, linkProtocol: 2)
        let channel = try PeerChannel.connect(tunnel: phonePipe, seed: phoneSeed, deviceId: "dev_x", pcPublicKey: pc.publicKey, listener: nil)
        XCTAssertEqual(channel.peerProtocol, 2, "the welcome's p is kept: below 3 the device speaks no frames (PhoneConnection tells the person)")
    }

    func testAnotherPcKeyIsRefused() {
        let (phonePipe, pcPipe) = MemoryPipe.pair()
        let pc = FakePcPeer(pipe: pcPipe, seed: pcSeed, trustedPhone: nil)
        _ = pc
        XCTAssertThrowsError(try PeerChannel.connect(tunnel: phonePipe, seed: phoneSeed, deviceId: "dev_x", pcPublicKey: Crypto.ed25519Public(seed: Bytes(repeating: 0x77, count: 32)), listener: nil)) { error in
            XCTAssertEqual((error as? AutarkError)?.message, "This is not the paired device.")
        }
        XCTAssertTrue(phonePipe.isClosed)
    }

    func testAPcThatDoesNotKnowThePhoneClosesTheHandshake() {
        let (phonePipe, pcPipe) = MemoryPipe.pair()
        let pc = FakePcPeer(pipe: pcPipe, seed: pcSeed, trustedPhone: Crypto.ed25519Public(seed: Bytes(repeating: 0x55, count: 32)))
        _ = pc
        XCTAssertThrowsError(try PeerChannel.connect(tunnel: phonePipe, seed: phoneSeed, deviceId: "dev_x", pcPublicKey: Crypto.ed25519Public(seed: pcSeed), listener: nil)) { error in
            XCTAssertEqual(error as? AutarkError, PeerChannel.turnedAway) // told apart from a device that says nothing
        }
    }

    func testReplayedFrameEndsTheChannel() throws {
        let (phonePipe, pcPipe) = MemoryPipe.pair()
        let pc = FakePcPeer(pipe: pcPipe, seed: pcSeed, trustedPhone: nil)
        let collector = Collector()
        let channel = try PeerChannel.connect(tunnel: phonePipe, seed: phoneSeed, deviceId: "dev_x", pcPublicKey: pc.publicKey, listener: collector)
        XCTAssertEqual(try pc.authenticated.get(timeout: 5), true)
        pc.send(["t": "beat"])
        eventually(3, "first message") { collector.count == 1 }
        let frame = pc.lastFrame
        XCTAssertEqual(frame.count > 24, true)
        channel.message(frame, text: false) // the same frame again: counter 0 is not above the last one seen
        XCTAssertTrue(channel.isClosed)
        XCTAssertEqual(collector.count, 1)
        XCTAssertEqual(collector.closes, 1)
    }

    func testTamperedFrameEndsTheChannel() throws {
        let (phonePipe, pcPipe) = MemoryPipe.pair()
        let pc = FakePcPeer(pipe: pcPipe, seed: pcSeed, trustedPhone: nil)
        let channel = try PeerChannel.connect(tunnel: phonePipe, seed: phoneSeed, deviceId: "dev_x", pcPublicKey: pc.publicKey, listener: nil)
        XCTAssertEqual(try pc.authenticated.get(timeout: 5), true)
        pc.send(["t": "beat"])
        eventually(3, "frame sent") { !pc.lastFrame.isEmpty }
        var frame = pc.lastFrame
        frame[frame.count - 1] ^= 1
        frame[7] = 5 // a fresh counter, so only the tag can fail
        channel.message(frame, text: false)
        XCTAssertTrue(channel.isClosed)
    }

    func testTextFrameAfterTheHandshakeEndsTheChannel() throws {
        let (phonePipe, pcPipe) = MemoryPipe.pair()
        let pc = FakePcPeer(pipe: pcPipe, seed: pcSeed, trustedPhone: nil)
        let channel = try PeerChannel.connect(tunnel: phonePipe, seed: phoneSeed, deviceId: "dev_x", pcPublicKey: pc.publicKey, listener: nil)
        XCTAssertEqual(try pc.authenticated.get(timeout: 5), true)
        pc.pipe.sendText("surprise")
        eventually(3, "channel closed") { channel.isClosed }
    }
}

final class RemotePairTests: XCTestCase {
    private let company = FakeCompany()
    private let phoneSeed = Bytes(repeating: 0x11, count: 32)

    private func remote(user: Int = 1) -> FakePcRemote { FakePcRemote(seed: Bytes(repeating: 0x22, count: 32), company: company, user: user) }

    /// The device as the meeting server's find shows it (its key, its certificate).
    private func found(_ remote: FakePcRemote) -> RelayLink.Found {
        RelayLink.Found(fingerprint: Crypto.fingerprint(remote.publicKey), publicKey: remote.publicKey, box: "", cert: Proofs.cert(remote.cert, key: remote.pubText))
    }

    private func make(_ remote: FakePcRemote, name: String? = "Test iPhone") -> RemotePair {
        RemotePair(transport: { body, _ in remote.handle(body) }, seed: phoneSeed, deviceId: "dev_phone00000000000001", name: name, digitsAlone: false)
    }

    func testBothScreensShowTheSameCodeAndAcceptGivesTheCompany() throws {
        let other = remote()
        let pair = make(other)
        let asked = try pair.ask(code: company.companyId, found: found(other))
        XCTAssertEqual(asked.code.count, 4)
        XCTAssertEqual(asked.code, other.code, "the code on the phone is the code on the other device")
        XCTAssertEqual(asked.pcName, "Studio PC")
        XCTAssertEqual(asked.kind, "company")
        XCTAssertEqual(asked.joining, "Joining Teydra Lab as a new person")
        other.decision.complete(true)
        let accepted = try pair.awaitAccept(asked, cancelled: { false })
        XCTAssertEqual(accepted.deviceId, "dev_phoneaccepted0001")
        XCTAssertEqual(accepted.company.companyPub, company.pub)
        XCTAssertEqual(accepted.company.companyId, company.companyId)
        XCTAssertEqual(accepted.company.cert.key, Crypto.b64url(Crypto.ed25519Public(seed: phoneSeed)), "the certificate is this phone's")
        XCTAssertEqual(accepted.pcs.map { $0.fingerprint }, [Crypto.fingerprint(other.publicKey)], "the company's PCs from the grant are the pins")
        XCTAssertEqual(Json.num(pair.info, "v", -1), -1, "the device info carries no protocol")
        XCTAssertEqual(Json.str(pair.info, "kind"), "phone")
    }

    func testAMyIdJoinsAsThatPersonsDevice() throws {
        let other = remote(user: 2)
        let pair = make(other)
        let asked = try pair.ask(code: company.personalId(2), found: found(other))
        XCTAssertEqual(asked.kind, "personal")
        XCTAssertEqual(asked.user, 2)
        XCTAssertEqual(asked.joining, "Joining Teydra Lab as Ana's device")
        other.personName = ""
        XCTAssertEqual(try make(other).ask(code: company.personalId(2), found: found(other)).joining, "Joining Teydra Lab as a device of person 2")
    }

    func testWaitsThroughPendingAnswers() throws {
        let other = remote()
        let pair = make(other)
        let asked = try pair.ask(code: company.companyId, found: found(other))
        spawn("accept-later") { Thread.sleep(forTimeInterval: 1.4); other.decision.complete(true) }
        _ = try pair.awaitAccept(asked, cancelled: { false })
        XCTAssertGreaterThan(other.waits, 1)
    }

    /// 2.1.163, one device is one entry: every wait repeats the one sealed text with the companies this iPhone holds and its mark.
    func testEveryWaitSaysTheSameAboutThisPhone() throws {
        let other = remote()
        let mark = AboutPhone.mark(of: "b1b2c3d4-e5f6")
        let pair = RemotePair(transport: { body, _ in other.handle(body) }, seed: phoneSeed, deviceId: "dev_phone00000000000001", name: "Test iPhone", digitsAlone: false, have: ["company-key"], mark: mark)
        let asked = try pair.ask(code: company.companyId, found: found(other))
        spawn("accept-later") { Thread.sleep(forTimeInterval: 1.4); other.decision.complete(true) }
        _ = try pair.awaitAccept(asked, cancelled: { false })
        XCTAssertGreaterThan(other.abouts.count, 1)
        XCTAssertEqual(Set(other.abouts).count, 1, "sealed once: its key and counter are used for one text")
        XCTAssertEqual(other.about?["have"] as? [String], ["company-key"])
        XCTAssertEqual(other.about?["mark"] as? String, mark)
        XCTAssertFalse(other.abouts[0].contains(mark), "the meeting server cannot read it")
    }

    func testAPhoneWithNothingToSayWaitsAsBefore() throws {
        let other = remote()
        let pair = make(other)
        let asked = try pair.ask(code: company.companyId, found: found(other))
        other.decision.complete(true)
        _ = try pair.awaitAccept(asked, cancelled: { false })
        XCTAssertEqual(Set(other.abouts), [""])
    }

    /// 0.3.68: a grant too long for one meeting server frame comes in pieces; one that fails is asked for again, 4 times at least and for a minute.
    func testALongGrantComesInPieces() throws {
        for (failures, minute) in [(0, true), (3, false), (12, true), (4, false)] {
            let other = remote()
            other.partSize = 300
            other.failParts = failures
            let pair = make(other)
            pair.partPause = 0.01
            if !minute { pair.partMs = 0 }
            let asked = try pair.ask(code: company.companyId, found: found(other))
            other.decision.complete(true)
            if minute || failures < 4 {
                XCTAssertEqual(try pair.awaitAccept(asked, cancelled: { false }).company.companyPub, company.pub)
            } else {
                XCTAssertThrowsError(try pair.awaitAccept(asked, cancelled: { false })) {
                    XCTAssertEqual(($0 as? AutarkError)?.message, "The other device accepted, but its answer did not arrive completely. Try again.")
                }
            }
        }
    }

    func testDeclined() throws {
        let other = remote()
        let pair = make(other)
        let asked = try pair.ask(code: company.companyId, found: found(other))
        other.decision.complete(false)
        XCTAssertThrowsError(try pair.awaitAccept(asked, cancelled: { false })) { XCTAssertEqual(($0 as? AutarkError)?.message, "The person declined on the other device.") }
    }

    /// The other device's own words are shown as one line of a sensible length, whatever it sent.
    func testTheOtherDevicesWordsAreCutToOneLine() throws {
        let many = String(repeating: "x", count: 5_000), long = "No.\n\u{7}  Not now\t" + many, shown = String(("No. Not now " + many).prefix(200))
        let other = remote()
        other.declineReason = long
        other.decision.complete(false)
        let pair = make(other), asked = try pair.ask(code: company.companyId, found: found(other))
        XCTAssertThrowsError(try pair.awaitAccept(asked, cancelled: { false })) { XCTAssertEqual(($0 as? AutarkError)?.message, shown) }
        let refusing = RemotePair(transport: { _, _ in ["ok": false, "error": ["code": "x", "message": long] as JSONObject] }, seed: phoneSeed, deviceId: "dev_phone00000000000001", name: "x", digitsAlone: false)
        XCTAssertThrowsError(try refusing.ask(code: company.companyId, found: found(other))) { XCTAssertEqual(($0 as? AutarkError)?.message, shown) }
    }

    func testTheRequestEndsWhenItsTimeIsOver() throws {
        let other = remote()
        let pair = RemotePair(transport: { body, _ in other.handle(body) }, seed: phoneSeed, deviceId: "dev_phone00000000000001", name: "x", digitsAlone: false, limitMs: 600)
        let asked = try pair.ask(code: company.companyId, found: found(other))
        XCTAssertThrowsError(try pair.awaitAccept(asked, cancelled: { false })) { XCTAssertEqual(($0 as? AutarkError)?.message, "Nobody accepted it in time.") }
        XCTAssertTrue(other.wasCancelled, "and the other device's window goes")
    }

    func testAGrantOfAnotherCompanyIsRefused() throws {
        let other = remote()
        other.grantCompany = FakeCompany(name: "Teydra Lab")
        other.decision.complete(true)
        let pair = make(other), asked = try pair.ask(code: company.companyId, found: found(other))
        XCTAssertEqual(asked.companyKey, company.pub, "the company whose certificate answered")
        XCTAssertThrowsError(try pair.awaitAccept(asked, cancelled: { false })) {
            XCTAssertEqual(($0 as? AutarkError)?.message, "The answer is from another company than the one you asked for. Nothing was added.")
        }
        XCTAssertTrue(other.wasCancelled)
    }

    /// Only a phone that came with a goodbye asks again by itself, and only when the other device says so.
    func testAskingAgainIsOnlyForAPhoneThatComesBack() throws {
        let other = remote()
        func pair(_ back: JSONObject?, again: Bool) -> RemotePair {
            RemotePair(transport: { body, _ in
                if Json.str(body, "kind") != "remote3" { return other.handle(body) }
                return ["ok": true, "status": "declined", "reason": "Connect once more.", "again": again] as JSONObject
            }, seed: phoneSeed, deviceId: "dev_phone00000000000001", name: "x", digitsAlone: false, back: back)
        }
        let coming = pair(["key": "k"], again: true), first = try coming.ask(code: company.companyId, found: found(other))
        XCTAssertThrowsError(try coming.awaitAccept(first, cancelled: { false })) { XCTAssertTrue($0 is RemotePair.AskAgain, "\($0)") }
        let older = pair(["key": "k"], again: false), second = try older.ask(code: company.companyId, found: found(other))
        XCTAssertThrowsError(try older.awaitAccept(second, cancelled: { false })) { XCTAssertEqual(($0 as? AutarkError)?.message, "Connect once more.") }
        let new = pair(nil, again: true), third = try new.ask(code: company.companyId, found: found(other))
        XCTAssertThrowsError(try new.awaitAccept(third, cancelled: { false })) { XCTAssertEqual(($0 as? AutarkError)?.message, "Connect once more.") }
    }

    func testCancelTellsTheOtherDevice() throws {
        let other = remote()
        let pair = make(other)
        let asked = try pair.ask(code: company.companyId, found: found(other))
        XCTAssertThrowsError(try pair.awaitAccept(asked, cancelled: { true })) { XCTAssertEqual(($0 as? AutarkError)?.message, "Cancelled.") }
        XCTAssertTrue(other.wasCancelled)
    }

    func testADifferentDeviceThanTheOneFoundIsRefused() {
        let other = remote()
        let stranger = FakePcRemote(seed: Bytes(repeating: 0x33, count: 32), company: company)
        XCTAssertThrowsError(try make(other).ask(code: company.companyId, found: found(stranger))) {
            XCTAssertEqual(($0 as? AutarkError)?.message, "A different device answered than the one found under this code.")
        }
        let forged = remote()
        forged.forgeCert = true
        XCTAssertThrowsError(try make(forged).ask(code: company.companyId, found: found(forged)), "a certificate of another company key proves nothing") {
            XCTAssertEqual(($0 as? AutarkError)?.message, "A different device answered than the one found under this code.")
        }
    }

    func testACertificateThatDoesNotProveTheCodeIsRefused() {
        let other = remote(user: 2)
        let pair = RemotePair(transport: { body, _ in
            var reply = other.handle(body)
            if Json.str(body, "kind") == "remote1" { reply["user"] = 3 } // says another person than the code's
            return reply
        }, seed: phoneSeed, deviceId: "dev_phone00000000000001", name: "x", digitsAlone: false)
        XCTAssertThrowsError(try pair.ask(code: company.personalId(2), found: found(other))) {
            XCTAssertEqual(($0 as? AutarkError)?.message, "A different device answered than the one found under this code.")
        }
    }

    func testAForgedAcceptanceIsRefused() throws {
        let other = remote()
        other.decision.complete(true)
        let pair = RemotePair(transport: { body, _ in
            var reply = other.handle(body)
            if Json.str(body, "kind") == "remote3" { reply["mac"] = "AAAA" }
            return reply
        }, seed: phoneSeed, deviceId: "dev_phone00000000000001", name: "x", digitsAlone: false)
        let asked = try pair.ask(code: company.companyId, found: found(other))
        XCTAssertThrowsError(try pair.awaitAccept(asked, cancelled: { false })) { XCTAssertEqual(($0 as? AutarkError)?.message, "The other device could not prove its identity.") }
        XCTAssertEqual(other.cancels, 1, "the request ends there too")
    }

    func testAGrantThatDoesNotOpenOrIsNotForThisPhoneIsRefused() throws {
        let other = remote()
        other.decision.complete(true)
        let sealedElsewhere = RemotePair(transport: { body, _ in
            var reply = other.handle(body)
            if Json.str(body, "kind") == "remote3" { reply["grant"] = Proofs.sealGrant(sessionKey: Bytes(repeating: 1, count: 32), transcript: [], json: "{}") }
            return reply
        }, seed: phoneSeed, deviceId: "dev_phone00000000000001", name: "x", digitsAlone: false)
        let asked = try sealedElsewhere.ask(code: company.companyId, found: found(other))
        XCTAssertThrowsError(try sealedElsewhere.awaitAccept(asked, cancelled: { false })) {
            XCTAssertEqual(($0 as? AutarkError)?.message, "The answer did not open with this request's key – update Autark on both devices.")
        }
        XCTAssertEqual(other.cancels, 1, "the request ends there too")
    }

    func testAnOtherDeviceThatCannotSignTheTranscriptIsRefused() {
        let other = remote()
        let pair = RemotePair(transport: { body, _ in
            var reply = other.handle(body)
            if Json.str(body, "kind") == "remote2" { reply["sig"] = Crypto.b64url(Bytes(repeating: 1, count: 64)) }
            return reply
        }, seed: phoneSeed, deviceId: "dev_phone00000000000001", name: "x", digitsAlone: false)
        XCTAssertThrowsError(try pair.ask(code: company.companyId, found: found(other))) {
            XCTAssertEqual(($0 as? AutarkError)?.message, "The other device could not prove its identity – or one of the two runs an older Autark: update both.")
        }
    }

    func testTheOtherDevicesRefusalTextReachesThePerson() {
        let other = remote()
        let pair = RemotePair(transport: { _, _ in ["ok": false, "error": ["code": "x", "message": "Not accepting connection requests."] as JSONObject] },
                              seed: phoneSeed, deviceId: "dev_phone00000000000001", name: "x", digitsAlone: false)
        XCTAssertThrowsError(try pair.ask(code: company.companyId, found: found(other))) { XCTAssertEqual(($0 as? AutarkError)?.message, "Not accepting connection requests.") }
    }

    func testDeviceNameIsCleanedAndCut() {
        let other = remote()
        let long = "Alex' iPhone\n" + String(repeating: "é", count: 80)
        let pair = make(other, name: long)
        let name = Json.str(pair.info, "name")!
        XCTAssertLessThanOrEqual(name.utf16.count, 60)
        XCTAssertFalse(name.contains("\n"))
        XCTAssertTrue(name.hasPrefix("Alex' iPhone "))
        XCTAssertEqual(Json.str(make(other, name: "  ").info, "name"), "iPhone")
    }
}
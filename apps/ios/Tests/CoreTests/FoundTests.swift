// Owns: the proof that this iPhone reaches its PC with the meeting server away, over public relays (Finding, Found, FoundPcs,
// PhoneConnection): the page's channel, waking, when the server gets its turn, and two connections with one device key.
// Never: real relays or WebRTC: the link is a pipe in memory, made when the played PC answered the offer (RelaySupport).
import Foundation
import XCTest
@testable import AutarkCore

/// What a phone heard before; `all`: it heard every PC it is asked about.
private final class PlayedMemory: FindMemory {
    private let heard = Locked<Set<String>>([])
    private let all: Bool
    init(all: Bool = false) { self.all = all }
    var count: Int { heard.value.count }
    func has(_ pair: String) -> Bool { all || heard.value.contains(pair) }
    func add(_ pair: String) { heard.with { _ = $0.insert(pair) } }
    func runs(_ run: String) -> [String] { [] }
}

/// The direct link: once the PC answered, a pipe whose other end is the PC's side of the handshake.
private final class PlayedMeets: FindMeets {
    private let seed: Bytes
    private let kept = Locked<[(FakePcPeer, FakePcFrames)]>([])
    init(_ seed: Bytes) { self.seed = seed }
    var made: Int { kept.value.count }

    func offer(turn: FindTurn?, exchange: @escaping (String, @escaping (String?) -> Void) -> Void, then: @escaping (LinkPipe?) -> Void) {
        exchange(RelayDevice.sdp("offer")) { [self] answer in
            guard answer != nil else { return then(nil) }
            let (mine, theirs) = MemoryPipe.pair()
            mine.isDirect = true
            theirs.isDirect = true
            let peer = FakePcPeer(pipe: theirs, seed: seed, trustedPhone: nil)
            kept.with { $0.append((peer, FakePcFrames(peer: peer))) }
            then(mine)
        }
    }
}

/// A link that says when it is closed.
private final class Ends: LinkPipe {
    private let ended = Locked(false)
    private let end: () -> Void
    init(_ end: @escaping () -> Void) { self.end = end }
    var direct: Bool { true }
    var isClosed: Bool { ended.value }
    func listen(_ listener: PipeListener) {}
    func sendText(_ text: String) {}
    func sendBinary(_ data: Bytes) {}
    func close() {
        if ended.with({ (now: inout Bool) -> Bool in defer { now = true }; return now }) { return }
        end()
    }
}

/// Every offer has its link at once.
private final class AtOnce: FindMeets {
    private let pipe: LinkPipe
    init(_ pipe: LinkPipe) { self.pipe = pipe }
    func offer(turn: FindTurn?, exchange: @escaping (String, @escaping (String?) -> Void) -> Void, then: @escaping (LinkPipe?) -> Void) { then(pipe) }
}

private final class Hears: FoundSide {
    func ready(_ fp: String) {}
    func word(_ fp: String, _ word: Find.Fields, _ stored: @escaping () -> Void) { stored() }
}

final class FoundTests: XCTestCase {
    private let hosts = (1...8).map { "relay\($0).example" }
    /// The highest number of a run: this device never offers, as a PC never does to a phone.
    private let last = "ffffffffffffffff"

    private func finding(_ relays: SmallRelays, _ memory: FindMemory, _ meets: FindMeets, speed: Int = 1) -> Finding {
        let real = Find.Due.Time.device, start = real.elapsed(), wall = real.wall()
        let elapsed = { (real.elapsed() - start) * speed }
        return Finding(relays, memory, meets, hosts: hosts, date: { _, answer in answer(wall + elapsed()) },
                       time: .init(elapsed: elapsed, wall: { wall + elapsed() }, real: { $0 / speed }))
    }

    private func phoneKey(_ paired: Paired) -> String { Crypto.b64url(Crypto.ed25519Public(seed: Crypto.fromB64url(paired.seed)!)) }

    func testThePageReachesItsPcWithTheServerAway() throws {
        let rig = DirectRig(addresses: []), relays = SmallRelays(), memory = PlayedMemory(), meets = PlayedMeets(rig.pc.seed)
        rig.relay.down = true
        let pc = RelayDevice(relays, hosts, seed: rig.pc.seed, run: last)
        pc.finder.others([.listed(phoneKey(rig.paired), phone: true, known: true, row: nil)])
        let finding = self.finding(relays, memory, meets)
        defer { finding.stop(); pc.stop() }
        let lines = Locked<[String]>([])
        let (connection, statuses) = try rig.start {
            PhoneConnection(paired: $0, connector: $1, again: DirectAgain(), door: Door(), finding: finding, log: { line in lines.with { $0.append(line) } }, status: $2)
        }
        defer { connection.stop() }
        eventually(40, "the channel over the relays") { connection.pc == rig.pc.fingerprint }
        XCTAssertEqual(DirectRig.ping(connection), "Studio PC")
        XCTAssertTrue(statuses.value.contains { $0.hasPrefix("+") }, "the page says it is connected")
        XCTAssertTrue(rig.relay.controls.value.isEmpty, "nothing was said to the meeting server")
        XCTAssertFalse(lines.value.contains { $0.hasPrefix("server-used") })
        XCTAssertEqual(memory.count, 1, "the PC was heard, which the next start knows")
        XCTAssertEqual(relays.refused, [])
    }

    /// A PC heard before is not at the relays now: the meeting server gets its turn, and the log says why.
    func testTheServerGetsItsTurn() throws {
        let rig = DirectRig(addresses: []), relays = SmallRelays()
        relays.lose(hosts)
        let finding = self.finding(relays, PlayedMemory(all: true), PlayedMeets(rig.pc.seed))
        defer { finding.stop() }
        let lines = Locked<[String]>([])
        let began = Date()
        let (connection, _) = try rig.start {
            PhoneConnection(paired: $0, connector: $1, again: DirectAgain(), door: Door(), finding: finding, log: { line in lines.with { $0.append(line) } }, status: $2)
        }
        defer { connection.stop() }
        eventually(30, "the channel over the server") { connection.pc == rig.pc.fingerprint }
        XCTAssertGreaterThan(Date().timeIntervalSince(began), 4, "the relays had their time first")
        XCTAssertEqual(lines.value.filter { $0.hasPrefix("server-used") }, ["server-used, no relay answers"])
    }

    /// Its app may be older than the relays: the server at once, as before.
    func testAPcNeverHeardGoesOverTheServerAtOnce() throws {
        let rig = DirectRig(addresses: []), relays = SmallRelays()
        let finding = self.finding(relays, PlayedMemory(), PlayedMeets(rig.pc.seed))
        defer { finding.stop() }
        let (connection, _) = try rig.start { PhoneConnection(paired: $0, connector: $1, again: DirectAgain(), door: Door(), finding: finding, status: $2) }
        defer { connection.stop() }
        eventually(4, "the channel over the server") { connection.pc == rig.pc.fingerprint }
    }

    func testAPcIsWokenWithTheServerAway() throws {
        let rig = DirectRig(addresses: []), relays = SmallRelays()
        rig.relay.down = true
        let helper = RelayDevice(relays, hosts, run: last) // what answers while the app is closed
        helper.finder.others([.listed(phoneKey(rig.paired), phone: true, known: true, row: nil)])
        let finding = self.finding(relays, PlayedMemory(), PlayedMeets(rig.pc.seed))
        defer { finding.stop(); helper.stop() }
        let (connection, _) = try rig.start { PhoneConnection(paired: $0, connector: $1, again: DirectAgain(), door: Door(), finding: finding, status: $2) }
        defer { connection.stop() }
        eventually(10, "it stands at the relays") { finding.follows(self.phoneKey(rig.paired)) }
        XCTAssertNoThrow(try connection.wakePc(wakePub: helper.key, name: "Studio PC"))
        XCTAssertTrue(helper.all.contains { $0.hasPrefix("word wake") }, "the helper heard the call")
    }

    func testTheNewerConnectionOfOneKeyHasTheRelays() {
        let rig = DirectRig(addresses: []), finding = self.finding(SmallRelays(), PlayedMemory(), PlayedMeets(rig.pc.seed))
        defer { finding.stop() }
        let first = FoundPcs(finding, nudge: {}, gone: { _, _, stored in stored() }), second = FoundPcs(finding, nudge: {}, gone: { _, _, stored in stored() })
        defer { first.close(); second.close() }
        let old = first.now(rig.paired)
        XCTAssertNotNil(old)
        XCTAssertTrue(first.now(rig.paired) === old, "it stays while nothing changed")
        let new = second.now(rig.paired)
        XCTAssertNotNil(new)
        XCTAssertEqual(old?.isClosed, true)
        XCTAssertNil(first.now(rig.paired), "the older one waits")
        second.close()
        let back = first.now(rig.paired)
        XCTAssertNotNil(back, "and has them back afterwards")
        XCTAssertEqual(back?.isClosed, false)
    }

    /// The older one ends its link while the newer one is being made; the network changes in that moment.
    func testTheNetworkChangesWhileANewerConnectionIsMade() {
        let rig = DirectRig(addresses: []), pc = Crypto.b64url(rig.pc.publicKey), seed = Bytes(repeating: 0x11, count: 32), ended = Locked(0)
        let now = Locked<Finding?>(nil)
        let pipe = Ends {
            ended.with { $0 += 1 }
            now.value?.moved()
        }
        let finding = self.finding(SmallRelays(), PlayedMemory(), AtOnce(pipe))
        now.value = finding
        defer { now.value = nil; finding.stop() }
        let side = Hears(), old = Found(finding, seed: seed, side: side)
        old.follow([Found.Peer(key: pc, phone: false, rows: nil)])
        old.offer(pc, nil) { _, _ in }
        let new = Found(finding, seed: seed, side: side)
        XCTAssertEqual(ended.value, 1)
        XCTAssertTrue(old.isClosed)
        XCTAssertFalse(new.isClosed)
        XCTAssertTrue(finding.follows(new.key))
        new.close()
        XCTAssertFalse(finding.follows(new.key))
    }

    func testWhenTheServerMayBeAsked() {
        let rig = DirectRig(addresses: []), fp = rig.pc.fingerprint, relays = SmallRelays()
        relays.lose(hosts)
        let finding = self.finding(relays, PlayedMemory(all: true), PlayedMeets(rig.pc.seed), speed: 5)
        defer { finding.stop() }
        let side = Hears(), found = Found(finding, seed: Bytes(repeating: 0x11, count: 32), side: side)
        found.follow([Found.Peer(key: Crypto.b64url(rig.pc.publicKey), phone: false, rows: nil)])
        XCTAssertFalse(found.server(fp))
        XCTAssertLessThanOrEqual(found.serverWaitMs(), 1_000)
        XCTAssertTrue(found.server("another"), "a device it does not follow")
        eventually(5, "no relay: after five seconds") { found.server(fp) }
        XCTAssertEqual(found.without(fp), "no relay answers")
        found.moved()
        XCTAssertFalse(found.server(fp), "another network: the relays get their time again")
        found.close()
        XCTAssertTrue(found.isClosed)
    }

    func testTheTimeOfARelayAndNumbersOfTheApp() {
        XCTAssertEqual(Finding.milliseconds("Sat, 02 Jan 2027 12:00:00 GMT"), 1_798_891_200_000)
        XCTAssertNil(Finding.milliseconds("yesterday"))
        XCTAssertEqual(Find.Value(any: Int64(1_798_891_200_000)), .whole(1_798_891_200_000))
    }

    func testAWordThatTakesADeviceOut() {
        let own = Crypto.b64url(Crypto.ed25519Public(seed: Bytes(repeating: 0x11, count: 32))), seed = Bytes(repeating: 0x22, count: 32)
        let by = Crypto.b64url(Crypto.ed25519Public(seed: seed))
        func entry(_ key: String, signed: String) -> JSONObject {
            ["key": key, "at": 1_798_891_200_000.0, "by": by, "sig": Crypto.b64url(Crypto.sign(seed: seed, message: Crypto.utf8("wf-removed-v1|\(signed)|1798891200000|\(by)")))]
        }
        XCTAssertTrue(FoundPcs.removes(entry(own, signed: own), own: own))
        XCTAssertFalse(FoundPcs.removes(entry(by, signed: by), own: own), "another device is meant")
        XCTAssertFalse(FoundPcs.removes(entry(own, signed: by), own: own), "signed for another device")
    }
}

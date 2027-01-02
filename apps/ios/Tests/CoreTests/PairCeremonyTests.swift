// Owns: the proof that this iPhone joins a company with the meeting server away: PhonePairing, PairLanes and Find.Asking as the app runs
// them, over played public relays (RelaySupport), with a played PC that lets it in (the other half of the ceremony, as the PC's
// shared/link/typed/taker.ts and Android's Taker.java).
// Also the same in a home network without internet, over played sockets to the PC (HomeNet).
// Never: real relays (the run against a real PC), real sockets, two ways at once (PairLanesTests).
import Foundation
import XCTest
@testable import AutarkCore

/// One side's clock, and its lines to the relays. Time runs five times as fast.
private final class Side {
    static let hosts = (1...8).map { "relay\($0).example" }
    let due: Find.Due, clock: Find.Clock, lines: Find.Lines

    /// `internet`: false, nobody tells it the time either.
    init(_ relays: SmallRelays, internet: Bool = true) {
        let speed = 5, real = Find.Due.Time.device, start = real.elapsed(), wall = real.wall()
        let elapsed = { (real.elapsed() - start) * speed }
        due = Find.Due(.init(elapsed: elapsed, wall: { wall + elapsed() }, real: { $0 / speed }))
        clock = Find.Clock(due, Side.hosts) { _, answer in answer(internet ? wall + elapsed() : nil) }
        lines = Find.Lines(due, clock, Side.hosts, relays)
    }

    var relays: FindGround { Find.OnRelays(due, clock, lines) }

    func stop() { due.post { [lines, due] in lines.close(); due.stop() } }
}

/// No home network.
private final class Nowhere: FindGround {
    private final class Way: FindWay {
        func send(_ body: Find.Fields) {}
        func close() {}
    }
    func open(_ at: Find.Roots.Meeting, known: Bool, takes: [String], _ heard: @escaping (Find.Fields) -> Void) -> FindWay { Way() }
}

/// A home network with one PC in it: a socket to its place has two ends, and the PC gets the other one. Anything else goes to the relays.
private final class HomeNet: WebSocketConnector {
    static let place = "192.168.1.20:47899"

    private final class End: WebSocketLink {
        weak var other: End?
        weak var listener: WebSocketListener?
        private let queue: DispatchQueue
        private let state = Locked<(open: Bool, started: Bool, early: [String])>((true, false, []))

        init(_ queue: DispatchQueue) { self.queue = queue }

        func start() {
            let before: [String] = state.with { now in
                defer { now.started = true; now.early = [] }
                return now.early
            }
            for text in before { listener?.text(text) }
        }
        func sendText(_ text: String) throws {
            if isClosed { throw SmallRelays.Away() }
            queue.async { [other] in other?.hears(text) }
        }
        private func hears(_ text: String) {
            let now: Bool = state.with { now in
                if now.open && !now.started { now.early.append(text) }
                return now.open && now.started
            }
            if now { listener?.text(text) }
        }
        func sendBinary(_ data: Bytes) throws { throw SmallRelays.Away() }
        func ping() throws {}
        func close() { kill() }
        func kill() {
            let was: Bool = state.with { now in
                defer { now.open = false }
                return now.open
            }
            if !was { return }
            queue.async { [other, listener] in
                listener?.closed("ended")
                other?.kill()
            }
        }
        var isClosed: Bool { !state.value.open }
        var lastFrameAt: TimeInterval { Date().timeIntervalSince1970 }
        var frames: Int { 0 }
    }

    private let relays: SmallRelays
    private let queue = DispatchQueue(label: "home-net")
    private let pc = Locked<(due: Find.Due, home: Find.Home)?>(nil)
    /// Where somebody dialed in this network.
    let dialed = Locked<[String]>([])

    init(_ relays: SmallRelays) { self.relays = relays }

    /// The PC listens at `place` from now on.
    func holds(_ due: Find.Due, _ home: Find.Home) { pc.value = (due, home) }

    func connect(url: String, listener: WebSocketListener) throws -> WebSocketLink {
        guard url.hasPrefix("ws://") else { return try relays.connect(url: url, listener: listener) }
        dialed.with { $0.append(url) }
        guard url == "ws://" + HomeNet.place + "/pair", let pc = pc.value else { throw SmallRelays.Away() }
        let phone = End(queue), other = End(queue)
        phone.other = other
        other.other = phone
        phone.listener = listener
        pc.due.post {
            let wire = Find.Home.Wire(pc.home)
            other.listener = wire
            pc.home.join(wire, other) {}
        }
        return phone
    }
}

/// A PC of a company that hears who asks, and takes it in once the digits of the phone were typed there. Its state is on its Due's thread.
private final class PlayedTaker {
    enum Answer { case accept, decline }

    let key: String
    private let seed = Crypto.newSeed()
    private let company: FakeCompany
    private let side: Side
    private let place: String, began: Find.Roots.Meeting
    private let answer: Answer
    private var paths: Find.Paths?
    private var ask: Find.Fields?
    private var talks: [FindLine] = []

    /// Who asked, as its request names it.
    let heard = Locked<String?>(nil)
    /// How often somebody was wrong, as either side said it.
    let misses = Locked(0)
    /// What the phone said about itself, once it proved the digits.
    let mine = Locked<Find.Fields?>(nil)
    let trouble = Locked<[String]>([])

    /// `value`: of its QR code, which needs no typing. Else it hears under `number`.
    init(_ relays: SmallRelays, _ company: FakeCompany, number: String, value: Bytes? = nil, seed given: Bytes? = nil, answer: Answer = .accept, net: HomeNet? = nil) throws {
        self.company = company
        self.answer = answer
        side = Side(relays, internet: net == nil)
        place = value == nil ? number : "qr"
        began = try value.map { try Find.Roots.qr($0) } ?? Find.Roots.number(number, company: true)
        own = given ?? seed
        key = Crypto.b64url(Crypto.ed25519Public(seed: own))
        side.due.post { [self] in
            let home = net.map { _ in Find.Home(side.due) }
            if let net = net, let home = home { net.holds(side.due, home) }
            paths = Find.Paths(side.due, internet: side.relays, home: home.map { $0 as FindGround } ?? Nowhere(), began, known: value == nil, takes: "ask") { [weak self] message, _ in
                guard let self = self, self.ask == nil else { return }
                self.ask = message
                self.heard.value = message["q"]?.text
                if let value = value { self.take(value) }
            }
        }
    }
    private let own: Bytes

    /// The person typed what the phone shows.
    func types(_ digits: String) { side.due.post { [self] in take(Crypto.utf8(digits)) } }

    func stop() {
        side.due.post { [self] in
            paths?.end {}
            for line in talks { line.close() }
            paths = nil
        }
        side.stop()
    }

    private func take(_ secret: Bytes) {
        do {
            guard let paths = paths, let ask = ask, let q = ask["q"]?.text, let rk = ask["rk"]?.text, let theirs = ProofV2.bytes32(rk),
                  ask["kind"] == "phone", ask["want"]?.text == ProofV2.company else { return trouble.with { $0.append("no request of a phone to a company") } }
            let reply = Crypto.x25519Pair(), ak = Crypto.b64url(reply.pub), number = Crypto.fromHex(q), scalar = Crypto.random(32)
            let talk = try ProofV2.Talk(q: number, rk: theirs, ak: reply.pub, kind: "phone", want: ProofV2.company, place: place)
            var line: FindLine?, session: ProofV2.Session?, askerY = "", answered = false
            let say: (Find.Fields) -> Void = { line?.say($0, nil) }
            line = paths.talk(try Find.Roots.talk(reply.secret, theirs, number, began), Find.Rules.Ear(word: { [self] word, stored in
                stored()
                switch word["w"]?.text {
                case "point" where session == nil:
                    askerY = word["y"]?.text ?? ""
                    do {
                        let y = try ProofV2.point(secret, talk, scalar), text = Crypto.b64url(y)
                        let made = try ProofV2.conclude(talk, scalar: scalar, askerY: ProofV2.bytes32(askerY) ?? [], takerY: y, asker: false, takerId: company.pub, takerKey: key)
                        session = made
                        say(Find.Fields(("w", "who"), ("y", .text(text)), ("proof", .text(Crypto.b64url(made.takerProof))), ("id", .text(company.pub)), ("key", .text(key)),
                                        ("sig", .text(Crypto.b64url(Crypto.sign(seed: own, message: Crypto.utf8(ProofV2.signedText("who", q: q, rk: rk, ak: ak, y: text)))))),
                                        ("chain", .list([Find.Value(any: company.cert(key: key, device: 1, user: 1))]))))
                    } catch { trouble.with { $0.append("point: \(error)") } }
                case "mine" where !answered:
                    guard let session = session else { return }
                    answered = true
                    let wrong = ProofV2.checkMine(word, q: q, rk: rk, ak: ak, want: ProofV2.company, y: askerY, takerId: company.pub, takerKey: key, session)
                    if let wrong = wrong {
                        trouble.with { $0.append("mine: " + wrong) }
                        return say(Find.Fields(("w", "no"), ("why", "wrong")))
                    }
                    mine.value = word
                    if answer == .decline { return say(Find.Fields(("w", "no"), ("why", "declined"))) }
                    let phone = word["key"]?.text ?? ""
                    let grant = company.grant(phonePub: phone, phoneId: "dev_phone0000000000001", device: 9, user: 1, by: key, devices: [])
                    let dev: JSONObject = ["id": "dev_pc0000000001", "name": "Office PC", "kind": "pc", "pub": key]
                    say(Find.Fields(("w", "done"), ("grant", .text(Proofs.sealGrant(sessionKey: session.session, transcript: number, json: Json.write(grant)))), ("dev", Find.Value(any: dev))))
                case "no": misses.with { $0 += 1 }
                default: break
                }
            }, sign: {}))
            if let line = line { talks.append(line) }
            for ms in [0] + Find.Rules.takeAgain {
                side.due.after(ms) { [weak self] in
                    if session == nil { self?.paths?.send(Find.Fields(("t", "take"), ("q", .text(q)), ("ak", .text(ak)))) }
                }
            }
        } catch { trouble.with { $0.append("take: \(error)") } }
    }
}

final class PairCeremonyTests: XCTestCase {
    private let own = SameNumber.first()
    private var relays = SmallRelays()
    private var net: HomeNet?
    private var phone: Side!
    private var pairing = Pairing(limitMs: 60_000)
    private let shown = Locked<[PairShow]>([])
    private let done = Locked<(paired: Paired?, why: String?)?>(nil)
    private var takers: [PlayedTaker] = []

    override func setUp() {
        relays = SmallRelays()
        net = nil
        phone = Side(relays)
        pairing = Pairing(limitMs: 60_000)
        shown.value = []
        done.value = nil
    }

    override func tearDown() {
        pairing.cancel()
        for taker in takers { taker.stop() }
        takers = []
        phone.stop()
    }

    private func taker(_ company: FakeCompany, value: Bytes? = nil, seed: Bytes? = nil, answer: PlayedTaker.Answer = .accept) throws -> PlayedTaker {
        let taker = try PlayedTaker(relays, company, number: own.companyId, value: value, seed: seed, answer: answer, net: net)
        takers.append(taker)
        return taker
    }

    /// As the app does it (Finding.door), with our server away.
    private func join(_ digits: String, qr: String? = nil) {
        let server = FakeRelay()
        server.down = true
        pairing.shows = { [shown] show in shown.with { $0.append(show) } }
        let ask = PairLanes.Ask(relay: "wss://relay.test/autark", digits: digits, company: nil, qr: nil, name: "iPhone", person: "Isa", have: [], mark: nil, connector: server)
        let connector: WebSocketConnector = net.map { $0 as WebSocketConnector } ?? relays
        spawn("test-pair") { [pairing, phone, done] in
            do {
                let paired = try PhonePairing.pair(ask, qr: qr, pairing: pairing, door: { to, at, me, about, app in
                    try Find.Asking(phone!.due, internet: phone!.relays, connector: connector, want: ProofV2.company, to: to, places: at, me: me, about: about, app: app)
                }, codes: { _, _, _, _ in })
                done.value = (paired, nil)
            } catch { done.value = (nil, (error as? AutarkError)?.message ?? "\(error)") }
        }
    }

    private func digits(line: UInt = #line) -> String {
        eventually(20, "its digits show", line: line) { !shown.value.isEmpty }
        guard case .digits(let four)? = shown.value.first else { return "" }
        return four
    }

    private func other(_ four: String, _ by: Int = 1) -> String { String(String(10_000 + ((Int(four) ?? 0) + by) % 10_000).suffix(4)) }

    /// Nothing that names somebody went to a relay, and no relay would have refused any of it.
    private func nothingShown(_ names: [String], line: UInt = #line) {
        XCTAssertEqual(relays.refused, [], line: line)
        XCTAssertFalse(relays.seen.isEmpty, line: line)
        for name in names where !name.isEmpty { XCTAssertFalse(relays.seen.contains { $0.contains(name) }, "a relay saw who it is", line: line) }
    }

    func testByNumberWithOurServerAway() throws {
        let pc = try taker(own)
        join(own.companyId)
        let four = digits()
        XCTAssertEqual(shown.value, [.digits(four)])
        eventually(30, "the PC hears it") { pc.heard.value != nil }
        pc.types(other(four))
        eventually(40, "wrong digits are wrong") { pc.misses.value == 1 }
        XCTAssertNil(done.value, "two tries are left")
        XCTAssertEqual(shown.value, [.digits(four)])
        pc.types(four)
        eventually(40, "it is over") { done.value != nil }
        let paired = try XCTUnwrap(done.value?.paired, "\(done.value?.why ?? "") \(pc.trouble.value)")
        XCTAssertEqual(shown.value, [.digits(four), .right(scanned: false)])
        XCTAssertEqual(paired.company?.companyPub, own.pub)
        XCTAssertEqual(paired.by, Crypto.fingerprint(Crypto.fromB64url(pc.key)!))
        XCTAssertEqual(paired.deviceId, "dev_phone0000000000001")
        let key = Crypto.b64url(Crypto.ed25519Public(seed: Crypto.fromB64url(paired.seed)!))
        XCTAssertEqual(pc.mine.value?["key"]?.text, key)
        XCTAssertEqual(pc.mine.value?["name"]?.text, "Isa")
        pairing.stored(true)
        XCTAssertEqual(pc.trouble.value, [])
        nothingShown([own.companyId, own.pub, pc.key, key])
    }

    func testByQrCodeWithOurServerAway() throws {
        let seed = Crypto.newSeed(), value = Crypto.random(16)
        let qr = try XCTUnwrap(Find.Qr(want: .company, fingerprint: Crypto.sha256(Crypto.ed25519Public(seed: seed)), value: value, at: [])).text
        let pc = try taker(own, value: value, seed: seed)
        join("", qr: qr)
        eventually(40, "it is over") { done.value != nil }
        XCTAssertEqual(done.value?.paired?.company?.companyPub, own.pub, "\(done.value?.why ?? "") \(pc.trouble.value)")
        XCTAssertEqual(shown.value, [.right(scanned: true)])
        nothingShown([own.pub, pc.key, Crypto.b64url(value)])
    }

    /// No internet: no relay, no time from one, our server away. The QR code names where the PC stands in the home network.
    func testByQrCodeWithoutInternet() throws {
        relays.lose(Side.hosts)
        phone.stop()
        phone = Side(relays, internet: false)
        let net = HomeNet(relays), seed = Crypto.newSeed(), value = Crypto.random(16)
        self.net = net
        let qr = try XCTUnwrap(Find.Qr(want: .company, fingerprint: Crypto.sha256(Crypto.ed25519Public(seed: seed)), value: value, at: [HomeNet.place])).text
        let pc = try taker(own, value: value, seed: seed)
        join("", qr: qr)
        eventually(40, "it is over") { done.value != nil }
        XCTAssertEqual(done.value?.paired?.company?.companyPub, own.pub, "\(done.value?.why ?? "") \(pc.trouble.value)")
        XCTAssertEqual(shown.value, [.right(scanned: true)])
        XCTAssertEqual(relays.seen, [], "nothing went through a relay")
        XCTAssertEqual(Set(net.dialed.value), ["ws://" + HomeNet.place + "/pair"])
    }

    /// Who photographed the code and answers in the PC's place has another key.
    func testAQrCodeOfAnotherDevice() throws {
        let value = Crypto.random(16)
        let qr = try XCTUnwrap(Find.Qr(want: .company, fingerprint: Crypto.sha256(Crypto.ed25519Public(seed: Crypto.newSeed())), value: value, at: [])).text
        let pc = try taker(own, value: value)
        join("", qr: qr)
        eventually(30, "it answers") { pc.heard.value != nil }
        Thread.sleep(forTimeInterval: 4)
        XCTAssertNil(done.value?.paired)
        XCTAssertEqual(shown.value, [])
    }

    func testThreeWrongDigitsEndIt() throws {
        let pc = try taker(own)
        join(own.companyId)
        let four = digits()
        eventually(30, "the PC hears it") { pc.heard.value != nil }
        for n in 1...3 {
            pc.types(other(four, n))
            if n < 3 { eventually(40, "wrong, \(n)") { pc.misses.value == n } }
        }
        eventually(40, "it is over") { done.value != nil }
        XCTAssertEqual(done.value?.why, PairLanes.wrongDigits, "\(pc.trouble.value)")
    }

    /// Another company answers under the same root with the right digits: its key does not give the number.
    func testACompanyWithAnotherNumber() throws {
        let pc = try taker(FakeCompany(seed: Bytes(repeating: 0xc1, count: 32)))
        join(own.companyId)
        let four = digits()
        eventually(30, "it hears the phone") { pc.heard.value != nil }
        pc.types(four)
        Thread.sleep(forTimeInterval: 5)
        XCTAssertNil(done.value)
        XCTAssertEqual(shown.value, [.digits(four)], "nobody was found")
        XCTAssertNil(pc.mine.value, "and it learns nothing about the phone")
    }

    func testDeclined() throws {
        let pc = try taker(own, answer: .decline)
        join(own.companyId)
        let four = digits()
        eventually(30, "the PC hears it") { pc.heard.value != nil }
        pc.types(four)
        eventually(40, "it is over") { done.value != nil }
        XCTAssertEqual(done.value?.why, PairLanes.declined, "\(pc.trouble.value)")
    }
}

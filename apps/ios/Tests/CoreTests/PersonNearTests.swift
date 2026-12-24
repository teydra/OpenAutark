// Owns: how a phone finds the person's own devices on its network (PersonNear): the `near` cases of person-line-v1.json, run as the desktop runs
// them (test/link-vectors/person-line-near.ts), what an iPhone does differently because it does not listen, when a place is forgotten, and the
// sockets below it (PersonUdp) on this machine's own address. Never: a case changed or left out, a word sent to a real network.
import Foundation
import XCTest
@testable import AutarkCore

final class PersonNearTests: XCTestCase {
    func testWhatIsSaidAndHeardOnTheOwnNetwork() throws {
        for one in LineCases.of("near", atLeast: 49) {
            let bench = NearBench(me: one.text("me"), long: one.text("long"), knows: one.names("knows"), listens: LineCases.whole(one.it["port"]), draws: one.names("draws"))
            for event in one.rows("events") {
                bench.passes(to: try XCTUnwrap(LineCases.moment(event["at"])))
                let does = ["start", "refresh", "gets", "base64"].contains { event[$0] != nil }
                if does { XCTAssertEqual(LineCases.same(bench.told()), "[]", "\(one.name): before it") }
                if event["start"] != nil { bench.near.start() }
                if event["refresh"] != nil { bench.wakes() }
                if let bytes = (event["gets"] as? String).map(Crypto.utf8) ?? (event["base64"] as? String).flatMap(Crypto.fromB64Std) {
                    let from = try XCTUnwrap(event["from"] as? JSONObject)
                    for _ in 0..<(LineCases.whole(event["times"]) ?? 1) { bench.gets(bytes, PersonAt(address: from["address"] as? String ?? "", port: LineCases.whole(from["port"]) ?? 0)) }
                }
                XCTAssertEqual(LineCases.same(bench.told()), LineCases.same(event["then"]), "\(one.name) at \(LineCases.whole(event["at"]) ?? -1)")
            }
            bench.near.stop()
        }
    }

    // MARK: an iPhone

    /// It asks and dials whoever answers. Nobody can dial it, so it answers nobody.
    func testAPhoneThatDoesNotListenAsksAndDialsButDoesNotAnswer() throws {
        let bench = NearBench(listens: nil)
        bench.near.start()
        let asked = try XCTUnwrap(bench.told().first?["says"] as? String)
        XCTAssertEqual(try Json.object(asked)["p"] as? Double, 47_814, "a port must stand there")
        bench.gets(bench.word("B", "q", bench.his), bench.there)
        XCTAssertEqual(LineCases.same(bench.told()), LineCases.same([["place": "ws://192.168.1.21:50321/", "of": "B"]]), "it heard where the other one is, and says nothing")
        bench.gets(bench.word("C", "a", bench.draws[0]), PersonAt(address: "192.168.1.33", port: 47_814))
        XCTAssertEqual(LineCases.same(bench.told()), LineCases.same([["place": "ws://192.168.1.33:50321/", "of": "C"]]))
    }

    func testWithoutANetworkItAsksWhenThereIsOne() {
        let bench = NearBench(listens: nil)
        bench.noNetwork = true
        bench.near.start()
        bench.time.run(5_000)
        XCTAssertEqual(bench.told().count, 0)
        XCTAssertEqual(bench.time.waiting, 0, "and it does not keep looking")
        bench.noNetwork = false
        bench.near.refresh()
        XCTAssertEqual(bench.told().count, 1)
        XCTAssertEqual(bench.opened, 1)
        bench.near.refresh()
        XCTAssertEqual(bench.opened, 1, "the same sockets go on")
    }

    /// Nobody to ask: no question and no socket. As soon as somebody is there it asks, and once is enough.
    func testWithNobodyToAskItAsksNobodyUntilThereIsSomebody() {
        let bench = NearBench(knows: [], listens: nil)
        bench.near.start()
        bench.near.others()
        bench.near.refresh()
        bench.time.run(60_000)
        XCTAssertEqual([bench.told().count, bench.opened, bench.time.waiting], [0, 0, 0])
        bench.knows = [person("B")]
        bench.near.others()
        XCTAssertEqual(bench.told().count, 1)
        bench.near.others()
        XCTAssertEqual(bench.told().count, 0, "it has asked already")
        bench.time.run(1_000)
        XCTAssertEqual(bench.told().count, 1, "a question goes out twice")
        bench.knows = []
        bench.near.refresh()
        bench.time.run(60_000)
        XCTAssertEqual(bench.told().count, 0, "the last other one is gone")
    }

    // MARK: a place

    func testAPlaceIsForgottenWhenItsLineEndsOrNeverStood() throws {
        for ends in [true, false] {
            let bench = NearBench(listens: nil)
            bench.near.start()
            bench.gets(bench.word("B", "q", bench.his), bench.there)
            _ = bench.told()
            let fp = fingerprint(person("B").key)
            var got = [Bool]()
            let dial = try XCTUnwrap(bench.near.way(fp))
            dial { got.append($0 != nil) }
            let dialled = try XCTUnwrap(bench.dialled.last)
            XCTAssertNotNil(bench.near.way(fp), "still there while it is being dialled")
            if ends {
                let (pipe, _) = TestPipe.pair(bench.time)
                dialled.then(pipe)
                XCTAssertEqual(got, [true])
                XCTAssertNotNil(bench.near.way(fp))
                dialled.gone()
            } else {
                dialled.then(nil)
                XCTAssertEqual(got, [false])
            }
            XCTAssertNil(bench.near.way(fp))
        }
    }

    /// The other device was heard again before the old line ended: where it is now is not forgotten with that line.
    func testWhereItWasHeardAfterwardsStays() throws {
        let bench = NearBench(listens: nil), fp = fingerprint(person("B").key)
        bench.near.start()
        bench.gets(bench.word("B", "q", bench.his), bench.there)
        let dial = try XCTUnwrap(bench.near.way(fp))
        dial { _ in }
        bench.wakes()
        bench.gets(bench.word("B", "q", bench.his), bench.there)
        bench.dialled.first?.gone()
        XCTAssertNotNil(bench.near.way(fp))
    }

    func testAfterTheEndNothingIsSaidHeardOrDialled() throws {
        let bench = NearBench(listens: 50_123), fp = fingerprint(person("B").key)
        bench.near.start()
        bench.gets(bench.word("B", "q", bench.his), bench.there)
        let way = try XCTUnwrap(bench.near.way(fp))
        var got = [Bool]()
        way { got.append($0 != nil) }
        _ = bench.told()
        bench.near.stop()
        XCTAssertEqual(bench.closed, 1)
        XCTAssertEqual(bench.time.waiting, 0, "the second question does not go out")
        XCTAssertNil(bench.near.way(fp))
        bench.near.refresh()
        bench.gets(bench.word("B", "q", bench.his), bench.there)
        XCTAssertEqual(bench.told().count, 0)
        let (pipe, far) = TestPipe.pair(bench.time)
        bench.dialled.last?.then(pipe)
        XCTAssertEqual(got, [false])
        bench.time.run(0)
        XCTAssertTrue(far.isClosed, "a socket nobody wants any more is closed")
    }

    // MARK: whom to ask

    func testItAsksTheAddressesOfItsOwnNetworkOnly() throws {
        func net(_ name: String, _ address: String, _ mask: String) throws -> PersonNetwork.Own {
            func number(_ text: String) throws -> UInt32 { try text.split(separator: ".").reduce(0) { try $0 << 8 | XCTUnwrap(UInt32($1)) } }
            return PersonNetwork.Own(name: name, address: try number(address), mask: try number(mask))
        }
        let home = PersonNetwork.around([try net("en0", "192.168.1.20", "255.255.255.0")])
        XCTAssertEqual(home.count, 253)
        XCTAssertEqual([home.first, home.last], ["192.168.1.1", "192.168.1.254"])
        XCTAssertFalse(home.contains("192.168.1.20"), "not itself")
        XCTAssertEqual(PersonNetwork.around([try net("bridge100", "172.20.10.1", "255.255.255.240")]).count, 13, "the network it makes itself")
        let wide = PersonNetwork.around([try net("en0", "10.1.2.3", "255.0.0.0")])
        XCTAssertEqual(wide.count, 253, "a wide network: those next to it, not millions")
        XCTAssertTrue(wide.allSatisfy { $0.hasPrefix("10.1.2.") })
        XCTAssertEqual(PersonNetwork.around([try net("pdp_ip0", "10.20.30.40", "255.255.255.0")]), [], "never the network of the mobile provider")
        XCTAssertEqual(PersonNetwork.around([try net("utun3", "10.8.0.2", "255.255.255.0")]), [], "never a VPN")
        XCTAssertEqual(PersonNetwork.around([try net("en0", "203.0.113.9", "255.255.255.0")]), [], "never an address of the internet")
        XCTAssertEqual(PersonNetwork.around([try net("en0", "192.168.1.20", "255.255.255.255")]), [])
        XCTAssertEqual(PersonNetwork.around([try net("en0", "192.168.1.20", "255.255.255.0"), try net("en1", "192.168.1.21", "255.255.255.0")]).count, 254, "each address once")
        XCTAssertEqual(PersonNetwork.around(try (1...9).map { try net("en\($0)", "192.168.\($0).20", "255.255.255.0") }).count, 3 * 253)
    }

    // MARK: real sockets, on this machine only

    func testAQuestionAndItsAnswerOverRealSockets() throws {
        let queue = PersonQueue(), heard = expectation(description: "the answer"), a = person("A"), b = person("B")
        let long = Crypto.hex(Crypto.sha256(a.key.bytes))
        var port = 0
        var phone: PersonNear!, pc: PersonNear!
        try queue.ask {
            let probe = try XCTUnwrap(PersonUdp(queue, bind: "127.0.0.1") { _, _ in }) // a port that is free
            port = try XCTUnwrap(probe.port)
            probe.close()
        }
        queue.ask {}
        func near(_ me: Named, _ other: Named, listens: Int?, _ found: @escaping (String) -> Void) -> PersonNear {
            let clock = { Int64(Date().timeIntervalSince1970 * 1_000) }
            return PersonNear(PersonNear.Deps(clock: clock, timers: { queue.later($0, $1) }, air: { hears in LoopAir(queue, port, answers: listens != nil, hears) },
                                              targets: { ["127.0.0.1"] }, opens: { _, _, then in then(nil) }, listens: listens),
                              PersonNear.Hear(long: long, me: fingerprint(me.key), known: { [fingerprint(other.key)] }, found: found))
        }
        queue.ask {
            pc = near(b, a, listens: 50_321) { _ in }
            phone = near(a, b, listens: nil) {
                XCTAssertEqual($0, fingerprint(b.key))
                heard.fulfill()
            }
            pc.start()
            phone.start()
        }
        wait(for: [heard], timeout: 10)
        queue.ask {
            XCTAssertNotNil(phone.way(fingerprint(b.key)))
            phone.stop()
            pc.stop()
        }
        queue.ask {}
    }

    func testAMessageThatIsTooLongIsSeenAsTooLong() throws {
        let queue = PersonQueue(), heard = expectation(description: "both"), sizes = Box([Int]())
        heard.expectedFulfillmentCount = 2
        try queue.ask {
            let to = try XCTUnwrap(PersonUdp(queue, bind: "127.0.0.1") { bytes, from in
                XCTAssertEqual(from.address, "127.0.0.1")
                sizes.it.append(bytes.count)
                heard.fulfill()
            })
            let from = try XCTUnwrap(PersonUdp(queue, bind: "127.0.0.1") { _, _ in })
            let at = PersonAt(address: "127.0.0.1", port: try XCTUnwrap(to.port))
            from.say(Bytes(repeating: 120, count: 512), to: at, fromAll: false)
            from.say(Bytes(repeating: 120, count: 4_000), to: at, fromAll: false)
            from.say([1], to: PersonAt(address: "no address", port: 5_000), fromAll: false)
            from.say([1], to: at, fromAll: true) // it has no such port, so nothing goes out
            sizes.kept = [to, from]
        }
        wait(for: [heard], timeout: 10)
        XCTAssertEqual(sizes.it.sorted(), [512, 513])
        queue.ask { for one in sizes.kept { one.close(); one.close() } }
        queue.ask {}
        XCTAssertTrue(PersonNetwork.now().contains { $0.name.hasPrefix("lo") && PersonNetwork.text($0.address) == "127.0.0.1" })
    }

    /// The opener over a real WebSocket: a server that takes the line and hangs up, and one that is not there.
    func testTheOpenerSaysWhenALineIsOverAndWhenItNeverStood() throws {
        let queue = PersonQueue(), net = FakeOwnNetwork()
        let opens = PersonNear.opener(PersonSockets(inner: net, hears: queue.hears), beside: PersonQueue.beside, back: queue.go)
        let stood = expectation(description: "it stands"), over = expectation(description: "it is over"), never = expectation(description: "it never stood")
        let pipe = Box([LinkPipe]())
        queue.go {
            opens("ws://192.168.1.21:50321/", { XCTAssertTrue(queue.here); over.fulfill() }) { got in
                XCTAssertTrue(queue.here)
                if let got = got { pipe.it.append(got); stood.fulfill() }
            }
            opens("ws://192.168.1.99:50321/", {}) { if $0 == nil { never.fulfill() } }
        }
        wait(for: [stood, never], timeout: 10)
        XCTAssertEqual(net.limits, [5_000, 5_000])
        net.hangsUp()
        wait(for: [over], timeout: 10)
        XCTAssertTrue(queue.ask { pipe.it.first?.isClosed == true })
    }
}

/// Something two threads share, one after the other.
private final class Box<T> {
    var it: T
    var kept = [PersonUdp]()
    init(_ it: T) { self.it = it }
}

/// Two devices on one machine cannot both have the port of all, so here only the one that answers has it.
private final class LoopAir: PersonAir {
    private let udp: PersonUdp
    private let port: Int
    init?(_ queue: PersonQueue, _ port: Int, answers: Bool, _ heard: @escaping (Bytes, PersonAt) -> Void) {
        guard let udp = PersonUdp(queue, all: answers ? port : nil, bind: "127.0.0.1", heard: heard) else { return nil }
        self.udp = udp
        self.port = port
    }
    func say(_ message: Bytes, to: PersonAt, fromAll: Bool) { udp.say(message, to: to.port == PersonNear.port ? PersonAt(address: to.address, port: port) : to, fromAll: fromAll) }
    func close() { udp.close() }
}

/// One device answers at .21, at every other address nobody does.
private final class FakeOwnNetwork: WebSocketConnector {
    private final class Line: WebSocketLink {
        private let listener: WebSocketListener
        private let lock = NSLock()
        private var over = false
        init(_ listener: WebSocketListener) { self.listener = listener }
        func start() {}
        func sendText(_ text: String) throws {}
        func sendBinary(_ data: Bytes) throws {}
        func ping() throws {}
        func close() { ends() }
        func close(code: Int) { ends() }
        func kill() { ends() }
        var isClosed: Bool { lock.lock(); defer { lock.unlock() }; return over }
        var lastFrameAt: TimeInterval { 0 }
        var frames: Int { 0 }
        private func ends() {
            lock.lock(); let first = !over; over = true; lock.unlock()
            if first { listener.closed("closed") }
        }
    }
    private let lock = NSLock()
    private var lines = [WebSocketLink]()
    private var asked = [Int]()
    var limits: [Int] { lock.lock(); defer { lock.unlock() }; return asked }
    func hangsUp() { lock.lock(); let all = lines; lock.unlock(); for line in all { line.close() } }

    func connect(url: String, listener: WebSocketListener) throws -> WebSocketLink { throw AutarkError("not this way") }
    func connect(url: String, listener: WebSocketListener, options: WebSocketOptions) throws -> WebSocketLink {
        lock.lock(); defer { lock.unlock() }
        asked.append(options.connectTimeoutMs)
        guard url == "ws://192.168.1.21:50321/" else { throw AutarkError("nobody there") }
        let line = Line(listener)
        lines.append(line)
        return line
    }
}

/// One device on a network where everything that is said is written down.
private final class NearBench: PersonAir {
    let time = TestTime(LineCases.begin)
    let long: String
    let draws: [String]
    let there = PersonAt(address: "192.168.1.21", port: 47_814)
    let his = Crypto.b64url(Bytes(repeating: 9, count: 16))
    private(set) var near: PersonNear!
    private(set) var dialled = [(url: String, gone: () -> Void, then: (LinkPipe?) -> Void)]()
    private(set) var opened = 0
    private(set) var closed = 0
    var noNetwork = false
    var knows: [Named]
    private var hears: ((Bytes, PersonAt) -> Void)?
    private var says = [JSONObject]()
    private var found = [JSONObject]()
    private var places = [String: String]()
    private var drawn = 0
    /// While a test looks where a device was found, nothing is dialled for real.
    private var looks: ((String) -> Void)?

    init(me: String = "A", long: String = Crypto.hex(Crypto.sha256(person("R").key.bytes)), knows: [String] = ["B", "C"], listens: Int?,
         draws: [String] = [Crypto.b64url(Bytes(repeating: 1, count: 16)), Crypto.b64url(Bytes(repeating: 2, count: 16)), Crypto.b64url(Bytes(repeating: 3, count: 16))]) {
        self.long = long
        self.draws = draws
        self.knows = knows.map { person($0) }
        near = PersonNear(PersonNear.Deps(
            clock: { [unowned self] in self.time.at }, timers: { [unowned self] in self.time.set($0, $1) },
            air: { [unowned self] hears in
                if self.noNetwork { return nil }
                self.opened += 1
                self.hears = hears
                return self
            },
            targets: { ["192.168.1.255"] },
            draw: { [unowned self] in self.drawn += 1; return Crypto.fromB64url(self.draws[self.drawn - 1]) ?? [] },
            opens: { [unowned self] url, gone, then in if let looks = self.looks { looks(url) } else { self.dialled.append((url: url, gone: gone, then: then)) } },
            listens: listens
        ), PersonNear.Hear(long: long, me: fingerprint(person(me).key), known: { [unowned self] in self.knows.map { fingerprint($0.key) } }, found: { [unowned self] in self.finds($0) }))
    }

    func passes(to moment: Int64) { time.run(max(0, LineCases.begin + moment - time.at)) }
    func wakes() { places = [:]; near.refresh() }
    func gets(_ bytes: Bytes, _ from: PersonAt) { hears?(bytes, from) }

    func word(_ from: String, _ kind: String, _ value: String, port: Int = 50_321) -> Bytes {
        let tag = Crypto.b64url(Crypto.hmacSHA256(key: Crypto.utf8(long), data: Crypto.utf8("wf-my-id-near-v1|\(kind)|\(value)|\(port)|\(fingerprint(person(from).key))")))
        return Crypto.utf8(Json.write(["v": 1, "t": kind, "n": value, "p": port, "m": tag] as JSONObject))
    }

    /// What it said and found since the last time.
    func told() -> [JSONObject] {
        defer { says = []; found = [] }
        return says + found
    }

    private func finds(_ fp: String) {
        for one in knows where fingerprint(one.key) == fp {
            var at: String?
            looks = { at = $0 }
            near.way(fingerprint(one.key))? { _ in }
            looks = nil
            if let at = at, places[one.name] != at { places[one.name] = at; found.append(["place": at, "of": one.name]) }
        }
    }

    // MARK: PersonAir

    func say(_ message: Bytes, to: PersonAt, fromAll: Bool) {
        says.append(["says": Crypto.string(message), "by": fromAll ? "the port of all" : "a port of its own", "to": ["address": to.address, "port": Double(to.port)] as JSONObject])
    }
    func close() { closed += 1 }
}

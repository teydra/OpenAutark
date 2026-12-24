// Owns: what a new place on the own network does (PersonNear, PersonLinks.found): it wakes its own device, at most so often, and no other one; and
// that a phone asks there only while it keeps in touch with somebody, from the first other device on. The phone has its real lines and asks its
// real questions; the network is the test's. Never: how questions and answers look (PersonNearTests), the shared cases (PersonDialCaseTests).
import Foundation
import XCTest
@testable import AutarkCore

final class PersonPlacesTests: XCTestCase {
    // MARK: a new place

    func testADeviceWithANewPlaceIsTriedAtOnceAndTheOthersRestOn() throws {
        let calm = try Home(), home = try Home()
        for one in [calm, home] {
            one.start()
            one.net.pass(20_000)
        }
        XCTAssertEqual(home.tries["A"], [0, 2_000, 6_000, 14_000], "the next one would be at 30 seconds")
        home.own.hears(home.a.key, at: 7)
        for one in [calm, home] { one.net.pass(100_000) }
        XCTAssertEqual(home.own.dials, [OwnNetwork.Dial(at: 20_000, place: 7)])
        XCTAssertEqual(Array(try found(home.tries["A"]).dropFirst(4).prefix(4)), [20_000, 22_000, 26_000, 34_000], "its count begins anew")
        XCTAssertEqual(try found(calm.tries["A"]).dropFirst(4).first, 30_000)
        XCTAssertGreaterThan(try found(home.tries["C"]).count, 5)
        XCTAssertEqual(home.tries["C"], calm.tries["C"], "the other device's rests and their doubling")
    }

    func testAHundredPlacesInAMinuteMakeThreeTriesMore() throws {
        let calm = try Home(), home = try Home()
        for one in [calm, home] {
            one.start()
            one.net.pass(20_000)
        }
        for place in 0..<100 {
            home.own.hears(home.a.key, at: place)
            home.net.pass(600)
        }
        calm.net.pass(60_000)
        XCTAssertEqual(Array(try found(home.tries["A"]).dropFirst(4)), [20_000, 20_600, 21_200, 23_200, 27_200, 35_200, 51_200], "three at once, then its rests as ever")
        XCTAssertEqual(home.tries["C"], calm.tries["C"], "none to another device because of it")
        home.net.pass(100)
        home.own.hears(home.a.key, at: 100)
        XCTAssertEqual(home.own.dials.last, OwnNetwork.Dial(at: 80_100, place: 100), "one came back after a minute")
        home.net.pass(100)
        home.own.hears(home.a.key, at: 101)
        XCTAssertEqual(home.own.dials.last?.place, 100, "and only one")
    }

    func testTheLastPlaceToldIsTheOneTheNextTryUses() throws {
        let home = try Home()
        home.start()
        home.net.pass(20_000)
        for place in 1...5 {
            home.own.hears(home.a.key, at: place)
            home.net.pass(100)
        }
        XCTAssertEqual(home.own.dials.map(\.place), [1, 2, 3])
        home.net.pass(60_000)
        XCTAssertEqual(Array(home.own.dials.dropFirst(3)), [OwnNetwork.Dial(at: 22_200, place: 5)], "at the end of the rest that runs")
    }

    func testOneDevicesEmptyAccountDoesNotHoldUpAnothersPlace() throws {
        let home = try Home()
        home.start()
        home.net.pass(20_000)
        for place in 1...4 {
            home.own.hears(home.a.key, at: place)
            home.net.pass(100)
        }
        XCTAssertEqual(home.own.dials.count, 3)
        home.own.hears(home.c.key, at: 50)
        XCTAssertEqual(home.own.dials.last, OwnNetwork.Dial(at: 20_400, place: 50))
    }

    func testADeviceThatLeftAndCameBackElsewhereHasItsLineWithinASecond() throws {
        let home = try Home(), other = try home.other()
        home.start()
        home.stands(at: 1)
        home.own.hears(home.a.key, at: 1)
        home.net.pass(5_000)
        XCTAssertTrue(try home.site.online(other))
        home.leaves()
        home.net.pass(60_000)
        XCTAssertFalse(try home.site.online(other))
        home.stands(at: 2)
        home.own.hears(home.a.key, at: 2)
        home.net.pass(1_000)
        XCTAssertTrue(try home.site.online(other))
    }

    /// It asks twice on each new network and is in one place there: its line stands each time, opened once. After it left, the place where it was
    /// heard again since then is tried once more, and then no more.
    func testADeviceThatMovesNowAndThenHasItsLineEachTime() throws {
        let home = try Home(), other = try home.other()
        home.start()
        var before = [Int]()
        for place in 0..<6 {
            home.stands(at: place)
            home.own.hears(home.a.key, at: place)
            home.net.pass(1_000)
            XCTAssertTrue(try home.site.online(other), "network \(place)")
            home.own.hears(home.a.key, at: place)
            home.net.pass(60_000)
            XCTAssertEqual(home.own.dials.map(\.place), before + [place])
            home.leaves()
            home.net.pass(60_000)
            before += [place, place]
            XCTAssertEqual(home.own.dials.map(\.place), before)
        }
    }

    // MARK: in the app

    func testInTheAppANewPlaceWakesItsOwnDeviceAtMostSoOften() throws {
        let server = TestServer(TestTime(TestPhone.begin)), all = try phones(server, 2), own = OwnNetwork(server.time)
        let inOrder = fingerprint(try all[0].phone.me) < fingerprint(try all[1].phone.me)
        let a = inOrder ? all[0] : all[1], b = inOrder ? all[1] : all[0], key = try b.phone.me // the smaller one opens the line
        server.down = true
        a.near = { own.near($0) }
        a.service.front(true)
        server.time.run(10_000)
        XCTAssertEqual(own.dials, [])
        for place in 0..<10 {
            own.hears(key, at: place)
            server.time.run(100)
        }
        XCTAssertEqual(own.dials.map(\.place), [0, 1, 2])
        server.time.run(60_000)
        XCTAssertEqual(own.dials.map(\.place), [0, 1, 2, 9])
        // There is no way to it now and so no rest either; a place told with an empty account still gets its try.
        own.hears(key, at: 20)
        server.time.run(10_000)
        own.hears(key, at: 21)
        XCTAssertEqual(own.dials.map(\.place), [0, 1, 2, 9, 20])
        server.time.run(60_000)
        XCTAssertEqual(own.dials.map(\.place), [0, 1, 2, 9, 20, 21])
    }

    func testAPhoneThatIsAloneAsksNobodyUntilTheFirstOtherDeviceComes() throws {
        let server = TestServer(TestTime(TestPhone.begin)), a = ServicePhone(server), b = ServicePhone(server), own = OwnNetwork(server.time)
        try a.phone.speaker.begin()
        a.near = { own.near($0) }
        a.service.front(true)
        a.service.wake()
        server.time.run(60_000)
        XCTAssertEqual(a.word, "in")
        XCTAssertEqual([a.nears, own.asked, own.opened], [1, 0, 0])
        XCTAssertEqual(try b.phone.joins(a.phone), "in")
        a.service.renamed() // its lines look at the list again, as after every change of it
        server.time.run(1_000)
        XCTAssertEqual(own.asked, 2, "twice, without waiting for the app to come to the front")
        server.time.run(60_000)
        XCTAssertEqual(own.asked, 2)
    }

    func testAPhoneWhoseOtherDevicesAreAllOutAsksNobody() throws {
        let server = TestServer(TestTime(TestPhone.begin)), all = try phones(server, 2), a = all[0], b = all[1], own = OwnNetwork(server.time)
        a.near = { own.near($0) }
        for one in all { one.service.front(true) }
        server.time.run(60_000)
        XCTAssertEqual(own.asked, 2)
        let pressed = a.removes(try b.phone.me)
        server.time.run(60_000)
        XCTAssertTrue(pressed.worked)
        XCTAssertEqual(b.word, "out", "it has heard it, so nobody is left to ask for")
        a.service.wake()
        server.time.run(60_000)
        XCTAssertEqual(own.asked, 2)
    }
}

/// The own network of one phone: what the phone asks is counted, what it hears the test says, and a line stands only where the test has somebody.
private final class OwnNetwork: PersonAir {
    struct Dial: Equatable { let at: Int64; let place: Int }

    private let time: TestTime
    private let begin: Int64
    private(set) var asked = 0
    private(set) var opened = 0
    private(set) var dials = [Dial]()
    /// Who takes a line at that place; nil: nobody.
    var takes: (Int) -> LinkPipe? = { _ in nil }
    private var long = ""
    private var ear: ((Bytes, PersonAt) -> Void)?
    private var gone = [() -> Void]()

    init(_ time: TestTime) {
        self.time = time
        begin = time.at
    }

    func near(_ hear: PersonNear.Hear) -> PersonNear {
        let time = self.time
        long = hear.long
        return PersonNear(PersonNear.Deps(
            clock: { time.at }, timers: { time.set($0, $1) },
            air: { [unowned self] heard in
                self.opened += 1
                self.ear = heard
                return self
            },
            targets: { ["192.168.1.255"] },
            opens: { [unowned self] url, gone, then in
                let host = url.split(separator: ".").last?.split(separator: ":").first ?? ""
                let place = (Int(host) ?? 0) - 20
                self.dials.append(Dial(at: time.at - self.begin, place: place))
                self.gone.append(gone)
                then(self.takes(place))
            }), hear)
    }

    /// That device's question comes from there.
    func hears(_ key: PersonKey, at place: Int) {
        let value = Crypto.b64url(Bytes(repeating: 9, count: 16)), port = 50_321
        let tag = Crypto.b64url(Crypto.hmacSHA256(key: Crypto.utf8(long), data: Crypto.utf8("wf-my-id-near-v1|q|\(value)|\(port)|\(fingerprint(key))")))
        let question: JSONObject = ["v": 1, "t": "q", "n": value, "p": port, "m": tag]
        ear?(Crypto.utf8(Json.write(question)), PersonAt(address: "192.168.1.\(20 + place)", port: 47_814))
        time.run(0)
    }

    /// Every line that was opened here is over.
    func ends() {
        for one in gone { one() }
        gone = []
    }

    // MARK: PersonAir

    func say(_ message: Bytes, to: PersonAt, fromAll: Bool) { asked += 1 }
    func close() {}
}

/// The phone B with its lines to A and C, which both leave it to B to open them. The meeting server never brings it to them, so every try at a
/// device ends there and is written down.
private final class Home {
    let net = TestNet()
    let own: OwnNetwork
    let a = person("A"), b = person("B"), c = person("C")
    private(set) var site: LineSite!
    /// When each was tried, to the tenth of a second: two at the same moment go one after the other (PersonTurns).
    private(set) var tries = [String: [Int64]]()
    private var near: PersonNear!
    private var place: Int?
    private var pipes = [TestPipe]()

    init() throws {
        own = OwnNetwork(net.time)
        for one in [a, c] { XCTAssertLessThan(fingerprint(b.key), fingerprint(one.key)) }
        let phone = try self.phone(of: b)
        site = try LineSite(net, phone, ways: [{ [unowned self] in self.near.way($0) }, { [unowned self] in self.server($0) }])
        near = own.near(PersonNear.Hear(long: PersonNumber.long(try phone.root), me: fingerprint(b.key),
                                        known: { [unowned self] in self.site.links.known() }, found: { [unowned self] in self.site.links.found($0) }))
    }

    func start() {
        near.start()
        site.links.reach()
        net.settle()
    }

    /// A with its own lines, which opens none by itself.
    func other() throws -> TestPhone {
        let phone = try self.phone(of: a), fp = fingerprint(a.key)
        _ = try LineSite(net, phone, ways: [])
        own.takes = { [unowned self] place in
            guard place == self.place, let answers = self.net.at[fp] else { return nil }
            let (mine, far) = TestPipe.pair(self.net.time)
            self.pipes.append(mine)
            answers(far, .near)
            return mine
        }
        return phone
    }

    /// A is there now.
    func stands(at place: Int) { self.place = place }
    /// A is gone, and the line with it.
    func leaves() {
        place = nil
        for pipe in pipes { pipe.close() }
        pipes = []
        own.ends()
        net.settle()
    }

    private func phone(of one: Named) throws -> TestPhone {
        let phone = try TestPhone()
        phone.time = net.time
        try phone.stands(as: one, listOf("R:A A+B A+C"))
        return phone
    }

    private func server(_ fp: String) -> PersonLinks.Dial? {
        let name = fp == fingerprint(a.key) ? "A" : "C"
        return { [unowned self] then in
            self.tries[name, default: []].append((self.net.time.at - TestPhone.begin) / 100 * 100)
            then(nil)
        }
    }
}

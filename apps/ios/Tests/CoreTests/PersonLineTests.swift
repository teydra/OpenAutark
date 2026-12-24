// Owns: what one of the person's devices may make this phone believe, beside the signed list and with it. First the cases of the desktop's
// test/unit/person/line.test.ts: names, which agent did something, who has heard what; a wrong "has heard it" would leave a removed device
// trusted without anybody seeing it. Then two phones on one line, each with its own disk: what a removed one gets and what its words do.
// Never: a real connection (that is the runtime's).
import Foundation
import XCTest
@testable import AutarkCore

/// One end of a line without a network.
final class TestWire: PersonWire {
    let peer: PersonKey
    /// As the other side reads it.
    var goes: ((Any?) -> Void)?
    private(set) var sent = [JSONObject]()
    private(set) var closed = false

    init(_ peer: PersonKey) { self.peer = peer }

    var kinds: [String] { sent.map { $0["t"] as? String ?? "?" } }

    func send(_ message: JSONObject) throws {
        if closed { throw AutarkError("The line is closed.") }
        sent.append(message)
        goes?(overTheLine(message))
    }
    func close() { closed = true }
}

final class PersonLineTests: XCTestCase {
    /// A Speaker that gives what the test says and takes everything without looking at it.
    private final class Talk: PersonTalk {
        let given: PersonList.Given?
        let refused: Int
        init(_ given: PersonList.Given?, _ refused: Int) {
            self.given = given
            self.refused = refused
        }
        func give(to: PersonKey) throws -> PersonList.Given? { given }
        func take(from: PersonKey, _ given: Any?) throws -> PersonSpeaker.Took? { PersonSpeaker.Took(news: 0, refused: refused, newer: false, stopped: false, useless: 0) }
        func hear(from: PersonKey, _ notice: Any?) throws -> PersonSpeaker.Heard { PersonSpeaker.Heard(holds: false, news: 0, useless: 0, stopped: false) }
    }

    private struct Free: PersonPurse {
        func may() -> Bool { true }
        func spend(_ cost: PersonCost) -> Bool { true }
    }

    /// Office began and let the other two in; the tablet is the device that listens here.
    private final class Three {
        let office = try! TestPhone(), laptop = try! TestPhone(), tablet = try! TestPhone()
        let notes: PersonNotes

        init() throws {
            notes = PersonNotes(tablet.place)
            try office.speaker.begin()
            try laptop.joins(office)
            try tablet.joins(office)
        }

        var list: [PersonEntry] { get throws { try tablet.entries } }

        /// A line of the tablet to that device.
        func line(_ key: PersonKey, given: PersonList.Given?, refused: Int = 0, turn: @escaping (@escaping () -> Void) -> Void = { $0() }) -> (says: (Any?) -> Void, wire: TestWire) {
            let wire = TestWire(key), tablet = self.tablet
            let deps = PersonLine.Deps(look: { try tablet.look }, speaker: Talk(given, refused), notes: notes, clock: { 1_000 },
                                       card: { PersonNotes.Card(name: "Tablet", kind: .phone) }, changed: {}, noted: {})
            let line = PersonLine(wire, deps, Free(), turn: turn)
            return ({ line.hears(overTheLine($0 ?? NSNull())) }, wire)
        }

        /// That device sends the list the tablet has already, and this beside it.
        func says(_ from: TestPhone, card: JSONObject = [:], cards: JSONObject = [:], agents: JSONObject = [:], list: [PersonEntry]? = nil, refused: Int = 0) throws {
            let mine = try self.list
            line(try from.me, given: .list(mine), refused: refused).says(["t": "list", "v": 1, "list": (list ?? mine).map(\.json), "card": card, "cards": cards, "agents": agents] as JSONObject)
        }
    }

    private func card(_ name: String, _ kind: String = "pc") -> JSONObject { ["name": name, "kind": kind] }

    func testADeviceNamesItselfAndNobodyNamesMeOrAStranger() throws {
        let it = try Three(), office = try it.office.me, laptop = try it.laptop.me, me = try it.tablet.me
        let stranger = person("stranger").text
        try it.says(it.laptop, card: card("Laptop"), cards: [office.text: card("His office"), me.text: card("Mine now"), stranger: card("Bank"), laptop.text: card("Twice")])
        func names() -> [PersonKey: String] { it.notes.read().cards.mapValues(\.name) }
        XCTAssertEqual(names(), [laptop: "Laptop", office: "His office"])
        try it.says(it.office, card: card("Studio"), cards: [laptop.text: card("Stolen", "phone")])
        try it.says(it.laptop, card: card("Laptop"), cards: [office.text: card("His office")])
        XCTAssertEqual(names(), [laptop: "Laptop", office: "Studio"], "what another one calls it never replaces its own word")
    }

    func testWhichAgentDidItIsSaidByTheDeviceThatSignedIt() throws {
        let it = try Three(), list = try it.list
        let byOffice = try XCTUnwrap(list.first { if case .add = $0 { return true } else { return false } }).mark
        try it.says(it.laptop, agents: [byOffice: "Rob", String(repeating: "x", count: 43): "Nobody"])
        XCTAssertEqual(it.notes.read().agents, [byOffice: "Rob"])
        try it.says(it.office, agents: [byOffice: "Ida"])
        try it.says(it.laptop, agents: [byOffice: "Rob"])
        XCTAssertEqual(it.notes.read().agents, [byOffice: "Ida"])
        guard case .entry(let removal) = try it.tablet.removes(try it.laptop.me) else { return XCTFail("not removed") }
        try it.says(it.office, agents: [removal.mark: "Mallory"])
        XCTAssertEqual(it.notes.read().agents, [byOffice: "Ida"], "nobody puts an agent beside what I signed")
    }

    func testADeviceHasHeardARemovalWhenItHoldsItNotWhenItSaysAnythingElse() throws {
        let it = try Three(), office = try it.office.me, before = try it.list
        guard case .entry(let removal) = try it.tablet.removes(try it.laptop.me) else { return XCTFail("not removed") }
        it.notes.change { $0.knows[removal.mark] = [] } // as the runtime writes it when it signs
        func knows() -> [PersonKey]? { it.notes.read().knows[removal.mark] }
        func says(_ message: JSONObject) throws { it.line(office, given: .list(try it.list)).says(message) }
        try it.says(it.office, list: before)
        try says(["t": "have", "v": 1, "h": PersonEntry.digest(before)])
        try says(["t": "have", "v": 1, "h": ""])
        try says(["t": "have", "v": 1])
        try says(["t": "heard", "v": 1])
        try it.says(it.office, refused: 1) // it sent something this device does not take: what it holds itself is not sure
        XCTAssertEqual(knows(), [])
        try says(["t": "have", "v": 1, "h": PersonEntry.digest(try it.list)])
        XCTAssertEqual(knows(), [office])
    }

    func testHeardCountsOnlyFromADeviceThatIsOut() throws {
        let it = try Three(), office = try it.office.me, laptop = try it.laptop.me
        let heard: JSONObject = ["t": "heard", "v": 1]
        let inside = it.line(office, given: .list(try it.list))
        inside.says(heard)
        XCTAssertNil(it.notes.read().told[office])
        XCTAssertFalse(inside.wire.closed)
        it.line(office, given: nil).says(heard)
        XCTAssertNil(it.notes.read().told[office], "one that is in cannot make this one forget to tell it")
        let gone = listOf("R:A A+B A-B")
        let outside = it.line(laptop, given: .notice(try XCTUnwrap(gone.notice(for: person("B").key))))
        outside.says(heard)
        XCTAssertEqual(it.notes.read().told[laptop], 1_000)
        XCTAssertTrue(outside.wire.closed)
    }

    func testAListIsAnsweredOnceAndUnknownWordsAreLeftAlone() throws {
        let it = try Three()
        let known = it.line(try it.laptop.me, given: .list(try it.list))
        known.says(["t": "list", "v": 1, "list": "no list", "card": card("x")] as JSONObject)
        XCTAssertEqual(known.wire.kinds, ["have"])
        let odd: [Any?] = [nil, "list", 7, [Any](), JSONObject(), ["t": "pair"], ["t": "sign", "data": "x"]]
        for one in odd { known.says(one) }
        XCTAssertEqual(known.wire.sent.count, 1)
        XCTAssertFalse(known.wire.closed)
    }

    func testWhatWaitsForItsTurnHasAnEndAndNothingOfItIsHeardAfterThat() throws {
        let it = try Three(), laptop = try it.laptop.me, list = try it.list
        var turns = [() -> Void]()
        func said(_ name: String) -> JSONObject { ["t": "list", "v": 1, "list": list.map(\.json), "card": card(name)] }
        let flood = it.line(laptop, given: .list(list), turn: { turns.append($0) })
        for _ in 0..<PersonLine.maxWaiting { flood.says(said("Flood")) }
        XCTAssertFalse(flood.wire.closed)
        flood.says(["t": "later version"] as JSONObject)
        XCTAssertTrue(flood.wire.closed, "words this version does not know wait as well")
        while !turns.isEmpty { turns.removeFirst()() }
        XCTAssertEqual(flood.wire.sent.count, 0)
        XCTAssertNil(it.notes.read().cards[laptop])

        // As many as may wait are all heard in their order, and then there is room for as many again.
        let honest = it.line(laptop, given: .list(list), turn: { turns.append($0) })
        for round in 1...2 {
            for i in 1...PersonLine.maxWaiting { honest.says(said("Laptop \(round).\(i)")) }
            for i in 1...PersonLine.maxWaiting {
                turns.removeFirst()()
                XCTAssertEqual(it.notes.read().cards[laptop]?.name, "Laptop \(round).\(i)")
            }
        }
        XCTAssertFalse(honest.wire.closed)
        XCTAssertEqual(honest.wire.sent.count, 2 * PersonLine.maxWaiting)
        XCTAssertEqual(turns.count, 0)
    }

    // MARK: two phones on one line

    /// A phone with everything a line needs, on one clock with the others.
    private final class Side {
        let phone: TestPhone
        let name: String
        let notes: PersonNotes
        let patience: PersonPatience
        let turns: PersonTurns
        let time: TestTime
        var changed = 0
        private(set) var line: PersonLine!
        private(set) var wire: TestWire!

        init(_ phone: TestPhone, _ name: String, _ time: TestTime) {
            self.phone = phone
            self.name = name
            self.time = time
            notes = PersonNotes(phone.place)
            patience = PersonPatience { time.at }
            turns = PersonTurns(time.set) { time.at }
        }

        func opens(to peer: PersonKey) {
            let wire = TestWire(peer), phone = self.phone, name = self.name, time = self.time, turns = self.turns
            let deps = PersonLine.Deps(look: { try phone.look }, speaker: phone.speaker, notes: notes, clock: { time.at },
                                       card: { PersonNotes.Card(name: name, kind: .phone) }, changed: { [unowned self] in self.changed += 1 }, noted: {})
            let out = { [unowned self] in (try? self.phone.there.contains(peer)) != true }
            line = PersonLine(wire, deps, patience.purse(peer, out: out)) { turns.add(peer, $0) }
            self.wire = wire
        }
        func hears(_ message: Any?) { line.hears(overTheLine(message ?? NSNull())) }
    }

    /// Both ends open, each says what it has, and everything is heard.
    private func connect(_ one: Side, _ other: Side) throws {
        one.opens(to: try other.phone.me)
        other.opens(to: try one.phone.me)
        one.wire.goes = { [unowned other] in other.line.hears($0) }
        other.wire.goes = { [unowned one] in one.line.hears($0) }
        try one.line.tell()
        try other.line.tell()
        one.time.run()
    }

    private func sides(_ names: String...) throws -> [Side] {
        let time = TestTime(TestPhone.begin)
        return try names.map { Side(try TestPhone(), $0, time) }
    }

    func testTwoDevicesTellEachOtherTheirListAndNames() throws {
        let s = try sides("Phone", "Tablet", "Third"), (a, b, c) = (s[0], s[1], s[2])
        try a.phone.speaker.begin()
        try b.phone.joins(a.phone)
        try c.phone.joins(a.phone) // b does not know that yet
        XCTAssertEqual(try b.phone.there.count, 2)
        try connect(a, b)
        XCTAssertEqual(try b.phone.there, try a.phone.there)
        XCTAssertEqual([a.changed, b.changed], [0, 1])
        XCTAssertEqual(b.notes.read().cards[try a.phone.me], PersonNotes.Card(name: "Phone", kind: .phone, own: true))
        XCTAssertEqual(a.notes.read().cards[try b.phone.me], PersonNotes.Card(name: "Tablet", kind: .phone, own: true))
        XCTAssertFalse(a.wire.closed || b.wire.closed)
        XCTAssertLessThanOrEqual(a.wire.sent.count + b.wire.sent.count, 6, "it comes to rest")
    }

    func testARemovedDeviceGetsTheNoticeAndNothingElseAndItsWordsChangeNothing() throws {
        let s = try sides("Phone", "Laptop", "Stolen", "Later"), (a, c, thief, later) = (s[0], s[1], s[2], s[3])
        try a.phone.speaker.begin()
        try c.phone.joins(a.phone)
        try thief.phone.joins(a.phone)
        try later.phone.joins(a.phone)
        XCTAssertTrue(done(try a.phone.removes(try thief.phone.me)))
        let hers = try c.phone.me, new = try later.phone.me
        a.notes.change { kept in
            kept.cards[hers] = PersonNotes.Card(name: "Laptop", kind: .phone, own: true)
            kept.cards[new] = PersonNotes.Card(name: "Later", kind: .phone, own: true)
        }

        a.opens(to: try thief.phone.me)
        try a.line.tell()
        XCTAssertEqual(a.wire.kinds, ["notice"])
        let word = Json.write(try XCTUnwrap(a.wire.sent.first))
        XCTAssertFalse(word.contains(new.text), "it does not learn of a device that came after it")
        XCTAssertFalse(word.contains("Later") || word.contains("Laptop") || word.contains("card"))

        // It lets a friend in by its old list, and says so with names and an agent; then that the other one is out.
        let friend = person("friend"), root = try thief.phone.root
        let join = joinOf("friend"), key = try thief.phone.me
        let sig = friend.sign(PersonEntry.joinText(root, by: key, key: friend.key, join: join))
        guard case .entry(let let1) = try thief.phone.speaker.letIn(friend.key, join: join, sig: sig) else { return XCTFail("it can do that on itself") }
        let before = (list: try a.phone.entries, files: a.phone.place.files)
        a.hears(["t": "list", "v": 1, "list": try thief.phone.entries.map(\.json), "card": ["name": "Bank", "kind": "pc"],
                 "cards": [hers.text: ["name": "Not hers", "kind": "pc"]], "agents": [let1.mark: "Mallory"]] as JSONObject)
        a.time.run()
        guard case .entry(let strike) = try thief.phone.removes(hers) else { return XCTFail("it can sign that on itself") }
        let chain = try XCTUnwrap(try thief.phone.look.list?.chain(to: key))
        a.hears(["t": "notice", "v": 1, "notice": ["chain": chain.entries.map(\.json), "removal": strike.json]] as JSONObject)
        a.hears(["t": "have", "v": 1, "h": PersonEntry.digest(before.list)] as JSONObject)
        a.time.run()
        XCTAssertEqual(try a.phone.entries, before.list)
        XCTAssertEqual(try a.phone.there, [try a.phone.me, hers, new])
        XCTAssertEqual(a.changed, 0)
        XCTAssertEqual(a.phone.place.files["my-id.json"], before.files["my-id.json"], "not one byte of the record")
        XCTAssertNil(a.notes.read().cards[key])
        XCTAssertEqual(a.notes.read().cards[hers]?.name, "Laptop")
        XCTAssertEqual(a.notes.read().agents, [:])
        XCTAssertEqual(Set(a.wire.kinds), ["notice"], "never a list")
    }

    func testAStrangersKeyHearsNothingAndIsNotHeard() throws {
        let s = try sides("Phone", "Stranger"), (a, x) = (s[0], s[1])
        try a.phone.speaker.begin()
        try x.phone.speaker.begin()
        let before = a.phone.place.files
        a.opens(to: try x.phone.me)
        try a.line.tell()
        XCTAssertTrue(a.wire.closed)
        a.opens(to: try x.phone.me)
        a.hears(["t": "list", "v": 1, "list": try x.phone.entries.map(\.json), "card": card("Bank")] as JSONObject)
        a.time.run()
        XCTAssertTrue(a.wire.closed)
        XCTAssertEqual(a.wire.sent.count, 0)
        XCTAssertEqual(a.phone.place.files, before)
    }

    func testARemovedDeviceHearsItSaysSoAndIsNotToldAgain() throws {
        let s = try sides("Phone", "Old"), (a, b) = (s[0], s[1])
        try a.phone.speaker.begin()
        try b.phone.joins(a.phone)
        XCTAssertTrue(done(try a.phone.removes(try b.phone.me)))
        try connect(a, b)
        XCTAssertEqual(try b.phone.look.is, .out)
        XCTAssertEqual(b.changed, 1)
        XCTAssertNotNil(a.notes.read().told[try b.phone.me])
        XCTAssertTrue(a.wire.closed)
        XCTAssertEqual(PersonWhom(try a.phone.look, a.notes.read(), now: a.time.at).pins, [])
    }

    func testAListFullOfWrongSignaturesEndsTheLineAndWhatHeldStays() throws {
        let s = try sides("Phone", "Tablet"), (a, b) = (s[0], s[1])
        try a.phone.speaker.begin()
        try b.phone.joins(a.phone)
        let key = try b.phone.me, root = try b.phone.root
        let good = person("good"), join = joinOf("good")
        guard case .entry(let held) = try b.phone.speaker.letIn(good.key, join: join, sig: good.sign(PersonEntry.joinText(root, by: key, key: good.key, join: join))) else { return XCTFail("not let in") }
        var list = try b.phone.entries.map(\.json)
        for i in 0..<20 { // each says that `key` signed it, and it did not
            let one = person("made up \(i)"), join = joinOf("made up \(i)")
            list.append(["t": "add", "root": root.text, "by": key.text, "key": one.text, "join": join,
                         "yes": one.sign("something else").text, "sig": one.sign(PersonEntry.joinText(root, by: key, key: one.key, join: join)).text])
        }
        a.opens(to: key)
        a.hears(["t": "list", "v": 1, "list": list, "card": card("Bank")] as JSONObject)
        a.time.run()
        XCTAssertTrue(a.wire.closed)
        XCTAssertEqual(a.wire.sent.count, 0, "no answer")
        XCTAssertEqual(try a.phone.there, [try a.phone.me, key, good.key])
        XCTAssertTrue(try a.phone.entries.contains(held))
        XCTAssertEqual(a.changed, 1, "what was new is passed on all the same")
        XCTAssertNil(a.notes.read().cards[key], "and nothing beside such a list counts")
        XCTAssertEqual(a.patience.left(key, out: false), PersonPatience.first - Double(PersonTurns.pause), "the pause after the turn is over already")
    }

    func testARecordThatCannotBeWrittenEndsTheLineAndTheNextOneBringsItAgain() throws {
        let s = try sides("Phone", "Tablet", "Third"), (a, b, c) = (s[0], s[1], s[2])
        try a.phone.speaker.begin()
        try b.phone.joins(a.phone)
        try c.phone.joins(a.phone)
        b.phone.place.full = true
        try connect(a, b)
        XCTAssertTrue(b.wire.closed)
        XCTAssertEqual(try b.phone.there.count, 2)
        XCTAssertEqual(b.patience.left(try a.phone.me, out: false), PersonPatience.first - Double(PersonTurns.pause))
        b.phone.place.full = false
        b.time.at += Int64(PersonPatience.first)
        try connect(a, b)
        XCTAssertEqual(try b.phone.there.count, 3)
        XCTAssertFalse(b.wire.closed)
    }

    // MARK: what stands beside the list

    func testANameIsOneShortLineOfPlainText() {
        XCTAssertEqual(PersonNotes.plain("  Ida's\n\tPhone \u{202E}x\u{0} "), "Ida's Phone x")
        XCTAssertEqual(PersonNotes.plain(String(repeating: "a", count: 90)), String(repeating: "a", count: 60))
        XCTAssertEqual(PersonNotes.plain("Büro 📱"), "Büro 📱")
        for nothing in ["", "   ", "\u{200B}\u{200B}", "\n"] { XCTAssertNil(PersonNotes.plain(nothing)) }
        XCTAssertNil(PersonNotes.plain(7))
        XCTAssertNil(PersonNotes.Card(["name": "x", "kind": "tv"]))
    }

    func testNotesAreReadBackAsTheyWereAndADamagedFileIsNoNotes() throws {
        let place = PhonePlace(), notes = PersonNotes(place)
        XCTAssertEqual(notes.read(), PersonNotes.Kept())
        let a = person("A").key, b = person("B").key
        let work: (inout PersonNotes.Kept) -> Void = { kept in
            kept.number = a
            kept.taken = PersonNotes.Taken(count: 3, at: TestPhone.begin)
            kept.cards = [a: PersonNotes.Card(name: "Phone", kind: .phone, own: true), b: PersonNotes.Card(name: "PC", kind: .pc)]
            kept.agents = ["x": "Ida"]
            kept.heard = [a: TestPhone.begin]
            kept.told = [b: 5]
            kept.knows = ["y": [a, b], "z": []]
        }
        var kept = PersonNotes.Kept()
        work(&kept)
        XCTAssertTrue(notes.change(work))
        XCTAssertEqual(PersonNotes(place).read(), kept)
        let writes = place.writes
        XCTAssertFalse(notes.change(work))
        XCTAssertEqual(place.writes, writes, "nothing new, nothing written")
        place.blind = true
        XCTAssertFalse(notes.change { $0.agents = [:] })
        place.blind = false
        XCTAssertEqual(notes.read(), kept, "a disk that cannot be read right now costs nothing")
        for harm in ["", "{", "[]", "{\"v\":2}"] {
            place.files[PersonNotes.file] = Crypto.utf8(harm)
            XCTAssertEqual(notes.read(), PersonNotes.Kept())
        }
    }
}

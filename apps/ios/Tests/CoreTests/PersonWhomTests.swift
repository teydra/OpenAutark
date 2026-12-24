// Owns: whom a phone keeps in touch with, as the desktop's test/unit/person/whom.test.ts: everybody while there is room, and with more
// devices than the meeting server takes, still each of them again and again, so that a stolen device cannot crowd anybody out by letting in
// new keys. Never: a connection.
import Foundation
import XCTest
@testable import AutarkCore

final class PersonWhomTests: XCTestCase {
    private func key(_ name: String) -> PersonKey { person(name).key }

    private func look(_ entries: [PersonEntry], _ me: PersonKey, _ seen: (PersonKey?) -> Int64 = { _ in 1 }) -> PersonLook {
        let list = listOf(entries)
        var snapshot = PersonRecord.Snapshot()
        snapshot.now = PersonRecord.Row(key: me, root: list.open.root)
        snapshot.keep(list) { PersonRecord.Seen(seen: seen($0.key), before: false) }
        return PersonLook(.here(snapshot))
    }

    private func whom(_ look: PersonLook, _ change: (inout PersonNotes.Kept) -> Void = { _ in }, now: Int64 = 0) -> PersonWhom {
        var kept = PersonNotes.Kept()
        change(&kept)
        return PersonWhom(look, kept, now: now)
    }

    func testRoomForAllThoseThatAreInFirst() {
        let entries = said("R:A A+B A+C A+D A-D")
        let all = whom(look(entries, key("A")))
        XCTAssertEqual(all.pins.map(\.pub), [key("B"), key("C"), key("D")], "those that are in, then those that are out and have not heard it")
        XCTAssertEqual(all.pins.map(\.fp), ["B", "C", "D"].map { Crypto.fingerprint(key($0).bytes) })
        XCTAssertNil(all.next)
        XCTAssertEqual(all.there, [key("A"), key("B"), key("C")])
        XCTAssertEqual(whom(look(entries, key("A")), { $0.told[self.key("D")] = 1 }).pins.map(\.pub), [key("B"), key("C")], "it has heard it")
    }

    func testOneThatLeftTellsThoseThatDoNotKnowYetAndARemovedOneHasNobody() throws {
        let entries = said("R:A A+B A+C C!")
        let leaving = try XCTUnwrap(entries.last).mark
        XCTAssertEqual(whom(look(entries, key("C"))).pins.map(\.pub), [key("A"), key("B")])
        XCTAssertEqual(whom(look(entries, key("C")), { $0.knows[leaving] = [self.key("A")] }).pins.map(\.pub), [key("B")])
        XCTAssertEqual(whom(look(entries, key("A"))).pins.map(\.pub), [key("B")], "one that left by itself knows it")
        XCTAssertEqual(whom(look(said("R:A A+B A+C A-C"), key("C"))).pins, [])
        let none = whom(PersonLook(.none))
        XCTAssertNil(none.me)
        XCTAssertEqual(none.fp, "")
        XCTAssertEqual(none.pins, [])
        XCTAssertEqual(none.there, [])
    }

    func testAMyIDThatReachedItsLimitHasNobody() {
        let entries = said("R:A A+B") + flood("A", PersonEntry.maxAdds)
        XCTAssertEqual(whom(look(entries, key("A"))).pins, [])
    }

    /// Twenty devices known for long, the last of them stolen, and what it let in later: all the rest that one list can hold.
    private struct Crowd {
        let own = (0..<20).map { person("own \($0)") }
        let his = (0..<150).map { person("his \($0)") }
        let late = person("late"), later = person("later")
        let entries: [PersonEntry]

        init() {
            let root = person("R"), first = own[0], thief = own[19]
            var all = [opens(root, first)]
            all += own.dropFirst().map { lets(root, first, $0) }
            all += his.map { lets(root, thief, $0) }
            all += [late, later].map { lets(root, first, $0) }
            entries = all
        }
    }

    func testTheDevicesKnownBeforeKeepNamingEachOtherInEveryTurn() {
        let crowd = Crowd()
        let known = Set(crowd.own.map(\.key))
        for me in [crowd.own[0].key, crowd.own[7].key, crowd.own[18].key] {
            let here = look(crowd.entries, me) { $0.map(known.contains) == true ? 1 : 2 }
            for turn in 0..<20 {
                let it = whom(here, now: Int64(turn) * PersonWhom.turn + 5)
                let pins = Set(it.pins.map(\.pub))
                XCTAssertEqual(it.pins.count, PersonWhom.most)
                XCTAssertEqual(pins.count, PersonWhom.most, "nobody twice")
                XCTAssertEqual(it.next, Int64(turn + 1) * PersonWhom.turn)
                XCTAssertTrue(known.subtracting([me]).isSubset(of: pins), "turn \(turn)")
            }
        }
    }

    func testThoseThatCameLaterStillMeetEveryHonestDeviceInTheSameTurn() {
        let crowd = Crowd()
        let all = [crowd.late, crowd.later] + crowd.own
        let looks = Dictionary(uniqueKeysWithValues: all.map { one in
            (one.key, look(crowd.entries, one.key) { [crowd.late.key, crowd.later.key].contains($0) ? 3 : 1 })
        })
        func names(_ one: PersonKey, _ other: PersonKey, _ turn: Int) -> Bool {
            whom(looks[one]!, now: Int64(turn) * PersonWhom.turn).pins.contains { $0.pub == other }
        }
        var longest = 0
        for one in [crowd.later] + crowd.own {
            var turn = 0
            while !(names(crowd.late.key, one.key, turn) && names(one.key, crowd.late.key, turn)) {
                turn += 1
                guard turn < 144 else { return XCTFail("\(one.name) does not meet it in a day") }
            }
            longest = max(longest, turn)
        }
        XCTAssertGreaterThan(longest, 0, "they had to wait for their turn, or this test shows nothing")
    }

    func testARemovedDeviceAmongSoManyStillComesUp() {
        let crowd = Crowd()
        let gone = crowd.his[3].key
        let here = look(crowd.entries + [removes(person("R"), crowd.own[0], [gone])], crowd.own[0].key)
        let turns = (0..<144).filter { turn in whom(here, now: Int64(turn) * PersonWhom.turn).pins.contains { $0.pub == gone } }
        XCTAssertGreaterThan(turns.count, 5, "several times in a day, so it hears its removal")
    }

    func testTheDrawIsTheSameOnBothSides() {
        XCTAssertEqual(PersonWhom.drawn("b", "a", 7), PersonWhom.drawn("a", "b", 7))
        XCTAssertNotEqual(PersonWhom.drawn("a", "b", 7), PersonWhom.drawn("a", "b", 8))
        XCTAssertEqual(PersonWhom.drawn("b", "a", 7), Crypto.hex(Crypto.sha256(Crypto.utf8("a\nb\n7"))))
    }
}

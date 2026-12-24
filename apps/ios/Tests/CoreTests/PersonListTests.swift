// Owns: who is in by a person's device list (My ID, PersonList), in whatever order its entries arrive, and its limits: the cases of the
// desktop's test/unit/person/list.test.ts, of which person-v1.json holds only some. Never: a network test.
import Foundation
import XCTest
@testable import AutarkCore

final class PersonListTests: XCTestCase {
    private let R = person("R"), A = person("A"), B = person("B"), C = person("C"), T = person("T"), X = person("X")

    /// `text` gives `expected`, in many orders of its entries.
    private func gives(_ text: String, _ expected: String, _ why: String, line: UInt = #line) {
        let entries = said(text)
        var dice = Dice(7)
        XCTAssertEqual(names(listOf(entries)), expected, why, line: line)
        for _ in 0..<60 { XCTAssertEqual(names(listOf(entries.shuffled(using: &dice))), expected, "\(why), in another order", line: line) }
    }
    private func finish(_ list: PersonList) -> PersonList.Finish? { list.standing.finished }

    // MARK: who is in

    func testRemovalsInAnyOrder() {
        gives("R:A A+B A+C A+D B-A/CD", "BCD", "the first PC is sold, the rest stays")
        gives("R:A A+B A+C A+D B-C A-B", "AD", "the laptop that removed one is removed itself: its removal still counts")
        gives("R:A A+B A+C A+D A-B B-C", "AD", "a thief removes a third one after he was removed")
        gives("R:A A+B A+C A+D B-C C-D D-B", "A", "a ring of three: each one is out")
        gives("R:A A+B B+C C+D B-C/D C-B D-C", "AD", "a ring in a chain")
        gives("R:A A+B A+C A+D A-B B-A/CD", "CD", "two remove each other: both are out")
        gives("R:A A+B A+C A+D B+T B-D/T A-B/CD", "AC", "a back door made by a thief falls with him")
        gives("R:A A+B A+C A+D B+T T-B A-B/CD", "ACD", "a back door that removes its maker falls all the same")
        gives("R:A A+B B+C A-B/C", "AC", "what a removed device had let in stays when it was ticked")
        gives("R:A A+B B+C A-B", "A", "and goes when it was not")
        gives("R:A A+B B+C C+E A-B/C", "ACE", "below a device that stays, all stays")
        gives("R:P P+A P+C P+B A-P/BC C-P/A", "AC", "two remove the same one with different ticks: who one of them left out is out")
        gives("R:A A+B A+C A-B B+T", "AC", "an add signed after the removal of its signer does not get in")
        gives("R:A A+B A+C B-C/ C-A/B A-C", "B", "the stay list of a removed device holds like the rest of its removal")
    }

    func testARemovalWalksPastItsOwnSigner() {
        gives("R:A A+B B+C C-A/", "C", "whoever removes the one far above stays in itself")
        gives("R:A A+B B+C C+D D-A", "D", "also further down")
    }

    func testAKeyThatIsOutStaysOut() {
        gives("R:A A+B A-B A+B", "A", "the old key, let in with the same words")
        XCTAssertEqual(names(listOf(said("R:A A+B A+C A-B") + [lets(R, A, B, join: joinOf("again")), lets(R, C, B)])), "AC", "the old key, let in again by anybody")
        gives("R:A A+B A-B A+N", "AN", "a new key")
    }

    func testTheOneThatLeavesIsGoneAndNobodyElseMoves() {
        gives("R:A A+B B+C B!", "AC", "what it had let in stays")
        gives("R:A A+B B+C A!", "BC", "the first one leaves")
        gives("R:A A+B A-B B!", "A", "removed and left")
        XCTAssertEqual(listOf("R:A A+B").joined([leaves(R, X)]).entries.count, 2, "who was never in has nothing to leave")
    }

    func testAListHasOneBeginning() {
        let list = listOf("R:A A+B A-B")
        XCTAssertEqual(list.joined([opens(R, T)]), list, "whoever kept the first key cannot begin it again")
        XCTAssertEqual(names(list.joined([opens(R, T), lets(R, T, person("U")), removes(R, T, [A.key])])), "A", "nor bring anybody in, nor throw anybody out")
        XCTAssertEqual(list.joined([lets(R, B, A)]), list, "nobody lets the first device in, so no ring")
        XCTAssertEqual(list.joined(said("R:A A+C", person("Other"))), list, "another person's entries")
        XCTAssertEqual(list.joined([lets(person("Other"), A, C)]), list)
    }

    func testWhatAStrangerSignedCountsOnceItsSignerIsIn() {
        let list = listOf("R:A A+B"), stranger = removes(R, X, [A.key, B.key])
        XCTAssertEqual(list.joined([stranger, lets(R, X, person("Y"))]), list)
        XCTAssertEqual(names(list.joined([stranger, lets(R, B, X)])), "X", "once B let it in, both count")
    }

    func testAKeyWithTwoAddsFallsWithOneOfThem() {
        let twice = said("R:A A+B A+C B+T C+T")
        XCTAssertEqual(names(listOf(twice)), "ABCT")
        XCTAssertEqual(names(listOf(twice + said("A-B"))), "AC", "a second add is no way around a removal")
    }

    func testWithEverybodyOutANewListBegins() {
        let out = listOf("R:A A+B A+C C-AB C!")
        XCTAssertEqual(names(out), "")
        let next = listOf("R:A A+B A+C", person("R2"))
        XCTAssertEqual(next.joined(out.entries), next, "the old entries have no word in it")
    }

    func testWhoMayExchangeAnything() {
        let standing = listOf("R:A A+B A+C A-C").standing
        XCTAssertTrue(standing.together(A.key, B.key))
        for (one, other) in [(A, C), (C, A), (A, A), (A, X), (X, A)] { XCTAssertFalse(standing.together(one.key, other.key), one.name + other.name) }
    }

    func testAListReadBackFromTheDiskIsThatListOrNone() {
        let list = listOf("R:A A+B B+C A-B/C C!"), all = list.entries, rest = Array(all.dropFirst())
        XCTAssertEqual(PersonList.restored(all), list)
        XCTAssertNil(PersonList.restored([]), "nothing")
        XCTAssertNil(PersonList.restored(rest), "without its beginning")
        XCTAssertNil(PersonList.restored([rest[0], all[0]] + rest.dropFirst()), "not begun with it")
        XCTAssertNil(PersonList.restored(all.filter { $0 != rest[0] }), "without the entry that let a signer in")
        XCTAssertNil(PersonList.restored(all + [rest[0]]), "one entry twice")
        XCTAssertNil(PersonList.restored(all + [opens(R, X)]), "two beginnings")
        XCTAssertNil(PersonList.restored(all + [lets(person("R2"), A, person("Y"))]), "an entry of another My ID")
        XCTAssertNil(PersonList.restored(all + [lets(R, B, A)]), "the first device let in once more")
    }

    func testJoiningGivesTheSameListWhenNothingIsNew() {
        let held = listOf("R:A A+B A+C")
        XCTAssertEqual(held.joined(said("A+B R:A")), held)
        XCTAssertEqual(held.joined([]), held)
        XCTAssertEqual(held.joined(said("A+D A+D")).entries.count, 4, "one entry given twice")
    }

    // MARK: the limits

    func testTwoHundredAddsFinishTheList() {
        let held = listOf("R:A A+B A+T")
        XCTAssertEqual(held.room, 197)
        let almost = held.joined(flood("T", 197))
        XCTAssertNil(finish(almost), "the last one that fits")
        XCTAssertEqual(almost.room, 0)
        XCTAssertEqual(almost.standing.now.count, 200)
        XCTAssertEqual(finish(almost.joined(said("A+C"))), .devices)
        for sort in ["x", "y"] {
            let list = held.joined(flood("T", 300, sort))
            XCTAssertEqual(finish(list), .devices)
            XCTAssertEqual(list.entries.count, 201, "cut off exactly at the limit")
            XCTAssertEqual(list.room, 0)
            XCTAssertFalse(list.mayRemove(A.key))
            XCTAssertFalse(list.standing.together(A.key, B.key), "nobody in it may be trusted any more")
            XCTAssertEqual(list.joined(said("A-T")), list, "a finished list takes nothing more")
            XCTAssertEqual(names(listOf(list.entries)), names(list), "and is still a list of its own")
            XCTAssertEqual(PersonList.restored(list.entries), list)
        }
    }

    func testFiftyRemovalsByOneDeviceFinishTheList() {
        let held = listOf("R:A A+B A+T"), almost = held.joined(strikes("T", 49))
        XCTAssertNil(finish(almost))
        XCTAssertNil(finish(almost.joined(strikes("B", 49))), "counted for each signer")
        let last = almost.joined(strikes("T", 3, "more "))
        XCTAssertEqual(finish(last), .removals)
        XCTAssertEqual(last.entries.count, 3 + 50, "cut off exactly at the limit")
        XCTAssertEqual(last.joined(said("A-T")), last)
        XCTAssertEqual(last.room, 0)
        XCTAssertEqual(almost.joined(strikes("T", 49)), almost, "the same removal once more is not a new one")
        XCTAssertNil(finish(listOf("R:A A+B A! B!").joined([])), "leaving counts for nothing")
    }

    func testFourHundredRemovalsInAllFinishTheList() {
        let held = listOf("R:A A+T").joined(flood("T", 20))
        let many = (0..<20).flatMap { strikes("made up \($0)", 25, "\($0) ") }
        XCTAssertNil(finish(held.joined(Array(many[..<399]))))
        XCTAssertEqual(finish(held.joined(Array(many[..<400]))), .removals)
        XCTAssertEqual(held.joined(many).entries.count, 22 + 400, "cut off exactly at the limit")
    }

    func testAListThatIsCutOffStillHoldsEverySigner() {
        let row = [A] + (0..<260).map { person("row \($0)") }
        var dice = Dice(3)
        let list = listOf(said("R:A") + zip(row, row.dropFirst()).map { lets(R, $0, $1) }.shuffled(using: &dice))
        XCTAssertEqual(finish(list), .devices)
        XCTAssertEqual(list.standing.ever.count, 201)
        XCTAssertEqual(list.chain(to: row[200].key)?.count, 201)
        XCTAssertNil(list.chain(to: row[201].key))
        XCTAssertEqual(PersonList.restored(list.entries), list)
    }

    func testTheRemovalThatWouldFinishTheListIsNotSigned() {
        let held = listOf("R:A A+B A+C")
        func signs(_ list: PersonList, _ by: Named) -> PersonList.Removal? { list.removal(of: C.key, me: by.key, mine: []) }
        let one = PersonList.Removal.sign(out: [C.key], stay: [])
        XCTAssertEqual(signs(held.joined(strikes("A", 48)), A), one, "one more fits")
        let own = held.joined(strikes("A", 49))
        XCTAssertNil(finish(own))
        XCTAssertEqual(signs(own, A), .full)
        XCTAssertEqual(signs(own, B), one, "another device can still do it")
        XCTAssertEqual(finish(own.joined(said("A-C"))), .removals, "what would come of it")
        let signers = held.joined(flood("B", 10)), many = (0..<10).flatMap { strikes("made up \($0)", 40) }
        XCTAssertEqual(signs(signers.joined(Array(many[..<398])), A), one)
        let all = signers.joined(Array(many[..<399]))
        XCTAssertNil(finish(all))
        for by in [A, B] { XCTAssertEqual(signs(all, by), .full, "in all, whoever signs") }
    }
}

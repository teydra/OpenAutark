// Owns: from whom a device takes a person's device list (My ID, PersonTaking), what one that is out hears, how one joins and what the person
// is asked before a removal: the cases of the desktop's test/unit/person/taking.test.ts that person-v1.json does not hold. Each device
// here holds a list of its own and only ever gets something over `take` or `hear`, as it will over the line. Never: a network test.
import Foundation
import XCTest
@testable import AutarkCore

final class PersonTakingTests: XCTestCase {
    private let R = person("R"), A = person("A"), B = person("B"), C = person("C"), D = person("D"), N = person("N"), T = person("T"), U = person("U"), X = person("X")

    private func lines(_ text: String) -> [JSONObject] { said(text).map(\.json) }
    private func line(_ text: String) -> JSONObject { said(text)[0].json }
    /// The same entry with one signature that somebody else made.
    private func forged(_ line: JSONObject, _ field: String = "sig") -> JSONObject {
        var line = line
        line[field] = X.sign("forged").text
        return line
    }
    private func takes(_ held: PersonList, _ me: Named, from: Named, _ given: Any?) -> PersonList? { held.take(given, me: me.key, from: from.key)?.list }
    private func hears(_ held: PersonList, _ me: Named, from: Named, _ notice: Any?) -> PersonList? { held.hear(notice, me: me.key, from: from.key) }
    /// What is said to a device that is out, whether it is true or not.
    private func says(_ chain: [JSONObject], _ removal: JSONObject) -> JSONObject { ["chain": chain, "removal": removal] }

    // MARK: taking a list

    func testADeviceTakesAListOnlyFromOneThatIsIn() {
        let held = listOf("R:A A+B A+C A+T A-T"), news = lines("R:A A+B A+C A+T A-T B+D")
        XCTAssertEqual(names(takes(held, A, from: B, news)), "ABCD")
        for (why, me, from) in [
            ("one that is out", A, T), ("one that was never in", A, X), ("one that is in only by the list it brings", A, D), ("itself", A, A), ("a device that is out asks for nothing", T, B),
        ] { XCTAssertNil(held.take(news, me: me.key, from: from.key), why) }
    }

    func testAKickedOutDeviceThrowsNobodyOut() {
        let held = listOf("R:A A+B A+C A+T A-T")
        XCTAssertNil(takes(held, A, from: T, lines("R:A A+B A+C A+T A-T T-ABC")))
        XCTAssertNil(hears(held, A, from: T, says(lines("R:A A+T"), line("T-ABC"))), "nor by telling them that they are out")
        XCTAssertNil(hears(held, A, from: U, says(lines("R:A A+T T+U"), line("T-ABC"))), "nor by a new key it made for itself")
        XCTAssertNil(hears(held, A, from: U, says(lines("R:A A+T T+U"), line("U-A"))))
    }

    func testAThiefWhoIsFasterStaysUntilHeIsRemovedThereToo() {
        let start = listOf("R:A A+B A+C"), b = start.joined(said("B-C")), c = start.joined(said("C-B"))
        let a = takes(start, A, from: C, c.entries.map(\.json))
        XCTAssertEqual(names(a), "AC", "the thief was here first")
        XCTAssertNil(a?.take(b.entries.map(\.json), me: A.key, from: B.key), "so A does not take B's removal")
        XCTAssertEqual(a?.removal(of: C.key, me: A.key, mine: []), .sign(out: [C.key], stay: []))
        let after = a?.joined(said("A-C"))
        XCTAssertEqual(names(after), "A")
        XCTAssertNil(after?.take(c.entries.map(\.json), me: A.key, from: C.key), "now he is out here as well")
        XCTAssertEqual(names(after?.joined(said("A+N"))), "AN", "B is back with a new key")
    }

    func testBadEntriesAreLeftOutAndTheGoodOnesTaken() throws {
        let held = listOf("R:A A+B")
        let bad: [Any] = [forged(line("A+X"), "yes"), NSNull(), "x", ["t": "add"]]
        let given: [Any] = [held.entries.map(\.json) as [Any], bad, lines("B+C") as [Any]].flatMap { $0 }
        let got = try XCTUnwrap(held.take(given, me: A.key, from: B.key))
        XCTAssertEqual(names(got.list), "ABC")
        XCTAssertEqual(got.refused, 4)
        XCTAssertFalse(got.newer)
        let same = try XCTUnwrap(got.list.take(got.list.entries.map(\.json), me: A.key, from: B.key))
        XCTAssertEqual(same.list, got.list, "nothing new: the same list")
        XCTAssertEqual(same.refused, 0)
        XCTAssertEqual(takes(held, A, from: B, [forged(line("A+B"))]), held, "a known entry with a bad signature changes nothing")
    }

    func testAnEntryOfALaterKindIsLeftOutAndSaid() throws {
        let held = listOf("R:A A+B")
        let got = try XCTUnwrap(held.take([["t": "rename", "root": R.text, "by": B.text] as JSONObject] + lines("B+C"), me: A.key, from: B.key))
        XCTAssertEqual(names(got.list), "ABC")
        XCTAssertEqual(got.refused, 1)
        XCTAssertTrue(got.newer)
        let odd: [Any] = [["t": 5.0], ["kind": "add"], [line("B+C")]]
        XCTAssertEqual(held.take(odd, me: A.key, from: B.key)?.newer, false, "that is no later kind")
    }

    func testWhatIsNoListIsRefused() {
        let held = listOf("R:A A+B"), one = line("B+C"), most = PersonList.maxEntries
        XCTAssertEqual(most, 802)
        for given in [nil, NSNull(), 5.0, "list", JSONObject(), ["0": one], [JSONObject](repeating: one, count: most + 1)] as [Any?] {
            XCTAssertNil(held.take(given, me: A.key, from: B.key))
            XCTAssertNil(PersonList.first(given, root: R.key, me: A.key, by: B.key))
        }
        let filled = lines("R:A A+B") + [JSONObject](repeating: one, count: most - 2)
        XCTAssertEqual(names(takes(held, A, from: B, filled)), "ABC", "the longest one")
        XCTAssertNotNil(PersonList.first(filled, root: R.key, me: B.key, by: A.key))
        XCTAssertNil(PersonList.first(filled + [one], root: R.key, me: B.key, by: A.key))
    }

    func testAFinishedListGoesNoFurther() throws {
        let held = listOf("R:A A+B A+T")
        let full = try XCTUnwrap(takes(held, A, from: T, (held.entries + flood("T", 200)).map(\.json)))
        XCTAssertEqual(full.standing.finished, .devices)
        XCTAssertNil(takes(full, A, from: B, lines("R:A A+B A+T B-T")), "not even from a good one")
        XCTAssertEqual(full.cannotLetIn(N.key, me: A.key), .out)
        XCTAssertNil(full.removal(of: T.key, me: A.key, mine: []))
        XCTAssertNil(PersonList.first(full.entries.map(\.json), root: R.key, me: B.key, by: A.key), "and nobody joins by it")
        XCTAssertNil(hears(full, A, from: B, listOf("R:A A+B B-A").notice(for: A.key)?.json))
        XCTAssertNil(full.give(me: A.key, to: B.key))
        let more = try XCTUnwrap(takes(held, A, from: T, (held.entries + strikes("T", 50)).map(\.json)))
        XCTAssertEqual(more.standing.finished, .removals)
    }

    // MARK: joining a person

    func testTheFirstListOfADevice() {
        let list = listOf("R:A A+B A+C B-C"), given = list.entries.map(\.json)
        func first(_ given: [JSONObject], root: Named? = nil, me: Named, by: Named) -> String? { names(PersonList.first(given, root: (root ?? R).key, me: me.key, by: by.key)) }
        XCTAssertEqual(first(given, me: B, by: A), "AB")
        XCTAssertEqual(first(given.reversed(), me: B, by: A), "AB", "in any order")
        XCTAssertNil(first(given, root: A, me: B, by: A), "another person than the digits said")
        XCTAssertNil(first(given, me: C, by: A), "it is out already")
        XCTAssertNil(first(given, me: N, by: A), "it is not in it")
        XCTAssertNil(first(given, me: A, by: B), "the one it speaks with did not let it in")
        XCTAssertNil(first(lines("R:A A+B A+C"), me: C, by: B), "another one did")
        XCTAssertNil(first(Array(given.dropFirst()), me: B, by: A), "no beginning")
        XCTAssertNil(first([forged(given[0], "yes")] + given.dropFirst(), me: B, by: A), "a forged one")
        XCTAssertNil(first(given + [opens(R, T).json], me: B, by: A), "two beginnings")
        XCTAssertEqual(first(given + [opens(person("R2"), T).json], me: B, by: A), "AB", "the beginning of another person is none")
        XCTAssertNil(first(lines("R:A A+D D+B A-D/B"), me: B, by: D), "the one that let it in is out")
    }

    func testADeviceThatJoinsAgainBringsTheRemovalsItHolds() {
        func joins(_ list: PersonList, by: Named, held: PersonList? = nil, told: [Any] = []) -> String? {
            switch list.joinList(me: N.key, by: by.key, held: held, told: told) {
            case .success(let list): return names(list)
            case .failure(let reason): return reason.rawValue
            }
        }
        let given = listOf("R:A A+B A+C A+N"), viaC = listOf("R:A A+B A+C C+N")
        XCTAssertEqual(joins(given, by: A), "ABCN")
        XCTAssertEqual(joins(given, by: A, held: listOf("R:A A+B A+C A-C B!")), "AN", "what it held counts on")
        XCTAssertEqual(joins(viaC, by: C, held: listOf("R:A A+B A+C B-C")), "removed", "C is out by what N holds itself")
        // What others say counts for this one question, and only with the way from the first device to its signer.
        XCTAssertEqual(joins(viaC, by: C, told: [lines("R:A A+B B-C")]), "removed")
        XCTAssertEqual(joins(viaC, by: C, told: [[JSONObject](), lines("A-B"), lines("A-C")]), "removed", "one of several is enough")
        XCTAssertEqual(joins(viaC, by: C, told: [lines("A-N")]), "removed", "the joining one itself")
        XCTAssertEqual(joins(viaC, by: C, told: [lines("A-B")]), "ABCN", "one that has no part in this; it is not kept")
        XCTAssertEqual(joins(viaC, by: C, told: [lines("X-C")]), "ABCN", "a removal by one that was never in")
        XCTAssertEqual(joins(viaC, by: C, told: [[forged(line("A-C"))]]), "ABCN", "nor a forged one")
        let tooLong = [JSONObject](repeating: line("A-C"), count: PersonList.maxEntries + 1)
        for told in [NSNull(), "A-C", ["0": line("A-C")], [NSNull()], tooLong] as [Any] { XCTAssertEqual(joins(viaC, by: C, told: [told]), "ABCN") }
        XCTAssertEqual(joins(given, by: A, held: listOf("R:A A+B").joined(strikes("B", 50))), "finished")
        XCTAssertEqual(joins(given, by: A, held: listOf("R:A A+B").joined(strikes("B", 49))), "ABCN")
    }

    func testWhatADeviceKnowsByItselfAboutAJoin() {
        let list = listOf("R:A A+B A+C A+D B-C D!")
        XCTAssertNil(list.cannotJoin(by: A.key))
        XCTAssertNil(list.cannotJoin(by: N.key), "one it never heard of: the list will tell")
        XCTAssertEqual(list.cannotJoin(by: C.key), .removed)
        XCTAssertEqual(list.cannotJoin(by: D.key), .removed, "one that left lets nobody in")
        XCTAssertEqual(list.joined(flood("B", 200)).cannotJoin(by: A.key), .finished)
    }

    // MARK: a device that is out

    func testADeviceThatIsOutHearsOneThingAndCanCheckIt() throws {
        let start = listOf("R:A A+B A+C"), other = start.joined(said("B+D D-C B+E"))
        let notice = try XCTUnwrap(other.notice(for: C.key))
        XCTAssertEqual(notice.chain.entries, said("R:A A+B B+D"), "the removal and the way to its signer, not a word more")
        XCTAssertEqual([PersonEntry.remove(notice.removal)], said("D-C"))
        let heard = try XCTUnwrap(hears(start, C, from: B, notice.json))
        XCTAssertEqual(names(heard), "ABD", "D was not known to C: the way to it shows that it is one of its own")
        XCTAssertFalse(heard.standing.ever.contains(person("E").key))
        XCTAssertNil(takes(heard, C, from: B, other.entries.map(\.json)), "now it takes nothing more")
        XCTAssertEqual(names(hears(start, C, from: D, notice.json)), "ABD", "D may say it itself, though C did not know it")
        XCTAssertEqual(names(hears(start, C, from: A, overTheLine(notice.json))), "ABD", "and so may any other one")
        XCTAssertNil(hears(heard, C, from: B, notice.json), "and what it knows already changes nothing")
    }

    func testTheRemovalOfTheOneThatLetItIn() {
        let start = listOf("R:A A+B B+C"), other = start.joined(said("A-B"))
        XCTAssertEqual(names(hears(start, C, from: A, other.notice(for: C.key)?.json)), "A")
    }

    func testADeviceDoesNotBelieveThatItIsOutWithoutASignatureOfItsOwn() {
        let start = listOf("R:A A+B A+C"), chain = lines("R:A A+B"), removal = line("B-C"), other = person("Other")
        XCTAssertNotNil(hears(start, C, from: B, says(chain, removal)), "the truth")
        let lies: [(String, Any?)] = [
            ("nothing", nil), ("null", NSNull()), ("no chain", ["removal": removal]), ("no removal", ["chain": chain]), ("an add as removal", says(chain, line("A+D"))),
            ("a leave", says(chain, line("B!"))),
            ("a removal of somebody else that says C stays", says(chain, line("B-A/C"))),
            ("a removal by a stranger", says(chain, line("X-C"))),
            ("a removal by a stranger with a way that ends before it", says(lines("R:A A+B X+Y"), line("Y-C"))),
            ("a forged signature", says(chain, forged(removal))),
            ("a forged step", says(lines("R:A") + [forged(line("A+X"), "yes")], line("X-C"))),
            ("a true one with a forged step beside it", says(chain + [forged(line("A+X"), "yes")], removal)),
            ("a true one that brings something else along", says(chain + lines("A!"), removal)),
            ("another beginning", says([opens(R, T).json], line("T-C"))),
            ("another person", says(said("R:A A+B", other).map(\.json), removes(other, B, [C.key]).json)),
            ("too long", says([JSONObject](repeating: chain[0], count: PersonEntry.maxDevices + 1), removal)),
        ]
        for (why, notice) in lies { XCTAssertNil(hears(start, C, from: B, notice), why) }
        XCTAssertNil(hears(start, C, from: X, says(chain, removal)), "and hears nothing from a stranger, even the truth")
        XCTAssertNotNil(hears(start, C, from: B, says([JSONObject](repeating: chain[0], count: PersonEntry.maxDevices), removal)), "the longest way")
    }

    func testNobodyIsToldThatItIsOutWhenItIsNot() {
        let list = listOf("R:A A+B A+C B!")
        for one in [A, B, C, X] { XCTAssertNil(list.notice(for: one.key), one.name) }
        XCTAssertNil(listOf("R:A A+B A-X").notice(for: X.key), "a stranger, though a removal names it")
    }

    func testWhatADeviceGives() throws {
        let list = listOf("R:A A+B A+C A+D A-C D!")
        XCTAssertEqual(list.give(me: A.key, to: B.key), .list(list.entries))
        XCTAssertEqual(list.give(me: A.key, to: C.key), .notice(try XCTUnwrap(list.notice(for: C.key))))
        for (me, to) in [(C, A), (C, B), (A, D), (C, D), (D, C), (A, X), (X, A), (A, A), (C, C), (D, D)] { XCTAssertNil(list.give(me: me.key, to: to.key), "\(me.name) to \(to.name)") }
        XCTAssertNil(listOf("R:A A+B A+C A-B A-C").give(me: B.key, to: C.key), "two that are out have nothing to say to each other")
        let full = list.joined(flood("B", 200))
        for (me, to) in [(A, B), (A, C), (D, A)] { XCTAssertNil(full.give(me: me.key, to: to.key), "a finished list goes no further") }
    }

    func testADeviceThatLeftSaysThatAndNothingElse() throws {
        let start = listOf("R:A A+B A+D"), left = start.joined(said("D+N D!"))
        XCTAssertEqual(left.give(me: D.key, to: A.key), .list(said("D!")), "not whom it let in meanwhile")
        let a = try XCTUnwrap(takes(start, A, from: D, lines("D!")))
        XCTAssertEqual(names(a), "AB")
        XCTAssertNil(takes(a, A, from: D, lines("D+U")), "and after it nothing is taken from that one")
        XCTAssertEqual(left.joined(said("A-D/N")).give(me: D.key, to: B.key), .list(said("D!")), "also when it was removed as well")
    }

    func testWhichOfSeveralRemovalsIsTold() {
        func told(_ text: String) -> [PersonEntry]? { listOf(text).notice(for: D.key).map { [.remove($0.removal)] } }
        XCTAssertEqual(told("R:A A+B A+C A+D C-D A-C B-D"), said("B-D"), "whose signer is still there")
        XCTAssertEqual(told("R:A A+C A+D C-D A-C"), said("C-D"), "else the one there is")
        XCTAssertEqual(told("R:A A+B B+D A-B A-D"), said("A-D"), "the one that names it")
        XCTAssertEqual(told("R:A A+B A+C B+D C-D A-C A-B"), said("A-B"), "one by a device that is there explains more than one that names it")
    }

    // MARK: what the person presses

    func testTheQuestionBeforeARemoval() {
        let list = listOf("R:A A+B B+C C+D B+E A+F B!")
        func falls(_ target: String, _ held: PersonList) -> [String] {
            held.fallsWith(person(target).key, me: A.key).map { "\(nameList([$0.by])[0])>\(nameList([$0.key])[0])" }
        }
        XCTAssertEqual(falls("B", list), ["B>C", "B>E", "C>D"], "B is out already, and what it let in is still in")
        XCTAssertEqual(falls("C", list), ["C>D"])
        XCTAssertEqual(falls("F", list), [])
        XCTAssertEqual(falls("B", list.joined(said("A-C"))), ["B>E"], "who is out is not asked about")
        XCTAssertEqual(falls("B", list.joined(said("A-C/D"))), ["B>E", "C>D"], "but who stayed below it is")
        XCTAssertEqual(listOf("R:A A+B B+C").fallsWith(A.key, me: B.key), [], "not the one who asks, and not what stands behind it")
    }

    func testWhoIsAskedAboutAndNotTickedIsOut() throws {
        let list = listOf("R:A A+B B+C C+D B+E")
        for (ticked, left, count) in [("", "A", 4), ("C", "AC", 3), ("D", "AD", 3), ("CDE", "ACDE", 1)] {
            let mine = ticked.map { person(String($0)).key }
            guard case .sign(let out, let stay)? = list.removal(of: B.key, me: A.key, mine: mine) else { XCTFail(ticked); continue }
            XCTAssertEqual(out.count, count, "the button counts these")
            XCTAssertEqual(out, out.sorted())
            XCTAssertEqual(stay, mine.sorted())
            XCTAssertNotNil(PersonEntry(removeLine(R, A, out, stay)), "what comes out can be signed as it is")
            XCTAssertEqual(names(list.joined([removes(R, A, out, stay)])), left)
        }
    }

    func testARemovalThatMakesNoSenseIsNotSigned() {
        let list = listOf("R:A A+B B+C A+D"), done = list.joined(said("A-BC"))
        let cases: [(String, PersonList, Named, Named, Named?)] = [
            ("oneself", list, A, A, nil), ("a stranger", list, A, X, nil), ("by a stranger", list, X, A, nil), ("out and stay", list, A, B, B), ("oneself ticked", list, A, B, A),
            ("a tick for nobody", list, A, B, X), ("nothing is left to do", done, A, B, nil), ("a device that is out signs nothing", done, B, A, nil),
        ]
        for (why, held, me, target, mine) in cases {
            XCTAssertNil(held.removal(of: target.key, me: me.key, mine: mine.map { [$0.key] } ?? []), why)
        }
        XCTAssertNotNil(list.joined(said("B!")).removal(of: B.key, me: A.key, mine: []), "one that went itself can still be removed, with what it let in")
        XCTAssertNotNil(listOf("R:A A+B B!").removal(of: B.key, me: A.key, mine: []), "also when it let nobody in")
    }

    func testWhomADeviceMayLetIn() {
        let list = listOf("R:A A+B A+C A-C")
        XCTAssertNil(list.cannotLetIn(N.key, me: A.key))
        XCTAssertEqual(list.cannotLetIn(B.key, me: A.key), .known, "it is in")
        XCTAssertEqual(list.cannotLetIn(C.key, me: A.key), .known, "it is out, and comes with a new key")
        XCTAssertEqual(list.cannotLetIn(R.key, me: A.key), .known)
        XCTAssertEqual(list.cannotLetIn(N.key, me: C.key), .out)
        XCTAssertEqual(list.cannotLetIn(N.key, me: X.key), .out)
        XCTAssertEqual(list.joined(flood("B", 197)).cannotLetIn(N.key, me: A.key), .full)
        XCTAssertNil(list.joined(flood("B", 196)).cannotLetIn(N.key, me: A.key), "one more fits")
        let row = [A] + (0..<31).map { person("row \($0)") }
        let deep = listOf([opens(R, A)] + zip(row, row.dropFirst()).map { lets(R, $0, $1) })
        XCTAssertEqual(deep.cannotLetIn(N.key, me: row[31].key), .deep, "the server takes 32 in a row")
        XCTAssertNil(deep.cannotLetIn(N.key, me: row[30].key))
    }
}

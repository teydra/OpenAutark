// Owns: what it costs the iPhone to read what another device sends of a person's device list (My ID, PersonTaking): it asks the library only
// about signatures that would count, and after too many wrong ones not at all. The calls are counted here, never the time. The cases
// of the desktop's test/unit/person/looks.test.ts; those in person-v1.json say the same for single steps. Never: a network test.
import Foundation
import XCTest
@testable import AutarkCore

final class PersonLooksTests: XCTestCase {
    private let R = person("R"), A = person("A"), B = person("B"), C = person("C"), N = person("N"), W = person("W"), X = person("X")
    /// What a message of wrong ones may cost: with the eleventh it is over, and an `add` has two signatures.
    private let most = 2 * (PersonList.maxWrong + 1)

    private func row(_ name: String, _ count: Int) -> [Named] { (0..<count).map { person("\(name) \($0)") } }
    private func lines(_ text: String) -> [JSONObject] { said(text).map(\.json) }
    /// The same entry with a signature of the right shape that is not the one it should be.
    private func wrong(_ line: JSONObject, _ field: String = "sig") -> JSONObject {
        var line = line
        line[field] = X.sign("another text").text
        return line
    }
    private func takes(_ held: PersonList, _ given: [JSONObject]) throws -> (got: PersonList.Taken, looks: Int) {
        let (got, looks) = cost { held.take(given, me: A.key, from: B.key, library: $0) }
        return (try XCTUnwrap(got), looks)
    }
    private func hears(_ held: PersonList, from: Named, _ chain: [JSONObject], _ removal: JSONObject) -> (got: PersonList?, looks: Int) {
        cost { held.hear(["chain": chain, "removal": removal] as JSONObject, me: C.key, from: from.key, library: $0) }
    }

    // MARK: taking a list

    func testEntriesThatWouldNotCountCostNothing() throws {
        let held = listOf("R:A A+B"), many = row("other", PersonList.maxEntries), other = person("R2")
        for (why, given) in [("of another person", many.map { wrong(addLine(other, B, $0)) }), ("signed by nobody of this one", many.map { wrong(addLine(R, X, $0)) })] {
            let (got, looks) = try takes(held, given)
            XCTAssertEqual(got.list, held, why)
            XCTAssertEqual(got.refused, 0, why)
            XCTAssertFalse(got.stopped, why)
            XCTAssertEqual(looks, 0, why)
        }
    }

    func testAListFullOfWrongOnesEndsWithTheEleventh() throws {
        let held = listOf("R:A A+B"), made = row("made up", 198), nobody = row("nobody", PersonList.maxEntries)
        let adds = made.map { wrong(addLine(R, B, $0)) }
        let removals = made.flatMap { one in nobody.prefix(2).map { wrong(removeLine(R, one, [$0.key])) } }
        let ofOne = nobody.map { wrong(removeLine(R, B, [$0.key])) }
        for (why, given) in [("devices", adds), ("removals after them", adds + removals), ("removals before them", removals + adds), ("removals by one", ofOne)] {
            let (got, looks) = try takes(held, given)
            XCTAssertEqual(got.list, held, why)
            XCTAssertEqual(got.refused, PersonList.maxWrong + 1, why)
            XCTAssertTrue(got.stopped, why)
            XCTAssertLessThanOrEqual(looks, most, why)
        }
    }

    func testTenWrongOnesAreLeftOutAndWhatWasRightBeforeTheEleventhStays() throws {
        let held = listOf("R:A A+B"), signers = row("made up", 12)
        let good: [JSONObject] = signers.map { addLine(R, B, $0) } + (0..<30).map { removeLine(R, signers[$0 % 8], [person("nobody \($0)").key]) }
        let bad = row("nobody", PersonList.maxWrong + 1).map { wrong(removeLine(R, signers[9], [$0.key])) }, behind = lines("B-A")
        let got = try takes(held, good + bad + behind).got
        XCTAssertEqual(got.refused, PersonList.maxWrong + 1)
        XCTAssertTrue(got.stopped)
        XCTAssertEqual(got.list.entries, held.entries + good.compactMap { PersonEntry(shape: $0) }, "all that was right, and not the one behind the eleventh")
        XCTAssertEqual(got.list, try takes(held, good).got.list, "the same as from a list with only those")
        let again = try takes(got.list, good + bad + behind)
        XCTAssertEqual(again.got.list, got.list)
        XCTAssertTrue(again.got.stopped)
        XCTAssertLessThanOrEqual(again.looks, most, "the same list again costs only the wrong ones")
        let ten = try takes(got.list, good + Array(bad.dropFirst()) + behind).got
        XCTAssertEqual(ten.refused, PersonList.maxWrong)
        XCTAssertFalse(ten.stopped)
        XCTAssertFalse(ten.list.standing.now.contains(A.key), "one less, and the one behind them is taken")
    }

    func testBelowAWrongStepNothingIsLookedAt() throws {
        let held = listOf("R:A A+B"), below = row("below", 199)
        let adds = below.map { addLine(R, W, $0) }, removals = below.map { removeLine(R, $0, [person("nobody").key]) }
        let given: [JSONObject] = adds + removals + [removeLine(R, W, [A.key]), wrong(addLine(R, B, W), "yes")]
        let (got, looks) = try takes(held, given)
        XCTAssertEqual(got.list, held)
        XCTAssertEqual(got.refused, 1)
        XCTAssertFalse(got.stopped)
        XCTAssertEqual(looks, 1, "the yes of the one that lets in is looked at first")
    }

    // MARK: joining a person

    func testAnswersThatWouldChangeNothingCostNothing() {
        let list = listOf("R:A A+B A+C C+N")
        func joins(_ told: [[JSONObject]]) -> (got: Result<PersonList, PersonList.NoJoin>, looks: Int) {
            cost { list.joinList(me: N.key, by: C.key, told: told, library: $0) }
        }
        let adds = row("made up", 190).map { addLine(R, B, $0) }
        let idle = joins([adds, adds.map { wrong($0) }, lines("A-B")])
        XCTAssertEqual(idle.got, .success(list))
        XCTAssertEqual(idle.looks, 0)
        let lies = row("nobody", 40).map { wrong(removeLine(R, A, [C.key, $0.key].sorted())) }
        let lied = joins([lies, lies])
        XCTAssertEqual(lied.got, .success(list), "an answer with too many wrong ones counts as none")
        XCTAssertLessThanOrEqual(lied.looks, 2 * most)
        XCTAssertEqual(joins([lies, lines("A-C")]).got, .failure(.removed), "and the true one after them counts")
    }

    func testAFirstListWithTooManyWrongOnesIsNone() {
        let list = lines("R:A A+B A+N"), lies = row("made up", 100).map { wrong(addLine(R, B, $0)) }
        func first(_ given: [JSONObject]) -> (got: PersonList?, looks: Int) { cost { PersonList.first(given, root: R.key, me: N.key, by: A.key, library: $0) } }
        XCTAssertEqual(names(first(Array(lies.prefix(PersonList.maxWrong)) + list).got), "ABN")
        for (why, given) in [("before it", lies + list), ("after it", list + lies), ("beginnings", row("made up", 100).map { wrong(openLine(R, $0)) } + list)] {
            let (got, looks) = first(given)
            XCTAssertNil(got, why)
            XCTAssertLessThanOrEqual(looks, most + 2 * list.count, why)
        }
    }

    // MARK: a device that is out

    func testAStrangerCannotKeepADeviceBusy() {
        let held = listOf("R:A A+B A+C"), start = lines("R:A"), beside = row("beside", 196).map { addLine(R, B, $0) }, byX = removeLine(R, X, [C.key])
        let none = hears(held, from: X, start + beside, byX)
        XCTAssertNil(none.got)
        XCTAssertEqual(none.looks, 0, "his chain does not reach him")
        let forged = hears(held, from: X, start + beside + [wrong(addLine(R, A, X), "yes")], byX)
        XCTAssertNil(forged.got)
        XCTAssertEqual(forged.looks, 1, "right steps beside his way are not looked at first")
        let line = [W] + row("line", 195) + [X]
        let down: [JSONObject] = [wrong(addLine(R, A, W), "yes")] + zip(line, line.dropFirst()).map { addLine(R, $0, $1) }
        let far = hears(held, from: X, start + Array(down.reversed()), byX)
        XCTAssertNil(far.got)
        XCTAssertEqual(far.looks, 1, "nor steps below the wrong one")
        XCTAssertEqual(hears(held, from: B, start + beside, wrong(removeLine(R, B, [C.key]))).looks, 1, "the removal comes before the rest")
    }

    func testAWayLongerThanAnHonestDeviceLetsItGetIsHeard() throws {
        let held = listOf("R:A A+B A+C"), line = [B] + row("line", PersonProof.maxLinks + 8), last = try XCTUnwrap(line.last)
        let steps = zip(line, line.dropFirst()).map { addLine(R, $0, $1) }
        let (got, looks) = hears(held, from: B, lines("R:A") + steps, removeLine(R, last, [C.key]))
        XCTAssertEqual(got?.standing.now.contains(C.key), false, "a thief's devices do not ask how long it is")
        XCTAssertEqual(looks, 2 * steps.count + 1, "every step, once")
    }
}

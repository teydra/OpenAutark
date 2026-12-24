// Owns: how much work one of the person's devices may make for another, and in what order it is done, as the desktop's patience.test.ts and
// turns.test.ts: what an honest one says never costs it the line for good, and a stolen one that is still in the list gets no more out of it
// by opening lines again, by letting in new keys or by turning a clock. All of it on a clock of the test. Never: a message, a connection.
import Foundation
import XCTest
@testable import AutarkCore

final class PersonPatienceTests: XCTestCase {
    private static let minute: Int64 = 60_000
    private static let back = Int64(PersonPatience.back)
    private static let calm = Int64(PersonPatience.calm)
    /// What one list costs at most: the check stops there.
    private static let wrong = 11
    /// A line and a list on it are back after this.
    private static let pace = Int64(PersonPatience.opening + 1) * back

    private enum Came { case stands, ends, noLine, notLookedAt }

    private final class Rig {
        let time = TestTime(1_000_000)
        let patience: PersonPatience

        init() {
            let time = self.time
            patience = PersonPatience { time.at }
        }

        func left(_ name: String, out: Bool = false) -> Int64 { Int64(patience.left(person(name).key, out: out)) }
        func spend(_ name: String, _ cost: PersonCost) -> Bool { patience.spend(person(name).key, out: false, cost) }

        /// One line with one list in which `useless` signatures do not hold, if it may have one now.
        func list(_ name: String, _ useless: Int, _ how: PersonCost.How? = nil, out: Bool = false) -> Came {
            let key = person(name).key
            if patience.left(key, out: out) > 0 { return .noLine }
            if !patience.spend(key, out: out, PersonCost(messages: PersonPatience.opening)) || !patience.spend(key, out: out, PersonCost()) { return .ends }
            if !patience.may(key, out: out) { return .notLookedAt }
            return patience.spend(key, out: out, PersonCost(messages: 0, useless: useless, how: how)) ? .stands : .ends
        }
    }

    // MARK: patience

    func testAnHonestDeviceNeverWaits() {
        let rig = Rig()
        for i in 0..<3_000 {
            guard rig.list("honest", 0, .fine) == .stands else { return XCTFail("line \(i)") }
            rig.time.at += Self.pace
        }
        XCTAssertEqual(rig.left("honest"), 0)
    }

    func testTrueMessagesWithoutEndCostTheShortWaitEachTime() {
        let rig = Rig()
        var ends = 0
        for _ in 0..<1_000 {
            if rig.spend("busy", PersonCost(how: .fine)) { continue }
            ends += 1
            XCTAssertEqual(rig.left("busy"), Self.minute, "end \(ends)")
            rig.time.at += Self.minute
            XCTAssertEqual(rig.left("busy"), 0, "end \(ends)")
        }
        XCTAssertGreaterThan(ends, 5)
    }

    func testMessagesThatAreNothingNeverMakeTheWaitLonger() {
        let rig = Rig()
        for round in 0..<50 {
            var sent: Int64 = 1
            while rig.spend("odd", PersonCost()) {
                guard sent < Self.calm else { return XCTFail("the line never ends") }
                sent += 1
            }
            XCTAssertEqual(rig.left("odd"), Self.minute, "round \(round)")
            rig.time.at += Self.minute
            XCTAssertEqual(rig.left("odd"), 0, "round \(round)")
        }
    }

    func testWrongSignaturesDoubleTheWaitAndAListWithoutFaultEndsThat() {
        let rig = Rig()
        var waits = [Int64]()
        for _ in 0..<9 {
            XCTAssertEqual(rig.list("stolen", Self.wrong, .stopped), .ends)
            let wait = rig.left("stolen")
            waits.append(wait / Self.minute)
            rig.time.at += wait - 1
            XCTAssertEqual(rig.list("stolen", 0), .noLine, "not a moment sooner")
            rig.time.at += 1 + Self.calm * Self.back // what it owed is back as well: only the wait counts here
        }
        XCTAssertEqual(waits, [1, 2, 4, 8, 16, 32, 60, 60, 60])
        XCTAssertEqual(rig.list("stolen", 0, .fine), .stands, "it may come back: nobody is shut out for good")
        XCTAssertEqual(rig.list("stolen", Self.wrong, .stopped), .ends)
        XCTAssertEqual(rig.left("stolen"), Self.minute, "from the beginning")
    }

    func testAFewWrongOnesInEachListEmptyTheSharedAccount() {
        let rig = Rig()
        var lists = 0
        while lists < 20, rig.list("stolen", 10) == .stands {
            lists += 1
            rig.time.at += Self.pace // slow enough for its own account
        }
        XCTAssertTrue((3...12).contains(lists), "\(lists) lists")
        XCTAssertGreaterThanOrEqual(rig.left("stolen"), Self.minute)
    }

    func testNewKeysAreNoNewBeginning() {
        let rig = Rig()
        let day = 24 * 60 * Self.minute, end = rig.time.at + day
        var checked: Int64 = 0, next = 0
        while rig.time.at < end {
            for _ in 0..<4 {
                if rig.list("new \(next % 200)", Self.wrong, .stopped) == .ends { checked += Int64(Self.wrong) }
                next += 1
            }
            rig.time.at += Self.back
        }
        // 200 keys, each with one first list before it draws from the shared account, and one look each `back` after that.
        XCTAssertLessThanOrEqual(checked, Self.calm + 200 * Int64(Self.wrong) + day / Self.back)
    }

    func testWhatAStolenDeviceOwesIsNotTheMatterOfTheOthers() {
        let rig = Rig()
        for i in 0..<30 { _ = rig.list("new \(i)", Self.wrong, .stopped) }
        XCTAssertTrue(rig.patience.may(person("honest").key, out: false))
        XCTAssertEqual(rig.list("honest", 0, .fine), .stands)
        rig.time.at += Self.pace
        XCTAssertEqual(rig.list("honest", 0, .fine), .stands)
        XCTAssertEqual(rig.list("new 40", Self.wrong, .stopped), .ends)
        XCTAssertGreaterThan(rig.left("new 40"), Self.minute, "but one that sent a wrong one waits until the account has something again")
    }

    func testAListThatCannotBeKeptHereCostsTheShortWaitHoweverOften() {
        let rig = Rig()
        var waits = [Int64]()
        for _ in 0..<6 {
            XCTAssertEqual(rig.list("honest", 0, .failed), .ends, "the next line begins with the whole list")
            waits.append(rig.left("honest") / Self.minute)
            rig.time.at += rig.left("honest")
        }
        XCTAssertEqual(waits, [1, 1, 1, 1, 1, 1], "it is not the fault of the other one")
        XCTAssertEqual(rig.list("honest", 0, .fine), .stands)
        // Nor does it end the longer wait of one that sent wrong signatures.
        for _ in 0..<3 {
            _ = rig.list("stolen", Self.wrong, .stopped)
            rig.time.at += rig.left("stolen")
        }
        XCTAssertEqual(rig.list("stolen", 0, .failed), .ends)
        rig.time.at += rig.left("stolen")
        _ = rig.list("stolen", Self.wrong, .stopped)
        XCTAssertGreaterThanOrEqual(rig.left("stolen"), 8 * Self.minute)
    }

    func testARemovalLiftsTheWaitAndOneThatIsOutAlwaysWaitsTheShortTime() {
        let rig = Rig()
        for _ in 0..<8 {
            _ = rig.list("stolen", Self.wrong, .stopped)
            rig.time.at += rig.left("stolen")
        }
        _ = rig.list("stolen", Self.wrong, .stopped)
        XCTAssertGreaterThan(rig.left("stolen"), 30 * Self.minute)
        XCTAssertEqual(rig.left("stolen", out: true), 0, "it has to hear its removal now")
        for _ in 0..<5 {
            XCTAssertTrue(rig.patience.may(person("stolen").key, out: true), "whatever the shared account says")
            XCTAssertEqual(rig.list("stolen", Self.wrong, .stopped, out: true), .ends)
            XCTAssertEqual(rig.left("stolen", out: true), Self.minute)
            rig.time.at += Self.minute
        }
    }

    func testAClockSetBackMakesNobodyWaitLongerAndGivesNothing() {
        let rig = Rig()
        XCTAssertEqual(rig.list("stolen", Self.wrong, .stopped), .ends)
        rig.time.at -= 365 * 24 * 60 * Self.minute
        XCTAssertEqual(rig.left("stolen"), Self.minute)
        rig.time.at += Self.minute
        XCTAssertEqual(rig.left("stolen"), 0)

        let time = rig.time
        let account = PersonAccount { time.at }
        account.spend(Int(Self.calm))
        time.at -= 1_000 * Self.back
        XCTAssertEqual(account.left(), PersonPatience.back)
        time.at += Self.back
        XCTAssertEqual(account.left(), 0)
    }

    func testAnAccountGivesOneBackAtATimeAndWhatIsOwedIsPaidFirst() {
        let time = TestTime()
        let account = PersonAccount { time.at }
        time.at += 1_000 * Self.back
        account.spend(Int(Self.calm) + 5)
        XCTAssertEqual(account.left(), 6 * PersonPatience.back)
        time.at += 6 * Self.back
        XCTAssertEqual(account.left(), 0)
        XCTAssertEqual(account.left(2), PersonPatience.back)
    }

    // MARK: turns

    private let a = person("a").key, b = person("b").key, c = person("c").key

    private func order(_ time: TestTime) -> PersonTurns { PersonTurns(time.set) { time.at } }

    func testTheFirstAtOnceThenOneAtATimeWithAPauseAsLongAsTheWork() {
        let time = TestTime(), turns = order(time)
        var done = [String]()
        func work(_ name: String, _ ms: Int64) -> () -> Void { { done.append("\(name) \(time.at)"); time.at += ms } }
        turns.add(a, work("quick", 1))
        XCTAssertEqual(done, ["quick 0"], "before add() returns")
        turns.add(a, work("slow", 300))
        turns.add(a, work("last", 0))
        XCTAssertEqual(done.count, 1)
        time.run()
        XCTAssertEqual(done, ["quick 0", "slow \(1 + PersonTurns.pause)", "last \(1 + PersonTurns.pause + 300 + 300)"])
    }

    func testAHundredThingsOfOneMakeAnotherWaitForOneOfThem() {
        let time = TestTime(), turns = order(time)
        var done = [String]()
        for _ in 0..<100 { turns.add(a) { done.append("loud") } }
        turns.add(b) { done.append("quiet") }
        turns.add(c) { done.append("other") }
        time.run()
        XCTAssertLessThanOrEqual(done.firstIndex(of: "quiet") ?? 99, 2)
        XCTAssertLessThanOrEqual(done.firstIndex(of: "other") ?? 99, 3)
        XCTAssertEqual(done.count, 102, "nothing is dropped")
    }

    func testWorkThatAddsWorkDoesNotRunInsideItself() {
        let time = TestTime(), turns = order(time)
        var done = [String]()
        turns.add(a) {
            turns.add(self.b) { done.append("inner") }
            done.append("outer")
        }
        XCTAssertEqual(done, ["outer"])
        time.run()
        XCTAssertEqual(done, ["outer", "inner"])
    }

    func testAClockThatJumpsMakesNoPauseLongerThanASecond() {
        let time = TestTime(), turns = order(time)
        var done = [Int64]()
        turns.add(a) { time.at += TestPhone.day }
        turns.add(a) {
            done.append(time.at)
            time.at -= TestPhone.day
        }
        turns.add(a) { done.append(time.at) }
        time.run()
        XCTAssertEqual(done, [TestPhone.day + 1_000, 1_000 + PersonTurns.pause])
    }

    func testStoppedNothingRunsAfterIt() {
        let time = TestTime(), turns = order(time)
        var done = [String]()
        turns.add(a) { done.append("first") }
        turns.add(a) { done.append("second") }
        turns.stop()
        turns.add(a) { done.append("third") }
        time.run()
        XCTAssertEqual(done, ["first"])
        XCTAssertEqual(time.waiting, 0)
        let other = order(time)
        other.add(a) { other.stop() }
        XCTAssertEqual(time.waiting, 0, "also when the work itself stopped it")
    }
}

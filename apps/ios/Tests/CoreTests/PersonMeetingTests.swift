// Owns: how a phone gets its person's number, from the disk to the server's second yes, as the desktop's test/unit/person/number.test.ts, and
// what must hold on that connection when things go wrong: nobody is let near by it, and the person keeps the key and the list. What the
// phone says word by word stands in PersonMeetingCaseTests. Never: a socket.
import Foundation
import XCTest
@testable import AutarkCore

final class PersonMeetingTests: XCTestCase {
    private let yes: JSONObject = ["t": "number", "yes": true], no: JSONObject = ["t": "number", "yes": false]
    private let hour = PersonNumbering.Took.wait(.soon, 3_600_000), lost = PersonNumbering.Took.wait(.offline, 5_000)

    /// Rounds of one phone without a connection: the server's answer comes from the test, nil when it got lost.
    private final class Rounds {
        let phone: TestPhone
        let notes: PersonNotes
        var asked = [String]()

        init(_ phone: TestPhone) {
            self.phone = phone
            notes = PersonNotes(phone.place)
        }

        func round(_ say: @escaping (PersonNumbering.Command) -> JSONObject?) -> PersonNumbering.Took? {
            var came = [PersonNumbering.Took?]()
            let round = PersonNumbering(look: { [phone] in try phone.look }, speaker: phone.speaker, notes: notes, clock: { [phone] in phone.now }) { command, _, answer in
                self.asked.append(command.rawValue)
                answer(say(command).flatMap { PersonAnswer($0) })
            }
            round.round { came.append($0) }
            XCTAssertEqual(came.count, 1, "a round ends once")
            return came.first ?? nil
        }
    }

    private func first() throws -> TestPhone {
        let phone = try TestPhone()
        try phone.speaker.begin()
        return phone
    }

    // MARK: the number

    func testOnlyTheSecondYesCountsAndLaterTheDeviceAsksHaveAlone() throws {
        let phone = try first(), one = Rounds(phone)
        XCTAssertEqual(one.round { $0 == .take ? self.yes : self.no }, hour)
        XCTAssertNil(one.notes.read().number, "not shown, though it was taken")
        XCTAssertEqual(one.round { _ in self.yes }, .have)
        XCTAssertEqual(one.notes.read().number, try phone.root)
        XCTAssertEqual(one.round { _ in self.yes }, .have)
        XCTAssertEqual(one.asked, ["take", "have", "take", "have", "have"])
    }

    func testALostAnswerIsAskedAgainForTheSameNumber() throws {
        let phone = try first(), one = Rounds(phone), mine = try phone.root
        XCTAssertEqual(one.round { _ in nil }, lost)
        XCTAssertEqual(one.round { $0 == .take ? self.yes : nil }, lost)
        XCTAssertNil(one.notes.read().number)
        XCTAssertEqual(one.round { _ in self.yes }, .have)
        XCTAssertEqual(try phone.root, mine)
    }

    func testABusyServerSaysNeitherYesNorNo() throws {
        for code in ["busy", "blocked", "no_numbers"] {
            let phone = try first(), one = Rounds(phone), mine = try phone.root, key = try phone.me
            for _ in 0 ..< PersonNumbering.most + 2 {
                XCTAssertEqual(one.round { _ in ["t": "error", "code": code, "wait": 90.0] }, .wait(.soon, 90_000), code)
            }
            XCTAssertEqual(try phone.root, mine, code)
            XCTAssertEqual(try phone.me, key, code)
            XCTAssertNil(one.notes.read().taken, code)
        }
    }

    func testANumberOfSomebodyElseGivesANewRootFiveTimesAtMostAlsoOverRestarts() throws {
        let phone = try first(), one = Rounds(phone)
        var roots = [try phone.root]
        for count in 1 ..< PersonNumbering.most {
            XCTAssertEqual(one.round { _ in self.no }, .other)
            roots.append(try phone.root)
            if count == 2 { try phone.restart() } // the app ends in the middle: the count lies on the disk
        }
        XCTAssertEqual(Set(roots).count, PersonNumbering.most)
        XCTAssertEqual(phone.place.keys.count, 1, "the keys nobody uses are gone")
        try phone.restart()
        let after = Rounds(phone)
        XCTAssertEqual(after.round { _ in self.no }, hour)
        XCTAssertEqual(after.round { _ in self.yes }, hour)
        XCTAssertEqual(after.asked, ["take"], "the last round asked nothing any more")
        XCTAssertEqual(try phone.root, roots.last, "the fifth no threw nothing away")
        XCTAssertNil(after.notes.read().number)
        phone.day = 2
        XCTAssertEqual(after.round { _ in self.yes }, .have)
    }

    func testNothingIsBegunAnewOnceAnotherDeviceIsIn() throws {
        let phone = try first(), tablet = try TestPhone(), one = Rounds(phone)
        XCTAssertEqual(try tablet.joins(phone), "in")
        let mine = try phone.root
        XCTAssertEqual(one.round { _ in self.no }, hour)
        XCTAssertEqual(try phone.root, mine)
        XCTAssertEqual(try phone.look.is, .in)
        let other = Rounds(tablet) // whoever was let in never takes the number itself
        XCTAssertEqual(other.round { _ in self.yes }, .have)
        XCTAssertEqual(other.asked, ["have"])
    }

    /// Without the count on the disk an app that starts again and again would throw one My ID after the other away.
    func testNothingIsBegunAnewThatCouldNotBeCounted() throws {
        let phone = try first(), one = Rounds(phone), mine = try phone.root
        phone.place.full = true
        XCTAssertEqual(one.round { _ in self.no }, .wait(.soon, 30_000))
        XCTAssertEqual(try phone.root, mine)
        phone.place.full = false
        XCTAssertEqual(one.round { _ in self.no }, .other)
    }

    /// The clock stood a year ahead when the fifth no came, and is right again: nobody waits a year.
    func testAClockAYearWrongDoesNotHoldTheNumberBack() throws {
        for year in [365, -365] as [Int64] {
            let phone = try first(), one = Rounds(phone)
            one.notes.change { $0.taken = PersonNotes.Taken(count: PersonNumbering.most, at: phone.now + year * TestPhone.day) }
            XCTAssertEqual(one.round { _ in self.yes }, .have, "\(year) days")
        }
    }

    /// Told in the middle that somebody else has the number, the app is ended at any step: the next start has one key and one My ID.
    func testTheAppMayEndWhileItBeginsAnew() throws {
        for lives in 0 ... 40 {
            let phone = try first(), before = (root: try phone.root, key: try phone.me), one = Rounds(phone)
            phone.place.lives = lives
            _ = one.round { _ in self.no }
            let ended = phone.place.ended
            phone.place.lives = nil
            try phone.restart()
            XCTAssertEqual(try phone.look.is, .in, "after \(lives) steps")
            let again = Rounds(phone)
            XCTAssertEqual(again.round { _ in self.yes }, .have, "after \(lives) steps")
            if try phone.me == before.key { XCTAssertEqual(try phone.root, before.root) } else { XCTAssertNotEqual(try phone.root, before.root) }
            if !ended { XCTAssertNotEqual(try phone.root, before.root); return }
        }
        XCTFail("it never came through")
    }

    // MARK: the connection

    /// Whoever listens learns the key and whom it wants to meet, and nothing else: no company, no name, no number.
    func testTheHelloSaysNothingButThis() throws {
        let bench = try MeetingBench(try first())
        bench.opens()
        XCTAssertEqual(bench.said[0].keys.sorted(), ["box", "boxSig", "findable", "peers", "pub", "sig", "t", "v"])
        XCTAssertEqual(bench.said[0]["pub"] as? String, bench.key.text)
        XCTAssertEqual(bench.said[0]["findable"] as? Bool, false)
        XCTAssertEqual(bench.said[1].keys.sorted(), ["person", "ref", "t"])
        XCTAssertEqual((bench.said[1]["person"] as? JSONObject)?.keys.sorted(), ["links", "root"])
    }

    func testAnswersOfAnOlderConnectionCountNoMore() throws {
        let phone = try first(), bench = try MeetingBench(phone), mine = try phone.root
        bench.opens()
        bench.breaks()
        bench.gets(["t": "number", "ref": 1.0, "yes": false]) // the no to the first `take`, late
        XCTAssertEqual(try phone.root, mine)
        XCTAssertEqual(bench.meeting.waits, .offline)
        bench.opens()
        bench.gets(["t": "number", "ref": 1.0, "yes": true])
        XCTAssertEqual(bench.words, ["hello", "take", "hello", "take"], "the answer to the older question answers nothing here")
        bench.answers(yes: true)
        bench.answers(yes: true)
        XCTAssertNil(bench.meeting.waits)
        XCTAssertEqual(bench.words.suffix(2), ["have", "update"])
        XCTAssertEqual(bench.time.waiting, 0, "no timer is left")
    }

    func testAnAnswerSaidTwiceCountsOnce() throws {
        let phone = try first(), bench = try MeetingBench(phone)
        bench.opens()
        bench.gets(["t": "number", "ref": 1.0, "yes": true])
        bench.gets(["t": "number", "ref": 1.0, "yes": true])
        XCTAssertNil(bench.notes.read().number, "the yes to `take` is none to `have`")
        XCTAssertEqual(bench.meeting.waits, .offline)
    }

    /// Nothing for an hour: the same question again and again, and nothing given up.
    func testAnHourWithoutAnyAnswer() throws {
        let phone = try first(), bench = try MeetingBench(phone), mine = try phone.root, key = try phone.me
        bench.opens()
        bench.reaches(3_600_000)
        XCTAssertGreaterThan(bench.words.count, 100)
        XCTAssertEqual(Set(bench.words.dropFirst()), ["take"])
        XCTAssertEqual(try phone.root, mine)
        XCTAssertEqual(try phone.me, key)
        bench.answers(yes: true)
        bench.answers(yes: true)
        XCTAssertNil(bench.meeting.waits)
    }

    func testARecordThatCannotBeReadRightNowIsAskedAgain() throws {
        let phone = try first(), bench = try MeetingBench(phone), key = try phone.me
        bench.connects()
        bench.gets(["t": "challenge", "v": 1.0, "n": "n", "max": 2.0, "numbers": 1.0])
        phone.place.blind = true
        bench.gets(["t": "ready"])
        XCTAssertEqual(bench.words, ["hello"])
        XCTAssertEqual(bench.meeting.waits, .soon)
        phone.place.blind = false
        bench.reaches(30_000)
        XCTAssertEqual(bench.words, ["hello", "take"])
        XCTAssertEqual(try phone.me, key)
    }

    func testAfterStopItSaysNothingMore() throws {
        let bench = try MeetingBench(try first())
        bench.opens()
        bench.meeting.stop()
        let before = bench.happens.count
        bench.answers(yes: true)
        bench.pins = [PersonWhom.Pin(person("A").key)]
        bench.meeting.refresh()
        bench.meeting.ready(on: bench)
        bench.reaches(3_600_000)
        XCTAssertEqual(bench.happens.count, before)
        XCTAssertNil(bench.meeting.hello(["t": "challenge", "n": "n", "max": 2.0, "numbers": 1.0], box: bench.box, on: bench))
        XCTAssertEqual(bench.time.waiting, 0)
    }

    /// While the connection fails all the time, it only waits: nothing is written, and no key is made.
    func testAConnectionThatFailsAllTheTimeChangesNothing() throws {
        let phone = try first(), bench = try MeetingBench(phone), files = phone.place.files, keys = phone.place.keys
        for _ in 0 ..< 200 {
            bench.opens()
            bench.breaks()
        }
        XCTAssertEqual(phone.place.files, files)
        XCTAssertEqual(phone.place.keys, keys)
        XCTAssertEqual(bench.meeting.waits, .offline)
        XCTAssertEqual(bench.time.waiting, 0)
    }
}

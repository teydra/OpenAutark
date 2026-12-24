// Owns: the tests of the lines between a person's own devices (My ID), as the desktop's links.test.ts: they find each other, hear of every
// change, and nobody can make them work without end, shut out an honest device or get in with a key the list does not have. Never: who opens
// a line and which of two stays (PersonDialCaseTests), the last word of a removed device (PersonLastWordTests).
import Foundation
import XCTest
@testable import AutarkCore

final class PersonLinksTests: XCTestCase {
    private let minute: Int64 = 60_000

    func testTwoDevicesFindEachOtherAndWhatOneDoesTheOtherHasAtOnce() throws {
        let net = TestNet(), all = try net.people(("office", nil), ("laptop", "office"), ("tablet", "office"))
        let (office, laptop, tablet) = (try found(all["office"]), try found(all["laptop"]), try found(all["tablet"]))
        let (a, b, c) = (try LineSite(net, office), try LineSite(net, laptop), try LineSite(net, tablet))
        for site in [a, b, c] { site.links.reach() }
        net.pass(3 * minute)
        XCTAssertTrue(try a.online(laptop))
        XCTAssertTrue(try a.online(tablet))
        XCTAssertTrue(try b.online(tablet), "the laptop never heard of the tablet before, and heard it from the office")
        XCTAssertTrue(done(try office.removes(tablet.me)))
        a.links.tell()
        net.pass(5_000)
        XCTAssertFalse(try b.has(tablet))
        XCTAssertEqual(try tablet.look.is, .out)
        XCTAssertFalse(try c.online(office))
        XCTAssertTrue(try a.online(laptop))
    }

    func testAKeyThatIsNotInTheListGetsNoLine() throws {
        let net = TestNet(), all = try net.people(("office", nil), ("laptop", "office"))
        let office = try found(all["office"]), a = try LineSite(net, office)
        let stranger = try TestPhone()
        stranger.time = net.time
        try stranger.speaker.begin()
        let one = StolenPhone(net, stranger)
        for from in [PersonFrom.near, .meeting] {
            XCTAssertNil(try one.opens(office, over: from))
            XCTAssertEqual(one.code, 4003)
        }
        XCTAssertEqual([a.gives, a.takes, a.changed], [0, 0, 0])
        XCTAssertFalse(try a.online(stranger))
    }

    /// Nothing of the list, no name and nothing it says goes in: only that it is out.
    func testARemovedDeviceGetsItsNoticeAndNothingElse() throws {
        let net = TestNet(), all = try net.people(("office", nil), ("phone", "office"), ("tablet", "office"))
        let (office, phone, tablet) = (try found(all["office"]), try found(all["phone"]), try found(all["tablet"]))
        let a = try LineSite(net, office), thief = StolenPhone(net, phone)
        XCTAssertTrue(done(try office.removes(phone.me)))
        let later = try TestPhone()
        later.time = net.time
        XCTAssertEqual(try later.joins(phone), "in")
        let held = try office.entries
        let line = try found(try thief.opens(office))
        net.pass(1_000)
        for message in [thief.says(try thief.list()), ["t": "have", "v": 1, "h": "other"], ["t": "notice", "v": 1, "notice": JSONObject()]] as [JSONObject] { line.channel.send(message) }
        net.pass(1_000)
        XCTAssertFalse(line.heard.isEmpty)
        XCTAssertEqual(Set(line.kinds), ["notice"])
        XCTAssertFalse(line.heard.contains { Json.write($0).contains((try? tablet.me.text) ?? "?") || Json.write($0).contains("Phone") }, "no other device and no name")
        XCTAssertEqual(try office.entries, held)
        XCTAssertFalse(try a.has(later))
        line.channel.send(["t": "heard", "v": 1])
        net.pass(1_000)
        XCTAssertTrue(line.isClosed, "it knows it now")
        XCTAssertNil(try thief.opens(office), "and nobody has to tell it again")
    }

    func testAThousandChangesAndAThousandMessagesAtOnce() throws {
        let net = TestNet(), all = try net.people(("office", nil), ("laptop", "office"))
        let (office, laptop) = (try found(all["office"]), try found(all["laptop"]))
        let (a, b) = (try LineSite(net, office), try LineSite(net, laptop))
        a.links.reach()
        b.links.reach()
        net.pass(minute)
        let looks = a.looks, gives = b.gives, signs = a.signs + b.signs
        for _ in 0..<1_000 { b.links.tell() }
        net.pass(5_000)
        // The first at once, and one more for all that changed until its next turn.
        XCTAssertLessThanOrEqual(b.gives - gives, 2)
        XCTAssertTrue(try a.online(laptop))
        XCTAssertEqual(a.signs + b.signs, signs, "nothing ended for it: the same line stands")
        XCTAssertLessThan(a.looks - looks, 30)

        // The same as a thousand messages, as a device with a fault may send them: it loses the line, and has it back.
        let mad = StolenPhone(net, laptop)
        b.links.stop()
        net.at[fingerprint(try laptop.me)] = nil
        net.pass(5 * minute)
        let takes = a.takes
        // The line ends when too many wait, so it may open a few more until its account is empty. Then it has to wait.
        let most = Int(PersonPatience.calm) / (PersonPatience.opening + PersonLine.maxWaiting) + 2
        while mad.lines <= most, let line = try mad.opens(office) {
            for _ in 0..<(mad.lines == 1 ? 1_000 : 30) { line.channel.send(mad.says(try mad.list())) }
            net.pass(10_000)
            XCTAssertTrue(line.isClosed)
        }
        XCTAssertGreaterThanOrEqual(mad.lines, 1)
        XCTAssertLessThanOrEqual(mad.lines, most, "its account is still not empty")
        XCTAssertLessThan(a.takes - takes, Int(PersonPatience.calm))
        XCTAssertTrue(try a.has(laptop), "still one of the person's devices")
        let again = try LineSite(net, laptop)
        again.links.reach()
        net.pass(3 * minute)
        XCTAssertTrue(try a.online(laptop) && again.online(office), "a minute, not an hour")
    }

    func testWrongEntriesEndTheLineAndHoursOfTryingCostNextToNothing() throws {
        let net = TestNet(), all = try net.people(("office", nil), ("laptop", "office"), ("phone", "office"))
        let (office, laptop, phone) = (try found(all["office"]), try found(all["laptop"]), try found(all["phone"]))
        let (a, b) = (try LineSite(net, office), try LineSite(net, laptop))
        a.links.reach()
        b.links.reach()
        net.pass(3 * minute)
        let thief = StolenPhone(net, phone), later = try TestPhone()
        later.time = net.time
        XCTAssertEqual(try later.joins(phone), "in")
        let line = try found(try thief.opens(office)), start = office.speaker.looks, wrong = 11
        line.channel.send(thief.says(try thief.list() + thief.wrong()))
        net.pass(1_000)
        XCTAssertTrue(line.isClosed)
        XCTAssertTrue(try a.has(later), "the true entry beside them is kept")
        XCTAssertTrue(try b.has(later), "and told to the others, for nobody else will")
        XCTAssertLessThanOrEqual(office.speaker.looks - start, wrong + 2)

        // Three hours in which it tries twice a minute.
        let checked = office.speaker.looks, lines = thief.lines, end = net.time.at + 180 * minute
        while net.time.at < end {
            if let next = try thief.opens(office) { next.channel.send(thief.says(try thief.wrong())) }
            net.pass(minute / 2)
        }
        // It waits 1, 2, 4, 8, 16, 32, 60 and 60 minutes.
        XCTAssertLessThanOrEqual(thief.lines - lines, 8)
        XCTAssertLessThanOrEqual(office.speaker.looks - checked, 8 * wrong)

        // And all the while the others are as they were.
        XCTAssertTrue(try a.online(laptop))
        XCTAssertTrue(done(try laptop.removes(later.me)))
        b.links.tell()
        net.pass(5_000)
        XCTAssertFalse(try a.has(later))
    }

    func testOpeningLinesWithoutEndCostsLittleAndAnHonestDeviceStillGetsItsLine() throws {
        let net = TestNet(), all = try net.people(("office", nil), ("laptop", "office"), ("phone", "office"))
        let (office, laptop, phone) = (try found(all["office"]), try found(all["laptop"]), try found(all["phone"]))
        let a = try LineSite(net, office), knock = try found(net.at[fingerprint(try office.me)])
        a.links.reach()
        net.pass(1_000)
        let thief = StolenPhone(net, phone), signs = a.signs, looks = a.looks
        for _ in 0..<300 {
            let (mine, other) = TestPipe.pair(net.time)
            knock(other, .meeting)
            mine.sendText("not a handshake")
        }
        net.settle()
        for _ in 0..<300 { _ = try thief.opens(office) }
        XCTAssertLessThanOrEqual(a.signs - signs, Int(PersonLinks.knocks))
        XCTAssertLessThanOrEqual(a.looks - looks, Int(PersonLinks.knocks))
        XCTAssertLessThanOrEqual(thief.lines, Int(PersonPatience.calm) / 3)

        // The own way out is not counted, so nobody can close it from outside.
        let b = try LineSite(net, laptop), end = net.time.at + 5 * minute
        b.links.reach()
        while net.time.at < end {
            for _ in 0..<150 { knock(TestPipe.pair(net.time).1, .meeting) }
            net.pass(5_000)
        }
        XCTAssertTrue(try a.online(laptop))
    }

    func testWhoeverFillsOneWayDoesNotCloseTheOther() throws {
        let net = TestNet(), all = try net.people(("office", nil), ("laptop", "office"))
        let (office, laptop) = (try found(all["office"]), try found(all["laptop"]))
        let a = try LineSite(net, office), knock = try found(net.at[fingerprint(try office.me)]), honest = StolenPhone(net, laptop)
        for (full, free) in [(PersonFrom.near, PersonFrom.meeting), (.meeting, .near)] {
            let silent = (0...Int(PersonLinks.knocks)).map { _ -> TestPipe in
                let (mine, other) = TestPipe.pair(net.time)
                knock(other, full)
                return mine
            }
            net.settle()
            XCTAssertEqual(silent.map(\.isClosed), silent.indices.map { $0 == Int(PersonLinks.knocks) }, "\(full) is full")
            XCTAssertNil(try honest.opens(office, over: full))
            let line = try honest.opens(office, over: free)
            XCTAssertNotNil(line, "over \(free) it comes in")
            line?.channel.close()
            net.pass(minute)
        }
        XCTAssertEqual(a.takes, 0)
    }

    func testNewKeysThatAStolenDeviceLetsInAreNoNewBeginning() throws {
        let net = TestNet(), all = try net.people(("office", nil), ("laptop", "office"), ("phone", "office"))
        let (office, laptop, phone) = (try found(all["office"]), try found(all["laptop"]), try found(all["phone"]))
        let (a, b) = (try LineSite(net, office), try LineSite(net, laptop))
        a.links.reach()
        b.links.reach()
        net.pass(3 * minute)
        let his = try (0..<8).map { _ -> StolenPhone in
            let one = try TestPhone()
            one.time = net.time
            XCTAssertEqual(try one.joins(phone), "in")
            return StolenPhone(net, one)
        }
        let thief = StolenPhone(net, phone)
        try found(try thief.opens(office)).channel.send(thief.says(try thief.list()))
        net.pass(2_000)
        for one in his { XCTAssertTrue(try a.has(one.phone)) }
        let checked = office.speaker.looks, wrong = 11
        func tries(_ minutes: Int64, each pause: Int64) throws -> Int {
            let end = net.time.at + minutes * minute
            while net.time.at < end {
                for one in his { try one.opens(office)?.channel.send(one.says(try one.wrong())) }
                net.pass(pause)
            }
            return office.speaker.looks - checked
        }
        // One first list each. After it all of them have only what the account they share gives back, however many they are; the last one it
        // let in may owe a list, and so may one that came in beside it.
        XCTAssertLessThanOrEqual(try tries(10, each: minute / 2), (his.count + 2) * wrong + Int(Double(10 * minute) / PersonPatience.back))
        // And the wait of each doubles: in an hour none has more than six lists after its first.
        XCTAssertLessThanOrEqual(try tries(50, each: 2 * minute), his.count * wrong * 7)
        XCTAssertTrue(try a.online(laptop), "the laptop never noticed")
        XCTAssertTrue(done(try laptop.removes(phone.me, asked: his.map { try $0.phone.me })))
        b.links.tell()
        net.pass(5_000)
        XCTAssertFalse(try a.has(phone))
        for one in his { XCTAssertFalse(try a.has(one.phone), "Remove ends all of them") }
    }

    func testARemovalLiftsTheWaitWhenThisDeviceOpensTheLine() throws { try liftsTheWait(theyOpen: false) }
    func testARemovalLiftsTheWaitWhenTheOtherOneOpensIt() throws { try liftsTheWait(theyOpen: true) }

    /// The device that was shut out for an hour hears within minutes that it is removed.
    private func liftsTheWait(theyOpen: Bool) throws {
        let net = TestNet(), all = try net.people(("office", nil), ("phone", "office"))
        let (office, phone) = (try found(all["office"]), try found(all["phone"]))
        let a = try LineSite(net, office), thief = StolenPhone(net, phone)
        a.links.reach()
        for _ in 0..<9 {
            var line = try thief.opens(office)
            while line == nil {
                net.pass(minute)
                line = try thief.opens(office)
            }
            line?.channel.send(thief.says(try thief.wrong()))
            net.pass(1_000)
        }
        net.pass(5 * minute)
        XCTAssertNil(try thief.opens(office), "it is in the middle of an hour")
        let honest = try LineSite(net, phone) // answers, and opens nothing by itself
        if theyOpen {
            net.at[fingerprint(try phone.me)] = nil
            honest.links.reach()
        }
        XCTAssertTrue(done(try office.removes(phone.me)))
        a.links.tell()
        net.pass(3 * minute)
        XCTAssertEqual(try phone.look.is, .out)
    }

    func testARemovedDeviceThatWasOffForMonthsHearsIt() throws {
        let net = TestNet(), all = try net.people(("office", nil), ("laptop", "office"), ("phone", "office"))
        let (office, laptop, phone) = (try found(all["office"]), try found(all["laptop"]), try found(all["phone"]))
        net.time.at += 90 * TestPhone.day
        // Meanwhile: the laptop let in a tablet, and that one removed the phone.
        let tablet = try TestPhone()
        tablet.time = net.time
        XCTAssertEqual(try tablet.joins(laptop), "in")
        try laptop.tells(office)
        try office.tells(laptop)
        try laptop.tells(tablet)
        XCTAssertTrue(done(try tablet.removes(phone.me)))
        try tablet.tells(laptop)
        try laptop.tells(office)
        let (a, p) = (try LineSite(net, office), try LineSite(net, phone))
        XCTAssertFalse(try a.has(phone))
        a.links.reach()
        p.links.reach()
        net.pass(3 * minute)
        XCTAssertEqual(try phone.look.is, .out, "the phone knew nothing of the tablet")
        XCTAssertNotNil(a.notes.read().told[try phone.me])
        XCTAssertFalse(try a.links.pins().map(\.pub).contains(phone.me), "nobody has to tell it again")
    }

    func testAListThatCannotBeToldOrWrittenDownNow() throws {
        let net = TestNet(), all = try net.people(("office", nil), ("laptop", "office"), ("tablet", "office"))
        let (office, laptop, tablet) = (try found(all["office"]), try found(all["laptop"]), try found(all["tablet"]))
        let (a, b, c) = (try LineSite(net, office), try LineSite(net, laptop), try LineSite(net, tablet))
        for site in [a, b, c] { site.links.reach() }
        net.pass(3 * minute)
        let (first, second) = (try TestPhone(), try TestPhone())
        for one in [first, second] { one.time = net.time }
        XCTAssertEqual(try first.joins(office), "in")
        a.failsToTell = try laptop.me
        a.links.tell()
        net.pass(1_000)
        XCTAssertTrue(try c.has(first))
        XCTAssertFalse(try a.online(laptop))
        a.failsToTell = nil
        net.pass(5 * minute)
        XCTAssertTrue(try a.online(laptop) && b.has(first))

        // The storage of the laptop is full for half an hour: each of the two others gets a line once a minute, no more and no less, and
        // knocks a few times in between, which costs the laptop one signature each. With room again it has everything soon.
        XCTAssertEqual(try second.joins(office), "in")
        b.failsToTake = true
        a.links.tell()
        let takes = b.takes, signs = b.signs
        net.pass(30 * minute)
        XCTAssertFalse(try b.has(second))
        XCTAssertLessThanOrEqual(b.takes - takes, 2 * 31)
        XCTAssertLessThanOrEqual(b.signs - signs, 2 * (30 + 5 * 30))
        b.failsToTake = false
        net.pass(3 * minute)
        XCTAssertTrue(try b.has(second) && b.online(office) && b.online(tablet))
    }

    func testHeavyMessagesCostMoreAndAListAsLongAsTheyGetIsNoTrouble() throws {
        let net = TestNet(), all = try net.people(("office", nil), ("phone", "office"))
        let (office, phone) = (try found(all["office"]), try found(all["phone"]))
        let a = try LineSite(net, office), thief = StolenPhone(net, phone)
        let line = try found(try thief.opens(office)), long = String(repeating: "x", count: 4 * PersonLinks.heavy)
        line.channel.send(["t": "list", "v": 1, "list": try thief.list(), "card": JSONObject(), "cards": ["x": long] as JSONObject, "agents": JSONObject()])
        net.pass(100)
        XCTAssertFalse(line.isClosed)
        var sent = 1
        while sent < 40, !line.isClosed {
            line.channel.send(["t": "later version", "x": long])
            net.pass(100)
            sent += 1
        }
        XCTAssertLessThanOrEqual(sent, Int(PersonPatience.calm) / 4)
        XCTAssertFalse(try a.online(phone))
        net.pass(minute + 10_000)
        XCTAssertNotNil(try thief.opens(office), "and again after the short wait")
    }

    /// The other side takes the connection and says nothing: after ten seconds the next way has its turn.
    func testAHandshakeThatNeverEndsIsClosedAndTheNextWayIsTried() throws {
        let net = TestNet(), all = try net.people(("office", nil), ("laptop", "office"))
        let (office, laptop) = (try found(all["office"]), try found(all["laptop"]))
        var silent = [TestPipe]()
        let deaf: PersonLinks.Way = { _ in { then in
            let (mine, other) = TestPipe.pair(net.time)
            silent.append(other)
            then(mine)
        } }
        let good: PersonLinks.Way = { fp in
            guard let answers = net.at[fp] else { return nil }
            return { then in
                let (mine, other) = TestPipe.pair(net.time)
                answers(other, .meeting)
                then(mine)
            }
        }
        let a = try LineSite(net, office, ways: [deaf, good]), b = try LineSite(net, laptop, ways: [deaf, good])
        a.links.reach()
        b.links.reach()
        net.pass(PersonLinks.handshake - 1)
        XCTAssertFalse(try a.online(laptop))
        XCTAssertFalse(silent.contains(where: \.isClosed))
        net.pass(3_000)
        XCTAssertTrue(try a.online(laptop) && b.online(office))
        XCTAssertEqual(silent.first?.isClosed, true)
    }

    /// Those it still has to tell may be off for weeks. Whoever gives it no line has said nothing, so it still counts as one that does not know.
    func testADeviceThatLeftTriesAtMostOnceAnHourAndIsHeardWhenTheOtherOneIsBack() throws {
        let net = TestNet(), all = try net.people(("office", nil), ("phone", "office"))
        let (office, phone) = (try found(all["office"]), try found(all["phone"]))
        let p = try LineSite(net, phone), its = fingerprint(try office.me)
        var dials = [Int64]()
        net.at[its] = { [time = net.time] pipe, _ in
            dials.append(time.at)
            pipe.close(code: 4003)
        }
        func longest() -> Int64 { zip(dials, dials.dropFirst()).map { $1 - $0 }.max() ?? 0 }
        p.links.reach()
        net.pass(20 * minute)
        XCTAssertTrue((minute..<minute + 1_000).contains(longest()), "one that is in tries each minute")

        _ = try PersonActs(speaker: phone.speaker, notes: p.notes).leave()
        dials = []
        p.links.tell()
        net.pass(12 * 60 * minute)
        XCTAssertTrue((60 * minute..<61 * minute).contains(longest()))
        XCTAssertLessThan(dials.count, 24)
        XCTAssertEqual(p.notes.read().knows.values.map(\.count), [0])
        XCTAssertEqual(try p.links.pins().map(\.pub), [try office.me])

        for moved in [false, true] {
            let before = dials.count
            if moved { p.links.found(its) } else { p.links.wake() }
            net.pass(5_000)
            XCTAssertGreaterThan(dials.count, before, "it does not wait out its rest")
            net.pass(3 * 60 * minute)
        }

        let a = try LineSite(net, office)
        XCTAssertTrue(try a.has(phone))
        p.links.wake()
        net.pass(5_000)
        XCTAssertFalse(try a.has(phone))
        XCTAssertTrue(try p.links.pins().isEmpty)
        XCTAssertFalse(try p.online(office))
    }

    func testStoppedNoLineStaysAndNoneComes() throws {
        let net = TestNet(), all = try net.people(("office", nil), ("laptop", "office"))
        let (office, laptop) = (try found(all["office"]), try found(all["laptop"]))
        let (a, b) = (try LineSite(net, office), try LineSite(net, laptop))
        a.links.reach()
        b.links.reach()
        net.pass(minute)
        XCTAssertTrue(try a.online(laptop))
        a.links.stop()
        a.links.tell()
        a.links.wake()
        let looks = a.looks
        net.pass(10 * minute)
        XCTAssertFalse(try a.online(laptop))
        XCTAssertFalse(try b.online(office))
        XCTAssertEqual(a.looks, looks)
    }
}

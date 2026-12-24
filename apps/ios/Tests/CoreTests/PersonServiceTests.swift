// Owns: the tests of My ID while the app runs (PersonService): when it speaks and when it is quiet, a key that does not open for a while, a
// server that is not there, and that what one device does reaches the others. Several phones talk through a meeting server in this process.
// Never: what the person presses (PersonPressTests), the server connection itself (PersonRelayTests), the lines (PersonLinksTests).
import Foundation
import XCTest
@testable import AutarkCore

/// Phones of one person: the first one began and let the others in. None of them is in front yet.
func phones(_ server: TestServer, _ count: Int) throws -> [ServicePhone] {
    let all = (0..<count).map { ServicePhone(server, name: "Phone \($0 + 1)") }
    try all[0].phone.speaker.begin()
    for one in all.dropFirst() { XCTAssertEqual(try one.phone.joins(all[0].phone), "in") }
    return all
}

final class PersonServiceTests: XCTestCase {
    private let minute: Int64 = 60_000
    private let hour: Int64 = 3_600_000
    private let server = TestServer(TestTime(TestPhone.begin))
    private var time: TestTime { server.time }

    func testPhonesOfOnePersonMeetAndHearWhatOneOfThemDoes() throws {
        let all = try phones(server, 3), (a, b, c) = (all[0], all[1], all[2])
        for one in all { one.service.front(true) }
        time.run(minute)
        for one in all {
            XCTAssertEqual(one.word, "in")
            XCTAssertEqual(one.devices.filter { $0["online"] as? Bool == true }.count, 2)
            XCTAssertEqual(one.service.get()["number"] as? String, PersonNumber.digits(PersonNumber.long(try a.phone.root)))
        }
        XCTAssertEqual(try b.shows(c)["name"] as? String, "Phone 3", "it never met that one before")
        let pressed = a.removes(try c.phone.me)
        time.run(minute)
        XCTAssertTrue(pressed.worked)
        XCTAssertEqual(c.word, "out")
        XCTAssertEqual(c.service.get()["outBy"] as? String, "Phone 1")
        XCTAssertEqual([a.devices.count, b.devices.count], [2, 2])
        XCTAssertNil(try a.shows(b)["behind"], "it knows of it")
        XCTAssertEqual(server.online, [fingerprint(try a.phone.me), fingerprint(try b.phone.me)], "a device that is out has nothing left to say")
    }

    func testANewNameReachesTheOthers() throws {
        let all = try phones(server, 2)
        for one in all { one.service.front(true) }
        time.run(minute)
        all[0].name = "Kitchen"
        all[0].service.renamed()
        time.run(minute)
        XCTAssertEqual(try all[1].shows(all[0])["name"] as? String, "Kitchen")
    }

    // MARK: nothing without a key

    func testWithoutAKeyNothingIsOpenedOrWritten() throws {
        let a = ServicePhone(server), writes = a.phone.place.writes
        a.service.front(true)
        a.service.wake()
        time.run(hour)
        XCTAssertEqual(a.word, "ask")
        XCTAssertTrue(server.tries.isEmpty)
        XCTAssertEqual([a.nears, a.phone.place.writes - writes, time.waiting], [0, 0, 0])
        XCTAssertTrue(a.phone.place.keys.isEmpty)
    }

    // MARK: a key that does not open

    func testAKeyThatIsShutAtTheStartAndOpensALittleLaterIsStillTheSame() throws {
        let all = try phones(server, 2), (a, b) = (all[0], all[1]), me = try a.phone.me
        let (keys, writes) = (a.phone.place.keys, a.phone.place.writes)
        a.phone.place.shut = true
        for one in all { one.service.front(true) }
        time.run(4_000)
        XCTAssertEqual(a.word, "sealed")
        time.run(16_000) // tried again after 5 seconds
        a.phone.place.shut = false
        time.run(14_000)
        XCTAssertEqual(server.words(me), [], "the next try is 30 seconds after the last one")
        XCTAssertEqual(a.phone.place.writes, writes)
        time.run(10_000)
        XCTAssertEqual(a.word, "in")
        XCTAssertEqual(try a.phone.me, me)
        XCTAssertEqual(a.phone.place.keys, keys)
        XCTAssertTrue(try b.online(a))
        XCTAssertEqual(b.devices.count, 2)
    }

    func testAKeyThatStaysShutForAnHourChangesNothing() throws {
        let all = try phones(server, 2), a = all[0], keys = a.phone.place.keys, files = a.phone.place.files
        a.phone.place.shut = true
        a.service.front(true)
        time.run(hour)
        XCTAssertEqual(a.word, "sealed")
        XCTAssertEqual(a.phone.place.keys, keys)
        XCTAssertEqual(a.phone.place.files, files)
        XCTAssertTrue(server.tries.isEmpty)
    }

    func testOpeningTheMenuTriesAShutKeyAtOnce() throws {
        let a = try phones(server, 1)[0]
        a.phone.place.shut = true
        a.service.front(true)
        time.run(12_000)
        a.phone.place.shut = false
        XCTAssertEqual(a.word, "sealed")
        time.run(0)
        XCTAssertEqual(a.word, "in")
    }

    func testARecordThatCannotBeReadIsTriedAgainToo() throws {
        let a = try phones(server, 1)[0], root = try a.phone.root
        a.phone.place.blind = true
        a.service.front(true)
        time.run(1_000)
        XCTAssertEqual(a.word, "sealed")
        a.phone.place.blind = false
        time.run(minute)
        XCTAssertEqual(a.word, "in")
        XCTAssertEqual(try a.phone.root, root)
    }

    /// The backup of another phone: its record came along, its key did not. Trying again would not bring it.
    func testARecordWithoutItsKeyWaitsForThePerson() throws {
        let a = try phones(server, 1)[0]
        a.phone.place.keys = [:]
        a.service.front(true)
        time.run(hour)
        XCTAssertEqual(a.word, "copied")
        XCTAssertTrue(a.phone.place.keys.isEmpty)
        XCTAssertTrue(server.tries.isEmpty)
        XCTAssertEqual(time.waiting, 0)
    }

    // MARK: in front and behind

    /// iOS ends the sockets of an app that is not in front, so it ends them itself, and nobody is told of an error.
    func testBehindOtherAppsItIsQuietAndInFrontItGoesOn() throws {
        let all = try phones(server, 2), (a, b) = (all[0], all[1])
        for one in all { one.service.front(true) }
        time.run(minute)
        XCTAssertTrue(try b.online(a))
        a.service.front(false)
        time.run(minute)
        XCTAssertEqual(server.open, 1)
        XCTAssertFalse(try b.online(a))
        XCTAssertEqual([a.word, b.word], ["in", "in"])
        let tries = server.tries.count
        time.run(hour)
        XCTAssertEqual(server.tries.count, tries)
        a.service.front(true)
        time.run(10_000)
        XCTAssertTrue(try b.online(a))
        for one in all { one.service.front(false) }
        time.run(minute)
        XCTAssertEqual([server.open, server.tunnelsOpen, time.waiting], [0, 0, 0], "no timer runs on for an app nobody looks at")
    }

    func testWhatWasPressedShortlyBeforeIsToldWhenTheAppIsBack() throws {
        let all = try phones(server, 3), (a, c) = (all[0], all[2])
        a.service.front(true)
        time.run(minute)
        XCTAssertTrue(a.removes(try c.phone.me).worked)
        a.service.front(false)
        c.service.front(true)
        time.run(minute)
        XCTAssertEqual(c.word, "in")
        a.service.front(true)
        time.run(minute)
        XCTAssertEqual(c.word, "out")
    }

    /// The app ends right after the entry: `speaker` alone writes it, and the note beside it is missing.
    func testALeavingTheAppEndedInIsToldAfterTheNextStart() throws {
        let all = try phones(server, 3), (a, b, c) = (all[0], all[1], all[2])
        try c.phone.speaker.leave()
        for one in all { one.service.front(true) }
        time.run(minute)
        XCTAssertEqual(c.word, "left")
        for one in [a, b] { XCTAssertNotNil(try one.shows(c)["left"]) }
    }

    func testAfterARemovalTheAppEndedInNobodyWhoHeardItIsShownAsBehind() throws {
        let all = try phones(server, 3), (a, b, c) = (all[0], all[1], all[2])
        XCTAssertTrue(done(try a.phone.removes(try c.phone.me)))
        XCTAssertEqual(try a.shows(b)["behind"] as? Bool, true)
        for one in [a, b] { one.service.front(true) }
        time.run(minute)
        XCTAssertFalse(try b.phone.there.contains(try c.phone.me), "it heard it")
        XCTAssertNil(try a.shows(b)["behind"])
    }

    func testWhoKnowsOfARemovalStaysNotedOverAnyNumberOfStarts() throws {
        let all = try phones(server, 3), (a, b, c) = (all[0], all[1], all[2])
        for one in [a, b] { one.service.front(true) }
        time.run(minute)
        XCTAssertTrue(a.removes(try c.phone.me).worked)
        time.run(minute)
        let me = try a.phone.me, removal = try found(try a.phone.entries.last { $0.by == me && $0.key == nil }).mark
        XCTAssertEqual(a.notes.read().knows, [removal: [try b.phone.me]])
        b.service.front(false) // it cannot say it again
        for _ in 0..<5 {
            a.service.front(false)
            time.run(minute)
            a.service.front(true)
            time.run(minute)
        }
        XCTAssertEqual(a.notes.read().knows, [removal: [try b.phone.me]])
    }

    func testAnotherNetworkDialsAtOnce() throws {
        let a = try phones(server, 1)[0]
        server.down = true
        a.service.front(true)
        time.run(10 * minute)
        server.down = false
        let tries = server.tries.count
        a.service.wake()
        time.run(0)
        XCTAssertEqual(server.tries.count, tries + 1)
        XCTAssertEqual(server.online.count, 1)
        a.service.wake()
        time.run(minute)
        XCTAssertEqual(server.tries.count, tries + 1, "a connection that stands is only asked whether it does")
    }

    // MARK: nobody is locked out

    func testAServerThatIsNotThereForAnHourCostsNothing() throws {
        for trouble in ["down", "silent", "busy", "no numbers"] {
            let server = TestServer(TestTime(TestPhone.begin)), all = try phones(server, 2), a = all[0], keys = a.phone.place.keys, root = try a.phone.root
            server.down = trouble == "down"
            server.silent = trouble == "silent"
            server.busy = trouble == "busy"
            server.numbers = trouble != "no numbers"
            for one in all { one.service.front(true) }
            server.time.run(hour)
            for one in all {
                XCTAssertEqual(one.word, "in", trouble)
                XCTAssertEqual(one.devices.count, 2, trouble)
                XCTAssertNil(one.service.get()["number"], trouble)
                XCTAssertNotNil(one.service.get()["waits"], trouble)
            }
            XCTAssertEqual(a.phone.place.keys, keys, trouble)
            server.down = false
            server.silent = false
            server.busy = false
            server.numbers = true
            server.time.run(61 * minute)
            XCTAssertNotNil(a.service.get()["number"], trouble)
            XCTAssertTrue(try all[1].online(a), trouble)
            XCTAssertEqual(try a.phone.root, root, trouble)
        }
    }

    func testAClockThatIsAYearWrongKeepsNobodyOut() throws {
        for days in [-365, 365] {
            let server = TestServer(TestTime(TestPhone.begin)), all = try phones(server, 2)
            all[0].phone.day = days
            for one in all { one.service.front(true) }
            server.time.run(minute)
            XCTAssertEqual(all.map(\.word), ["in", "in"])
            XCTAssertTrue(try all[0].online(all[1]))
            XCTAssertTrue(try all[1].online(all[0]))
            XCTAssertNotNil(all[0].service.get()["number"])
        }
    }

    func testARecordThatCannotBeReadForAMomentWhileItRunsRemovesNobody() throws {
        let all = try phones(server, 2), a = all[0]
        for one in all { one.service.front(true) }
        time.run(minute)
        a.phone.place.blind = true
        XCTAssertEqual(a.word, "sealed")
        time.run(5 * minute)
        a.phone.place.blind = false
        time.run(5 * minute)
        XCTAssertEqual(all.map(\.word), ["in", "in"])
        XCTAssertEqual(all.map(\.devices.count), [2, 2])
        XCTAssertTrue(try all[1].online(a))
    }

    // MARK: nobody gets in

    /// It was away while it was removed, and the server shows it to everybody.
    func testARemovedDeviceThatComesBackLearnsOnlyThatItIsOut() throws {
        let all = try phones(server, 2), (a, b) = (all[0], all[1])
        XCTAssertTrue(done(try a.phone.removes(b.phone.me)))
        let mine = ServicePhone(server, name: "Mine"), its = ServicePhone(server, name: "Its")
        XCTAssertEqual(try mine.phone.joins(a.phone), "in")
        XCTAssertEqual(try its.phone.joins(b.phone), "in")
        server.showsAll = true
        for one in [a, b, its] { one.service.front(true) }
        time.run(5 * minute)
        XCTAssertEqual(b.word, "out")
        XCTAssertFalse(try b.phone.entries.contains { Json.write($0.json).contains((try? mine.phone.me.text) ?? "?") }, "no device that came after it")
        XCTAssertFalse(Json.write(b.service.get()).contains("Mine"))
        XCTAssertEqual(Set(a.devices.compactMap { $0["key"] as? String }), [try a.phone.me.text, try mine.phone.me.text], "and nobody it let in")
    }

    // MARK: the end

    func testStoppedItIsQuietForGood() throws {
        let a = try phones(server, 1)[0]
        a.service.front(true)
        time.run(minute)
        a.service.stop()
        a.service.front(false)
        a.service.front(true)
        a.service.wake()
        let pressed = a.presses(instead: true)
        time.run(hour)
        XCTAssertEqual(pressed.code, "unavailable")
        XCTAssertEqual([server.open, time.waiting, server.tries.count], [0, 0, 1])
        XCTAssertEqual(a.word, "in", "it is only not running")
    }
}
